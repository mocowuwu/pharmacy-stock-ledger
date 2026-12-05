package id.cuanison.pharmacyledger;

import android.Manifest;
import android.app.ActivityManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Installs a downloaded APK through Android's session installer.
 *
 * Handing the file to the installer screen (ACTION_VIEW) left phones sitting
 * on "Installing…" for good: that screen waits for a result, and replacing
 * the app that opened it stops that app, so on some phones -- most often
 * right after Play Protect's scan -- the result never reached the screen. The
 * update had gone in; the screen just never said so.
 *
 * A session needs no such screen. The app writes the file into the session
 * and commits it; Android asks the person to confirm once (and to let the app
 * install apps, the first time), then installs in the background. The app
 * stops as it is replaced, and UpdatedReceiver says "updated" once the new
 * version is in. From Android 12, once the app has installed itself this way,
 * later updates need no confirmation at all.
 *
 * Three ways this could still leave someone waiting, each handled here:
 * - The confirmation arrives while the person is in another app. Android 10+
 *   silently refuses to open a screen from the background, so the
 *   confirmation is also posted as a notification ("Pembaruan Confi-D siap
 *   dipasang"); tapping it opens the same screen.
 * - A phone whose installer cannot show the session's confirmation, or a
 *   session that fails for any reason but the person saying no: the session
 *   is dropped and the file goes to the old installer screen instead, the way
 *   1.0.4 and earlier installed every update.
 * - A second tap on "update" while one is under way is refused, and sessions
 *   left behind by an earlier attempt that died are abandoned first.
 */
public final class ApkInstaller extends BroadcastReceiver {

    private static final String ACTION = "id.cuanison.pharmacyledger.INSTALL_RESULT";
    private static final String CHANNEL = "confid_install";
    static final int NOTIFICATION_ID = 4713;

    /** The session this run of the app opened and has not heard the end of; -1 for none. */
    private static volatile int openSession = -1;

    /** Copies the APK at uri into a session and commits it, off the main thread. */
    static void install(Context context, Uri uri) {
        Context app = context.getApplicationContext();
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        int open = openSession;
        if (open != -1 && installer.getSessionInfo(open) != null) {
            toast(app, app.getString(R.string.install_in_progress));
            return;
        }
        new Thread(() -> {
            try {
                commit(app, installer, uri);
            } catch (Exception e) {
                openSession = -1;
                fallBack(app, uri, e.getMessage());
            }
        }, "apk-install").start();
    }

    private static void commit(Context context, PackageInstaller installer, Uri uri) throws Exception {
        // A session from an attempt that died part-way holds the file's space
        // until someone abandons it.
        for (PackageInstaller.SessionInfo stale : installer.getMySessions()) {
            try {
                installer.abandonSession(stale.getSessionId());
            } catch (SecurityException ignored) {
                // Already finished.
            }
        }

        PackageInstaller.SessionParams params =
            new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        long size = sizeOf(context, uri);
        if (size > 0) params.setSize(size);
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        openSession = id;
        PackageInstaller.Session session = installer.openSession(id);
        try {
            try (
                InputStream in = context.getContentResolver().openInputStream(uri);
                OutputStream out = session.openWrite("app.apk", 0, size > 0 ? size : -1)
            ) {
                if (in == null) throw new IllegalStateException("the downloaded file cannot be read");
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) != -1; ) out.write(buffer, 0, n);
                session.fsync(out);
            }
            // Addressed to this class by name: the receiver has no intent
            // filter, so an intent naming only the action and package would
            // reach nobody, and a session waiting on the person's
            // confirmation would wait silently. The file travels with the
            // result, for the fallback.
            Intent result = new Intent(context, ApkInstaller.class).setAction(ACTION).setData(uri);
            // Mutable: the installer fills in the status and, when it needs the
            // person, the confirmation screen to show them.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent sender = PendingIntent.getBroadcast(context, id, result, flags);
            session.commit(sender.getIntentSender());
        } catch (Exception e) {
            session.abandon();
            throw e;
        } finally {
            session.close();
        }
    }

    private static long sizeOf(Context context, Uri uri) {
        try (AssetFileDescriptor fd = context.getContentResolver().openAssetFileDescriptor(uri, "r")) {
            return fd == null ? -1 : fd.getLength();
        } catch (Exception e) {
            return -1;
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        int session = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        Uri apk = intent.getData();
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) {
                abandon(context, session);
                fallBack(context, apk, null);
                return;
            }
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                present(context, confirm, context.getString(R.string.install_ready_text));
            } catch (Exception e) {
                abandon(context, session);
                fallBack(context, apk, e.getMessage());
            }
            return;
        }

        // Every other status is the end of this session.
        openSession = -1;
        cancelNotification(context);
        if (status == PackageInstaller.STATUS_SUCCESS) {
            // Normally never seen: the app is stopped as it is replaced, and
            // UpdatedReceiver speaks for the new version.
            return;
        }
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            // The person said no; nothing to explain.
            return;
        }
        fallBack(context, apk, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
    }

    /**
     * The session path did not work: drop to the old installer screen with the
     * same file, and say why the session gave up.
     */
    static void fallBack(Context context, Uri apk, String detail) {
        String why = detail == null || detail.isEmpty() ? "" : "\n" + detail;
        if (apk == null) {
            toast(context, context.getString(R.string.install_failed) + why);
            return;
        }
        toast(context, context.getString(R.string.install_fallback) + why);
        Intent view = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(apk, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            present(context, view, context.getString(R.string.install_ready_text));
        } catch (Exception e) {
            toast(context, context.getString(R.string.install_failed));
        }
    }

    /**
     * Opens an installer screen. In front, directly; and always also as a
     * notification, because Android 10+ silently refuses a screen opened while
     * the person is in another app, and the notification is the one way back.
     */
    private static void present(Context context, Intent screen, String text) {
        boolean shown = notify(context, screen, text);
        if (inFront() || !shown) context.startActivity(screen);
    }

    private static boolean inFront() {
        ActivityManager.RunningAppProcessInfo state = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(state);
        return state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
    }

    private static boolean notify(Context context, Intent screen, String text) {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;
        String title = context.getString(R.string.install_ready_title);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_HIGH));
        }
        PendingIntent tap = PendingIntent.getActivity(
            context, NOTIFICATION_ID, screen, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        manager.notify(
            NOTIFICATION_ID,
            new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_monochrome)
                .setContentTitle(title)
                .setContentText(text)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build()
        );
        return true;
    }

    static void cancelNotification(Context context) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(NOTIFICATION_ID);
    }

    private static void abandon(Context context, int session) {
        openSession = -1;
        if (session == -1) return;
        try {
            context.getPackageManager().getPackageInstaller().abandonSession(session);
        } catch (Exception ignored) {
            // Already gone.
        }
    }

    private static void toast(Context context, String text) {
        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(context, text, Toast.LENGTH_LONG).show());
    }
}
