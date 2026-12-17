package app.dmfocus;

import android.content.SharedPreferences;

import java.util.Calendar;

/**
 * The optional following-only feed: off by default, and when on it is only
 * reachable on the days (and optional time window) you pick.
 */
class FeedSettings {
    private final SharedPreferences prefs;

    boolean enabled;
    /** Index 0 = Monday ... 6 = Sunday. */
    final boolean[] days = new boolean[7];
    boolean useWindow;
    int startMinutes = 18 * 60;  // 18:00
    int endMinutes = 21 * 60;    // 21:00
    boolean allowReposts;

    FeedSettings(SharedPreferences prefs) {
        this.prefs = prefs;
        enabled = prefs.getBoolean("feed_enabled", false);
        String d = prefs.getString("feed_days", "0000011"); // weekends by default
        for (int i = 0; i < 7 && i < d.length(); i++) days[i] = d.charAt(i) == '1';
        useWindow = prefs.getBoolean("feed_window", false);
        startMinutes = prefs.getInt("feed_start", startMinutes);
        endMinutes = prefs.getInt("feed_end", endMinutes);
        allowReposts = prefs.getBoolean("feed_reposts", false);
    }

    void save() {
        StringBuilder d = new StringBuilder();
        for (boolean b : days) d.append(b ? '1' : '0');
        prefs.edit()
                .putBoolean("feed_enabled", enabled)
                .putString("feed_days", d.toString())
                .putBoolean("feed_window", useWindow)
                .putInt("feed_start", startMinutes)
                .putInt("feed_end", endMinutes)
                .putBoolean("feed_reposts", allowReposts)
                .apply();
    }

    boolean allowedNow() {
        if (!enabled) return false;
        Calendar now = Calendar.getInstance();
        // Calendar: SUNDAY=1 ... SATURDAY=7  ->  Monday=0 ... Sunday=6
        int today = (now.get(Calendar.DAY_OF_WEEK) + 5) % 7;
        int minutes = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        if (!useWindow) return days[today];
        if (startMinutes <= endMinutes) {
            return days[today] && minutes >= startMinutes && minutes < endMinutes;
        }
        // Window past midnight, e.g. 22:00-01:00: the late part belongs to the day it started.
        int yesterday = (today + 6) % 7;
        return (days[today] && minutes >= startMinutes) || (days[yesterday] && minutes < endMinutes);
    }

    static String time(int minutes) {
        return String.format(java.util.Locale.ROOT, "%02d:%02d", minutes / 60, minutes % 60);
    }
}
