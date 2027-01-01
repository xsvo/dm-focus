package app.dmfocus;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.TimePickerDialog;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.ScrollView;
import android.widget.Switch;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.PixelCopy;
import android.graphics.Bitmap;
import android.graphics.Rect;
import java.io.File;
import java.io.FileOutputStream;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ListView;
import android.widget.TextView;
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

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * A WebView around instagram.com that opens on the DM inbox and refuses to
 * show the home feed, the Reels feed or Explore. Profiles, stories, DMs and
 * single posts/reels opened from a DM still work.
 */
public class MainActivity extends Activity {

    static final String HOME = "https://www.instagram.com/direct/inbox/";
    static final String CREATE_URL = "https://www.instagram.com/?dmfocus_create=1";
    static final String FOLLOWING_FEED = "https://www.instagram.com/?variant=following";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int STORY_PICK_REQUEST = 1002;
    private static final int STORY_EDIT_REQUEST = 1003;
    /** When the story button was last tapped; the next file picker opens the story editor. */
    private long storyRequestedAt;
    private static final int REPOST_EDIT_REQUEST = 1004;
    /** A finished repost waiting for Instagram's story upload to ask for a file. */
    private Uri pendingStory;
    private long pendingStoryAt;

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
    private HorizontalScrollView tabScroll;
    private LinearLayout tabBar;
    private ListView categoryList;
    private TextView categoryEmpty;
    private TextView categoryHeader;
    private ImageButton categoryButton;
    /** Experimental: send a video into the open chat (the website only takes photos). */
    private ImageButton videoButton;
    private static final int VIDEO_PICK_REQUEST = 1005;
    private String videoThreadId;
    private CategoryStore store;
    /** True while the page is showing a category's chats (drawn in the page). */
    private volatile boolean jsCategoryOpen;
    private FeedSettings feed;
    private ImageButton feedButton;
    /** Selected category tab, or null for "All". */
    private String currentTab;
    private String currentChatId;
    private String currentChatName = "";
    private static final Pattern CHAT_PATH = Pattern.compile("^/direct/t/([^/]+)/?");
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

        store = new CategoryStore(prefs);
        feed = new FeedSettings(prefs);

        tabScroll = new HorizontalScrollView(this);
        tabScroll.setHorizontalScrollBarEnabled(false);
        tabScroll.setBackgroundColor(0xFF0C1014);
        tabBar = new LinearLayout(this);
        tabBar.setOrientation(LinearLayout.HORIZONTAL);
        tabBar.setPadding(dp(8), 0, dp(8), 0);
        tabScroll.addView(tabBar);
        root.addView(tabScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(44)));

        FrameLayout content = new FrameLayout(this);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        content.addView(webView);
        categoryList = new ListView(this);
        categoryList.setBackgroundColor(0xFF0C1014);
        categoryList.setDividerHeight(0);
        categoryList.setVisibility(View.GONE);
        content.addView(categoryList);
        categoryEmpty = new TextView(this);
        categoryEmpty.setTextColor(0xFFA8B3BD);
        categoryEmpty.setTextSize(15);
        categoryEmpty.setGravity(Gravity.CENTER);
        categoryEmpty.setPadding(dp(32), 0, dp(32), 0);
        categoryEmpty.setText(R.string.category_empty);
        categoryEmpty.setVisibility(View.GONE);
        content.addView(categoryEmpty);
        root.addView(content, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        bottomBar = buildBottomBar();
        root.addView(bottomBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));

        setContentView(root);
        applyInsets(root);
        refreshTabs();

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

        // Don't tell Instagram which app is showing it (WebView adds an
        // X-Requested-With header with our package name by default).
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            androidx.webkit.WebSettingsCompat.setRequestedWithHeaderOriginAllowList(s,
                    java.util.Collections.emptySet());
        }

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
        pausedAt = System.currentTimeMillis();
        DmCheckWorker.appVisible = false;
        CookieManager.getInstance().flush();
    }

    /**
     * While the app is in the background Android freezes the page, and
     * Instagram's live connection drops, so new messages stop arriving.
     * After a minute away, reload the chat list (it redraws instantly from
     * the saved copy, then fills in what's new).
     */
    private long pausedAt;
    private boolean inboxStale;

    @Override
    protected void onResume() {
        super.onResume();
        if (pausedAt > 0 && System.currentTimeMillis() - pausedAt > 180_000) inboxStale = true;
        pausedAt = 0;
        DmCheckWorker.appVisible = true;
        refreshInboxIfStale();
    }

    private void refreshInboxIfStale() {
        if (!inboxStale || webView == null) return;
        String url = webView.getUrl();
        if (url == null || !Uri.parse(url).getPath().startsWith("/direct/inbox")) return;
        inboxStale = false;
        webView.reload();
    }

    @Override
    public void onBackPressed() {
        if (jsCategoryOpen) {
            jsCategoryOpen = false;
            webView.evaluateJavascript("window.__dmfCloseCategory && window.__dmfCloseCategory()", null);
        } else if (currentTab != null) {
            selectTab(null);
        } else if (webView.canGoBack()) {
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
    private boolean typing, onStory;

    /** Our bar hides while typing, and on stories so they get the full screen. */
    private void updateBottomBar() {
        bottomBar.setVisibility(typing || onStory ? View.GONE : View.VISIBLE);
    }

    private void applyInsets(View root) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return; // older Android resizes for us
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            typing = ime.bottom > bars.bottom;
            updateBottomBar();
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsets.CONSUMED;
        });
    }

    private LinearLayout buildBottomBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(0xFF0C1014);
        bar.addView(barButton(R.drawable.ic_inbox, R.string.nav_inbox, v -> openInbox()));
        feedButton = barButton(R.drawable.ic_feed, R.string.nav_feed, v -> {
            if (feed.allowedNow()) webView.loadUrl(FOLLOWING_FEED);
            else updateFeedButton();
        });
        bar.addView(feedButton);
        bar.addView(barButton(R.drawable.ic_create, R.string.nav_create, v -> openCreate()));
        categoryButton = barButton(R.drawable.ic_folder, R.string.nav_category, v -> chooseCategoryForCurrentChat());
        categoryButton.setVisibility(View.GONE);
        bar.addView(categoryButton);
        videoButton = barButton(R.drawable.ic_video, R.string.nav_video, v -> pickVideoForChat());
        videoButton.setVisibility(View.GONE);
        bar.addView(videoButton);
        bar.addView(barButton(R.drawable.ic_heart, R.string.nav_activity, v -> openActivity()));
        ImageButton profile = barButton(R.drawable.ic_profile, R.string.nav_profile, v -> openProfile());
        profile.setOnLongClickListener(v -> { askUsername(); return true; });
        bar.addView(profile);
        updateFeedButton();
        return bar;
    }

    /** Instagram's notifications (likes, comments, follows, follow requests). */
    private void openActivity() {
        if (currentTab != null) selectTab(null);
        webView.evaluateJavascript("(function(){var a=document.querySelector('a[href^=\"/notifications\"],"
                + "a[href^=\"/accounts/activity\"]');if(a){a.click();return true}return false})()", value -> {
            if (!"true".equals(value)) webView.loadUrl("https://www.instagram.com/notifications/");
        });
    }

    /** Go to the inbox the way Instagram's own DM button does (no full reload), if it can. */
    private void openInbox() {
        if (currentTab != null) selectTab(null);
        webView.evaluateJavascript("window.__dmfInboxHome && window.__dmfInboxHome()", null);
        webView.evaluateJavascript("(function(){var a=document.querySelector('a[href=\"/direct/inbox/\"]');"
                + "if(a){a.click();return true}return false})()", value -> {
            if (!"true".equals(value)) webView.loadUrl(HOME);
        });
    }

    private void updateFeedButton() {
        if (feedButton != null) feedButton.setVisibility(feed.allowedNow() ? View.VISIBLE : View.GONE);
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
        // Find the logged-in username: from the page if it shows it, otherwise
        // from Instagram's own web endpoints (several, since they change).
        String id = cookie("ds_user_id");
        webView.evaluateJavascript(
                "(window.__dmFocusFindUsername ? window.__dmFocusFindUsername("
                + JSONObject.quote(id == null ? "" : id.replaceAll("[^0-9]", "")) + ")"
                + " : Promise.resolve(''))"
                + ".then(function(u){DMFocus.username(u||'')})"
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

    /**
     * Instagram's mobile site only offers "New post" and "Your story" on the
     * home page. Open it in create mode: the page hides everything except
     * those two buttons, then goes back to the inbox once you're done.
     */
    private void openCreate() {
        if (currentTab != null) selectTab(null);
        webView.loadUrl(CREATE_URL);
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

    // ---------------------------------------------------------- DM categories

    private void onPath(String path) {
        updateFeedButton();
        boolean inbox = path.startsWith("/direct/inbox");
        onStory = path.startsWith("/stories/");
        if (inbox) refreshInboxIfStale();
        updateBottomBar();
        // Categories now live as folder rows inside the chat list.
        tabScroll.setVisibility(View.GONE);
        if (!inbox && currentTab != null) {
            currentTab = null;
            showCategoryList(false);
            refreshTabs();
        }
        Matcher m = CHAT_PATH.matcher(path);
        if (m.find() && !m.group(1).equals("new")) {
            currentChatId = m.group(1);
        } else {
            currentChatId = null;
            currentChatName = "";
        }
        categoryButton.setVisibility(currentChatId != null ? View.VISIBLE : View.GONE);
        videoButton.setVisibility(currentChatId != null ? View.VISIBLE : View.GONE);
        pushHidden();
        pushCategories();
    }

    /** Tell the page which inbox rows belong to a category (hidden from "All"). */
    private void pushHidden() {
        webView.evaluateJavascript("window.__dmFocusSetHidden && window.__dmFocusSetHidden("
                + store.hiddenNames().toString() + ")", null);
    }

    private void onInboxRows(String json) {
        try {
            JSONArray rows = new JSONArray(json);
            store.unreadNames.clear();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject r = rows.getJSONObject(i);
                if (r.optBoolean("unread")) store.unreadNames.add(r.optString("name"));
            }
        } catch (JSONException ignored) {
            return;
        }
        refreshTabs();
        if (currentTab != null) showCategoryList(true);
    }

    /** Send the folder rows (name, chat count, new-message count) to the page. */
    private void pushCategories() {
        JSONArray list = new JSONArray();
        try {
            for (String c : store.categories) {
                JSONObject o = new JSONObject();
                o.put("name", c);
                o.put("count", store.inCategory(c).size());
                o.put("unread", store.unreadCount(c));
                JSONArray names = new JSONArray();
                for (CategoryStore.Chat chat : store.inCategory(c)) {
                    JSONObject n = new JSONObject();
                    n.put("name", chat.name);
                    n.put("id", chat.id.startsWith("name:") ? "" : chat.id);
                    names.put(n);
                }
                o.put("chats", names);
                list.put(o);
            }
        } catch (JSONException ignored) {
        }
        webView.evaluateJavascript("window.__dmFocusSetCategories && window.__dmFocusSetCategories("
                + list + ")", null);
    }

    private void refreshTabs() {
        tabBar.removeAllViews();
        tabBar.addView(tab(getString(R.string.tab_all), currentTab == null,
                v -> selectTab(null), null));
        for (String c : store.categories) {
            int n = store.unreadCount(c);
            String label = n > 0 ? c + "  \u25CF " + n : c;
            tabBar.addView(tab(label, c.equals(currentTab), v -> selectTab(c), v -> {
                manageCategory(c);
                return true;
            }));
        }
        tabBar.addView(tab("+", false, v -> newCategory(null), null));
        tabBar.addView(tab(getString(R.string.settings_chip), false, v -> openFeedSettings(), null));
        pushCategories();
    }

    private TextView tab(String label, boolean selected, View.OnClickListener click,
                         View.OnLongClickListener longClick) {
        TextView t = new TextView(this);
        t.setText(label);
        t.setTextSize(14);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(14), 0, dp(14), 0);
        t.setTextColor(selected ? 0xFF0C1014 : 0xFFF2F5F8);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setColor(selected ? 0xFFF2F5F8 : 0xFF262C33);
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lp.setMargins(dp(4), dp(6), dp(4), dp(6));
        t.setLayoutParams(lp);
        t.setOnClickListener(click);
        if (longClick != null) t.setOnLongClickListener(longClick);
        return t;
    }

    private void selectTab(String category) {
        currentTab = category;
        refreshTabs();
        showCategoryList(category != null);
        if (category == null && !Uri.parse(String.valueOf(webView.getUrl())).getPath().startsWith("/direct/inbox")) {
            webView.loadUrl(HOME);
        }
    }

    private void showCategoryList(boolean show) {
        if (!show || currentTab == null) {
            categoryList.setVisibility(View.GONE);
            categoryEmpty.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            return;
        }
        List<CategoryStore.Chat> chats = store.inCategory(currentTab);
        if (categoryHeader == null) {
            categoryHeader = new TextView(this);
            categoryHeader.setTextSize(20);
            categoryHeader.setTextColor(0xFFF2F5F8);
            categoryHeader.setTypeface(null, android.graphics.Typeface.BOLD);
            categoryHeader.setPadding(dp(16), dp(16), dp(16), dp(12));
            categoryHeader.setOnClickListener(v -> selectTab(null));
            categoryList.addHeaderView(categoryHeader, null, false);
        }
        categoryHeader.setText("\u2039  " + currentTab);
        categoryList.setAdapter(new ArrayAdapter<CategoryStore.Chat>(this, 0, chats) {
            @Override
            public View getView(int position, View convertView, ViewGroup parent) {
                TextView row = convertView instanceof TextView ? (TextView) convertView : new TextView(getContext());
                CategoryStore.Chat c = getItem(position);
                boolean unread = store.unreadNames.contains(c.name);
                row.setText(unread ? c.name + "\n" + getString(R.string.new_message) : c.name);
                row.setTextSize(17);
                row.setTextColor(0xFFF2F5F8);
                row.setTypeface(null, unread ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL);
                row.setPadding(dp(20), dp(16), dp(20), dp(16));
                return row;
            }
        });
        categoryList.setOnItemClickListener((parent, view, pos, id) -> {
            Object item = parent.getItemAtPosition(pos);
            if (!(item instanceof CategoryStore.Chat)) return;
            CategoryStore.Chat c = (CategoryStore.Chat) item;
            currentTab = null;
            refreshTabs();
            showCategoryList(false);
            if (c.id.startsWith("name:")) {
                webView.evaluateJavascript("window.__dmFocusOpenByName && window.__dmFocusOpenByName("
                        + JSONObject.quote(c.name) + ")", value -> {
                    if (!"true".equals(value)) {
                        Toast.makeText(this, getString(R.string.open_by_name_failed, c.name),
                                Toast.LENGTH_LONG).show();
                    }
                });
            } else {
                webView.loadUrl("https://www.instagram.com/direct/t/" + c.id + "/");
            }
        });
        categoryList.setOnItemLongClickListener((parent, view, pos, id) -> {
            Object item = parent.getItemAtPosition(pos);
            if (!(item instanceof CategoryStore.Chat)) return false;
            CategoryStore.Chat c = (CategoryStore.Chat) item;
            chooseCategory(c.id, c.name);
            return true;
        });
        webView.setVisibility(View.INVISIBLE);
        categoryList.setVisibility(View.VISIBLE);
        categoryEmpty.setVisibility(chats.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void pickVideoForChat() {
        if (currentChatId == null) return;
        videoThreadId = currentChatId;
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("video/*");
        try {
            startActivityForResult(pick, VIDEO_PICK_REQUEST);
        } catch (ActivityNotFoundException ignored) {
        }
    }

    private void sendVideo(Uri video, String threadId) {
        new AlertDialog.Builder(this)
                .setTitle(R.string.video_title)
                .setMessage(R.string.video_message)
                .setPositiveButton(R.string.video_send, (d, w) -> {
                    AlertDialog wait = new AlertDialog.Builder(this)
                            .setMessage(R.string.video_preparing)
                            .setCancelable(false)
                            .show();
                    VideoSender.send(this, video, threadId, new VideoSender.Callback() {
                        @Override public void progress(String step) { wait.setMessage(step); }

                        @Override public void done() {
                            wait.dismiss();
                            Toast.makeText(MainActivity.this, R.string.video_sent, Toast.LENGTH_SHORT).show();
                            webView.reload();
                        }

                        @Override public void failed(String why) {
                            wait.dismiss();
                            new AlertDialog.Builder(MainActivity.this)
                                    .setTitle(R.string.video_failed)
                                    .setMessage(why)
                                    .setPositiveButton(android.R.string.ok, null)
                                    .show();
                        }
                    });
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void chooseCategoryForCurrentChat() {
        if (currentChatId == null) return;
        CategoryStore.Chat known = store.chat(currentChatId);
        String name = !currentChatName.isEmpty() ? currentChatName : known != null ? known.name : "";
        if (name.isEmpty()) {
            // We didn't catch the chat's name from the inbox; ask once.
            EditText input = new EditText(this);
            input.setHint(R.string.chat_name_hint);
            new AlertDialog.Builder(this)
                    .setTitle(R.string.chat_name_title)
                    .setMessage(R.string.chat_name_message)
                    .setView(input)
                    .setPositiveButton(android.R.string.ok, (d, w) -> {
                        String n = input.getText().toString().trim();
                        if (!n.isEmpty()) chooseCategory(currentChatId, n);
                    })
                    .setNegativeButton(android.R.string.cancel, null)
                    .show();
            return;
        }
        chooseCategory(currentChatId, name);
    }

    /** The stored id for a chat name, or a "name:" placeholder until it's opened. */
    private String existingIdFor(String name) {
        for (CategoryStore.Chat c : store.chats) if (c.name.equals(name)) return c.id;
        return "name:" + name;
    }

    private void chooseCategory(String chatId, String chatName) {
        chooseCategory(chatId, chatName, "");
    }

    private void chooseCategory(String chatId, String chatName, String tab) {
        CategoryStore.Chat c = store.chat(chatId);
        String current = c != null ? c.category : null;
        int n = store.categories.size();
        String[] items = new String[n + 2];
        items[0] = getString(R.string.category_none);
        for (int i = 0; i < n; i++) items[i + 1] = store.categories.get(i);
        items[n + 1] = getString(R.string.category_new);
        int checked = current == null ? 0 : store.categories.indexOf(current) + 1;
        AlertDialog.Builder b = new AlertDialog.Builder(this);
        b.setTitle(getString(R.string.move_title, chatName))
                .setSingleChoiceItems(items, checked, (d, which) -> {
                    d.dismiss();
                    if (which == 0) {
                        assign(chatId, chatName, null);
                    } else if (which == n + 1) {
                        newCategory(name -> assign(chatId, chatName, name));
                    } else {
                        assign(chatId, chatName, store.categories.get(which - 1));
                    }
                });
        b.setNegativeButton(android.R.string.cancel, null);
        // Instagram's own Primary/General split.
        if ("Primary".equals(tab) || "General".equals(tab)) {
            boolean toGeneral = "Primary".equals(tab);
            b.setNeutralButton(toGeneral ? R.string.move_to_general : R.string.move_to_primary, (d, w) -> {
                String id = chatId.startsWith("name:") ? "" : chatId;
                webView.evaluateJavascript("window.__dmfMoveThread && window.__dmfMoveThread("
                        + JSONObject.quote(id) + "," + (toGeneral ? 1 : 0) + "," + JSONObject.quote(chatName) + ")", null);
            });
        }
        b.show();
    }

    private void assign(String chatId, String chatName, String category) {
        store.assign(chatId, chatName, category);
        Toast.makeText(this, category == null
                ? getString(R.string.moved_out, chatName)
                : getString(R.string.moved_to, chatName, category), Toast.LENGTH_SHORT).show();
        refreshTabs();
        pushHidden();
        if (currentTab != null) showCategoryList(true);
    }

    private interface NameCallback { void done(String name); }

    private void newCategory(NameCallback then) {
        EditText input = new EditText(this);
        input.setHint(R.string.category_hint);
        new AlertDialog.Builder(this)
                .setTitle(R.string.category_new)
                .setView(input)
                .setPositiveButton(android.R.string.ok, (d, w) -> {
                    String name = input.getText().toString().trim();
                    if (store.addCategory(name)) {
                        refreshTabs();
                        if (then != null) then.done(name);
                    }
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void manageCategory(String category) {
        String[] actions = {
                getString(R.string.cat_rename), getString(R.string.cat_left),
                getString(R.string.cat_right), getString(R.string.cat_delete)};
        new AlertDialog.Builder(this)
                .setTitle(category)
                .setItems(actions, (d, which) -> {
                    if (which == 0) {
                        EditText input = new EditText(this);
                        input.setText(category);
                        new AlertDialog.Builder(this)
                                .setTitle(R.string.cat_rename)
                                .setView(input)
                                .setPositiveButton(android.R.string.ok, (d2, w2) -> {
                                    String to = input.getText().toString().trim();
                                    store.renameCategory(category, to);
                                    if (category.equals(currentTab) && store.categories.contains(to)) currentTab = to;
                                    refreshTabs();
                                })
                                .setNegativeButton(android.R.string.cancel, null)
                                .show();
                    } else if (which == 1 || which == 2) {
                        store.moveCategory(category, which == 1 ? -1 : 1);
                        refreshTabs();
                    } else {
                        new AlertDialog.Builder(this)
                                .setTitle(getString(R.string.cat_delete_confirm, category))
                                .setMessage(R.string.cat_delete_message)
                                .setPositiveButton(R.string.cat_delete, (d2, w2) -> {
                                    store.deleteCategory(category);
                                    if (category.equals(currentTab)) currentTab = null;
                                    refreshTabs();
                                    showCategoryList(currentTab != null);
                                    pushHidden();
                                })
                                .setNegativeButton(android.R.string.cancel, null)
                                .show();
                    }
                })
                .show();
    }

    // ---------------------------------------------------------- feed settings

    /** Turn the background Primary DM check on or off. */
    private void setNotifications(boolean on) {
        boolean was = prefs.getBoolean(DmCheckWorker.PREF_ON, false);
        SharedPreferences.Editor ed = prefs.edit().putBoolean(DmCheckWorker.PREF_ON, on);
        // Only tell you about messages that arrive after switching it on.
        if (on && !was) ed.putLong(DmCheckWorker.PREF_SINCE, System.currentTimeMillis());
        ed.apply();
        if (on && Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 77);
        }
        DmCheckWorker.schedule(this, on);
    }

    private void openFeedSettings() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(8), dp(24), 0);

        Switch hideNotes = new Switch(this);
        hideNotes.setText(R.string.hide_notes);
        hideNotes.setChecked(prefs.getBoolean("hide_notes", true));
        hideNotes.setPadding(0, dp(8), 0, dp(16));
        box.addView(hideNotes);

        Switch notify = new Switch(this);
        notify.setText(R.string.notify_primary);
        notify.setChecked(prefs.getBoolean(DmCheckWorker.PREF_ON, false));
        notify.setPadding(0, dp(4), 0, dp(4));
        box.addView(notify);
        TextView notifyNote = new TextView(this);
        notifyNote.setText(R.string.notify_primary_note);
        notifyNote.setTextSize(13);
        notifyNote.setPadding(0, 0, 0, dp(16));
        box.addView(notifyNote);

        TextView feedHeader = new TextView(this);
        feedHeader.setText(R.string.feed_title);
        feedHeader.setTextSize(18);
        feedHeader.setPadding(0, dp(8), 0, dp(4));
        box.addView(feedHeader);

        Switch enabled = new Switch(this);
        enabled.setText(R.string.feed_enable);
        enabled.setChecked(feed.enabled);
        box.addView(enabled);

        TextView note = new TextView(this);
        note.setText(R.string.feed_note);
        note.setPadding(0, dp(4), 0, dp(12));
        box.addView(note);

        TextView daysLabel = new TextView(this);
        daysLabel.setText(R.string.feed_days);
        box.addView(daysLabel);
        String[] names = getResources().getStringArray(R.array.weekdays);
        CheckBox[] dayBoxes = new CheckBox[7];
        for (int i = 0; i < 7; i++) {
            dayBoxes[i] = new CheckBox(this);
            dayBoxes[i].setText(names[i]);
            dayBoxes[i].setChecked(feed.days[i]);
            box.addView(dayBoxes[i]);
        }

        CheckBox window = new CheckBox(this);
        window.setText(R.string.feed_window);
        window.setChecked(feed.useWindow);
        box.addView(window);

        int[] times = {feed.startMinutes, feed.endMinutes};
        LinearLayout timeRow = new LinearLayout(this);
        timeRow.setOrientation(LinearLayout.HORIZONTAL);
        Button from = new Button(this);
        Button to = new Button(this);
        Runnable label = () -> {
            from.setText(getString(R.string.feed_from, FeedSettings.time(times[0])));
            to.setText(getString(R.string.feed_to, FeedSettings.time(times[1])));
        };
        label.run();
        from.setOnClickListener(v -> new TimePickerDialog(this, (tp, h, m) -> {
            times[0] = h * 60 + m;
            label.run();
        }, times[0] / 60, times[0] % 60, true).show());
        to.setOnClickListener(v -> new TimePickerDialog(this, (tp, h, m) -> {
            times[1] = h * 60 + m;
            label.run();
        }, times[1] / 60, times[1] % 60, true).show());
        timeRow.addView(from, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        timeRow.addView(to, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        box.addView(timeRow);

        Switch reposts = new Switch(this);
        reposts.setText(R.string.feed_reposts);
        reposts.setChecked(feed.allowReposts);
        reposts.setPadding(0, dp(12), 0, dp(12));
        box.addView(reposts);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);

        new AlertDialog.Builder(this)
                .setTitle(R.string.settings_title)
                .setView(scroll)
                .setPositiveButton(R.string.save, (d, w) -> {
                    prefs.edit().putBoolean("hide_notes", hideNotes.isChecked()).apply();
                    setNotifications(notify.isChecked());
                    feed.enabled = enabled.isChecked();
                    for (int i = 0; i < 7; i++) feed.days[i] = dayBoxes[i].isChecked();
                    feed.useWindow = window.isChecked();
                    feed.startMinutes = times[0];
                    feed.endMinutes = times[1];
                    feed.allowReposts = reposts.isChecked();
                    feed.save();
                    updateFeedButton();
                    Toast.makeText(this, feed.allowedNow() ? R.string.feed_open_now
                            : R.string.feed_closed_now, Toast.LENGTH_SHORT).show();
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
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

    boolean isBlocked(Uri uri) {
        if (!isInstagramHost(uri.getHost())) return false;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (!host.equals("instagram.com") && !host.equals("www.instagram.com")) return false;
        String path = uri.getPath() == null || uri.getPath().isEmpty() ? "/" : uri.getPath();
        if (path.equals("/") && "following".equals(uri.getQueryParameter("variant"))
                && feed.allowedNow()) {
            return false; // the following-only feed, on an allowed day
        }
        if (path.equals("/") && uri.getQueryParameter("dmfocus_create") != null) {
            return false; // create mode: feed hidden, only post/story buttons shown
        }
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

    private android.webkit.PermissionRequest pendingMic;
    private static final int MIC_REQUEST = 78;

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != MIC_REQUEST || pendingMic == null) return;
        android.webkit.PermissionRequest r = pendingMic;
        pendingMic = null;
        if (results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            r.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            r.deny();
            Toast.makeText(this, R.string.mic_denied, Toast.LENGTH_LONG).show();
        }
    }

    private class FocusChromeClient extends WebChromeClient {
        /** Voice messages: let Instagram's page use the microphone (asks you once). */
        @Override
        public void onPermissionRequest(android.webkit.PermissionRequest request) {
            runOnUiThread(() -> {
                boolean wantsMic = false;
                for (String res : request.getResources()) {
                    if (android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) wantsMic = true;
                }
                Uri origin = request.getOrigin();
                if (!wantsMic || origin == null || !isInstagramHost(origin.getHost())) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    if (pendingMic != null) pendingMic.deny();
                    pendingMic = request;
                    requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, MIC_REQUEST);
                }
            });
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (pendingStory != null && System.currentTimeMillis() - pendingStoryAt < 90000) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = null;
                Uri u = pendingStory;
                pendingStory = null;
                storyRequestedAt = 0;
                callback.onReceiveValue(new Uri[]{u});
                return true;
            }
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            if (System.currentTimeMillis() - storyRequestedAt < 20000) {
                storyRequestedAt = 0;
                // Story: pick a photo or video; photos go through our editor.
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
                try {
                    startActivityForResult(pick, STORY_PICK_REQUEST);
                    return true;
                } catch (ActivityNotFoundException ignored) {
                    // fall through to Instagram's own picker
                }
            }
            // Photos/videos for chats: open the phone's picker for the types the
            // page asks for (several at once if it allows that).
            java.util.List<String> types = new java.util.ArrayList<>();
            if (params.getAcceptTypes() != null) {
                for (String a : params.getAcceptTypes()) {
                    for (String t : a.split(",")) {
                        t = t.trim();
                        if (t.isEmpty()) continue;
                        if (t.startsWith(".")) {
                            String m = android.webkit.MimeTypeMap.getSingleton()
                                    .getMimeTypeFromExtension(t.substring(1).toLowerCase());
                            if (m != null) types.add(m);
                        } else {
                            types.add(t);
                        }
                    }
                }
            }
            // Note: Instagram's mobile site only takes photos in chats. Offering
            // videos anyway put them in its tray but they could never send.
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(types.size() == 1 ? types.get(0) : "*/*");
            if (types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            try {
                startActivityForResult(pick, FILE_CHOOSER_REQUEST);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
            return true;
        }
    }

    /**
     * Share a post to your story: copy what's on screen inside the post's
     * picture (works for videos too), open it in the story editor, then hand
     * the finished story to Instagram's story upload.
     */
    private void captureForRepost(float left, float top, float width, float height,
                                  String author, String videoUrl) {
        if (videoUrl == null || videoUrl.isEmpty()) {
            capturePicture(left, top, width, height, author);
            return;
        }
        float d = getResources().getDisplayMetrics().density;
        EditText label = new EditText(this);
        label.setSingleLine(true);
        label.setHint(R.string.repost_label_hint);
        label.setText(author == null || author.isEmpty() ? "" : "@" + author);
        FrameLayout box = new FrameLayout(this);
        int pad = Math.round(20 * d);
        box.setPadding(pad, Math.round(8 * d), pad, 0);
        box.addView(label);
        new AlertDialog.Builder(this)
                .setTitle(R.string.repost_title)
                .setMessage(R.string.repost_message)
                .setView(box)
                .setPositiveButton(R.string.repost_video, (dd, w) ->
                        makeReelStory(videoUrl, label.getText().toString()))
                .setNeutralButton(R.string.repost_picture, (dd, w) -> {
                    String t = label.getText().toString().trim();
                    if (t.startsWith("@")) t = t.substring(1);
                    String credit = t;
                    // Let the dialog close before copying the screen.
                    webView.postDelayed(() -> capturePicture(left, top, width, height, credit), 350);
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void makeReelStory(String videoUrl, String label) {
        AlertDialog wait = new AlertDialog.Builder(this)
                .setMessage(R.string.repost_making_video)
                .setCancelable(false)
                .show();
        ReelStory.make(this, videoUrl, label, new ReelStory.Callback() {
            @Override public void done(java.io.File video) {
                wait.dismiss();
                pendingStory = StoryFileProvider.uriFor(video);
                pendingStoryAt = System.currentTimeMillis();
                Toast.makeText(MainActivity.this, R.string.repost_posting, Toast.LENGTH_SHORT).show();
                if (currentTab != null) selectTab(null);
                webView.loadUrl(CREATE_URL + "&dmf_autostory=1");
            }

            @Override public void failed() {
                wait.dismiss();
                Toast.makeText(MainActivity.this, R.string.repost_video_failed, Toast.LENGTH_LONG).show();
            }
        });
    }

    private void capturePicture(float left, float top, float width, float height, String author) {
        float d = getResources().getDisplayMetrics().density;
        int[] loc = new int[2];
        webView.getLocationInWindow(loc);
        Rect r = new Rect(Math.round(loc[0] + left * d), Math.round(loc[1] + top * d),
                Math.round(loc[0] + (left + width) * d), Math.round(loc[1] + (top + height) * d));
        View decor = getWindow().getDecorView();
        if (!r.intersect(loc[0], loc[1], loc[0] + webView.getWidth(), loc[1] + webView.getHeight())
                || r.width() < 20 || r.height() < 20 || decor.getWidth() == 0) {
            Toast.makeText(this, R.string.repost_failed, Toast.LENGTH_LONG).show();
            return;
        }
        Bitmap bmp = Bitmap.createBitmap(r.width(), r.height(), Bitmap.Config.ARGB_8888);
        PixelCopy.request(getWindow(), r, bmp, result -> {
            if (result != PixelCopy.SUCCESS) {
                Toast.makeText(this, R.string.repost_failed, Toast.LENGTH_LONG).show();
                return;
            }
            try {
                File dir = new File(getCacheDir(), "story");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("no cache dir");
                File f = new File(dir, "repost-" + System.currentTimeMillis() + ".jpg");
                try (FileOutputStream fo = new FileOutputStream(f)) {
                    bmp.compress(Bitmap.CompressFormat.JPEG, 95, fo);
                }
                startActivityForResult(new Intent(this, StoryEditorActivity.class)
                        .setData(StoryFileProvider.uriFor(f))
                        .putExtra(StoryEditorActivity.EXTRA_REPOST, true)
                        .putExtra(StoryEditorActivity.EXTRA_CREDIT, author == null ? "" : author),
                        REPOST_EDIT_REQUEST);
            } catch (IOException e) {
                Toast.makeText(this, R.string.repost_failed, Toast.LENGTH_LONG).show();
            }
        }, new Handler(Looper.getMainLooper()));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == VIDEO_PICK_REQUEST) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null && videoThreadId != null) {
                sendVideo(data.getData(), videoThreadId);
            }
            return;
        }
        if (requestCode == REPOST_EDIT_REQUEST) {
            Uri out = resultCode == RESULT_OK && data != null
                    && !data.getBooleanExtra(StoryEditorActivity.EXTRA_SKIPPED, false) ? data.getData() : null;
            if (out != null) {
                pendingStory = out;
                pendingStoryAt = System.currentTimeMillis();
                Toast.makeText(this, R.string.repost_posting, Toast.LENGTH_SHORT).show();
                if (currentTab != null) selectTab(null);
                webView.loadUrl(CREATE_URL + "&dmf_autostory=1");
            }
            return;
        }
        if (requestCode == STORY_PICK_REQUEST && fileCallback != null) {
            Uri picked = resultCode == RESULT_OK && data != null ? data.getData() : null;
            if (picked == null) {
                fileCallback.onReceiveValue(null);
                fileCallback = null;
                return;
            }
            String type = getContentResolver().getType(picked);
            if (type != null && type.startsWith("video/")) {
                fileCallback.onReceiveValue(new Uri[]{picked});
                fileCallback = null;
                return;
            }
            startActivityForResult(new Intent(this, StoryEditorActivity.class).setData(picked),
                    STORY_EDIT_REQUEST);
            return;
        }
        if (requestCode == STORY_EDIT_REQUEST && fileCallback != null) {
            Uri out = resultCode == RESULT_OK && data != null ? data.getData() : null;
            fileCallback.onReceiveValue(out != null ? new Uri[]{out} : null);
            fileCallback = null;
            return;
        }
        if (requestCode == FILE_CHOOSER_REQUEST && fileCallback != null) {
            Uri[] picked = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    picked = new Uri[data.getClipData().getItemCount()];
                    for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    picked = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(picked);
            fileCallback = null;
            if (picked != null) {
                webView.evaluateJavascript("window.__dmfPicked && window.__dmfPicked(" + picked.length + ")", null);
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** Called from focus.js when Instagram's single-page app moves to a feed. */
    private class Bridge {
        @JavascriptInterface
        public boolean feedAllowed() {
            return feed.allowedNow();
        }

        @JavascriptInterface
        public boolean hideNotes() {
            return prefs.getBoolean("hide_notes", true);
        }

        @JavascriptInterface
        public String username() {
            return prefs.getString(KEY_USERNAME, "");
        }

        @JavascriptInterface
        public boolean allowReposts() {
            return feed.allowReposts;
        }

        @JavascriptInterface
        public void path(String p) {
            runOnUiThread(() -> onPath(p == null ? "" : p));
        }

        @JavascriptInterface
        public void chatOpened(String id, String name) {
            runOnUiThread(() -> {
                if (id == null || !id.equals(currentChatId)) return;
                currentChatName = name == null ? "" : name.trim();
                store.seen(id, currentChatName);
            });
        }

        /** Chat ids read from Instagram's inbox data: [{id, name}]. */
        @JavascriptInterface
        public void chatIds(String json) {
            runOnUiThread(() -> {
                boolean changed = false;
                try {
                    JSONArray arr = new JSONArray(json);
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.getJSONObject(i);
                        if (store.adoptId(o.optString("id"), o.optString("name").trim())) changed = true;
                    }
                } catch (JSONException ignored) {
                }
                if (changed) {
                    pushHidden();
                    pushCategories();
                }
            });
        }

        /** A sorted chat showed up under a new name (matched by its id). */
        @JavascriptInterface
        public void chatRenamed(String id, String name, String oldName) {
            runOnUiThread(() -> {
                if (id == null || name == null || name.trim().isEmpty()) return;
                store.seen(id, name.trim());
                pushHidden();
                pushCategories();
            });
        }

        @JavascriptInterface
        public void categoryView(boolean open) {
            jsCategoryOpen = open;
        }

        @JavascriptInterface
        public void openCategory(String name) {
            runOnUiThread(() -> { if (store.categories.contains(name)) selectTab(name); });
        }

        @JavascriptInterface
        public void manageCategory(String name) {
            runOnUiThread(() -> { if (store.categories.contains(name)) MainActivity.this.manageCategory(name); });
        }

        @JavascriptInterface
        public void newCategory() {
            runOnUiThread(() -> MainActivity.this.newCategory(null));
        }

        @JavascriptInterface
        public void openSettings() {
            runOnUiThread(MainActivity.this::openFeedSettings);
        }

        @JavascriptInterface
        public void repostToStory(float left, float top, float width, float height,
                                  String author, String videoUrl) {
            runOnUiThread(() -> captureForRepost(left, top, width, height, author, videoUrl));
        }

        @JavascriptInterface
        public void notice(String text) {
            runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this)
                    .setMessage(text)
                    .setPositiveButton(android.R.string.ok, null)
                    .show());
        }

        @JavascriptInterface
        public void storyRequested() {
            storyRequestedAt = System.currentTimeMillis();
        }

        @JavascriptInterface
        public void reactFailed() {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, R.string.react_failed,
                    Toast.LENGTH_LONG).show());
        }

        @JavascriptInterface
        public void rowLongPress(String id, String name) {
            runOnUiThread(() -> {
                if (name == null || name.trim().isEmpty()) return;
                String n = name.trim();
                String key = id != null && !id.isEmpty() ? id : existingIdFor(n);
                // Ask the page which tab you're on, to offer Move to General/Primary.
                webView.evaluateJavascript("window.__dmfTab ? window.__dmfTab() : ''",
                        tab -> chooseCategory(key, n, tab == null ? "" : tab.replace("\"", "")));
            });
        }

        @JavascriptInterface
        public void inboxRows(String json) {
            runOnUiThread(() -> onInboxRows(json));
        }

        /** Quietly saves your username when the inbox header shows it. */
        @JavascriptInterface
        public void rememberUsername(String name) {
            if (name != null && name.matches("[A-Za-z0-9._]{1,30}")) {
                prefs.edit().putString(KEY_USERNAME, name).apply();
            }
        }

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
