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
 * Four ways this could still leave someone waiting, each handled here:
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
 * - The install goes quiet. Before Android installs anything, Play Protect
 *   checks it, and Android waits 17 s for the answer. The first time Google
 *   sees a release it scans it on its side, which took about 30 s, and on a
 *   Galaxy Note10 (Android 12) an install that runs past the limit never
 *   finishes and never fails: nothing comes back here. If this app is still
 *   running a minute after the commit, it has not been replaced, so a
 *   notification offers to try again ("Pemasangan belum selesai?"). Tapping it
 *   commits the same file in a new session; by then Google knows the file and
 *   answers in seconds. The stuck session is left alone: it may still
 *   finish, and it does not block a new one. (On the Note10 it belongs to the
 *   system installer by then, beyond this app's reach anyway.) The retry's
 *   confirmation opens in a task of its own, or Android would only bring the
 *   stuck installer screen back to the front. At most two retries per
 *   download; without notification permission (Android 13+) the offer is a
 *   toast.
 */
public final class ApkInstaller extends BroadcastReceiver {

    private static final String ACTION = "id.cuanison.pharmacyledger.INSTALL_RESULT";
    private static final String CHANNEL = "confid_install";
    static final int NOTIFICATION_ID = 4713;
    private static final String RETRY = "id.cuanison.pharmacyledger.INSTALL_RETRY";
    private static final String EXTRA_ATTEMPT = "attempt";
    private static final int RETRY_NOTIFICATION_ID = 4714;
    /** How long an install may go quiet before the retry is offered. */
    private static final long STUCK_AFTER_MS = 60_000;
    private static final int MAX_RETRIES = 2;
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static Runnable stuckCheck;

    /** The session this run of the app opened and has not heard the end of; -1 for none. */
    private static volatile int openSession = -1;

    /** Copies the APK at uri into a session and commits it, off the main thread. */
    static void install(Context context, Uri uri) {
        install(context, uri, 0);
    }

    private static void install(Context context, Uri uri, int attempt) {
        Context app = context.getApplicationContext();
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        int open = openSession;
        // A retry is offered precisely because the open session went quiet.
        if (attempt == 0 && open != -1 && installer.getSessionInfo(open) != null) {
            toast(app, app.getString(R.string.install_in_progress));
            return;
        }
        cancelRetry(app);
        new Thread(() -> {
            try {
                commit(app, installer, uri, attempt);
            } catch (Exception e) {
                openSession = -1;
                cancelRetry(app);
                fallBack(app, uri, e.getMessage());
            }
        }, "apk-install").start();
    }

    private static void commit(Context context, PackageInstaller installer, Uri uri, int attempt) throws Exception {
        // A session from an attempt that died part-way holds the file's space
        // until someone abandons it. A committed one is left alone: Android
        // will abandon one still waiting for the person's confirmation, and a
        // retry is offered precisely while that session may yet finish -- the
        // person answers whichever screen is in front of them. Before Android
        // 12 there is no telling which are committed, so a retry abandons
        // nothing at all.
        if (attempt == 0) {
            for (PackageInstaller.SessionInfo stale : installer.getMySessions()) {
                if (Build.VERSION.SDK_INT >= 31 && stale.isCommitted()) continue;
                try {
                    installer.abandonSession(stale.getSessionId());
                } catch (RuntimeException ignored) {
                    // Already finished, or committed.
                }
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
            Intent result = new Intent(context, ApkInstaller.class).setAction(ACTION).setData(uri)
                .putExtra(EXTRA_ATTEMPT, attempt);
            // Mutable: the installer fills in the status and, when it needs the
            // person, the confirmation screen to show them.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent sender = PendingIntent.getBroadcast(context, id, result, flags);
            session.commit(sender.getIntentSender());
            watchForStall(context, uri, attempt);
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
        if (RETRY.equals(intent.getAction())) {
            cancelRetry(context);
            Uri file = intent.getData();
            if (file != null) {
                toast(context, context.getString(R.string.install_starting));
                install(context, file, intent.getIntExtra(EXTRA_ATTEMPT, 1));
            }
            return;
        }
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
            int attempt = intent.getIntExtra(EXTRA_ATTEMPT, 0);
            // Every confirmation intent looks alike to Android, so a retry's
            // would only bring the earlier attempt's installer screen to the
            // front -- the stuck one -- and never show its own. In a task of
            // its own it is the screen the person sees.
            if (attempt > 0) confirm.addFlags(Intent.FLAG_ACTIVITY_MULTIPLE_TASK);
            // The minute starts again: the person has a confirmation to answer.
            watchForStall(context, apk, attempt);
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
        cancelRetry(context);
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

    /**
     * If this process is still alive a minute from now, the install has not
     * replaced it: offer to try again. A replaced app is stopped, and the
     * check goes with it.
     */
    private static void watchForStall(Context context, Uri apk, int attempt) {
        Context app = context.getApplicationContext();
        main.post(() -> {
            if (stuckCheck != null) main.removeCallbacks(stuckCheck);
            stuckCheck = () -> {
                stuckCheck = null;
                if (apk != null && attempt < MAX_RETRIES) offerRetry(app, apk, attempt + 1);
            };
            main.postDelayed(stuckCheck, STUCK_AFTER_MS);
        });
    }

    private static void offerRetry(Context context, Uri apk, int attempt) {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            // No notification allowed: say it while the person may be looking.
            toast(context, context.getString(R.string.install_stuck_title) + "\n" + context.getString(R.string.install_stuck_text));
            return;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        String title = context.getString(R.string.install_stuck_title);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(
                new NotificationChannel(CHANNEL, context.getString(R.string.install_ready_title), NotificationManager.IMPORTANCE_HIGH)
            );
        }
        Intent retry = new Intent(context, ApkInstaller.class).setAction(RETRY).setData(apk).putExtra(EXTRA_ATTEMPT, attempt);
        PendingIntent tap = PendingIntent.getBroadcast(
            context, RETRY_NOTIFICATION_ID, retry, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        manager.notify(
            RETRY_NOTIFICATION_ID,
            new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_monochrome)
                .setContentTitle(title)
                .setContentText(context.getString(R.string.install_stuck_text))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build()
        );
    }

    /** Stops the stall check and takes back its notification. */
    static void cancelRetry(Context context) {
        main.post(() -> {
            if (stuckCheck != null) main.removeCallbacks(stuckCheck);
            stuckCheck = null;
        });
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(RETRY_NOTIFICATION_ID);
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
