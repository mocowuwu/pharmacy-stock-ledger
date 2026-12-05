package id.cuanison.pharmacyledger;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;
import androidx.core.app.ActivityCompat;

/**
 * window.PharmacyNative: what the app's pages need from the phone and a
 * browser cannot give them.
 *
 *  - elapsedRealtime() and bootCount(): a clock the date setting cannot move,
 *    and a way to notice it restarted. The offline pass is measured on them.
 *  - Files written atomically (temp file, fsync, rename): a sale is on disk
 *    before its receipt is shown, and a phone that dies mid-write keeps the
 *    previous file whole.
 *  - Printing, which a WebView otherwise ignores.
 *  - For Confi-D attendance: what the phone is (model, Android ID), its
 *    position, and the on-shift service that reports it every few minutes.
 *    Location is offered to the app's own pages only, never to the website.
 *
 * Only two origins may use the files: the app's own pages (https://localhost)
 * and the pharmacy server the app was set up with. The WebView loads nothing
 * else (LedgerWebViewClient sends other links to the browser), and this check
 * holds even if it somehow did.
 */
public class NativeBridge {

    static final String APP_ORIGIN = "https://localhost";
    private static final Pattern NAME = Pattern.compile("^[a-z]+\\.json$");
    private static final String PREFS = "pharmacy_native";
    private static final String KEY_SERVER = "server_origin";

    private final Context context;
    private final WebView webView;
    private final SharedPreferences prefs;
    /** Set on the UI thread by LedgerWebViewClient; interface calls arrive on another thread. */
    private volatile String currentOrigin = APP_ORIGIN;

    NativeBridge(Context context, WebView webView) {
        this.context = context.getApplicationContext();
        this.webView = webView;
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** `scheme://host[:port]` of a URL, lower-cased; null if it has none. */
    static String originOf(String url) {
        if (url == null) return null;
        Uri uri = Uri.parse(url);
        if (uri.getScheme() == null || uri.getHost() == null) return null;
        String origin = uri.getScheme().toLowerCase() + "://" + uri.getHost().toLowerCase();
        if (uri.getPort() != -1) origin += ":" + uri.getPort();
        return origin;
    }

    void pageStarted(String url) {
        String origin = originOf(url);
        if (origin != null) currentOrigin = origin;
    }

    String serverOrigin() {
        return prefs.getString(KEY_SERVER, null);
    }

    private boolean trusted() {
        String origin = currentOrigin;
        return APP_ORIGIN.equals(origin) || (origin != null && origin.equals(serverOrigin()));
    }

    private File fileFor(String name) {
        if (name == null || !NAME.matcher(name).matches()) return null;
        return new File(context.getFilesDir(), name);
    }

    @JavascriptInterface
    public long elapsedRealtime() {
        return SystemClock.elapsedRealtime();
    }

    @JavascriptInterface
    public int bootCount() {
        try {
            return Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT);
        } catch (Settings.SettingNotFoundException e) {
            return -1;
        }
    }

    /** The app's first screen has drawn: the launch screen can give way. */
    @JavascriptInterface
    public void ready() {
        MainActivity.markFirstPageShown();
    }

    @JavascriptInterface
    public String appVersion() {
        return BuildConfig.VERSION_NAME;
    }

    @JavascriptInterface
    public String readFile(String name) {
        if (!trusted()) return null;
        File file = fileFor(name);
        if (file == null || !file.exists()) return null;
        try (InputStream in = new FileInputStream(file)) {
            byte[] bytes = new byte[(int) file.length()];
            int read = 0;
            while (read < bytes.length) {
                int n = in.read(bytes, read, bytes.length - read);
                if (n < 0) break;
                read += n;
            }
            return new String(bytes, 0, read, StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }

    @JavascriptInterface
    public boolean writeFile(String name, String content) {
        if (!trusted() || content == null) return false;
        File file = fileFor(name);
        if (file == null) return false;
        File temp = new File(file.getParentFile(), name + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(content.getBytes(StandardCharsets.UTF_8));
            out.flush();
            out.getFD().sync();
        } catch (IOException e) {
            temp.delete();
            return false;
        }
        // rename() replaces the target atomically on the same filesystem.
        return temp.renameTo(file);
    }

    @JavascriptInterface
    public boolean deleteFile(String name) {
        if (!trusted()) return false;
        File file = fileFor(name);
        return file != null && (!file.exists() || file.delete());
    }

    /** Only the app's own setup screen may say which server the WebView trusts. */
    @JavascriptInterface
    public boolean setServerOrigin(String origin) {
        if (!APP_ORIGIN.equals(currentOrigin)) return false;
        String normalised = originOf(origin);
        if (normalised == null || !(normalised.startsWith("https://") || normalised.startsWith("http://"))) return false;
        prefs.edit().putString(KEY_SERVER, normalised).apply();
        return true;
    }

    @JavascriptInterface
    public void print(final String jobName) {
        if (!trusted()) return;
        webView.post(() -> {
            PrintManager manager = (PrintManager) webView.getContext().getSystemService(Context.PRINT_SERVICE);
            if (manager == null) return;
            String job = (jobName == null || jobName.isEmpty()) ? "Apotek" : jobName;
            PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(job);
            manager.print(job, adapter, new PrintAttributes.Builder().build());
        });
    }

    // ---- Confi-D attendance -------------------------------------------------

    /** The app's own pages, never the website: only they may read the position. */
    private boolean ownPage() {
        return APP_ORIGIN.equals(currentOrigin);
    }

    /** Android's per-app device ID: what the owner sees to tell two phones apart. */
    @JavascriptInterface
    public String hardwareId() {
        if (!ownPage()) return null;
        String id = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID);
        return id == null ? "" : id;
    }

    @JavascriptInterface
    public String deviceModel() {
        String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
        String model = Build.MODEL == null ? "" : Build.MODEL;
        if (!maker.isEmpty() && !model.toLowerCase().startsWith(maker.toLowerCase())) {
            model = maker.substring(0, 1).toUpperCase() + maker.substring(1) + " " + model;
        }
        return model.trim();
    }

    /** "granted", or "denied" (including never asked). */
    @JavascriptInterface
    public String locationPermission() {
        return LocationReader.permitted(context) ? "granted" : "denied";
    }

    /**
     * Shows Android's own question. The answer is not returned: the page asks
     * locationPermission() again once the person has answered.
     */
    @JavascriptInterface
    public void requestLocationPermission() {
        if (!ownPage()) return;
        final Context activity = webView.getContext();
        if (!(activity instanceof Activity)) return;
        final List<String> wanted = new ArrayList<>();
        wanted.add(Manifest.permission.ACCESS_FINE_LOCATION);
        wanted.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        // The on-shift notification is how the person knows they are being located.
        if (Build.VERSION.SDK_INT >= 33) wanted.add(Manifest.permission.POST_NOTIFICATIONS);
        webView.post(() -> ActivityCompat.requestPermissions((Activity) activity, wanted.toArray(new String[0]), 7301));
    }

    /**
     * Reads the position once. The answer arrives as
     * window.__confidLocation(id, result), where result is
     * {ok, latitude, longitude, accuracy, mock, elapsed, boot, wall} or
     * {ok:false, error:"permission"|"disabled"|"timeout"}.
     */
    @JavascriptInterface
    public void requestLocation(final String id, final int timeoutMs) {
        if (!ownPage() || id == null || !id.matches("^[A-Za-z0-9_-]{1,40}$")) return;
        final long timeout = Math.max(5000, Math.min(60000, timeoutMs));
        webView.post(() -> LocationReader.read(context, timeout, (result) -> {
            String script = "window.__confidLocation && window.__confidLocation(" + JSONObject.quote(id) + "," + result.toString() + ")";
            webView.post(() -> webView.evaluateJavascript(script, null));
        }));
    }

    /**
     * Starts the on-shift service: a notification that stays while the person
     * is checked in, and a position sent every `pingMinutes`. The token goes
     * only to the server the app was set up with.
     */
    @JavascriptInterface
    public boolean startDuty(String json) {
        if (!ownPage() || json == null) return false;
        try {
            JSONObject o = new JSONObject(json);
            String server = originOf(o.getString("server"));
            if (server == null || !server.equals(originOf(serverAttendanceOrigin(o.getString("server"))))) return false;
            DutyService.start(
                context,
                o.getString("server"),
                o.getString("token"),
                o.optInt("pingMinutes", 10),
                o.optString("title", "Confi-D"),
                o.optString("text", "")
            );
            return true;
        } catch (JSONException | RuntimeException e) {
            return false;
        }
    }

    /** The attendance server is the set-up server, possibly on its Funnel port. */
    private String serverAttendanceOrigin(String url) {
        String set = serverOrigin();
        String given = originOf(url);
        if (set == null || given == null) return null;
        Uri a = Uri.parse(set);
        Uri b = Uri.parse(given);
        if (a.getHost() == null || !a.getHost().equalsIgnoreCase(b.getHost())) return null;
        if (!"https".equals(b.getScheme()) && !"http".equals(b.getScheme())) return null;
        return given;
    }

    @JavascriptInterface
    public void stopDuty() {
        if (!ownPage()) return;
        DutyService.stop(context);
    }

    @JavascriptInterface
    public boolean dutyRunning() {
        return DutyService.active(context);
    }

    // ---- The app before registration -----------------------------------------

    /**
     * The package the app had before it was registered with Google (see
     * applicationId in build.gradle). Android treats the two as different
     * apps, so the old one stays installed beside this one -- holding any
     * offline sales or check-ins it has not sent -- until the person removes
     * it. The setup screen asks them to open it once online, then remove it.
     */
    private static final String LEGACY_PACKAGE = "id.cuanison.pharmacyledger";

    @JavascriptInterface
    public boolean legacyAppInstalled() {
        if (!ownPage() || LEGACY_PACKAGE.equals(context.getPackageName())) return false;
        try {
            context.getPackageManager().getPackageInfo(LEGACY_PACKAGE, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean openLegacyApp() {
        if (!ownPage()) return false;
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(LEGACY_PACKAGE);
        return launch != null && start(launch);
    }

    /** Its App info screen, where Android offers Uninstall. */
    @JavascriptInterface
    public boolean showLegacyAppInfo() {
        if (!ownPage()) return false;
        return start(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + LEGACY_PACKAGE)));
    }

    private boolean start(Intent intent) {
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }
}
