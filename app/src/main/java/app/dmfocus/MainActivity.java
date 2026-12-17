package app.dmfocus;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.os.Build;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * A WebView around instagram.com that opens on the DM inbox and refuses to
 * show the home feed, the Reels feed or Explore. Profiles, stories, DMs and
 * single posts/reels opened from a DM still work.
 */
public class MainActivity extends Activity {

    static final String HOME = "https://www.instagram.com/direct/inbox/";
    private static final int FILE_CHOOSER_REQUEST = 1001;

    // Paths that are feeds. Everything else on instagram.com is allowed.
    private static final Pattern BLOCKED_PATH = Pattern.compile(
            "^/?$"                                  // home feed
            + "|^/reels/?$"                          // Reels feed tab
            + "|^/explore(?!/search)(/.*)?$"          // Explore grid (search is allowed)
            + "|^/[^/]+/feed/?$");                   // legacy feed URLs

    private static final String PREFS = "dmfocus";
    private static final String KEY_USERNAME = "username";

    private WebView webView;
    private LinearLayout bottomBar;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> fileCallback;
    private String focusScript;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        focusScript = readAsset("focus.js");

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.BLACK);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        root.addView(webView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        bottomBar = buildBottomBar();
        root.addView(bottomBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));

        setContentView(root);
        applyInsets(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        // Look like regular mobile Chrome rather than an embedded WebView, so
        // Instagram serves its full mobile site (DMs included).
        s.setUserAgentString(s.getUserAgentString()
                .replace("; wv", "")
                .replace(" Version/4.0", ""));

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new Bridge(), "DMFocus");

        // Inject the focus script before Instagram's own code runs, on every page.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, focusScript,
                    Collections.singleton("https://*.instagram.com"));
        }

        webView.setWebViewClient(new FocusClient());
        webView.setWebChromeClient(new FocusChromeClient());

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(startUrl(getIntent()));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri data = intent.getData();
        if (data != null) webView.loadUrl(startUrl(intent));
    }

    /** Opening the app always lands on the DM inbox, unless a link was shared into it. */
    private String startUrl(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data != null && isInstagramHost(data.getHost()) && !isBlocked(data)) {
            return data.toString();
        }
        return HOME;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    // ---------------------------------------------------------- layout

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    /**
     * Android 15 draws apps behind the status bar, navigation bar and keyboard.
     * Pad the content so nothing sits under them, and hide our bar while typing.
     */
    private void applyInsets(View root) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return; // older Android resizes for us
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            boolean typing = ime.bottom > bars.bottom;
            bottomBar.setVisibility(typing ? View.GONE : View.VISIBLE);
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsets.CONSUMED;
        });
    }

    private LinearLayout buildBottomBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(0xFF0C1014);
        bar.addView(barButton(R.drawable.ic_inbox, R.string.nav_inbox, v -> webView.loadUrl(HOME)));
        bar.addView(barButton(R.drawable.ic_create, R.string.nav_create, v -> openCreate()));
        ImageButton profile = barButton(R.drawable.ic_profile, R.string.nav_profile, v -> openProfile());
        profile.setOnLongClickListener(v -> { askUsername(); return true; });
        bar.addView(profile);
        return bar;
    }

    private ImageButton barButton(int icon, int label, View.OnClickListener onClick) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setContentDescription(getString(label));
        b.setTooltipText(getString(label));
        android.util.TypedValue tv = new android.util.TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true);
        b.setBackgroundResource(tv.resourceId);
        b.setOnClickListener(onClick);
        b.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));
        return b;
    }

    // ---------------------------------------------------------- profile / create

    private void openProfile() {
        String user = prefs.getString(KEY_USERNAME, null);
        if (user != null) {
            webView.loadUrl("https://www.instagram.com/" + user + "/");
            return;
        }
        // Look up the logged-in username once from Instagram's own web API.
        String id = cookie("ds_user_id");
        if (id == null) {
            askUsername();
            return;
        }
        webView.evaluateJavascript(
                "fetch('/api/v1/users/" + id.replaceAll("[^0-9]", "") + "/info/',"
                + "{headers:{'X-IG-App-ID':'936619743392459'},credentials:'include'})"
                + ".then(function(r){return r.json()})"
                + ".then(function(j){DMFocus.username(j.user.username)})"
                + ".catch(function(){DMFocus.username('')});", null);
    }

    private void onUsername(String name) {
        if (name == null || !name.matches("[A-Za-z0-9._]{1,30}")) {
            askUsername();
            return;
        }
        prefs.edit().putString(KEY_USERNAME, name).apply();
        webView.loadUrl("https://www.instagram.com/" + name + "/");
    }

    private void askUsername() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        input.setHint("username");
        input.setText(prefs.getString(KEY_USERNAME, ""));
        new AlertDialog.Builder(this)
                .setTitle(R.string.ask_username)
                .setView(input)
                .setPositiveButton(android.R.string.ok, (d, w) -> {
                    String name = input.getText().toString().trim().replaceFirst("^@", "");
                    if (name.matches("[A-Za-z0-9._]{1,30}")) onUsername(name);
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    /** Tap Instagram's own "New post" button, opening the profile first if it isn't on screen. */
    private void openCreate() {
        webView.evaluateJavascript("window.__dmFocusCreate ? window.__dmFocusCreate() : false", value -> {
            if (!"true".equals(value)) {
                prefs.edit().putBoolean("pendingCreate", true).apply();
                openProfile();
            }
        });
    }

    private String cookie(String name) {
        String all = CookieManager.getInstance().getCookie("https://www.instagram.com");
        if (all == null) return null;
        for (String part : all.split(";")) {
            String[] kv = part.trim().split("=", 2);
            if (kv.length == 2 && kv[0].equals(name) && !kv[1].isEmpty()) return kv[1];
        }
        return null;
    }

    // ---------------------------------------------------------------- rules

    static boolean isInstagramHost(String host) {
        if (host == null) return false;
        host = host.toLowerCase(Locale.ROOT);
        return host.equals("instagram.com") || host.endsWith(".instagram.com");
    }

    /** Hosts used by Instagram's login and account flows; kept inside the app. */
    static boolean isLoginHost(String host) {
        if (host == null) return false;
        host = host.toLowerCase(Locale.ROOT);
        return host.equals("facebook.com") || host.endsWith(".facebook.com")
                || host.endsWith(".accountscenter.instagram.com")
                || host.equals("accountscenter.meta.com") || host.endsWith(".meta.com");
    }

    static boolean isBlocked(Uri uri) {
        if (!isInstagramHost(uri.getHost())) return false;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (!host.equals("instagram.com") && !host.equals("www.instagram.com")) return false;
        String path = uri.getPath() == null ? "/" : uri.getPath();
        return BLOCKED_PATH.matcher(path).find();
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri)
                    .addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException ignored) {
            // nothing can open it; stay put
        }
    }

    private class FocusClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);

            // "Open in app" buttons use intent:// or instagram:// links. Swallow them
            // so the real Instagram app (and its feeds) never opens from here.
            if (!scheme.equals("http") && !scheme.equals("https")) {
                if (scheme.equals("mailto") || scheme.equals("tel")) openExternally(uri);
                return true;
            }

            if (isInstagramHost(uri.getHost())) {
                if (isBlocked(uri)) {
                    Toast.makeText(MainActivity.this, R.string.blocked_toast, Toast.LENGTH_SHORT).show();
                    view.loadUrl(HOME);
                    return true;
                }
                return false;
            }
            if (isLoginHost(uri.getHost())) return false;

            // Links people send you (articles, YouTube, ...) open in your normal browser.
            if (request.isForMainFrame()) {
                openExternally(uri);
                return true;
            }
            return false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            // Fallback for old WebView versions without document-start scripts.
            // The script guards itself, so running it twice is harmless.
            if (url != null && isInstagramHost(Uri.parse(url).getHost())) {
                view.evaluateJavascript(focusScript, null);
                if (prefs.getBoolean("pendingCreate", false)) {
                    prefs.edit().putBoolean("pendingCreate", false).apply();
                    // Give Instagram's app a moment to draw its nav bar.
                    view.postDelayed(() -> view.evaluateJavascript(
                            "window.__dmFocusCreate && window.__dmFocusCreate()", null), 2500);
                }
            }
        }
    }

    private class FocusChromeClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), FILE_CHOOSER_REQUEST);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** Called from focus.js when Instagram's single-page app moves to a feed. */
    private class Bridge {
        @JavascriptInterface
        public void username(String name) {
            runOnUiThread(() -> onUsername(name));
        }

        @JavascriptInterface
        public void blocked() {
            runOnUiThread(() -> Toast.makeText(MainActivity.this,
                    R.string.blocked_toast, Toast.LENGTH_SHORT).show());
        }
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            throw new IllegalStateException("Missing asset " + name, e);
        }
    }
}
