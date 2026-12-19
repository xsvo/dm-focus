package app.dmfocus;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.view.MotionEvent;
import android.view.View;

import java.util.ArrayList;
import java.util.List;

/**
 * The story being edited: a 1080x1920 page with a photo and text items.
 * One finger drags, two fingers pinch to size and twist to rotate. Whatever
 * the gesture starts on (a text, otherwise the photo) is what moves.
 */
class StoryCanvas extends View {

    static final int W = 1080, H = 1920;
    static final float BASE_TEXT_PX = 72f;

    /** Something that can be moved, sized and rotated around its centre. */
    static class Transform {
        float cx = W / 2f, cy = H / 2f, scale = 1f, rot = 0f;
    }

    /** A photo placed on top of the background photo. */
    static class PhotoItem extends Transform {
        Bitmap bitmap;
        float halfW() { return bitmap.getWidth() / 2f; }
        float halfH() { return bitmap.getHeight() / 2f; }
    }

    static class TextItem extends Transform {
        String text;
        Typeface typeface;
        int color = Color.WHITE;
        boolean shadow = true;
        /** Optional backing box so text stands out over a busy or same-coloured photo. */
        boolean box = false;
        int boxColor = Color.BLACK;
        /** 0-255; lower lets the photo show through. */
        int boxAlpha = 230;
        /** The user's pick: -1 means automatic. */
        int boxColorChoice = -1;
        /** Letter size before pinching. Smaller fits more words per line. */
        float fontPx = BASE_TEXT_PX;
        StaticLayout layout;

        void rebuild() {
            TextPaint p = new TextPaint(Paint.ANTI_ALIAS_FLAG);
            p.setTypeface(typeface);
            p.setTextSize(fontPx);
            p.setColor(color);
            if (shadow && !box) p.setShadowLayer(6f, 0f, 2f, 0x99000000);
            int width = (int) Math.min(W * 0.85f, Math.ceil(Layout.getDesiredWidth(text, p)) + 2);
            layout = StaticLayout.Builder.obtain(text, 0, text.length(), p, Math.max(width, 10))
                    .setAlignment(Layout.Alignment.ALIGN_CENTER)
                    .build();
        }

        float halfW() { return layout.getWidth() / 2f + 24f; }
        float halfH() { return layout.getHeight() / 2f + 16f; }
    }

    interface Listener {
        void onTapText(TextItem item);
        void onDragging(boolean dragging, boolean overBin);
        void onSelect(TextItem item);
    }

    private Bitmap photo;
    final Transform photoT = new Transform();
    int background = Color.BLACK;
    /** Layers above the background photo, bottom to top: TextItem or PhotoItem. */
    final List<Transform> texts = new ArrayList<>();
    private Listener listener;

    // gesture state
    private Transform active;
    private boolean activeIsText;
    private float lastX, lastY, startDist, startAngle, startScale, startRot;
    private float downX, downY;
    private boolean moved, twoFinger;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint binPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private boolean showBin, overBin;

    StoryCanvas(Context c) {
        super(c);
    }

    void setListener(Listener l) { listener = l; }

    void setPhoto(Bitmap b) {
        photo = b;
        // Start by filling the width, centred.
        photoT.cx = W / 2f;
        photoT.cy = H / 2f;
        photoT.scale = Math.max((float) W / b.getWidth(), 0.0001f);
        photoT.rot = 0f;
        invalidate();
    }

    /** Shrink the background photo (used for reposts, so it sits like a card). */
    void shrinkPhoto(float k) {
        photoT.scale *= k;
        invalidate();
    }

    /** Fit (page units) -> view pixels. */
    private float viewScale() {
        return Math.min(getWidth() / (float) W, getHeight() / (float) H);
    }

    private float offX() { return (getWidth() - W * viewScale()) / 2f; }
    private float offY() { return (getHeight() - H * viewScale()) / 2f; }

    @Override
    protected void onDraw(Canvas canvas) {
        canvas.drawColor(0xFF000000);
        float s = viewScale();
        canvas.save();
        canvas.translate(offX(), offY());
        canvas.scale(s, s);
        canvas.clipRect(0, 0, W, H);
        drawPage(canvas);
        if (showBin) {
            binPaint.setColor(overBin ? 0xFFE0245E : 0x99000000);
            canvas.drawCircle(W / 2f, H - 160f, overBin ? 78f : 64f, binPaint);
            binPaint.setColor(Color.WHITE);
            binPaint.setStrokeWidth(8f);
            binPaint.setStyle(Paint.Style.STROKE);
            canvas.drawLine(W / 2f - 22, H - 182, W / 2f + 22, H - 138, binPaint);
            canvas.drawLine(W / 2f + 22, H - 182, W / 2f - 22, H - 138, binPaint);
            binPaint.setStyle(Paint.Style.FILL);
        }
        canvas.restore();
    }

    /** Draws the story at page size (1080x1920); also used for export. */
    void drawPage(Canvas canvas) {
        canvas.drawColor(background);
        if (photo != null) {
            canvas.save();
            canvas.translate(photoT.cx, photoT.cy);
            canvas.rotate(photoT.rot);
            canvas.scale(photoT.scale, photoT.scale);
            canvas.drawBitmap(photo, -photo.getWidth() / 2f, -photo.getHeight() / 2f, paint);
            canvas.restore();
        }
        for (Transform layer : texts) {
            if (layer instanceof PhotoItem) {
                PhotoItem ph = (PhotoItem) layer;
                canvas.save();
                canvas.translate(ph.cx, ph.cy);
                canvas.rotate(ph.rot);
                canvas.scale(ph.scale, ph.scale);
                canvas.drawBitmap(ph.bitmap, -ph.halfW(), -ph.halfH(), paint);
                canvas.restore();
                continue;
            }
            TextItem t = (TextItem) layer;
            canvas.save();
            canvas.translate(t.cx, t.cy);
            canvas.rotate(t.rot);
            canvas.scale(t.scale, t.scale);
            if (t.box) {
                Paint box = new Paint(Paint.ANTI_ALIAS_FLAG);
                box.setColor((t.boxColor & 0x00FFFFFF) | (t.boxAlpha << 24));
                canvas.drawRoundRect(new RectF(-t.halfW(), -t.halfH(), t.halfW(), t.halfH()), 24f, 24f, box);
            }
            canvas.translate(-t.layout.getWidth() / 2f, -t.layout.getHeight() / 2f);
            t.layout.draw(canvas);
            canvas.restore();
        }
    }

    Bitmap export() {
        Bitmap out = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
        drawPage(new Canvas(out));
        return out;
    }

    // ------------------------------------------------------------------ touch

    private float[] toPage(float x, float y) {
        float s = viewScale();
        return new float[]{(x - offX()) / s, (y - offY()) / s};
    }

    private static float halfW(Transform t) {
        return t instanceof TextItem ? ((TextItem) t).halfW() : ((PhotoItem) t).halfW();
    }

    private static float halfH(Transform t) {
        return t instanceof TextItem ? ((TextItem) t).halfH() : ((PhotoItem) t).halfH();
    }

    private Transform layerAt(float px, float py) {
        for (int i = texts.size() - 1; i >= 0; i--) {
            Transform t = texts.get(i);
            Matrix m = new Matrix();
            m.postScale(t.scale, t.scale);
            m.postRotate(t.rot);
            m.postTranslate(t.cx, t.cy);
            Matrix inv = new Matrix();
            m.invert(inv);
            float[] pt = {px, py};
            inv.mapPoints(pt);
            float pad = 20f / Math.max(t.scale, 0.2f);
            if (Math.abs(pt[0]) <= halfW(t) + pad && Math.abs(pt[1]) <= halfH(t) + pad) return t;
        }
        return null;
    }

    private static float dist(MotionEvent e) {
        float dx = e.getX(0) - e.getX(1), dy = e.getY(0) - e.getY(1);
        return (float) Math.hypot(dx, dy);
    }

    private static float angle(MotionEvent e) {
        return (float) Math.toDegrees(Math.atan2(e.getY(1) - e.getY(0), e.getX(1) - e.getX(0)));
    }

    private boolean isOverBin(float px, float py) {
        return Math.hypot(px - W / 2f, py - (H - 160f)) < 110f;
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        float s = viewScale();
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                float[] p = toPage(e.getX(), e.getY());
                Transform t = layerAt(p[0], p[1]);
                active = t != null ? t : photoT;
                activeIsText = t != null; // any movable layer (text or added photo)
                if (t != null) { texts.remove(t); texts.add(t); } // bring to front
                if (listener != null) listener.onSelect(t instanceof TextItem ? (TextItem) t : null);
                lastX = e.getX();
                lastY = e.getY();
                downX = lastX;
                downY = lastY;
                moved = false;
                twoFinger = false;
                return true;
            }
            case MotionEvent.ACTION_POINTER_DOWN:
                if (e.getPointerCount() == 2 && active != null) {
                    twoFinger = true;
                    startDist = dist(e);
                    startAngle = angle(e);
                    startScale = active.scale;
                    startRot = active.rot;
                    lastX = (e.getX(0) + e.getX(1)) / 2f;
                    lastY = (e.getY(0) + e.getY(1)) / 2f;
                }
                return true;
            case MotionEvent.ACTION_MOVE: {
                if (active == null) return true;
                float x, y;
                if (e.getPointerCount() >= 2) {
                    x = (e.getX(0) + e.getX(1)) / 2f;
                    y = (e.getY(0) + e.getY(1)) / 2f;
                    if (startDist > 10) {
                        active.scale = Math.max(0.05f, Math.min(20f, startScale * dist(e) / startDist));
                        active.rot = startRot + angle(e) - startAngle;
                    }
                } else {
                    x = e.getX();
                    y = e.getY();
                }
                if (Math.hypot(x - downX, y - downY) > 12) moved = true;
                active.cx += (x - lastX) / s;
                active.cy += (y - lastY) / s;
                lastX = x;
                lastY = y;
                if (activeIsText && moved) {
                    Transform t = active;
                    showBin = true;
                    overBin = !twoFinger && isOverBin(t.cx, t.cy);
                    if (listener != null) listener.onDragging(true, overBin);
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_POINTER_UP:
                if (e.getPointerCount() == 2) {
                    // Continue dragging with the finger that stays down.
                    int stay = e.getActionIndex() == 0 ? 1 : 0;
                    lastX = e.getX(stay);
                    lastY = e.getY(stay);
                    startDist = 0;
                }
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                if (activeIsText) {
                    Transform t = active;
                    if (overBin) {
                        texts.remove(t);
                        if (listener != null) listener.onSelect(null);
                    } else if (t instanceof TextItem && !moved && !twoFinger
                            && e.getActionMasked() == MotionEvent.ACTION_UP && listener != null) {
                        listener.onTapText((TextItem) t);
                    }
                }
                showBin = false;
                overBin = false;
                if (listener != null) listener.onDragging(false, false);
                active = null;
                invalidate();
                return true;
            }
        }
        return super.onTouchEvent(e);
    }
}
