package app.dmfocus;

import android.content.Context;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebSettings;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.UUID;

/**
 * Experimental: sends a video into a chat the way Instagram's desktop site
 * does (upload the video and a cover picture, then "configure" it into the
 * chat), because the mobile site only takes photos.
 */
final class VideoSender {
    interface Callback {
        void progress(String step);
        void done();
        void failed(String why);
    }

    private static final String BASE = "https://www.instagram.com";
    private static final long MAX_BYTES = 100L * 1024 * 1024;

    private VideoSender() {}

    static void send(Context ctx, Uri video, String threadId, Callback cb) {
        Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            File tmp = new File(ctx.getCacheDir(), "dm-video.mp4");
            try {
                post(main, () -> cb.progress("Preparing video\u2026"));
                try (InputStream in = ctx.getContentResolver().openInputStream(video);
                     OutputStream out = new FileOutputStream(tmp)) {
                    if (in == null) throw new IOException("Couldn't open the video");
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    long total = 0;
                    while ((n = in.read(buf)) > 0) {
                        total += n;
                        if (total > MAX_BYTES) throw new IOException("Video is over 100 MB");
                        out.write(buf, 0, n);
                    }
                }
                MediaMetadataRetriever r = new MediaMetadataRetriever();
                int w, h;
                long durMs;
                byte[] cover;
                try {
                    r.setDataSource(tmp.getAbsolutePath());
                    w = Integer.parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                    h = Integer.parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                    String rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
                    if ("90".equals(rot) || "270".equals(rot)) { int t = w; w = h; h = t; }
                    durMs = Long.parseLong(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                    Bitmap frame = r.getFrameAtTime(0);
                    if (frame == null) throw new IOException("Couldn't read the video");
                    ByteArrayOutputStream jpg = new ByteArrayOutputStream();
                    frame.compress(Bitmap.CompressFormat.JPEG, 85, jpg);
                    cover = jpg.toByteArray();
                } finally {
                    try { r.release(); } catch (Exception ignored) { }
                }

                String cookies = CookieManager.getInstance().getCookie(BASE);
                if (cookies == null || !cookies.contains("sessionid")) throw new IOException("Not logged in");
                String csrf = "";
                for (String part : cookies.split(";")) {
                    String p = part.trim();
                    if (p.startsWith("csrftoken=")) csrf = p.substring(10);
                }
                String ua = WebSettings.getDefaultUserAgent(ctx).replace("; wv", "").replace(" Version/4.0", "");
                String uploadId = String.valueOf(System.currentTimeMillis());
                String entity = "fb_uploader_" + uploadId;

                post(main, () -> cb.progress("Uploading video\u2026"));
                JSONObject vp = new JSONObject();
                vp.put("upload_id", uploadId);
                vp.put("media_type", "2");
                vp.put("direct_v2", "1");
                vp.put("upload_media_duration_ms", String.valueOf(durMs));
                vp.put("upload_media_width", String.valueOf(w));
                vp.put("upload_media_height", String.valueOf(h));
                vp.put("video_format", "");
                vp.put("for_direct_story", "0");
                String res = upload(BASE + "/rupload_igvideo/" + entity, vp.toString(), entity,
                        tmp.length(), "video/mp4", new FileInputStream(tmp), cookies, csrf, ua);
                if (res != null) throw new IOException("Video upload refused: " + res);

                JSONObject pp = new JSONObject();
                pp.put("upload_id", uploadId);
                pp.put("media_type", "2");
                pp.put("image_compression", "{\"lib_name\":\"moz\",\"lib_version\":\"3.1.m\",\"quality\":\"80\"}");
                res = upload(BASE + "/rupload_igphoto/" + entity, pp.toString(), entity,
                        cover.length, "image/jpeg", new java.io.ByteArrayInputStream(cover), cookies, csrf, ua);
                if (res != null) throw new IOException("Cover upload refused: " + res);

                post(main, () -> cb.progress("Sending\u2026"));
                String ctxId = String.valueOf(Math.abs(UUID.randomUUID().getMostSignificantBits()));
                String form = "action=send_item"
                        + "&upload_id=" + enc(uploadId)
                        + "&video_result="
                        + "&thread_ids=" + enc("[\"" + threadId + "\"]")
                        + "&client_context=" + enc(ctxId)
                        + "&mutation_token=" + enc(ctxId)
                        + "&offline_threading_id=" + enc(ctxId);
                String last = "";
                // Instagram may still be processing the video: try a few times.
                for (int i = 0; i < 8; i++) {
                    HttpURLConnection c = open(BASE + "/api/v1/direct_v2/threads/broadcast/configure_video/",
                            cookies, csrf, ua);
                    c.setRequestMethod("POST");
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                    try (OutputStream o = c.getOutputStream()) { o.write(form.getBytes("UTF-8")); }
                    int code = c.getResponseCode();
                    last = code + " " + read(c);
                    c.disconnect();
                    if (code == 200 && last.contains("\"ok\"")) {
                        post(main, cb::done);
                        return;
                    }
                    if (code != 202 && !last.toLowerCase().contains("transcode")) break;
                    Thread.sleep(3000);
                }
                throw new IOException("Send refused: " + last);
            } catch (Exception e) {
                String why = e.getMessage() == null ? e.toString() : e.getMessage();
                post(main, () -> cb.failed(why.length() > 300 ? why.substring(0, 300) : why));
            } finally {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }, "video-send").start();
    }

    private static void post(Handler h, Runnable r) { h.post(r); }

    private static String enc(String s) throws IOException { return URLEncoder.encode(s, "UTF-8"); }

    private static HttpURLConnection open(String url, String cookies, String csrf, String ua) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        c.setRequestProperty("Cookie", cookies);
        c.setRequestProperty("X-IG-App-ID", "936619743392459");
        c.setRequestProperty("X-CSRFToken", csrf);
        c.setRequestProperty("X-Requested-With", "XMLHttpRequest");
        c.setRequestProperty("Origin", BASE);
        c.setRequestProperty("Referer", BASE + "/direct/inbox/");
        c.setRequestProperty("User-Agent", ua);
        return c;
    }

    /** Returns null on success, or a short reason. */
    private static String upload(String url, String params, String entity, long length, String type,
                                 InputStream body, String cookies, String csrf, String ua) throws IOException {
        HttpURLConnection c = open(url, cookies, csrf, ua);
        try {
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(length);
            c.setRequestProperty("X-Instagram-Rupload-Params", params);
            c.setRequestProperty("X-Entity-Name", entity);
            c.setRequestProperty("X-Entity-Length", String.valueOf(length));
            c.setRequestProperty("X-Entity-Type", type);
            c.setRequestProperty("Offset", "0");
            c.setRequestProperty("Content-Type", "application/octet-stream");
            try (InputStream in = body; OutputStream o = c.getOutputStream()) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            }
            int code = c.getResponseCode();
            if (code == 200) return null;
            String r = read(c);
            return code + " " + (r.length() > 200 ? r.substring(0, 200) : r);
        } finally {
            c.disconnect();
        }
    }

    private static String read(HttpURLConnection c) {
        try (InputStream in = c.getResponseCode() < 400 ? c.getInputStream() : c.getErrorStream()) {
            if (in == null) return "";
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (IOException e) {
            return "";
        }
    }
}
