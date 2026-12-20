package app.dmfocus;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.webkit.CookieManager;
import android.webkit.WebSettings;

import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.TimeUnit;

/**
 * Optional: every 15 minutes, look at your Primary DMs (the same data
 * Instagram's website loads) and notify you about chats with new messages.
 */
public class DmCheckWorker extends Worker {
    static final String PREF_ON = "notify_primary";
    static final String PREF_SINCE = "notify_since";
    private static final String WORK = "dm-check";
    private static final String CHANNEL = "dms";

    /** True while the app is on screen: no need to notify then. */
    static volatile boolean appVisible;

    public DmCheckWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    static void schedule(Context c, boolean on) {
        WorkManager wm = WorkManager.getInstance(c);
        if (!on) {
            wm.cancelUniqueWork(WORK);
            return;
        }
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(DmCheckWorker.class, 15, TimeUnit.MINUTES)
                .setConstraints(new Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build();
        wm.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences("dmfocus", Context.MODE_PRIVATE);
        if (!prefs.getBoolean(PREF_ON, false)) return Result.success();
        try {
            String cookies = CookieManager.getInstance().getCookie("https://www.instagram.com");
            if (cookies == null || !cookies.contains("sessionid")) return Result.success();
            String csrf = "";
            for (String part : cookies.split(";")) {
                String p = part.trim();
                if (p.startsWith("csrftoken=")) csrf = p.substring("csrftoken=".length());
            }
            HttpURLConnection c = (HttpURLConnection) new URL("https://www.instagram.com/api/v1/direct_v2/inbox/"
                    + "?persistentBadging=true&folder=0&limit=20&thread_message_limit=1").openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Cookie", cookies);
            c.setRequestProperty("X-IG-App-ID", "936619743392459");
            c.setRequestProperty("X-CSRFToken", csrf);
            c.setRequestProperty("X-Requested-With", "XMLHttpRequest");
            c.setRequestProperty("Referer", "https://www.instagram.com/direct/inbox/");
            c.setRequestProperty("User-Agent", WebSettings.getDefaultUserAgent(ctx)
                    .replace("; wv", "").replace(" Version/4.0", ""));
            if (c.getResponseCode() != 200) return Result.success();
            String body;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                body = out.toString("UTF-8");
            } finally {
                c.disconnect();
            }
            JSONObject j = new JSONObject(body);
            String viewer = j.optJSONObject("viewer") != null ? j.getJSONObject("viewer").optString("pk") : "";
            JSONArray threads = j.getJSONObject("inbox").optJSONArray("threads");
            if (threads == null) return Result.success();
            long since = prefs.getLong(PREF_SINCE, 0);
            SharedPreferences.Editor ed = prefs.edit();
            for (int i = 0; i < threads.length(); i++) {
                JSONObject t = threads.getJSONObject(i);
                JSONArray items = t.optJSONArray("items");
                if (items == null || items.length() == 0) continue;
                JSONObject last = items.getJSONObject(0);
                String itemId = last.optString("item_id");
                if (viewer.equals(last.optString("user_id"))) continue; // your own message
                long whenMs = t.optLong("last_activity_at") / 1000;
                if (whenMs <= since) continue;
                boolean unread = t.optInt("read_state", 0) == 1;
                JSONObject seen = t.optJSONObject("last_seen_at");
                if (!unread && seen != null && seen.optJSONObject(viewer) != null) {
                    unread = !itemId.equals(seen.getJSONObject(viewer).optString("item_id"));
                }
                if (!unread) continue;
                String threadId = t.optString("thread_id");
                String key = "notified_" + threadId;
                if (itemId.equals(prefs.getString(key, ""))) continue;
                ed.putString(key, itemId);
                if (!appVisible) notify(ctx, threadId, t.optString("thread_title", "New message"),
                        "text".equals(last.optString("item_type")) ? last.optString("text") : "Sent you something");
            }
            ed.apply();
        } catch (Exception ignored) {
            // Try again next time.
        }
        return Result.success();
    }

    private static void notify(Context ctx, String threadId, String title, String text) {
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,
                ctx.getString(R.string.notify_channel), NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(Intent.ACTION_VIEW,
                Uri.parse("https://www.instagram.com/direct/t/" + threadId + "/"), ctx, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(ctx, threadId.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        android.app.Notification n = new android.app.Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_inbox)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        nm.notify(threadId.hashCode(), n);
    }
}
