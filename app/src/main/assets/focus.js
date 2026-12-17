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

  function feedAllowed() {
    try { return !!(window.DMFocus && window.DMFocus.feedAllowed()); } catch (e) { return false; }
  }

  function isFollowingFeed(p, search) {
    return (p === '/' || p === '') && /(^|[?&])variant=following(&|$)/.test(search || '');
  }

  function isBlocked(p, search) {
    if (isFollowingFeed(p, search) && feedAllowed()) return false;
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
  if (isBlocked(location.pathname, location.search)) {
    location.replace(HOME);
    return;
  }

  var lastPath = location.pathname;
  var lastSearch = location.search;
  var correcting = false;

  function check() {
    var p = location.pathname;
    var q = location.search;
    if (p === lastPath && q === lastSearch) return;
    var prev = lastPath;
    lastSearch = q;

    if (isBlocked(p, q)) {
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
    reportPath();
  }

  // ------------------------------------------------------------ DM categories
  // Category data lives in the app. The page reports the inbox rows it sees
  // (name + unread) and hides the rows the app says belong to a category,
  // unless they have a new message.

  var hidden = {};
  var lastRowsSig = '';

  function bridge(fn) {
    try { if (window.DMFocus) fn(window.DMFocus); } catch (e) {}
  }

  function reportPath() {
    var p = location.pathname;
    bridge(function (b) { b.path(p); });
    var m = /^\/direct\/t\/([^\/]+)/.exec(p);
    if (m) {
      var name = '';
      try {
        var last = JSON.parse(sessionStorage.getItem('dmfLastRow') || 'null');
        if (last && Date.now() - last.t < 15000) name = last.name;
      } catch (e) {}
      bridge(function (b) { b.chatOpened(m[1], name); });
    }
  }

  function lines(el) {
    return (el.innerText || '').split('\n').map(function (x) { return x.trim(); })
      .filter(function (x) { return x; });
  }

  // An inbox row: clickable, has an avatar, and 2-4 short lines of text
  // ("Name" / "Last message · 1d"). Containers of several rows have more lines.
  function isRow(el) {
    if (!el.querySelector || !el.querySelector('img')) return false;
    var l = lines(el);
    return l.length >= 2 && l.length <= 4 && (el.innerText || '').length < 300;
  }

  function findRows() {
    return findRowsIn(document);
  }

  function findRowsIn(root) {
    var cands = root.querySelectorAll(
      'a[href*="/direct/t/"], [role="button"], [role="listitem"], [role="link"]');
    var rows = [];
    for (var i = 0; i < cands.length; i++) if (isRow(cands[i])) rows.push(cands[i]);
    // Keep the outermost element of each row.
    return rows.filter(function (r) {
      for (var j = 0; j < rows.length; j++) if (rows[j] !== r && rows[j].contains(r)) return false;
      return true;
    });
  }

  function isUnread(row, l) {
    if (row.querySelector('[aria-label*="nread"]')) return true;
    // Instagram shows the message preview in bold while it's unread.
    var spans = row.querySelectorAll('span, div');
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      if (sp.children.length) continue;
      var t = (sp.textContent || '').trim();
      if (!t || t === l[0] || l[1].indexOf(t) !== 0) continue;
      if (parseInt(getComputedStyle(sp).fontWeight, 10) >= 600) return true;
    }
    return false;
  }

  // A chat row's preview ends in a time ("· 1d", "7m") or a sent/seen status.
  function isThreadRow(row) {
    var t = row.innerText || '';
    return /·\s*\d+\s*[smhdwy]\b|\b(Sent|Seen|Active)\b|\d+[smhdw]\s*$/.test(t);
  }

  // The notes tray: the block around "Your note", stopping before it would
  // swallow the search box, the Primary/General tabs or any chat row.
  function findNotesTray() {
    var leaves = document.querySelectorAll('span, div');
    var start = null;
    for (var i = 0; i < leaves.length; i++) {
      if (!leaves[i].children.length && (leaves[i].textContent || '').trim() === 'Your note') {
        start = leaves[i];
        break;
      }
    }
    if (!start) return null;
    var tray = start;
    while (tray.parentElement && tray.parentElement !== document.body) {
      var up = tray.parentElement;
      if (up.querySelector('input, textarea')) break;
      if (/\bPrimary\b|\bRequests\b/.test(up.innerText || '')) break;
      var rows = findRowsIn(up);
      var hasChat = false;
      for (var j = 0; j < rows.length; j++) if (isThreadRow(rows[j])) { hasChat = true; break; }
      if (hasChat) break;
      tray = up;
    }
    return tray;
  }

  function hideNotes() {
    try { return !!(window.DMFocus && window.DMFocus.hideNotes()); } catch (e) { return false; }
  }

  function sweepNotes() {
    var hide = hideNotes();
    var tray = hide ? findNotesTray() : null;
    if (tray && hide && tray.style.display !== 'none') {
      tray.setAttribute('data-dmfocus-notes', '1');
      tray.style.display = 'none';
    }
    if (!hide) {
      var prev = document.querySelectorAll('[data-dmfocus-notes]');
      for (var i = 0; i < prev.length; i++) {
        prev[i].removeAttribute('data-dmfocus-notes');
        prev[i].style.display = '';
      }
    }
  }

  function sweepInbox() {
    if (location.pathname.indexOf('/direct/inbox') !== 0) return;
    if (!document.querySelector('[data-dmfocus-notes]') || !hideNotes()) sweepNotes();
    var rows = findRows();
    var report = [];
    rows.forEach(function (row) {
      var l = lines(row);
      var name = l[0];
      var unread = isUnread(row, l);
      report.push({ name: name, unread: unread });
      var hide = !!hidden[name] && !unread;
      if (hide && row.style.display !== 'none') {
        row.setAttribute('data-dmfocus-hidden', '1');
        row.style.display = 'none';
      } else if (!hide && row.getAttribute('data-dmfocus-hidden')) {
        row.removeAttribute('data-dmfocus-hidden');
        row.style.display = '';
      }
    });
    var sig = JSON.stringify(report);
    if (sig !== lastRowsSig) {
      lastRowsSig = sig;
      bridge(function (b) { b.inboxRows(sig); });
    }
  }

  window.__dmFocusSetHidden = function (names) {
    hidden = {};
    (names || []).forEach(function (n) { hidden[n] = true; });
    // Show everything again; the next sweep re-hides what it should.
    var prev = document.querySelectorAll('[data-dmfocus-hidden]');
    for (var i = 0; i < prev.length; i++) {
      prev[i].removeAttribute('data-dmfocus-hidden');
      prev[i].style.display = '';
    }
    sweepInbox();
  };

  // Remember which inbox row was tapped, so the chat that opens gets its name.
  document.addEventListener('click', function (e) {
    if (location.pathname.indexOf('/direct/inbox') !== 0) return;
    var el = e.target;
    while (el && el !== document.body) {
      if (isRow(el)) {
        var outer = el;
        while (outer.parentElement && isRow(outer.parentElement)) outer = outer.parentElement;
        try {
          sessionStorage.setItem('dmfLastRow',
            JSON.stringify({ name: lines(outer)[0], t: Date.now() }));
        } catch (err) {}
        return;
      }
      el = el.parentElement;
    }
  }, true);

  // ------------------------------------------------------- following feed
  // Only runs on the following feed (allowed days only). Removes anything
  // that isn't a plain post from an account you follow.

  var NOT_FOLLOWED = /^(Suggested for you|Suggested posts?|Suggested reels?|Sponsored|Paid partnership|Ad|Because you (follow|liked|watched)|Based on your activity|Recommended for you)$/i;
  var NETWORKED = /\b(liked this|commented on this|liked by people you follow|followed by .+ and \d+ others? you follow)\b/i;
  var REPOST = /\breposted\b/i;

  function postsIn(root) {
    return root.querySelectorAll('article');
  }

  function hideEl(el) {
    if (el.getAttribute('data-dmfocus-feed') === 'hidden') return;
    el.setAttribute('data-dmfocus-feed', 'hidden');
    el.style.display = 'none';
  }

  function shouldHidePost(article, allowReposts) {
    // Post header (avatar, name, labels) is the first ~6 lines of text.
    var head = lines(article).slice(0, 6);
    for (var i = 0; i < head.length; i++) {
      if (NOT_FOLLOWED.test(head[i])) return true;
      if (NETWORKED.test(head[i])) return true;
      if (!allowReposts && REPOST.test(head[i])) return true;
    }
    // A "Follow" button on a post means you don't follow that account.
    var buttons = article.querySelectorAll('button, [role="button"]');
    for (var j = 0; j < buttons.length; j++) {
      if ((buttons[j].textContent || '').trim() === 'Follow') return true;
    }
    return false;
  }

  function cleanFeed() {
    if (!isFollowingFeed(location.pathname, location.search)) return;
    if (!feedAllowed()) {
      // The allowed time ran out while you were scrolling.
      location.replace(HOME);
      return;
    }
    var allowReposts = false;
    try { allowReposts = !!window.DMFocus.allowReposts(); } catch (e) {}

    var posts = postsIn(document);
    for (var i = 0; i < posts.length; i++) {
      if (posts[i].getAttribute('data-dmfocus-feed')) continue;
      if (shouldHidePost(posts[i], allowReposts)) hideEl(posts[i]);
      else posts[i].setAttribute('data-dmfocus-feed', 'ok');
    }

    // Suggestion carousels ("Suggested for you", "Suggested posts") that
    // aren't articles: hide the block around the heading.
    var labels = document.querySelectorAll('span, h2, h3, div');
    for (var k = 0; k < labels.length; k++) {
      var el = labels[k];
      if (el.children.length) continue;
      var t = (el.textContent || '').trim();
      if (!/^Suggested (for you|posts|reels)$/i.test(t)) continue;
      var block = el;
      // Walk up to the block that sits directly in the feed column.
      while (block.parentElement && block.parentElement.querySelectorAll('article').length === 0
             && block.parentElement !== document.body) {
        block = block.parentElement;
      }
      if (block !== document.body) hideEl(block);
    }
  }

  setInterval(cleanFeed, 700);
  setInterval(sweepInbox, 800);
  setTimeout(reportPath, 0);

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
    'html.dmfocus-reel, html.dmfocus-reel body { overscroll-behavior: none !important; }' +
    // The inbox's back arrow only leads to the (blocked) home feed.
    'html.dmfocus-inbox :is(a, button, [role="button"]):has(svg[aria-label="Back"]),' +
    'html.dmfocus-inbox svg[aria-label="Back"] { visibility: hidden !important; pointer-events: none !important; }';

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
    document.documentElement.classList.toggle('dmfocus-inbox', location.pathname.indexOf('/direct/inbox') === 0);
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
