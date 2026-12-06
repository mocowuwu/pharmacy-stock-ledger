package id.cuanison.pharmacyledger;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Says "updated" once Android has actually installed a new version.
 *
 * The app updates itself by handing the downloaded APK to Android's installer,
 * and replacing an app stops it -- on many phones the installer's own
 * "App installed" screen goes with it, so the update finished with nothing on
 * screen saying so. Android tells the new version it has been installed
 * (MY_PACKAGE_REPLACED, delivered even to a stopped app); this turns that into
 * a notification that opens the app. The app's first screen says it again.
 */
public class UpdatedReceiver extends BroadcastReceiver {

    private static final String CHANNEL = "confid_updates";
    private static final int NOTIFICATION_ID = 4712;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        // The "ready to install" notification has done its job.
        ApkInstaller.cancelNotification(context);
        ApkInstaller.cancelRetry(context);
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        String title = context.getString(R.string.update_installed_title);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(
                new NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_DEFAULT)
            );
        }
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent tap = PendingIntent.getActivity(
            context, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String text = context.getString(R.string.update_installed_text, BuildConfig.VERSION_NAME);
        manager.notify(
            NOTIFICATION_ID,
            new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_monochrome)
                .setContentTitle(title)
                .setContentText(text)
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build()
        );
    }
}
