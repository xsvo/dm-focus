package app.dmfocus;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * A simple story editor: move, size and rotate the photo, pick a background
 * colour, and add text in several fonts. Returns a 1080x1920 JPEG.
 */
public class StoryEditorActivity extends Activity {

    static final String EXTRA_SKIPPED = "skipped";
    /** Set when the photo is a post being shared to your story. */
    static final String EXTRA_REPOST = "repost";
    /** The post's author, shown as "@name" under it. */
    static final String EXTRA_CREDIT = "credit";

    /** Font families built into Android, so nothing needs bundling. */
    static final String[] FONT_NAMES = {"Classic", "Modern", "Strong", "Light", "Condensed",
            "Serif", "Typewriter", "Casual", "Script", "Small caps"};
    static final Typeface[] FONTS = {
            Typeface.create("sans-serif", Typeface.NORMAL),
            Typeface.create("sans-serif-medium", Typeface.NORMAL),
            Typeface.create("sans-serif-black", Typeface.NORMAL),
            Typeface.create("sans-serif-light", Typeface.NORMAL),
            Typeface.create("sans-serif-condensed", Typeface.BOLD),
            Typeface.create("serif", Typeface.BOLD),
            Typeface.create("monospace", Typeface.NORMAL),
            Typeface.create("casual", Typeface.NORMAL),
            Typeface.create("cursive", Typeface.BOLD),
            Typeface.create("sans-serif-smallcaps", Typeface.NORMAL),
    };
    static final int[] COLORS = {Color.WHITE, Color.BLACK, 0xFFE0245E, 0xFFFF8A00, 0xFFFFD60A,
            0xFF34C759, 0xFF0A84FF, 0xFFBF5AF2, 0xFFFF6FB5, 0xFF8E8E93};
    static final String[] STYLE_NAMES = {"Plain", "Shadow", "Box"};

    private StoryCanvas canvas;
    private Uri source;
    private int[] backgrounds;
    private int bgIndex;
    private int lastFont = 1, lastColor = 0;
    private boolean lastShadow = true, lastBox = false;
    private int lastBoxColor = -1, lastBoxAlpha = 230;
    private LinearLayout topBar;
    private TextView hint;
    private LinearLayout sizeRow;
    private android.widget.SeekBar sizeBar;
    private StoryCanvas.TextItem selected;
    static final float MIN_PX = 28f, MAX_PX = 180f;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        source = getIntent().getData();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        canvas = new StoryCanvas(this);
        root.addView(canvas, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(8), dp(8), dp(8), dp(8));
        topBar.addView(pill("\u2715", v -> { setResult(RESULT_CANCELED); finish(); }));
        View spacer = new View(this);
        topBar.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));
        topBar.addView(pill(getString(R.string.story_add_photo), v -> pickOverlayPhoto()));
        topBar.addView(pill(getString(R.string.story_bg), v -> chooseBackground()));
        topBar.addView(pill("Aa", v -> editText(null)));
        topBar.addView(pill("\u2913", v -> saveToPhone()));
        root.addView(topBar, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        hint = new TextView(this);
        hint.setText(R.string.story_hint);
        hint.setTextColor(0xCCFFFFFF);
        hint.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 12);
        hint.setGravity(Gravity.CENTER);
        hint.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        hint.setPadding(dp(16), 0, dp(8), 0);

        // Bottom row: tips on the left, a big blue button to post on the right.
        LinearLayout actionRow = new LinearLayout(this);
        actionRow.setOrientation(LinearLayout.HORIZONTAL);
        actionRow.setGravity(Gravity.CENTER_VERTICAL);
        actionRow.setPadding(0, dp(8), dp(12), dp(12));
        actionRow.addView(hint, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView done = pill(getString(R.string.story_done), v -> finishStory());
        ((GradientDrawable) done.getBackground()).setColor(0xFF0A84FF);
        ((GradientDrawable) done.getBackground()).setCornerRadius(dp(26));
        done.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 18);
        done.setPadding(dp(22), 0, dp(22), 0);
        done.setElevation(dp(4));
        actionRow.addView(done, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52)));
        root.addView(actionRow, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        // Text size: smaller letters fit more words on a line, bigger fit fewer.
        sizeRow = new LinearLayout(this);
        sizeRow.setOrientation(LinearLayout.HORIZONTAL);
        sizeRow.setGravity(Gravity.CENTER_VERTICAL);
        sizeRow.setPadding(dp(16), dp(6), dp(16), dp(6));
        GradientDrawable rowBg = new GradientDrawable();
        rowBg.setCornerRadius(dp(22));
        rowBg.setColor(0x99000000);
        sizeRow.setBackground(rowBg);
        TextView small = new TextView(this);
        small.setText("A");
        small.setTextColor(Color.WHITE);
        small.setTextSize(13);
        sizeBar = new android.widget.SeekBar(this);
        sizeBar.setMax(100);
        TextView big = new TextView(this);
        big.setText("A");
        big.setTextColor(Color.WHITE);
        big.setTextSize(24);
        sizeRow.addView(small);
        sizeRow.addView(sizeBar, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        sizeRow.addView(big);
        sizeRow.setVisibility(View.GONE);
        FrameLayout.LayoutParams srp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        srp.setMargins(dp(16), 0, dp(16), dp(80));
        root.addView(sizeRow, srp);
        sizeBar.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(android.widget.SeekBar b, int p, boolean fromUser) {
                if (!fromUser || selected == null) return;
                selected.fontPx = MIN_PX + (MAX_PX - MIN_PX) * p / 100f;
                selected.rebuild();
                canvas.invalidate();
            }
            @Override public void onStartTrackingTouch(android.widget.SeekBar b) { }
            @Override public void onStopTrackingTouch(android.widget.SeekBar b) { }
        });

        setContentView(root);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets b = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                v.setPadding(b.left, b.top, b.right, b.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        canvas.setListener(new StoryCanvas.Listener() {
            @Override public void onTapText(StoryCanvas.TextItem item) { editText(item); }
            @Override public void onDragging(boolean dragging, boolean overBin) {
                topBar.setVisibility(dragging ? View.INVISIBLE : View.VISIBLE);
                hint.setVisibility(dragging ? View.INVISIBLE : View.VISIBLE);
                if (selected != null) sizeRow.setVisibility(dragging ? View.INVISIBLE : View.VISIBLE);
            }
            @Override public void onSelect(StoryCanvas.TextItem item) { select(item); }
        });

        Bitmap photo = load(source);
        if (photo == null) {
            Toast.makeText(this, R.string.story_load_failed, Toast.LENGTH_LONG).show();
            skip();
            return;
        }
        canvas.setPhoto(photo);
        int avg = average(photo);
        backgrounds = photoColours(photo, avg);
        canvas.background = backgrounds[0];
        if (getIntent().getBooleanExtra(EXTRA_REPOST, false)) {
            canvas.shrinkPhoto(0.86f);
            String credit = getIntent().getStringExtra(EXTRA_CREDIT);
            if (credit != null && !credit.trim().isEmpty()) {
                StoryCanvas.TextItem t = new StoryCanvas.TextItem();
                t.text = "@" + credit.trim();
                t.typeface = FONTS[0];
                t.color = Color.WHITE;
                t.shadow = false;
                t.box = true;
                t.boxColor = Color.BLACK;
                t.boxAlpha = 200;
                t.fontPx = 46;
                float ph = photo.getHeight() * (StoryCanvas.W * 0.86f / photo.getWidth());
                t.cy = Math.min(StoryCanvas.H - 160f, StoryCanvas.H / 2f + ph / 2f + 80f);
                t.rebuild();
                canvas.texts.add(t);
                canvas.invalidate();
            }
        }
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView pill(String label, View.OnClickListener click) {
        TextView t = new TextView(this);
        t.setText(label);
        t.setTextColor(Color.WHITE);
        // Fixed size so the row fits even with large system text.
        t.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 15);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        t.setSingleLine(true);
        t.setPadding(dp(12), 0, dp(12), 0);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(18));
        bg.setColor(0x80000000);
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36));
        lp.setMargins(dp(4), 0, dp(4), 0);
        t.setLayoutParams(lp);
        t.setOnClickListener(click);
        return t;
    }

    // ----------------------------------------------------------------- photo

    private Bitmap load(Uri uri) {
        if (uri == null) return null;
        final int max = 2400;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ImageDecoder.Source src = ImageDecoder.createSource(getContentResolver(), uri);
                return ImageDecoder.decodeBitmap(src, (decoder, info, s) -> {
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                    float k = Math.min(1f, max / (float) Math.max(w, h));
                    if (k < 1f) decoder.setTargetSize(Math.round(w * k), Math.round(h * k));
                });
            }
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                BitmapFactory.decodeStream(in, null, o);
            }
            int sample = 1;
            while (Math.max(o.outWidth, o.outHeight) / sample > max) sample *= 2;
            BitmapFactory.Options o2 = new BitmapFactory.Options();
            o2.inSampleSize = sample;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                return BitmapFactory.decodeStream(in, null, o2);
            }
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    private static int average(Bitmap b) {
        Bitmap one = Bitmap.createScaledBitmap(b, 1, 1, true);
        int c = one.getPixel(0, 0);
        return c | 0xFF000000;
    }

    /** A few colours taken from the photo: overall, darker, lighter, and from its quarters. */
    private static int[] photoColours(Bitmap b, int avg) {
        Bitmap small = Bitmap.createScaledBitmap(b, 2, 2, true);
        return new int[]{avg, darker(avg), lighter(avg),
                small.getPixel(0, 0) | 0xFF000000, small.getPixel(1, 0) | 0xFF000000,
                small.getPixel(0, 1) | 0xFF000000, small.getPixel(1, 1) | 0xFF000000};
    }

    private static int lighter(int c) {
        return Color.rgb(Color.red(c) + (255 - Color.red(c)) / 2, Color.green(c) + (255 - Color.green(c)) / 2,
                Color.blue(c) + (255 - Color.blue(c)) / 2);
    }

    private static int darker(int c) {
        return Color.rgb((int) (Color.red(c) * 0.55f), (int) (Color.green(c) * 0.55f), (int) (Color.blue(c) * 0.55f));
    }

    static final int PICK_OVERLAY = 77;

    private void pickOverlayPhoto() {
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try {
            startActivityForResult(pick, PICK_OVERLAY);
        } catch (android.content.ActivityNotFoundException ignored) {
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_OVERLAY || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Bitmap b = load(data.getData());
        if (b == null) {
            Toast.makeText(this, R.string.story_load_failed_overlay, Toast.LENGTH_LONG).show();
            return;
        }
        StoryCanvas.PhotoItem item = new StoryCanvas.PhotoItem();
        item.bitmap = b;
        // Start at about 60% of the page width, centred.
        item.scale = StoryCanvas.W * 0.6f / b.getWidth();
        canvas.texts.add(item);
        select(null);
        canvas.invalidate();
    }

    /** Background colours: ones taken from your photo first, then a palette, then your own. */
    private void chooseBackground() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(8), dp(20), 0);
        AlertDialog[] dialog = new AlertDialog[1];

        int[] palette = {Color.BLACK, Color.WHITE, 0xFF8E8E93, 0xFF1C1C1E, 0xFFE0245E, 0xFFFF8A00,
                0xFFFFD60A, 0xFF34C759, 0xFF00C7BE, 0xFF0A84FF, 0xFF1F3A5F, 0xFFBF5AF2, 0xFFFF6FB5,
                0xFFF5E6CC, 0xFF6B4226, 0xFF2D6A4F};
        box.addView(label(getString(R.string.story_bg_from_photo)));
        box.addView(swatchRow(backgrounds, c -> { setBackground(c); dialog[0].dismiss(); }));
        box.addView(label(getString(R.string.story_bg_colours)));
        box.addView(swatchRow(java.util.Arrays.copyOfRange(palette, 0, 8), c -> { setBackground(c); dialog[0].dismiss(); }));
        box.addView(swatchRow(java.util.Arrays.copyOfRange(palette, 8, 16), c -> { setBackground(c); dialog[0].dismiss(); }));

        box.addView(label(getString(R.string.story_bg_custom)));
        float[] hsv = new float[3];
        Color.colorToHSV(canvas.background, hsv);
        View preview = new View(this);
        GradientDrawable pv = new GradientDrawable();
        pv.setCornerRadius(dp(8));
        pv.setColor(canvas.background);
        preview.setBackground(pv);
        box.addView(preview, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(36)));
        android.widget.SeekBar hue = slider(Math.round(hsv[0] / 360f * 100));
        android.widget.SeekBar sat = slider(Math.round(hsv[1] * 100));
        android.widget.SeekBar val = slider(Math.round(hsv[2] * 100));
        Runnable update = () -> {
            int c = Color.HSVToColor(new float[]{hue.getProgress() * 3.6f, sat.getProgress() / 100f, val.getProgress() / 100f});
            pv.setColor(c);
            setBackground(c);
        };
        for (android.widget.SeekBar sb : new android.widget.SeekBar[]{hue, sat, val}) {
            sb.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
                @Override public void onProgressChanged(android.widget.SeekBar b, int p, boolean u) { if (u) update.run(); }
                @Override public void onStartTrackingTouch(android.widget.SeekBar b) { }
                @Override public void onStopTrackingTouch(android.widget.SeekBar b) { }
            });
        }
        box.addView(label(getString(R.string.story_bg_hue)));
        box.addView(hue);
        box.addView(label(getString(R.string.story_bg_sat)));
        box.addView(sat);
        box.addView(label(getString(R.string.story_bg_bright)));
        box.addView(val);

        android.widget.ScrollView scroll = new android.widget.ScrollView(this);
        scroll.addView(box);
        dialog[0] = new AlertDialog.Builder(this)
                .setTitle(R.string.story_bg)
                .setView(scroll)
                .setPositiveButton(android.R.string.ok, null)
                .show();
    }

    private interface ColorPick { void pick(int c); }

    private TextView label(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setPadding(0, dp(10), 0, dp(4));
        return t;
    }

    private android.widget.SeekBar slider(int progress) {
        android.widget.SeekBar sb = new android.widget.SeekBar(this);
        sb.setMax(100);
        sb.setProgress(progress);
        return sb;
    }

    private LinearLayout swatchRow(int[] colors, ColorPick pick) {
        LinearLayout row = new LinearLayout(this);
        for (int c : colors) {
            View sw = new View(this);
            GradientDrawable d = new GradientDrawable();
            d.setShape(GradientDrawable.OVAL);
            d.setColor(c);
            d.setStroke(dp(2), 0xFF8E8E93);
            sw.setBackground(d);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(30), dp(30));
            lp.setMargins(dp(4), dp(4), dp(4), dp(4));
            sw.setOnClickListener(v -> pick.pick(c));
            row.addView(sw, lp);
        }
        return row;
    }

    private void setBackground(int c) {
        canvas.background = c;
        canvas.invalidate();
    }

    // ------------------------------------------------------------------ text

    private void editText(StoryCanvas.TextItem existing) {
        final int[] font = {existing != null ? indexOf(existing.typeface) : lastFont};
        final int[] color = {existing != null ? indexOfColor(existing.color) : lastColor};
        final boolean[] shadow = {existing != null ? existing.shadow : lastShadow};
        final boolean[] boxOn = {existing != null ? existing.box : lastBox};
        // -1 = automatic (contrasts with the text colour)
        final int[] boxColor = {existing != null ? existing.boxColorChoice : lastBoxColor};
        final int[] boxAlpha = {existing != null ? existing.boxAlpha : lastBoxAlpha};

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(8), dp(20), 0);

        EditText input = new EditText(this);
        input.setHint(R.string.story_text_hint);
        input.setMinLines(2);
        input.setTextSize(22);
        if (existing != null) input.setText(existing.text);
        input.setTypeface(FONTS[font[0]]);
        box.addView(input);

        LinearLayout fonts = new LinearLayout(this);
        TextView[] fontChips = new TextView[FONTS.length];
        for (int i = 0; i < FONTS.length; i++) {
            final int idx = i;
            TextView chip = new TextView(this);
            chip.setText(FONT_NAMES[i]);
            chip.setTypeface(FONTS[i]);
            chip.setTextSize(16);
            chip.setPadding(dp(12), dp(8), dp(12), dp(8));
            chip.setOnClickListener(v -> {
                font[0] = idx;
                input.setTypeface(FONTS[idx]);
                for (int j = 0; j < fontChips.length; j++) fontChips[j].setAlpha(j == idx ? 1f : 0.45f);
            });
            chip.setAlpha(i == font[0] ? 1f : 0.45f);
            fontChips[i] = chip;
            fonts.addView(chip);
        }
        HorizontalScrollView fontScroll = new HorizontalScrollView(this);
        fontScroll.addView(fonts);
        box.addView(fontScroll);

        LinearLayout colors = new LinearLayout(this);
        View[] swatches = new View[COLORS.length];
        for (int i = 0; i < COLORS.length; i++) {
            final int idx = i;
            View sw = new View(this);
            GradientDrawable d = new GradientDrawable();
            d.setShape(GradientDrawable.OVAL);
            d.setColor(COLORS[i]);
            d.setStroke(dp(2), 0xFF8E8E93);
            sw.setBackground(d);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(30), dp(30));
            lp.setMargins(dp(5), dp(10), dp(5), dp(10));
            sw.setLayoutParams(lp);
            sw.setOnClickListener(v -> {
                color[0] = idx;
                for (int j = 0; j < swatches.length; j++) {
                    swatches[j].setScaleX(j == idx ? 1.25f : 1f);
                    swatches[j].setScaleY(j == idx ? 1.25f : 1f);
                }
            });
            sw.setScaleX(i == color[0] ? 1.25f : 1f);
            sw.setScaleY(i == color[0] ? 1.25f : 1f);
            swatches[i] = sw;
            colors.addView(sw);
        }
        HorizontalScrollView colorScroll = new HorizontalScrollView(this);
        colorScroll.addView(colors);
        box.addView(colorScroll);

        android.widget.CheckBox shadowBox = new android.widget.CheckBox(this);
        shadowBox.setText(R.string.story_shadow);
        shadowBox.setChecked(shadow[0]);
        shadowBox.setOnCheckedChangeListener((b, on) -> shadow[0] = on);
        box.addView(shadowBox);

        android.widget.CheckBox backing = new android.widget.CheckBox(this);
        backing.setText(R.string.story_backing);
        backing.setChecked(boxOn[0]);
        box.addView(backing);

        LinearLayout boxOptions = new LinearLayout(this);
        boxOptions.setOrientation(LinearLayout.VERTICAL);
        boxOptions.setPadding(dp(8), 0, 0, 0);
        int[] boxColors = {-1, Color.BLACK, Color.WHITE, 0xFFE0245E, 0xFFFF8A00, 0xFFFFD60A,
                0xFF34C759, 0xFF0A84FF, 0xFFBF5AF2, 0xFFFF6FB5};
        LinearLayout boxRow = new LinearLayout(this);
        View[] boxSwatches = new View[boxColors.length];
        for (int i = 0; i < boxColors.length; i++) {
            final int c = boxColors[i];
            final int idx = i;
            TextView sw = new TextView(this);
            GradientDrawable d = new GradientDrawable();
            d.setShape(GradientDrawable.OVAL);
            d.setColor(c == -1 ? 0xFF3A3A3C : c);
            d.setStroke(dp(2), 0xFF8E8E93);
            sw.setBackground(d);
            if (c == -1) {
                sw.setText("A");
                sw.setTextColor(Color.WHITE);
                sw.setGravity(Gravity.CENTER);
                sw.setTextSize(12);
            }
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(30), dp(30));
            lp.setMargins(dp(4), dp(8), dp(4), dp(8));
            sw.setOnClickListener(v -> {
                boxColor[0] = c;
                for (int j = 0; j < boxSwatches.length; j++) {
                    boxSwatches[j].setScaleX(j == idx ? 1.25f : 1f);
                    boxSwatches[j].setScaleY(j == idx ? 1.25f : 1f);
                }
            });
            boolean on = c == boxColor[0];
            sw.setScaleX(on ? 1.25f : 1f);
            sw.setScaleY(on ? 1.25f : 1f);
            boxSwatches[i] = sw;
            boxRow.addView(sw, lp);
        }
        HorizontalScrollView boxScroll = new HorizontalScrollView(this);
        boxScroll.addView(boxRow);
        boxOptions.addView(boxScroll);
        TextView alphaLabel = new TextView(this);
        alphaLabel.setText(R.string.story_box_solid);
        boxOptions.addView(alphaLabel);
        android.widget.SeekBar alphaBar = new android.widget.SeekBar(this);
        alphaBar.setMax(100);
        alphaBar.setProgress(Math.round((boxAlpha[0] - 60) / 195f * 100));
        alphaBar.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(android.widget.SeekBar b, int p, boolean u) { boxAlpha[0] = 60 + Math.round(p * 1.95f); }
            @Override public void onStartTrackingTouch(android.widget.SeekBar b) { }
            @Override public void onStopTrackingTouch(android.widget.SeekBar b) { }
        });
        boxOptions.addView(alphaBar);
        boxOptions.setVisibility(boxOn[0] ? View.VISIBLE : View.GONE);
        backing.setOnCheckedChangeListener((b, on) -> {
            boxOn[0] = on;
            boxOptions.setVisibility(on ? View.VISIBLE : View.GONE);
        });
        box.addView(boxOptions);

        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle(existing == null ? R.string.story_add_text : R.string.story_edit_text)
                .setView(box)
                .setPositiveButton(android.R.string.ok, (d, w) -> {
                    String text = input.getText().toString().trim();
                    if (text.isEmpty()) {
                        if (existing != null) canvas.texts.remove(existing);
                        select(null);
                        canvas.invalidate();
                        return;
                    }
                    StoryCanvas.TextItem t = existing != null ? existing : new StoryCanvas.TextItem();
                    t.text = text;
                    t.typeface = FONTS[font[0]];
                    t.color = COLORS[color[0]];
                    t.shadow = shadow[0];
                    t.box = boxOn[0];
                    t.boxColorChoice = boxColor[0];
                    t.boxAlpha = boxAlpha[0];
                    // Automatic box colour: dark behind light text, light behind dark text.
                    t.boxColor = boxColor[0] != -1 ? boxColor[0]
                            : (Color.luminance(t.color) > 0.5f ? Color.BLACK : Color.WHITE);
                    t.rebuild();
                    if (existing == null) {
                        t.cy = StoryCanvas.H * 0.4f;
                        canvas.texts.add(t);
                    }
                    select(t);
                    lastFont = font[0];
                    lastColor = color[0];
                    lastShadow = shadow[0];
                    lastBox = boxOn[0];
                    lastBoxColor = boxColor[0];
                    lastBoxAlpha = boxAlpha[0];
                    canvas.invalidate();
                })
                .setNegativeButton(android.R.string.cancel, null);
        if (existing != null) {
            b.setNeutralButton(R.string.story_delete_text, (d, w) -> {
                canvas.texts.remove(existing);
                select(null);
                canvas.invalidate();
            });
        }
        b.show();
        input.requestFocus();
    }

    private void select(StoryCanvas.TextItem item) {
        selected = item;
        if (item == null) {
            sizeRow.setVisibility(View.GONE);
            return;
        }
        sizeBar.setProgress(Math.round((item.fontPx - MIN_PX) / (MAX_PX - MIN_PX) * 100f));
        sizeRow.setVisibility(View.VISIBLE);
    }

    private static int indexOf(Typeface t) {
        for (int i = 0; i < FONTS.length; i++) if (FONTS[i] == t) return i;
        return 0;
    }

    private static int indexOfColor(int c) {
        for (int i = 0; i < COLORS.length; i++) if (COLORS[i] == c) return i;
        return 0;
    }

    // ---------------------------------------------------------------- finish

    private void skip() {
        Intent out = new Intent().setData(source).putExtra(EXTRA_SKIPPED, true);
        setResult(source != null ? RESULT_OK : RESULT_CANCELED, out);
        finish();
    }

    /** Save the finished story to the phone's Pictures/DM Focus folder. */
    private void saveToPhone() {
        try {
            Bitmap out = canvas.export();
            android.content.ContentValues v = new android.content.ContentValues();
            v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, "story-" + System.currentTimeMillis() + ".jpg");
            v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/DM Focus");
            }
            Uri uri = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("no uri");
            try (java.io.OutputStream o = getContentResolver().openOutputStream(uri)) {
                if (o == null) throw new IOException("no stream");
                out.compress(Bitmap.CompressFormat.JPEG, 95, o);
            }
            Toast.makeText(this, R.string.story_saved, Toast.LENGTH_LONG).show();
        } catch (IOException | RuntimeException e) {
            Toast.makeText(this, R.string.story_save_failed, Toast.LENGTH_LONG).show();
        }
    }

    private void finishStory() {
        try {
            File dir = new File(getCacheDir(), "story");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("no cache dir");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
                f.delete();
            File f = new File(dir, "story-" + System.currentTimeMillis() + ".jpg");
            Bitmap out = canvas.export();
            try (FileOutputStream fo = new FileOutputStream(f)) {
                out.compress(Bitmap.CompressFormat.JPEG, 92, fo);
            }
            setResult(RESULT_OK, new Intent().setData(StoryFileProvider.uriFor(f)));
            finish();
        } catch (IOException e) {
            Toast.makeText(this, R.string.story_save_failed, Toast.LENGTH_LONG).show();
        }
    }
}
