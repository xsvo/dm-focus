/*
 * DM Focus: runs inside every instagram.com page.
 *
 * Instagram's site is a single-page app, so moving between pages usually
 * happens through history.pushState instead of a real page load. The native
 * side catches real loads; this script catches the in-app moves.
 *
 *  - Home feed (/), Reels feed (/reels/), Explore (/explore/...) -> DM inbox
 *  - Viewing one reel is fine, but moving from one reel straight to another
 *    (swiping) is undone, so a reel sent in a DM can't turn into a feed.
 *  - Nav links to those feeds are hidden.
 */
(function () {
  if (window.__dmFocusLoaded) return;
  window.__dmFocusLoaded = true;

  var HOME = '/direct/inbox/';

  function isBlocked(p) {
    return p === '/' || p === '' ||
      /^\/reels\/?$/.test(p) ||
      (/^\/explore(\/|$)/.test(p) && !/^\/explore\/search/.test(p)) ||
      /^\/[^\/]+\/feed\/?$/.test(p);
  }

  function reelId(p) {
    var m = /^\/(?:[^\/]+\/)?(?:reel|reels)\/([^\/?#]+)/.exec(p);
    return m ? m[1] : null;
  }

  function notify() {
    try { if (window.DMFocus) window.DMFocus.blocked(); } catch (e) {}
  }

  // Block before the page renders when a blocked URL is loaded directly.
  if (isBlocked(location.pathname)) {
    location.replace(HOME);
    return;
  }

  var lastPath = location.pathname;
  var correcting = false;

  function check() {
    var p = location.pathname;
    if (p === lastPath) return;
    var prev = lastPath;

    if (isBlocked(p)) {
      notify();
      lastPath = HOME;
      location.replace(HOME);
      return;
    }

    var a = reelId(prev), b = reelId(p);
    if (a && b && a !== b && !correcting) {
      // Swiped from one reel to the next: go back to the one you opened.
      notify();
      correcting = true;
      history.back();
      setTimeout(function () {
        correcting = false;
        lastPath = location.pathname;
        if (reelId(location.pathname) && reelId(location.pathname) !== a) {
          // Instagram replaced the history entry instead of pushing one.
          location.replace('/reel/' + a + '/');
        }
      }, 400);
      return;
    }

    lastPath = p;
  }

  ['pushState', 'replaceState'].forEach(function (name) {
    var orig = history[name];
    history[name] = function () {
      var r = orig.apply(this, arguments);
      setTimeout(check, 0);
      return r;
    };
  });
  window.addEventListener('popstate', function () { setTimeout(check, 0); });
  setInterval(check, 500);

  // Hide links into the feeds. Matching on link targets rather than class
  // names keeps this working when Instagram reshuffles its CSS.
  var css =
    'a[href="/"], a[href="https://www.instagram.com/"],' +
    'a[href="/reels/"], a[href^="/reels/?"],' +
    'a[href="/explore/"], a[href^="/explore/?"] ,' +
    'a[href^="/explore/tags/"], a[href^="/explore/locations/"]' +
    '{ display: none !important; }' +
    // Keep a single reel from scrolling into the next one.
    'html.dmfocus-reel, html.dmfocus-reel body { overscroll-behavior: none !important; }';

  function addStyle() {
    if (document.getElementById('dmfocus-style')) return;
    var root = document.head || document.documentElement;
    if (!root) return;
    var el = document.createElement('style');
    el.id = 'dmfocus-style';
    el.textContent = css;
    root.appendChild(el);
  }

  function markReel() {
    if (!document.documentElement) return;
    document.documentElement.classList.toggle('dmfocus-reel', !!reelId(location.pathname));
  }

  // Used by the app's "New post" button: taps Instagram's own create button.
  window.__dmFocusCreate = function () {
    var labels = ['New post', 'Create', 'New story', 'Add to story'];
    for (var i = 0; i < labels.length; i++) {
      var el = document.querySelector('[aria-label="' + labels[i] + '"]');
      if (!el) continue;
      var target = el.closest('a, button, [role="button"], [role="link"]') || el;
      target.click();
      return true;
    }
    return false;
  };

  addStyle();
  document.addEventListener('DOMContentLoaded', addStyle);
  setInterval(function () { addStyle(); markReel(); }, 1000);
})();
