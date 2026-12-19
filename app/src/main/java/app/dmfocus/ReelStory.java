package app.dmfocus;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.media3.common.Effect;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.effect.BitmapOverlay;
import androidx.media3.effect.OverlayEffect;
import androidx.media3.effect.TextureOverlay;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.Transformer;

import com.google.common.collect.ImmutableList;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * Makes a story video from a reel: downloads the reel, keeps the first
 * 60 seconds (a story's limit) and writes an optional "@name" label on it.
 */
final class ReelStory {
    interface Callback {
        void done(File video);
        void failed();
    }

    private static final long MAX_MS = 60_000;

    private ReelStory() {}

    static void make(Context ctx, String videoUrl, String label, Callback cb) {
        Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            File dir = new File(ctx.getCacheDir(), "story");
            File src = new File(dir, "reel-src.mp4");
            try {
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("no cache dir");
                download(videoUrl, src);
            } catch (IOException e) {
                main.post(cb::failed);
                return;
            }
            Bitmap overlay = null;
            if (label != null && !label.trim().isEmpty()) {
                int[] size = videoSize(src);
                if (size != null) overlay = labelBitmap(size[0], size[1], label.trim());
            }
            Bitmap ov = overlay;
            main.post(() -> transform(ctx, src, ov, new File(dir, "story-" + System.currentTimeMillis() + ".mp4"), cb));
        }, "reel-story").start();
    }

    private static void download(String url, File to) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) DMFocus");
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } finally {
            c.disconnect();
        }
    }

    /** Width and height as the video is shown (rotation applied). */
    private static int[] videoSize(File f) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(f.getAbsolutePath());
            int w = Integer.parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            int h = Integer.parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            String rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            if ("90".equals(rot) || "270".equals(rot)) return new int[]{h, w};
            return new int[]{w, h};
        } catch (RuntimeException e) {
            return null;
        } finally {
            try { r.release(); } catch (Exception ignored) { }
        }
    }

    /** A see-through frame the size of the video with the label in a dark pill near the bottom. */
    private static Bitmap labelBitmap(int w, int h, String text) {
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(Color.WHITE);
        p.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        p.setTextSize(w * 0.055f);
        float tw = p.measureText(text);
        float pad = w * 0.035f;
        Paint.FontMetrics fm = p.getFontMetrics();
        float th = fm.descent - fm.ascent;
        float cx = w / 2f, cy = h * 0.80f;
        RectF box = new RectF(cx - tw / 2f - pad, cy - th / 2f - pad * 0.6f, cx + tw / 2f + pad, cy + th / 2f + pad * 0.6f);
        Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
        bg.setColor(Color.argb(190, 0, 0, 0));
        c.drawRoundRect(box, box.height() / 2f, box.height() / 2f, bg);
        c.drawText(text, cx - tw / 2f, cy - (fm.ascent + fm.descent) / 2f, p);
        return b;
    }

    private static void transform(Context ctx, File src, Bitmap overlay, File out, Callback cb) {
        MediaItem item = new MediaItem.Builder()
                .setUri(Uri.fromFile(src))
                .setClippingConfiguration(new MediaItem.ClippingConfiguration.Builder()
                        .setEndPositionMs(MAX_MS).build())
                .build();
        List<Effect> video = new ArrayList<>();
        if (overlay != null) {
            TextureOverlay o = BitmapOverlay.createStaticBitmapOverlay(overlay);
            video.add(new OverlayEffect(ImmutableList.of(o)));
        }
        EditedMediaItem edited = new EditedMediaItem.Builder(item)
                .setEffects(new Effects(new ArrayList<>(), video))
                .build();
        Transformer t = new Transformer.Builder(ctx)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .addListener(new Transformer.Listener() {
                    @Override
                    public void onCompleted(Composition composition, ExportResult result) {
                        //noinspection ResultOfMethodCallIgnored
                        src.delete();
                        cb.done(out);
                    }

                    @Override
                    public void onError(Composition composition, ExportResult result, ExportException e) {
                        //noinspection ResultOfMethodCallIgnored
                        src.delete();
                        cb.failed();
                    }
                })
                .build();
        t.start(edited, out.getAbsolutePath());
    }
}
