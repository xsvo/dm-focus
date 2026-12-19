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

  // ------------------------------------------------------------ create mode
  // Posting lives on Instagram's home page, so the app opens "/" in a mode
  // where everything is invisible except the New post and Your story buttons.
  var CREATE_KEY = 'dmfCreateUntil';

  function inCreateMode() {
    try { return Date.now() < +(sessionStorage.getItem(CREATE_KEY) || 0); } catch (e) { return false; }
  }

  function endCreateMode() {
    try { sessionStorage.removeItem(CREATE_KEY); } catch (e) {}
    document.documentElement && document.documentElement.classList.remove('dmfocus-create');
  }

  if (/(^|[?&])dmfocus_create=1/.test(location.search)) {
    try { sessionStorage.setItem(CREATE_KEY, String(Date.now() + 10 * 60 * 1000)); } catch (e) {}
  }

  function isBlocked(p, search) {
    if (isFollowingFeed(p, search) && feedAllowed()) return false;
    if ((p === '/' || p === '') && inCreateMode()) return false;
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

  // On the home page ("/"), everything is invisible unless it's the allowed
  // following feed. Set synchronously on every URL change so the feed never
  // gets a single frame on screen.
  function guardHome() {
    var root = document.documentElement;
    if (!root) return;
    var home = location.pathname === '/' || location.pathname === '';
    root.classList.toggle('dmfocus-create',
      home && !(isFollowingFeed(location.pathname, location.search) && feedAllowed()));
  }
  guardHome();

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

    if ((p === '/' || p === '') && prev !== '/' && prev !== '' && inCreateMode()) {
      // Finished or backed out of a post/story: straight back to the DMs.
      endCreateMode();
      lastPath = HOME;
      location.replace(HOME);
      return;
    }
    if (p.indexOf('/direct/') === 0 && inCreateMode()) endCreateMode();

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

  function hasThreadRow(root) {
    var rows = findRowsIn(root);
    for (var i = 0; i < rows.length; i++) if (isThreadRow(rows[i])) return true;
    return false;
  }

  function sweepNotes() {
    // If a hidden block turns out to hold chats (they loaded after we hid
    // it), show it again and look for the tray afresh.
    var wrong = document.querySelectorAll('[data-dmfocus-notes]');
    for (var w = 0; w < wrong.length; w++) {
      if (hasThreadRow(wrong[w])) {
        wrong[w].removeAttribute('data-dmfocus-notes');
        wrong[w].style.display = '';
      }
    }
    var hide = hideNotes();
    // Wait until the chat list has loaded, so the tray's edge is known.
    var tray = hide && hasThreadRow(document) ? findNotesTray() : null;
    if (tray && hasThreadRow(tray)) tray = null;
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

  // The element for a row that sits directly in the chat list, so hiding it
  // collapses the space and our folder rows can sit between chats.
  function listParts(threadRows) {
    if (!threadRows.length) return null;
    var container;
    if (threadRows.length === 1) {
      container = threadRows[0].parentElement;
    } else {
      container = threadRows[0].parentElement;
      while (container && !container.contains(threadRows[1])) container = container.parentElement;
    }
    if (!container) return null;
    function wrapper(row) {
      var el = row;
      while (el.parentElement && el.parentElement !== container) el = el.parentElement;
      return el.parentElement === container ? el : row;
    }
    return { container: container, wrapper: wrapper };
  }

  function setHidden(el, hide) {
    if (hide) {
      if (!el.getAttribute('data-dmfocus-hidden')) {
        el.setAttribute('data-dmfocus-hidden', '1');
        el.style.setProperty('display', 'none', 'important');
      }
    } else if (el.getAttribute('data-dmfocus-hidden')) {
      el.removeAttribute('data-dmfocus-hidden');
      el.style.removeProperty('display');
    }
  }

  // ------------------------------------------------------------ folder rows
  var folders = [];          // [{name, count, unread}] from the app
  var foldersSig = '';

  window.__dmFocusSetCategories = function (list) {
    folders = list || [];
    foldersSig = '';
    scheduleSweep();
  };

  function folderIcon() {
    return '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#F2F5F8" stroke-width="1.8" stroke-linejoin="round">' +
      '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  }

  function buildFolderBlock() {
    var block = document.getElementById('dmfocus-folders');
    if (!block) {
      block = document.createElement('div');
      block.id = 'dmfocus-folders';
      block.style.cssText = 'display:block;width:100%;';
    }
    var sig = JSON.stringify(folders);
    if (sig === foldersSig && block.childNodes.length) return block;
    foldersSig = sig;
    block.innerHTML = '';
    function row(html, onTap, onHold) {
      var r = document.createElement('div');
      r.setAttribute('role', 'button');
      r.className = 'dmfocus-folder';
      r.style.cssText = 'display:flex;align-items:center;gap:16px;padding:12px 16px;cursor:pointer;' +
        'color:#F2F5F8;font:16px -apple-system,Roboto,sans-serif;-webkit-user-select:none;user-select:none;';
      r.innerHTML = html;
      r.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); onTap(); }, true);
      if (onHold) {
        var t = null;
        r.addEventListener('touchstart', function () { t = setTimeout(function () { t = null; onHold(); }, 550); }, { passive: true });
        ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) {
          r.addEventListener(ev, function () { clearTimeout(t); }, { passive: true });
        });
        r.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      }
      block.appendChild(r);
    }
    var circle = 'width:56px;height:56px;border-radius:50%;background:#262C33;display:flex;align-items:center;justify-content:center;flex:none;';
    folders.forEach(function (f) {
      var sub = f.count + (f.count === 1 ? ' chat' : ' chats') +
        (f.unread ? ' \u00B7 <b style="color:#F2F5F8">' + f.unread + ' new</b>' : '');
      var safe = document.createElement('span');
      safe.textContent = f.name;
      row('<div style="' + circle + '">' + folderIcon() + '</div>' +
          '<div style="flex:1;min-width:0"><div style="font-weight:' + (f.unread ? 700 : 400) + '">' + safe.innerHTML + '</div>' +
          '<div style="color:#A8B3BD;font-size:14px;margin-top:2px">' + sub + '</div></div>' +
          (f.unread ? '<div style="width:10px;height:10px;border-radius:50%;background:#3797F0"></div>' : ''),
        function () { bridge(function (b) { b.openCategory(f.name); }); },
        function () { bridge(function (b) { b.manageCategory(f.name); }); });
    });
    row('<div style="' + circle + 'font-size:26px;color:#A8B3BD">+</div>' +
        '<div style="color:#A8B3BD">New category</div>',
      function () { bridge(function (b) { b.newCategory(); }); }, null);
    return block;
  }

  function placeFolders(parts, rowsInfo) {
    var block = buildFolderBlock();
    if (!parts) return;
    // Under unread chats, above read ones.
    var firstRead = null;
    for (var i = 0; i < rowsInfo.length; i++) {
      if (!rowsInfo[i].unread && !rowsInfo[i].hidden) { firstRead = parts.wrapper(rowsInfo[i].row); break; }
    }
    var anchorPos = firstRead ? getComputedStyle(firstRead).position : 'static';
    if (anchorPos === 'absolute' || anchorPos === 'fixed') {
      // The list positions rows itself; put the folders just above it instead.
      if (block.nextSibling !== parts.container) parts.container.parentElement.insertBefore(block, parts.container);
      return;
    }
    if (firstRead) {
      if (block.parentElement !== parts.container || block.nextSibling !== firstRead) {
        parts.container.insertBefore(block, firstRead);
      }
    } else if (block.parentElement !== parts.container || block.nextSibling) {
      parts.container.appendChild(block);
    }
  }

  function sweepInbox() {
    if (location.pathname.indexOf('/direct/inbox') !== 0) {
      var old = document.getElementById('dmfocus-folders');
      if (old) old.remove();
      return;
    }
    sweepNotes();
    var rows = findRows().filter(function (r) { return !r.closest('#dmfocus-folders'); });
    var threadRows = rows.filter(isThreadRow);
    var parts = listParts(threadRows);
    var report = [], info = [];
    threadRows.forEach(function (row) {
      var l = lines(row);
      var name = l[0];
      var unread = isUnread(row, l);
      report.push({ name: name, unread: unread });
      var hide = !!hidden[name] && !unread;
      info.push({ row: row, unread: unread, hidden: hide });
      var target = parts ? parts.wrapper(row) : row;
      setHidden(target, hide);
      if (target !== row) setHidden(row, false);
    });
    placeFolders(parts, info);
    var sig = JSON.stringify(report);
    if (sig !== lastRowsSig) {
      lastRowsSig = sig;
      bridge(function (b) { b.inboxRows(sig); });
    }
  }

  // Re-check as soon as Instagram changes the list (it reuses row elements
  // while you scroll), so sorted chats never flash into view.
  var sweepQueued = false;
  function scheduleSweep() {
    if (sweepQueued) return;
    sweepQueued = true;
    requestAnimationFrame(function () {
      sweepQueued = false;
      try { sweepInbox(); } catch (e) {}
    });
  }
  function startObserver() {
    if (!document.body) { setTimeout(startObserver, 50); return; }
    new MutationObserver(function (muts) {
      guardHome();
      if (location.pathname.indexOf('/direct/inbox') !== 0) return;
      for (var i = 0; i < muts.length; i++) {
        var t = muts[i].target;
        if (t.nodeType === 3) t = t.parentElement;
        if (t && t.closest && t.closest('#dmfocus-folders')) continue;
        scheduleSweep();
        return;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  startObserver();

  window.__dmFocusSetHidden = function (names) {
    hidden = {};
    (names || []).forEach(function (n) { hidden[n] = true; });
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
  // Long-press a chat in the inbox to choose its category.
  function rowAt(target) {
    var el = target;
    while (el && el !== document.body) {
      if (isRow(el)) {
        while (el.parentElement && isRow(el.parentElement)) el = el.parentElement;
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function rowThreadId(row) {
    var a = row.matches('a[href*="/direct/t/"]') ? row : row.querySelector('a[href*="/direct/t/"]');
    var m = a && /\/direct\/t\/([^\/?#]+)/.exec(a.getAttribute('href'));
    return m ? m[1] : '';
  }

  var pressTimer = null, pressStart = null, swallowClick = false;
  document.addEventListener('touchstart', function (e) {
    if (location.pathname.indexOf('/direct/inbox') !== 0 || e.touches.length !== 1) return;
    var row = rowAt(e.target);
    if (!row || !isThreadRow(row)) {
      // Some rows (e.g. with the green "online" dot) don't contain the touched
      // element in the usual way, so find the chat row under the finger instead.
      row = null;
      var x = e.touches[0].clientX, y = e.touches[0].clientY;
      var rows = findRows();
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i].getBoundingClientRect();
        if (isThreadRow(rows[i]) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) { row = rows[i]; break; }
      }
      if (!row) return;
    }
    pressStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(function () {
      pressTimer = null;
      swallowClick = true;
      setTimeout(function () { swallowClick = false; }, 1200);
      var name = lines(row)[0];
      bridge(function (b) { b.rowLongPress(rowThreadId(row), name); });
    }, 550);
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', function (e) {
    if (!pressTimer || !pressStart) return;
    var t = e.touches[0];
    if (Math.abs(t.clientX - pressStart.x) > 10 || Math.abs(t.clientY - pressStart.y) > 10) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  }, { passive: true, capture: true });
  ['touchend', 'touchcancel'].forEach(function (ev) {
    document.addEventListener(ev, function () { clearTimeout(pressTimer); pressTimer = null; }, true);
  });
  // Don't open the chat when the finger lifts after a long-press.
  document.addEventListener('click', function (e) {
    if (swallowClick) { e.preventDefault(); e.stopPropagation(); swallowClick = false; }
  }, true);
  document.addEventListener('contextmenu', function (e) {
    if (location.pathname.indexOf('/direct/inbox') === 0 && rowAt(e.target)) e.preventDefault();
  }, true);

  // Open a chat by its inbox name (for chats sorted before their id was known).
  window.__dmFocusOpenByName = function (name) {
    var rows = findRows();
    for (var i = 0; i < rows.length; i++) {
      if (lines(rows[i])[0] === name) {
        try { sessionStorage.setItem('dmfLastRow', JSON.stringify({ name: name, t: Date.now() })); } catch (e) {}
        rows[i].click();
        return true;
      }
    }
    return false;
  };

  // ------------------------------------------------------- quick reactions
  // Hold a message in a chat: a bar of emoji appears. Picking one does what
  // you'd do by hand (tap the message, tap React, pick the emoji).
  var QUICK = ['\u2764\uFE0F', '\uD83D\uDE02', '\uD83D\uDE2E', '\uD83D\uDE22', '\uD83D\uDE21', '\uD83D\uDC4D'];
  var REACT_LABEL = /^(React|Add reaction|React to message|Add a reaction|Reactions?)$/i;

  function inChat() { return /^\/direct\/t\//.test(location.pathname); }
  function strip(t) { return (t || '').replace(/[\uFE0E\uFE0F\s]/g, ''); }

  function bubbleAt(target) {
    if (target.closest('textarea, input, [contenteditable="true"], header, [role="banner"], #dmfocus-react')) return null;
    var cell = target.closest('[role="row"], [role="gridcell"], [role="listitem"]');
    var el = cell || target;
    if (!(el.innerText || el.querySelector('img, video'))) return null;
    return el;
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function visible(el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function findReactButton(near) {
    var y = near.getBoundingClientRect().top + near.getBoundingClientRect().height / 2;
    var best = null, bestD = 1e9;
    var els = document.querySelectorAll('[aria-label]');
    for (var i = 0; i < els.length; i++) {
      var lab = (els[i].getAttribute('aria-label') || '').trim();
      if (!REACT_LABEL.test(lab) || !visible(els[i])) continue;
      if (els[i].closest('form, footer, [role="textbox"]')) continue; // the composer's emoji button
      var r = els[i].getBoundingClientRect();
      var d = Math.abs(r.top + r.height / 2 - y);
      if (d < bestD) { bestD = d; best = els[i]; }
    }
    return best && (best.closest('button, [role="button"]') || best);
  }

  function findEmoji(emoji) {
    var want = strip(emoji);
    var els = document.querySelectorAll('[role="dialog"] *, [role="menu"] *, [role="button"], button, img[alt]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!visible(el)) continue;
      var t = el.tagName === 'IMG' ? el.getAttribute('alt') : (el.children.length ? '' : el.textContent);
      if (strip(t) === want || strip(el.getAttribute('aria-label')) === want) {
        return el.closest('button, [role="button"]') || el;
      }
    }
    return null;
  }

  function openPicker(bubble) {
    bubble.click();
    return wait(350).then(function () {
      var btn = findReactButton(bubble);
      if (!btn) {
        // Some layouts show actions on hover instead of tap.
        ['mouseover', 'mouseenter', 'mousemove'].forEach(function (t) {
          bubble.dispatchEvent(new MouseEvent(t, { bubbles: true }));
        });
        return wait(300).then(function () { return findReactButton(bubble); });
      }
      return btn;
    }).then(function (btn) {
      if (!btn) throw new Error('no react button');
      btn.click();
      return wait(400);
    });
  }

  function react(bubble, emoji) {
    openPicker(bubble).then(function () {
      if (!emoji) return; // "+" : leave the full picker open
      var e = findEmoji(emoji);
      if (!e) throw new Error('emoji not found');
      e.click();
    }).catch(function () {
      bridge(function (b) { b.reactFailed(); });
    });
  }

  function closeReactBar() {
    var bar = document.getElementById('dmfocus-react');
    if (bar) bar.remove();
  }

  function showReactBar(bubble, x, y) {
    closeReactBar();
    var bar = document.createElement('div');
    bar.id = 'dmfocus-react';
    bar.style.cssText = 'position:fixed;z-index:2147483647;display:flex;gap:4px;padding:6px 8px;' +
      'background:#262C33;border-radius:28px;box-shadow:0 4px 16px rgba(0,0,0,.5);';
    QUICK.concat(['+']).forEach(function (emo) {
      var b = document.createElement('button');
      b.textContent = emo;
      b.style.cssText = 'font-size:26px;line-height:1;background:none;border:0;padding:6px;color:#F2F5F8;';
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        closeReactBar();
        react(bubble, emo === '+' ? null : emo);
      });
      bar.appendChild(b);
    });
    document.body.appendChild(bar);
    var w = bar.offsetWidth, h = bar.offsetHeight;
    var left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2));
    var top = y - h - 24 < 8 ? y + 24 : y - h - 24;
    bar.style.left = left + 'px';
    bar.style.top = top + 'px';
  }

  var chatTimer = null, chatStart = null, chatSwallow = false;
  document.addEventListener('touchstart', function (e) {
    if (!inChat() || e.touches.length !== 1) return;
    if (e.target.closest('#dmfocus-react')) return;
    closeReactBar();
    var bubble = bubbleAt(e.target);
    if (!bubble) return;
    var t = e.touches[0];
    chatStart = { x: t.clientX, y: t.clientY };
    clearTimeout(chatTimer);
    chatTimer = setTimeout(function () {
      chatTimer = null;
      chatSwallow = true;
      setTimeout(function () { chatSwallow = false; }, 1000);
      try { navigator.vibrate && navigator.vibrate(15); } catch (err) {}
      showReactBar(bubble, chatStart.x, chatStart.y);
    }, 450);
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', function (e) {
    if (!chatTimer || !chatStart) return;
    var t = e.touches[0];
    if (Math.abs(t.clientX - chatStart.x) > 10 || Math.abs(t.clientY - chatStart.y) > 10) {
      clearTimeout(chatTimer);
      chatTimer = null;
    }
  }, { passive: true, capture: true });
  ['touchend', 'touchcancel'].forEach(function (ev) {
    document.addEventListener(ev, function () { clearTimeout(chatTimer); chatTimer = null; }, true);
  });
  document.addEventListener('click', function (e) {
    if (chatSwallow && !e.target.closest('#dmfocus-react')) {
      e.preventDefault();
      e.stopPropagation();
      chatSwallow = false;
    }
  }, true);
  document.addEventListener('contextmenu', function (e) {
    if (inChat() && bubbleAt(e.target)) e.preventDefault();
  }, true);
  document.addEventListener('scroll', closeReactBar, true);

  setInterval(sweepInbox, 800);
  setTimeout(reportPath, 0);

  ['pushState', 'replaceState'].forEach(function (name) {
    var orig = history[name];
    history[name] = function () {
      var r = orig.apply(this, arguments);
      guardHome();
      setTimeout(check, 0);
      return r;
    };
  });
  window.addEventListener('popstate', function () { guardHome(); setTimeout(check, 0); });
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
    // Create mode: hide the whole page, then show only the kept buttons.
    'html.dmfocus-create body * { visibility: hidden !important; }' +
    'html.dmfocus-create .dmfocus-keep, html.dmfocus-create .dmfocus-keep *,' +
    'html.dmfocus-create [role="dialog"], html.dmfocus-create [role="dialog"] *,' +
    'html.dmfocus-create #dmfocus-create-hint, html.dmfocus-create #dmfocus-create-hint *' +
    '{ visibility: visible !important; }' +
    'html.dmfocus-create main article { display: none !important; }' +
    'html.dmfocus-chat [role="row"], html.dmfocus-chat [role="gridcell"] { -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }' +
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
    document.documentElement.classList.toggle('dmfocus-chat', /^\/direct\/t\//.test(location.pathname));
    document.documentElement.classList.toggle('dmfocus-inbox', location.pathname.indexOf('/direct/inbox') === 0);
  }

  // ------------------------------------------------------------ username
  // The inbox header shows your username next to a down-arrow (account switcher).
  function usernameFromHeader() {
    var VALID = /^[A-Za-z0-9._]{1,30}$/;
    var SKIP = /^(Primary|General|Requests|Search|Messages|Inbox|Chats)$/i;
    var leaves = document.querySelectorAll('span, div, h1, h2');
    var fallback = '';
    for (var i = 0; i < leaves.length; i++) {
      var el = leaves[i];
      if (el.children.length) continue;
      var t = (el.textContent || '').trim();
      if (!VALID.test(t) || SKIP.test(t)) continue;
      var r = el.getBoundingClientRect();
      if (r.top > 200 || r.height === 0) continue;
      // Look a few levels up for the chevron icon beside it.
      var up = el;
      for (var k = 0; k < 4 && up; k++, up = up.parentElement) {
        var svg = up.querySelector('svg[aria-label]');
        if (svg && /chevron|down|switch|account/i.test(svg.getAttribute('aria-label'))) return t;
      }
      // No labelled chevron: accept it if it sits in a tappable header button.
      if (!fallback && el.closest('header, [role="banner"]') && el.closest('button, [role="button"]')) fallback = t;
    }
    return fallback;
  }

  var rememberedUser = '';
  setInterval(function () {
    if (location.pathname.indexOf('/direct/inbox') !== 0) return;
    var u = usernameFromHeader();
    if (u && u !== rememberedUser) {
      rememberedUser = u;
      bridge(function (b) { b.rememberUsername(u); });
    }
  }, 1500);

  window.__dmFocusFindUsername = function (userId) {
    var VALID = /^[A-Za-z0-9._]{1,30}$/;
    var fromHeader = location.pathname.indexOf('/direct/inbox') === 0 ? usernameFromHeader() : '';
    if (fromHeader) return Promise.resolve(fromHeader);
    // 1. Profile-picture links in Instagram's own nav: <a href="/name/"><img alt="name's profile picture">
    var imgs = document.querySelectorAll('img[alt$="profile picture"]');
    for (var i = 0; i < imgs.length; i++) {
      var a = imgs[i].closest('a[href]');
      var m = a && /^\/([A-Za-z0-9._]{1,30})\/$/.exec(a.getAttribute('href'));
      var alt = (imgs[i].getAttribute('alt') || '').replace(/['’]s profile picture$/, '');
      if (m && m[1] === alt && a.closest('nav, [role="navigation"], div[style*="fixed"]')) {
        return Promise.resolve(m[1]);
      }
    }
    // 2. The viewer's username embedded in the page's startup data.
    var scripts = document.querySelectorAll('script[type="application/json"]');
    for (var j = 0; j < scripts.length; j++) {
      var t = scripts[j].textContent || '';
      if (userId && t.indexOf(userId) < 0) continue;
      var mm = /"viewer"\s*:\s*\{[^{}]*?"username"\s*:\s*"([A-Za-z0-9._]{1,30})"/.exec(t);
      if (mm) return Promise.resolve(mm[1]);
    }
    // 3. Instagram's web endpoints.
    var headers = { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest' };
    function get(url, pick) {
      return fetch(url, { headers: headers, credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (j) { var u = pick(j); if (!u || !VALID.test(u)) throw 0; return u; });
    }
    return get('/api/v1/accounts/edit/web_form_data/', function (j) { return j.form_data && j.form_data.username; })
      .catch(function () { return get('/api/v1/accounts/current_user/?edit=true', function (j) { return j.user && j.user.username; }); })
      .catch(function () {
        if (!userId) throw 0;
        return get('/api/v1/users/' + userId + '/info/', function (j) { return j.user && j.user.username; });
      })
      .catch(function () { return ''; });
  };

  // ------------------------------------------------- Instagram's own chrome
  // The app has its own bottom bar, so hide Instagram's bottom nav and its
  // "Use the app" banners. Both are fixed to the bottom of the screen.
  function fixedAncestor(el) {
    while (el && el !== document.body) {
      var pos = getComputedStyle(el).position;
      if (pos === 'fixed' || pos === 'sticky') return el;
      el = el.parentElement;
    }
    return null;
  }

  function hideChrome(el) {
    if (!el || el.getAttribute('data-dmfocus-chrome')) return;
    el.setAttribute('data-dmfocus-chrome', '1');
    el.style.setProperty('display', 'none', 'important');
  }

  function sweepChrome() {
    if (inCreateMode() && (location.pathname === '/' || location.pathname === '')) {
      // The + button may live in Instagram's bottom nav: leave it reachable.
      var shown = document.querySelectorAll('[data-dmfocus-chrome]');
      for (var s0 = 0; s0 < shown.length; s0++) {
        shown[s0].removeAttribute('data-dmfocus-chrome');
        shown[s0].style.removeProperty('display');
      }
      return;
    }
    var h = window.innerHeight;
    var links = document.querySelectorAll('a[href="/direct/inbox/"], a[href^="/direct/inbox"]');
    for (var i = 0; i < links.length; i++) {
      var f = fixedAncestor(links[i]);
      if (f && f.getBoundingClientRect().bottom >= h - 4 && f.getBoundingClientRect().height < 140) hideChrome(f);
    }
    var leaves = document.querySelectorAll('span, div, a, button');
    for (var k = 0; k < leaves.length; k++) {
      var el = leaves[k];
      if (el.children.length) continue;
      var t = (el.textContent || '').trim();
      if (!/^(Use the app|Open app|Open Instagram|Get the app|Use the Instagram app)$/i.test(t)) continue;
      var bar = fixedAncestor(el);
      if (bar && bar.getBoundingClientRect().height < 200) hideChrome(bar);
    }
  }
  setInterval(sweepChrome, 1000);

  // Create mode: Instagram's own "New post" and "Your story" buttons stay
  // hidden; two big buttons of ours tap them for you.
  var STORY_LABEL = /^(Your story|Add to story|New story|Add story)$/i;
  var POST_LABEL = /^(New post|Create)$/i;
  var createTargets = { story: null, post: null };

  function clickable(el) {
    return el.closest('a, button, [role="button"], [role="link"], li') || el;
  }

  function findCreateTargets() {
    var story = null, post = null;
    var labelled = document.querySelectorAll('[aria-label]');
    for (var i = 0; i < labelled.length; i++) {
      var lab = (labelled[i].getAttribute('aria-label') || '').trim();
      if (!post && POST_LABEL.test(lab)) post = clickable(labelled[i]);
      if (!story && STORY_LABEL.test(lab)) story = clickable(labelled[i]);
    }
    if (!story) {
      var leaves = document.querySelectorAll('span, div');
      for (var j = 0; j < leaves.length; j++) {
        if (leaves[j].children.length) continue;
        if (STORY_LABEL.test((leaves[j].textContent || '').trim())) {
          var item = clickable(leaves[j]);
          if (item === leaves[j] && leaves[j].parentElement) item = leaves[j].parentElement;
          story = item;
          break;
        }
      }
    }
    createTargets.story = story;
    createTargets.post = post;
  }

  function tapStory() {
    var t = createTargets.story;
    if (!t) return;
    bridge(function (b) { b.storyRequested(); });
    var img = t.querySelector && t.querySelector('img');
    (img || t).click();
  }

  function tapPost() {
    if (createTargets.post) createTargets.post.click();
  }

  function bigButton(label, sub, onTap) {
    var b = document.createElement('button');
    b.style.cssText = 'display:block;width:100%;max-width:420px;margin:0 auto 20px;padding:28px 20px;' +
      'border:0;border-radius:24px;background:#262C33;color:#F2F5F8;text-align:center;' +
      'font:600 24px -apple-system,Roboto,sans-serif;';
    b.innerHTML = label + '<div style="font:400 14px -apple-system,Roboto,sans-serif;color:#A8B3BD;margin-top:6px">' + sub + '</div>';
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); onTap(); });
    return b;
  }

  function sweepCreate() {
    var root = document.documentElement;
    if (!root) return;
    guardHome();
    var active = inCreateMode() && (location.pathname === '/' || location.pathname === '');
    var panel = document.getElementById('dmfocus-create-hint');
    if (!active) {
      if (panel) panel.remove();
      return;
    }
    findCreateTargets();
    // Hide the panel while Instagram's own create screens are open.
    var dialogOpen = !!document.querySelector('[role="dialog"]');
    if (!panel && document.body) {
      panel = document.createElement('div');
      panel.id = 'dmfocus-create-hint';
      panel.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;justify-content:center;' +
        'padding:24px;background:#0C1014;z-index:2147483646;';
      panel.appendChild(bigButton('Story', 'Photo or video, with the DM Focus editor', tapStory));
      panel.appendChild(bigButton('Post', 'Photo or video to your profile', tapPost));
      var status = document.createElement('div');
      status.id = 'dmfocus-create-status';
      status.style.cssText = 'text-align:center;color:#A8B3BD;font:14px sans-serif;margin-top:8px;';
      panel.appendChild(status);
      document.body.appendChild(panel);
    }
    if (!panel) return;
    panel.style.display = dialogOpen ? 'none' : 'flex';
    var btns = panel.querySelectorAll('button');
    btns[0].disabled = !createTargets.story;
    btns[1].disabled = !createTargets.post;
    btns[0].style.opacity = createTargets.story ? '1' : '0.4';
    btns[1].style.opacity = createTargets.post ? '1' : '0.4';
    var st = document.getElementById('dmfocus-create-status');
    if (st) st.textContent = (createTargets.story && createTargets.post) ? '' : 'Loading\u2026';
  }
  setInterval(sweepCreate, 500);

  // Settings gear in the inbox header, mirroring the new-message button.
  function placeGear() {
    var gear = document.getElementById('dmfocus-gear');
    if (location.pathname.indexOf('/direct/inbox') !== 0) {
      if (gear) gear.remove();
      return;
    }
    if (!document.body) return;
    if (!gear) {
      gear = document.createElement('button');
      gear.id = 'dmfocus-gear';
      gear.setAttribute('aria-label', 'DM Focus settings');
      gear.style.cssText = 'position:absolute;z-index:1000;width:44px;height:44px;padding:0;border:0;' +
        'background:none;display:flex;align-items:center;justify-content:center;';
      gear.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" style="color:#F2F5F8">' +
        '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1' +
        'M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>';
      gear.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        bridge(function (b) { b.openSettings(); });
      }, true);
      document.body.appendChild(gear);
    }
    // Line up with the compose (new message) icon on the right.
    var compose = document.querySelector('svg[aria-label="New message"], svg[aria-label="Compose"], svg[aria-label="New Message"]');
    var top = 12, size = 44;
    if (compose) {
      var r = compose.getBoundingClientRect();
      if (r.height) {
        top = r.top + r.height / 2 - size / 2 + window.scrollY;
        gear.style.left = Math.max(4, window.innerWidth - r.right - (size - r.width) / 2) + 'px';
      }
    } else {
      gear.style.left = '8px';
    }
    gear.style.top = top + 'px';
  }
  setInterval(placeGear, 500);

  // Tapping a story button tells the app to open its story editor for the
  // photo you pick next.
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[aria-label], .dmfocus-keep, [role="button"], button, a');
    if (!el) return;
    var label = (el.getAttribute('aria-label') || '') + ' ' + (el.innerText || '').slice(0, 40);
    var svg = el.querySelector && el.querySelector('svg[aria-label]');
    if (svg) label += ' ' + svg.getAttribute('aria-label');
    var storyButton = inCreateMode() && /\b(your story|add to story|new story|add story|story)\b/i.test(label);
    if (storyButton || /^\/create\/story/.test(location.pathname)) {
      bridge(function (b) { b.storyRequested(); });
    }
  }, true);

  addStyle();
  document.addEventListener('DOMContentLoaded', addStyle);
  setInterval(function () { addStyle(); markReel(); }, 1000);
})();
