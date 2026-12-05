package id.cuanison.pharmacyledger;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Installs a downloaded APK through Android's session installer.
 *
 * Handing the file to the installer screen (ACTION_VIEW) left phones sitting
 * on "Installing…" for good: that screen waits for a result, and replacing
 * the app that opened it stops that app, so on many phones -- most often
 * right after Play Protect's scan -- the result never reached the screen. The
 * update had gone in; the screen just never said so.
 *
 * A session needs no such screen. The app writes the file into the session
 * and commits it; Android asks the person to confirm once (and to let the app
 * install apps, the first time), then installs in the background. The app
 * stops as it is replaced, and UpdatedReceiver says "updated" once the new
 * version is in. From Android 12, once the app has installed itself this way,
 * later updates need no confirmation at all.
 */
public final class ApkInstaller extends BroadcastReceiver {

    private static final String ACTION = "id.cuanison.pharmacyledger.INSTALL_RESULT";

    /** Copies the APK at uri into a session and commits it, off the main thread. */
    static void install(Context context, Uri uri) {
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                commit(app, uri);
            } catch (Exception e) {
                failed(app, e.getMessage());
            }
        }, "apk-install").start();
    }

    private static void commit(Context context, Uri uri) throws Exception {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
            new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        long size = sizeOf(context, uri);
        if (size > 0) params.setSize(size);
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        PackageInstaller.Session session = installer.openSession(id);
        try {
            try (
                InputStream in = context.getContentResolver().openInputStream(uri);
                OutputStream out = session.openWrite("app.apk", 0, -1)
            ) {
                if (in == null) throw new IllegalStateException("the downloaded file cannot be read");
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) != -1; ) out.write(buffer, 0, n);
                session.fsync(out);
            }
            Intent result = new Intent(ACTION).setPackage(context.getPackageName());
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
        try (android.content.res.AssetFileDescriptor fd = context.getContentResolver().openAssetFileDescriptor(uri, "r")) {
            return fd == null ? -1 : fd.getLength();
        } catch (Exception e) {
            return -1;
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        switch (status) {
            case PackageInstaller.STATUS_PENDING_USER_ACTION: {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm == null) return;
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirm);
                } catch (Exception e) {
                    failed(context, e.getMessage());
                }
                return;
            }
            case PackageInstaller.STATUS_SUCCESS:
                // Normally never seen: the app is stopped as it is replaced, and
                // UpdatedReceiver speaks for the new version.
                return;
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                // The person said no; nothing to explain.
                return;
            default:
                failed(context, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }

    private static void failed(Context context, String detail) {
        String text = context.getString(R.string.install_failed) + (detail == null || detail.isEmpty() ? "" : "\n" + detail);
        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(context, text, Toast.LENGTH_LONG).show());
    }
}
