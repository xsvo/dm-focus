# DM Focus

An Android app that opens Instagram straight to your DMs, with the feeds switched off.

**Works:** DM inbox and chats (sending photos too), profiles, stories, a single post or reel someone sends you, search for people (`/explore/search/`).

**Switched off:** home feed (`/`), Reels feed (`/reels/`), Explore grid, hashtag and location feeds. Trying to open one sends you back to the inbox with a short notice. If you open a reel and swipe to the next one, the app puts you back on the reel you opened. "Open in app" buttons are ignored, so the official Instagram app never launches from here.

It is a WebView around instagram.com's mobile site. There is no Instagram API for DMs, so this is the only practical approach. You log in once inside the app and it stays logged in.

## DM categories
Tabs above the inbox: **All** plus categories you create with **+** (long-press a tab to rename, reorder or delete it). In All, press and hold a chat to move it into a category (or open the chat and tap the folder button in the bottom bar). Sorted chats disappear from All and live in their tab, but while one has a new message it shows in All too (and its tab shows a dot with a count). Everything is stored on the phone only; nothing changes in Instagram. Chats are matched to inbox rows by their display name, so if someone renames a group chat, move it again.

## Following-only feed (optional)
Off by default. Tap **⚙ Settings** at the end of the inbox tabs to turn it on, pick the days (and optionally a time window), and choose whether reposts are shown. On an allowed day a feed button appears in the bottom bar and opens Instagram's Following feed. Suggested posts, ads, sponsored and paid-partnership posts, posts from accounts you don't follow, and posts shown because someone liked or commented on them are removed. Reposts are hidden unless you allow them. Reels and Explore stay blocked every day, and the feed closes itself when the allowed time ends.

## Build the APK

### Option A: GitHub Actions (no tools needed)
1. Put this folder in a (private) GitHub repository and push.
2. Open the repo's **Actions** tab, then the latest **Build APK** run.
3. When it finishes, open the repo's **Releases** page (`/releases/latest`) and download `DMFocus.apk`, ideally straight from your phone.

### Option B: Android Studio
1. Open this folder in Android Studio (Ladybug or newer) and let it sync.
2. **Build > Build App Bundle(s) / APK(s) > Build APK(s)**, or run `./gradlew assembleRelease`.
3. The APK is in `app/build/outputs/apk/release/`.

### Install on the phone
Open the APK on the phone and allow "Install unknown apps" for your file manager or browser when asked. To hide temptation, you can uninstall or disable the official Instagram app afterwards.

## Where the rules live
- `app/src/main/java/app/dmfocus/MainActivity.java`: start page, blocked URLs for full page loads, external links, file uploads.
- `app/src/main/assets/focus.js`: injected into every Instagram page. Catches in-app navigation to feeds, stops reel-to-reel swiping, and hides feed links.

## Caveats
- Instagram's terms don't allow modified clients. This app doesn't automate anything or touch your data (it only hides parts of the website and stops some navigation) but use is at your own risk.
- Instagram changes its website often. If a feed link reappears or swiping between reels starts working again, the rules in `focus.js` need an update.
