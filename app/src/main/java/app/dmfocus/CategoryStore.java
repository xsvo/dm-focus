package app.dmfocus;

import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

/**
 * Your DM categories, kept on the phone only.
 * Chats are keyed by their thread id (the number in /direct/t/ID/) and remember
 * the display name shown in the inbox, which is how rows are matched there.
 */
class CategoryStore {

    static class Chat {
        final String id;
        String name;
        String category;

        Chat(String id, String name, String category) {
            this.id = id;
            this.name = name;
            this.category = category;
        }
    }

    private static final String KEY = "categories_v1";
    private final SharedPreferences prefs;
    final List<String> categories = new ArrayList<>();
    final List<Chat> chats = new ArrayList<>();
    /** Names Instagram's inbox currently shows as unread. Not saved. */
    final Set<String> unreadNames = new HashSet<>();

    CategoryStore(SharedPreferences prefs) {
        this.prefs = prefs;
        load();
    }

    private void load() {
        String raw = prefs.getString(KEY, null);
        if (raw == null) return;
        try {
            JSONObject o = new JSONObject(raw);
            JSONArray cats = o.optJSONArray("categories");
            if (cats != null) for (int i = 0; i < cats.length(); i++) categories.add(cats.getString(i));
            JSONObject cs = o.optJSONObject("chats");
            if (cs != null) {
                Iterator<String> it = cs.keys();
                while (it.hasNext()) {
                    String id = it.next();
                    JSONObject c = cs.getJSONObject(id);
                    chats.add(new Chat(id, c.optString("name", ""),
                            c.has("category") ? c.optString("category") : null));
                }
            }
        } catch (JSONException ignored) {
            // corrupt data: start fresh rather than crash
        }
    }

    void save() {
        try {
            JSONObject o = new JSONObject();
            o.put("categories", new JSONArray(categories));
            JSONObject cs = new JSONObject();
            for (Chat c : chats) {
                JSONObject j = new JSONObject();
                j.put("name", c.name);
                if (c.category != null) j.put("category", c.category);
                cs.put(c.id, j);
            }
            o.put("chats", cs);
            prefs.edit().putString(KEY, o.toString()).apply();
        } catch (JSONException ignored) {
        }
    }

    Chat chat(String id) {
        for (Chat c : chats) if (c.id.equals(id)) return c;
        return null;
    }

    /** Remember (or refresh) the name of a chat you opened. */
    void seen(String id, String name) {
        // A chat sorted from the inbox by name gets its real id the first time it's opened.
        if (name != null && !name.isEmpty() && chat(id) == null) {
            Chat byName = chat("name:" + name);
            if (byName != null) {
                chats.remove(byName);
                chats.add(new Chat(id, name, byName.category));
                save();
                return;
            }
        }
        Chat c = chat(id);
        if (c == null) {
            if (name == null || name.isEmpty()) return;
            chats.add(new Chat(id, name, null));
        } else if (name != null && !name.isEmpty()) {
            c.name = name;
        } else {
            return;
        }
        save();
    }

    /** Give a chat sorted by name its real id; does nothing for chats we don't hold. */
    boolean adoptId(String id, String name) {
        if (id == null || name == null || name.isEmpty() || chat(id) != null) return false;
        Chat byName = chat("name:" + name);
        if (byName == null) return false;
        chats.remove(byName);
        chats.add(new Chat(id, name, byName.category));
        save();
        return true;
    }

    void assign(String id, String name, String category) {
        Chat c = chat(id);
        if (c == null) {
            c = new Chat(id, name, category);
            chats.add(c);
        }
        if (name != null && !name.isEmpty()) c.name = name;
        c.category = category;
        save();
    }

    List<Chat> inCategory(String category) {
        List<Chat> out = new ArrayList<>();
        for (Chat c : chats) if (category.equals(c.category)) out.add(c);
        // Chats with a new message first, then A-Z.
        Collections.sort(out, (a, b) -> {
            boolean ua = unreadNames.contains(a.name), ub = unreadNames.contains(b.name);
            if (ua != ub) return ua ? -1 : 1;
            return a.name.compareToIgnoreCase(b.name);
        });
        return out;
    }

    int unreadCount(String category) {
        int n = 0;
        for (Chat c : chats) if (category.equals(c.category) && unreadNames.contains(c.name)) n++;
        return n;
    }

    /** Inbox names to hide from "All": every chat sorted into a category. */
    JSONArray hiddenNames() {
        JSONArray a = new JSONArray();
        for (Chat c : chats) if (c.category != null && !c.name.isEmpty()) a.put(c.name);
        return a;
    }

    boolean addCategory(String name) {
        if (name.isEmpty() || categories.contains(name)) return false;
        categories.add(name);
        save();
        return true;
    }

    void renameCategory(String from, String to) {
        int i = categories.indexOf(from);
        if (i < 0 || to.isEmpty() || categories.contains(to)) return;
        categories.set(i, to);
        for (Chat c : chats) if (from.equals(c.category)) c.category = to;
        save();
    }

    void deleteCategory(String name) {
        categories.remove(name);
        for (Chat c : chats) if (name.equals(c.category)) c.category = null;
        save();
    }

    void moveCategory(String name, int delta) {
        int i = categories.indexOf(name);
        int j = i + delta;
        if (i < 0 || j < 0 || j >= categories.size()) return;
        Collections.swap(categories, i, j);
        save();
    }
}
