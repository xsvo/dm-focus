# DM Focus

An Android app that opens Instagram straight to your DMs, with the feeds switched off.

> **Download:** use the release marked **Latest**, currently **Stable Release 1** (app version 6.4), the most functional version so far. Everything works except **sending videos in DMs**, which Instagram's mobile website doesn't support yet. Releases titled "test build" are newer experiments that aren't confirmed working.

**Works:** DM inbox and chats (sending photos too), profiles, stories, a single post or reel someone sends you, search for people (`/explore/search/`).

**Switched off:** home feed (`/`), Reels feed (`/reels/`), Explore grid, hashtag and location feeds. Trying to open one sends you back to the inbox with a short notice. If you open a reel and swipe to the next one, the app puts you back on the reel you opened. "Open in app" buttons are ignored, so the official Instagram app never launches from here.

It is a WebView around instagram.com's mobile site. There is no Instagram API for DMs, so this is the only practical approach. You log in once inside the app and it stays logged in.

## DM categories
Categories show as folder rows inside your chat list: chats with new messages first, then your folders, then the rest. Hold a chat and pick **New category** to make one; long-press a folder to rename, reorder or delete it. In the list, press and hold a chat (or open it and tap the folder button) to move it into a category. Sorted chats stay in their folder; while one has a new message it also shows above the folders until you open it. Everything is stored on the phone only. Chats are matched by their permanent chat id, so renames don't break folders.

## Story editor
Instagram's website has a very basic story editor, so DM Focus has its own. Tap **Your story** on the post screen and pick a photo: drag to move, pinch to resize, twist to rotate, tap **Background** to pick the fill colour (from your photo, a palette, or your own), **+ Photo** to add another photo on top, and **Aa** to add text (10 fonts, 10 colours, plain/shadow/box styles). Tap text to edit it, drag it to the bin to delete it. **Share to story** hands the finished 1080x1920 image to Instagram; Videos go straight to Instagram.

## Following-only feed (optional)
Off by default. Tap the **⚙ gear** at the top left of the inbox to turn it on, pick the days (and optionally a time window), and choose whether reposts are shown. On an allowed day a feed button appears in the bottom bar and opens Instagram's Following feed. Suggested posts, ads, sponsored and paid-partnership posts, posts from accounts you don't follow, and posts shown because someone liked or commented on them are removed. Reposts are hidden unless you allow them. Reels and Explore stay blocked every day, and the feed closes itself when the allowed time ends.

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
