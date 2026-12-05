package id.cuanison.pharmacyledger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Reports where the phone is, every few minutes, while its owner is checked in.
 *
 * A foreground service, so Android shows its notification the whole time it
 * runs: the attendee always knows their location is being logged, and it
 * stops when they check out. It only ever starts from the app's own screen,
 * at a check-in the attendee confirmed.
 *
 * Reports that cannot be sent are kept (at most a day's worth) and sent with
 * the next one; each carries the monotonic clock at the reading and at
 * sending, so the server dates it exactly whatever the phone's date says.
 */
public class DutyService extends Service {

    static final String PREFS = "confid_duty";
    private static final String CHANNEL = "confid_duty";
    private static final int NOTIFICATION_ID = 4711;
    private static final int MAX_WAITING = 150;
    private static final long READ_TIMEOUT_MS = 30_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private boolean running = false;

    static void start(Context context, String server, String token, int pingMinutes, String title, String text) {
        context.getSharedPreferences(PREFS, MODE_PRIVATE)
            .edit()
            .putString("server", server)
            .putString("token", token)
            .putInt("minutes", Math.max(2, Math.min(60, pingMinutes)))
            .putString("title", title)
            .putString("text", text)
            .putBoolean("active", true)
            .apply();
        Intent intent = new Intent(context, DutyService.class);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }

    static void stop(Context context) {
        context.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("active", false).apply();
        context.stopService(new Intent(context, DutyService.class));
    }

    static boolean active(Context context) {
        return context.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("active", false);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!prefs.getBoolean("active", false) || !LocationReader.permitted(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        showNotification(prefs.getString("title", "Confi-D"), prefs.getString("text", ""));
        if (!running) {
            running = true;
            handler.post(this::tick);
        }
        return START_STICKY;
    }

    private void showNotification(String title, String text) {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && manager != null) {
            NotificationChannel channel =
                new NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW);
            manager.createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(
            this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)
        );
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setContentIntent(tap)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0
        );
    }

    private void tick() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!prefs.getBoolean("active", false)) {
            stopSelf();
            return;
        }
        final long interval = prefs.getInt("minutes", 10) * 60_000L;
        LocationReader.read(this, READ_TIMEOUT_MS, result -> {
            // The service may have been stopped while the reading was taken.
            if (!running || network.isShutdown()) return;
            if (result.optBoolean("ok", false)) queue(result);
            network.execute(this::sendWaiting);
            handler.postDelayed(this::tick, interval);
        });
    }

    private synchronized void queue(JSONObject reading) {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        try {
            JSONArray waiting = new JSONArray(prefs.getString("waiting", "[]"));
            waiting.put(reading);
            JSONArray trimmed = new JSONArray();
            for (int i = Math.max(0, waiting.length() - MAX_WAITING); i < waiting.length(); i++) {
                trimmed.put(waiting.get(i));
            }
            prefs.edit().putString("waiting", trimmed.toString()).apply();
        } catch (JSONException e) {
            prefs.edit().putString("waiting", "[]").apply();
        }
    }

    /** Sends what is waiting, oldest first, and stops at the first that does not go. */
    private void sendWaiting() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String server = prefs.getString("server", null);
        String token = prefs.getString("token", null);
        if (server == null || token == null) return;
        JSONArray waiting;
        synchronized (this) {
            try {
                waiting = new JSONArray(prefs.getString("waiting", "[]"));
            } catch (JSONException e) {
                waiting = new JSONArray();
            }
        }
        int sent = 0;
        boolean stop = false;
        for (int i = 0; i < waiting.length(); i++) {
            JSONObject reading = waiting.optJSONObject(i);
            if (reading == null) {
                sent++;
                continue;
            }
            int status = post(server, token, reading);
            if (status == 200) {
                sent++;
                if (lastSaidOffShift) {
                    stop = true;
                    break;
                }
            } else if (status == 401 || status == 403) {
                // Signed out, refused or no longer theirs: nothing here will ever go.
                stop = true;
                break;
            } else if (status >= 400 && status < 500) {
                // This one reading is refused (too old, malformed); the rest may not be.
                sent++;
            } else {
                break;
            }
        }
        synchronized (this) {
            try {
                JSONArray now = new JSONArray(prefs.getString("waiting", "[]"));
                JSONArray rest = new JSONArray();
                for (int i = stop ? now.length() : sent; i < now.length(); i++) rest.put(now.get(i));
                prefs.edit().putString("waiting", rest.toString()).apply();
            } catch (JSONException e) {
                prefs.edit().putString("waiting", "[]").apply();
            }
        }
        if (stop) handler.post(() -> stop(this));
    }

    private volatile boolean lastSaidOffShift = false;

    private int post(String server, String token, JSONObject reading) {
        HttpURLConnection connection = null;
        try {
            JSONObject body = new JSONObject();
            JSONObject fix = new JSONObject();
            fix.put("latitude", reading.getDouble("latitude"));
            fix.put("longitude", reading.getDouble("longitude"));
            fix.put("accuracy", reading.getDouble("accuracy"));
            fix.put("mock", reading.getBoolean("mock"));
            body.put("fix", fix);
            body.put("capturedElapsed", reading.getLong("elapsed"));
            body.put("capturedBoot", reading.getInt("boot"));
            body.put("capturedWall", reading.getLong("wall"));
            body.put("sentElapsed", SystemClock.elapsedRealtime());
            body.put("sentBoot", LocationReader.bootCount(this));

            connection = (HttpURLConnection) new URL(server + "/api/attendance/location").openConnection();
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(20_000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bytes);
            }
            int status = connection.getResponseCode();
            if (status == 200) {
                try (InputStream in = connection.getInputStream()) {
                    byte[] buffer = new byte[2048];
                    int n = in.read(buffer);
                    String text = n > 0 ? new String(buffer, 0, n, StandardCharsets.UTF_8) : "{}";
                    lastSaidOffShift = !new JSONObject(text).optBoolean("onShift", true);
                } catch (Exception ignored) {
                    lastSaidOffShift = false;
                }
            }
            return status;
        } catch (Exception e) {
            return -1;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        network.shutdown();
        running = false;
        super.onDestroy();
    }
}
