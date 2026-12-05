package id.cuanison.pharmacyledger;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * One position, as good as the phone can give within a time limit.
 *
 * Android's own LocationManager, not Google Play services: the pharmacy's
 * phones are old and some have no Play services at all. GPS and the network
 * provider both listen; the first reading precise enough ends the wait, and
 * otherwise the best one seen is used when time runs out.
 *
 * Whether Android says the reading came from a location-faking app goes with
 * it: the server refuses a check-in like that and flags anything else.
 */
final class LocationReader {

    interface Callback {
        void done(JSONObject result);
    }

    /** A reading this precise is good enough to stop waiting. */
    private static final float GOOD_ENOUGH_M = 25f;

    private LocationReader() {}

    static boolean permitted(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    static boolean isMock(Location location) {
        if (Build.VERSION.SDK_INT >= 31) return location.isMock();
        //noinspection deprecation
        return location.isFromMockProvider();
    }

    static int bootCount(Context context) {
        try {
            return Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT);
        } catch (Settings.SettingNotFoundException e) {
            return -1;
        }
    }

    static JSONObject failure(String error) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", false);
            result.put("error", error);
        } catch (JSONException ignored) {
            // Cannot happen with string values.
        }
        return result;
    }

    static JSONObject success(Context context, Location location) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", true);
            result.put("latitude", location.getLatitude());
            result.put("longitude", location.getLongitude());
            result.put("accuracy", location.hasAccuracy() ? location.getAccuracy() : 9999);
            result.put("mock", isMock(location));
            // When the reading was taken, on the clock the date setting cannot move.
            long age = (SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos()) / 1_000_000L;
            result.put("elapsed", SystemClock.elapsedRealtime() - Math.max(0, age));
            result.put("boot", bootCount(context));
            result.put("wall", System.currentTimeMillis() - Math.max(0, age));
        } catch (JSONException ignored) {
            // Numbers and booleans only.
        }
        return result;
    }

    /** Reads once; `callback` runs on the main thread, exactly once. */
    static void read(final Context context, long timeoutMs, final Callback callback) {
        if (!permitted(context)) {
            callback.done(failure("permission"));
            return;
        }
        final LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (manager == null) {
            callback.done(failure("disabled"));
            return;
        }
        final List<String> providers = new ArrayList<>();
        for (String provider : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            try {
                if (manager.isProviderEnabled(provider)) providers.add(provider);
            } catch (IllegalArgumentException ignored) {
                // A phone without that provider.
            }
        }
        if (providers.isEmpty()) {
            callback.done(failure("disabled"));
            return;
        }

        final Handler handler = new Handler(Looper.getMainLooper());
        final Location[] best = new Location[1];
        final boolean[] finished = new boolean[1];
        final long startedNanos = SystemClock.elapsedRealtimeNanos();

        final LocationListener[] listener = new LocationListener[1];
        final Runnable finish = () -> {
            if (finished[0]) return;
            finished[0] = true;
            try {
                manager.removeUpdates(listener[0]);
            } catch (SecurityException ignored) {
                // Permission withdrawn mid-read: nothing to remove.
            }
            callback.done(best[0] != null ? success(context, best[0]) : failure("timeout"));
        };

        listener[0] = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                // A cached reading from before this request is not where they are now.
                if (location.getElapsedRealtimeNanos() < startedNanos - 5_000_000_000L) return;
                if (best[0] == null || (location.hasAccuracy() && location.getAccuracy() < best[0].getAccuracy())) {
                    best[0] = location;
                }
                if (location.hasAccuracy() && location.getAccuracy() <= GOOD_ENOUGH_M) {
                    handler.post(finish);
                }
            }

            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String provider) {}

            @Override
            public void onProviderDisabled(String provider) {}
        };

        try {
            for (String provider : providers) {
                manager.requestLocationUpdates(provider, 1000L, 0f, listener[0], Looper.getMainLooper());
            }
        } catch (SecurityException e) {
            callback.done(failure("permission"));
            return;
        }
        handler.postDelayed(finish, timeoutMs);
    }
}
