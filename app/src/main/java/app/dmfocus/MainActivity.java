package app.dmfocus;

import android.app.Activity;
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

    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private String focusScript;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        focusScript = readAsset("focus.js");

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(webView);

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
