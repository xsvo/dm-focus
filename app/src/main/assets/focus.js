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

  // Watch Instagram's own upload requests, so we never leave the page while
  // a story or post is still being sent (a reload would cancel it).
  var uploads = { active: 0, started: 0, done: false, failed: false, log: [] };
  function logUpload(url, status, body) {
    var path = String(url || '').replace(/^https?:\/\/[^\/]+/, '').split('?')[0].slice(0, 60);
    uploads.log.push(path + ' \u2192 ' + status + (body ? ' ' + String(body).replace(/\s+/g, ' ').slice(0, 160) : ''));
    if (uploads.log.length > 6) uploads.log.shift();
  }
  function isUploadUrl(u) { return /rupload|configure_to_story|media\/configure|create\/configure/.test(String(u || '')); }
  function uploadStart() { uploads.active++; uploads.started = Date.now(); }
  function uploadEnd(url, ok) {
    uploads.active = Math.max(0, uploads.active - 1);
    if (/configure/.test(String(url))) { if (ok) uploads.done = true; else uploads.failed = true; }
    else if (!ok) uploads.failed = true;
  }
  try {
    var realFetch = window.fetch;
    if (realFetch) {
      window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var del = /direct_v2\/threads\/(\d+)\/(hide|delete|leave)/.exec(url);
        if (del) {
          return realFetch.apply(this, arguments).then(function (res) {
            if (res.ok) setTimeout(function () { forgetThread(del[1]); }, 0);
            return res;
          });
        }
        if (!isUploadUrl(url)) return realFetch.apply(this, arguments);
        uploadStart();
        return realFetch.apply(this, arguments).then(function (res) {
          uploadEnd(url, res.ok);
          try {
            res.clone().text().then(function (t) { logUpload(url, res.status, res.ok ? '' : t); }, function () {});
          } catch (e) { logUpload(url, res.status, ''); }
          return res;
        }, function (err) { uploadEnd(url, false); logUpload(url, 'network error', String(err)); throw err; });
      };
    }
    var realOpen = XMLHttpRequest.prototype.open, realSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, url) {
      this.__dmfUrl = url;
      return realOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      var x = this, url = x.__dmfUrl;
      var del = /direct_v2\/threads\/(\d+)\/(hide|delete|leave)/.exec(String(url || ''));
      if (del) x.addEventListener('loadend', function () { if (x.status === 200) forgetThread(del[1]); });
      if (isUploadUrl(url)) {
        uploadStart();
        x.addEventListener('loadend', function () {
          var ok = x.status >= 200 && x.status < 300;
          uploadEnd(url, ok);
          var body = '';
          try { if (!ok) body = x.responseText; } catch (e) {}
          logUpload(url, x.status || 'network error', body);
        });
      }
      return realSend.apply(this, arguments);
    };
  } catch (e) {}

  /** Back on the blanked home page after posting: wait for the upload, then go to the DMs. */
  function finishPosting(fromCreate) {
    var started = Date.now();
    var box = null;
    function show(text) {
      if (!document.body) return;
      if (!box) {
        box = document.createElement('div');
        box.id = 'dmf-posting';
        box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;' +
          'justify-content:center;background:#0C1014;color:#F2F5F8;font:600 18px -apple-system,Roboto,sans-serif;' +
          'text-align:center;padding:24px';
        document.body.appendChild(box);
      }
      box.textContent = text;
    }
    function leave() {
      // Keep the page blanked (we're still on "/") while moving to the DMs.
      try { sessionStorage.removeItem(CREATE_KEY); } catch (e) {}
      var link = document.querySelector('a[href="/direct/inbox/"]');
      if (link) link.click();
      setTimeout(function () {
        if (box) box.remove();
        if (location.pathname.indexOf('/direct/') !== 0) location.replace(HOME);
      }, 1200);
    }
    function tick() {
      var waited = Date.now() - started;
      if (uploads.active > 0 || (!uploads.done && !uploads.failed && uploads.started && waited < 4000)) {
        show('Posting\u2026');
        if (waited < 180000) { setTimeout(tick, 400); return; }
      }
      if (uploads.done) { show('Posted \u2713'); uploads.done = false; setTimeout(leave, 900); return; }
      if (uploads.failed) {
        uploads.failed = false;
        show('Instagram didn\u2019t accept that upload.\n\n' + uploads.log.join('\n') +
          '\n\nTap to close. A screenshot of this helps fix it.');
        box.style.whiteSpace = 'pre-wrap';
        box.style.fontSize = '14px';
        box.onclick = leave;
        return;
      }
      if (waited < 1500) { setTimeout(tick, 300); return; }
      if (!uploads.started && fromCreate) {
        show('DM Focus didn\u2019t see Instagram send an upload.\n\n' +
          'Did you tap \u201cAdd to your story\u201d (or \u201cYour story\u201d) on Instagram\u2019s screen after the editor?' +
          '\n\nTap to close.');
        box.style.whiteSpace = 'pre-wrap';
        box.style.fontSize = '15px';
        box.onclick = leave;
        return;
      }
      leave();
    }
    tick();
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
  var storyBounce = false;
  var lastSearch = location.search;
  var correcting = false;

  function check() {
    var p = location.pathname;
    var q = location.search;
    if (p === lastPath && q === lastSearch) return;
    var prev = lastPath;
    lastSearch = q;

    if ((p === '/' || p === '') && storyBounce) {
      // Came back from your live story to try again: stay on the create screen.
      storyBounce = false;
      lastPath = p;
      return;
    }
    if ((p === '/' || p === '') && prev !== '/' && prev !== '' && inCreateMode()) {
      // Finished or backed out of a post/story: back to the DMs once any
      // upload has gone through.
      lastPath = p;
      finishPosting(/^\/create\//.test(prev));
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
      if (name) learnId(name, m[1]);
      bridge(function (b) { b.chatOpened(m[1], name); });
    }
  }

  // Hidden labels Instagram adds for screen readers (the green "Active"
  // dot, the blue "Unread" dot). They're not part of the chat's name or text.
  var STATUS_WORD = /^(Active|Active now|Unread|Online|Verified|Muted)$/i;
  function lines(el) {
    return (el.innerText || '').split('\n').map(function (x) { return x.trim(); })
      .map(function (x) { return x.replace(/\s+(Unread|Active now|Active)$/i, ''); })
      .filter(function (x) { return x && !STATUS_WORD.test(x); });
  }

  // An inbox row: clickable, has an avatar, and 2-4 short lines of text
  // ("Name" / "Last message · 1d"). Containers of several rows have more lines.
  function isRow(el) {
    if (!el.querySelector || !el.querySelector('img')) return false;
    var l = lines(el);
    return l.length >= 2 && l.length <= 6 && (el.innerText || '').length < 400;
  }

  function findRows() {
    return findRowsIn(document);
  }

  function findRowsIn(root) {
    var cands = root.querySelectorAll(
      'a[href*="/direct/t/"], [role="button"], [role="listitem"], [role="link"]');
    var rows = [];
    for (var i = 0; i < cands.length; i++) if (isRow(cands[i])) rows.push(cands[i]);
    // A box holding two or more rows is a container, not a row.
    rows = rows.filter(function (r) {
      var inner = 0;
      for (var j = 0; j < rows.length; j++) if (rows[j] !== r && r.contains(rows[j]) && isThreadRow(rows[j])) inner++;
      return inner < 2;
    });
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
    if (needIds() && onInbox()) setTimeout(function () { fetchThreadIds(true); }, 2000);
    try { renderInbox(); } catch (e) {}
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
    // Replaced by the DM Focus inbox overlay; Instagram's list is left untouched.
    var oldBlock = document.getElementById('dmfocus-folders');
    if (oldBlock) oldBlock.remove();
    return;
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
    try { renderInbox(); } catch (e) {}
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
  // ---------------------------------------------------- feed categories
  // On the following feed: a row of pills (All, Friends, Following, your
  // own). Friends starts as your mutuals, Following as accounts you follow
  // that don't follow you back; add or remove anyone by hand. Your own posts
  // never show. Who-follows-who is fetched only the first time it's needed
  // or when you tap Refresh, slowly, so Instagram isn't flooded.
  var FC_KEY = 'dmfFeedCats_v1', FG_KEY = 'dmfGraph_v1', FSEL_KEY = 'dmfFeedSel';
  function fcLoad(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
  function fcSave(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function fcCats() {
    var c = fcLoad(FC_KEY, null);
    if (!c || !c.length) {
      c = [{ id: 'friends', name: 'Friends', auto: 'mutual', add: [], remove: [] },
           { id: 'following', name: 'Following', auto: 'oneway', add: [], remove: [] }];
      fcSave(FC_KEY, c);
    }
    return c;
  }
  var fcGraph = fcLoad(FG_KEY, null);
  var fcVersion = 0, fcLoading = false, fcStatus = '';
  function fcMe() {
    var u = rememberedUser;
    try { if (!u && window.DMFocus && window.DMFocus.username) u = window.DMFocus.username() || ''; } catch (e) {}
    return (u || (fcGraph && fcGraph.meName) || '').toLowerCase();
  }
  function fcAutoSet(kind) {
    var s = {};
    if (!fcGraph) return s;
    var fol = {};
    fcGraph.followers.forEach(function (u) { fol[u] = 1; });
    fcGraph.following.forEach(function (p) {
      var mutual = !!fol[p.u];
      if ((kind === 'mutual' && mutual) || (kind === 'oneway' && !mutual)) s[p.u] = 1;
    });
    return s;
  }
  function fcMembers(cat) {
    var s = cat.auto ? fcAutoSet(cat.auto) : {};
    (cat.add || []).forEach(function (u) { s[u] = 1; });
    (cat.remove || []).forEach(function (u) { delete s[u]; });
    return s;
  }
  function fcSelected() {
    var id = localStorage.getItem(FSEL_KEY) || 'all';
    var cats = fcCats();
    for (var i = 0; i < cats.length; i++) if (cats[i].id === id) return cats[i];
    return null;
  }

  function fcHeaders() {
    return { 'X-IG-App-ID': '936619743392459', 'X-CSRFToken': csrf(), 'X-Requested-With': 'XMLHttpRequest' };
  }
  function fcGet(url) {
    return fetch(url, { headers: fcHeaders(), credentials: 'include' }).then(function (r) {
      if (!r.ok) throw new Error('Instagram said ' + r.status);
      return r.json();
    });
  }
  function fcWait(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function fcMyId() {
    var m = /(?:^|;\s*)ds_user_id=(\d+)/.exec(document.cookie);
    if (m) return Promise.resolve(m[1]);
    var me = fcMe();
    if (!me) return Promise.reject(new Error('Open your DMs once so the app learns your username.'));
    return fcGet('/api/v1/users/web_profile_info/?username=' + encodeURIComponent(me))
      .then(function (j) { return j.data.user.id; });
  }
  function fcPages(id, which, maxPages, onPage) {
    var out = [];
    function page(maxId, n) {
      var url = '/api/v1/friendships/' + id + '/' + which + '/?count=200' + (maxId ? '&max_id=' + encodeURIComponent(maxId) : '');
      return fcGet(url).then(function (j) {
        (j.users || []).forEach(function (u) { out.push(u); });
        onPage(out.length);
        if (!j.next_max_id || n + 1 >= maxPages) return out;
        return fcWait(1500 + Math.random() * 1000).then(function () { return page(j.next_max_id, n + 1); });
      });
    }
    return page('', 0);
  }
  function fcRefreshGraph() {
    if (fcLoading) return;
    fcLoading = true;
    fcStatus = 'Loading who you follow\u2026';
    fcRender();
    fcMyId().then(function (id) {
      return fcPages(id, 'following', 30, function (n) { fcStatus = 'Loading who you follow\u2026 ' + n; fcRender(); })
        .then(function (following) {
          return fcWait(2000).then(function () {
            return fcPages(id, 'followers', 40, function (n) { fcStatus = 'Loading your followers\u2026 ' + n; fcRender(); });
          }).then(function (followers) {
            fcGraph = {
              at: Date.now(), me: id, meName: fcMe(),
              following: following.map(function (u) { return { u: (u.username || '').toLowerCase(), n: u.full_name || '' }; }),
              followers: followers.map(function (u) { return (u.username || '').toLowerCase(); })
            };
            fcSave(FG_KEY, fcGraph);
            fcStatus = '';
          });
        });
    }).catch(function (e) {
      fcStatus = 'Couldn\u2019t load who you follow: ' + (e && e.message || e) + '. Try Refresh later.';
    }).then(function () {
      fcLoading = false;
      fcVersion++;
      fcRender();
      fcEditorRefresh();
    });
  }

  function fcAuthor(article) {
    var links = article.querySelectorAll('a[href]');
    var first = '';
    for (var i = 0; i < links.length && i < 12; i++) {
      var m = /^\/([A-Za-z0-9._]{1,30})\/$/.exec(links[i].getAttribute('href') || '');
      if (!m || /^(explore|reels|direct|accounts|stories|p|reel)$/i.test(m[1])) continue;
      var name = m[1].toLowerCase();
      if ((links[i].textContent || '').trim().toLowerCase() === name) return name;
      if (!first) first = name;
    }
    return first;
  }

  function fcApply() {
    var cat = fcSelected();
    var members = cat ? fcMembers(cat) : null;
    var needGraph = cat && cat.auto && !fcGraph;
    var me = fcMe();
    var sig = (cat ? cat.id : 'all') + ':' + fcVersion + ':' + me;
    var posts = document.querySelectorAll('article');
    for (var i = 0; i < posts.length; i++) {
      var a = posts[i];
      if (a.getAttribute('data-dmf-cat') === sig) continue;
      if (a.getAttribute('data-dmfocus-feed') === 'hidden') { a.setAttribute('data-dmf-cat', sig); continue; }
      var who = fcAuthor(a);
      if (!who) continue; // not drawn yet; try again next tick
      var hide = (me && who === me) || (members && !needGraph && !members[who]);
      a.style.display = hide ? 'none' : '';
      a.setAttribute('data-dmf-cat', sig);
    }
  }

  function fcPill(label, on, tap) {
    var b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'flex:none;margin:0 6px 0 0;padding:7px 14px;border-radius:18px;border:0;white-space:nowrap;' +
      'font:600 14px -apple-system,Roboto,sans-serif;' +
      (on ? 'background:#F2F5F8;color:#0C1014;' : 'background:#262C33;color:#F2F5F8;');
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); tap(); });
    return b;
  }
  function fcSelect(id) {
    localStorage.setItem(FSEL_KEY, id);
    fcVersion++;
    var cat = fcSelected();
    if (cat && cat.auto && !fcGraph) fcRefreshGraph();
    fcRender();
    window.scrollTo(0, 0);
  }
  var fcBarSig = '';
  function fcRender() {
    var bar = document.getElementById('dmf-feedcats');
    var on = isFollowingFeed(location.pathname, location.search) && feedAllowed();
    document.documentElement.classList.toggle('dmf-feedcats-on', !!on);
    if (!on) { if (bar) bar.remove(); fcBarSig = ''; return; }
    if (!document.body) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'dmf-feedcats';
      bar.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483640;background:#0C1014;' +
        'padding:8px 10px;border-bottom:1px solid #262C33;';
      document.body.appendChild(bar);
    }
    var sel = fcSelected();
    var cats = fcCats();
    var sig = (sel ? sel.id : 'all') + '|' + cats.map(function (c) { return c.id + c.name; }).join(',') + '|' + fcStatus;
    if (sig === fcBarSig) return;
    fcBarSig = sig;
    bar.innerHTML = '';
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;overflow-x:auto;-webkit-overflow-scrolling:touch;';
    row.appendChild(fcPill('All', !sel, function () { fcSelect('all'); }));
    cats.forEach(function (c) { row.appendChild(fcPill(c.name, sel && sel.id === c.id, function () { fcSelect(c.id); })); });
    row.appendChild(fcPill('\uFF0B New', false, function () {
      var c = { id: 'c' + Date.now(), name: 'New category', auto: null, add: [], remove: [] };
      var all = fcCats(); all.push(c); fcSave(FC_KEY, all);
      fcSelect(c.id);
      fcOpenEditor(c.id);
    }));
    if (sel) row.appendChild(fcPill('\u270E Edit', false, function () { fcOpenEditor(sel.id); }));
    bar.appendChild(row);
    if (fcStatus) {
      var st = document.createElement('div');
      st.textContent = fcStatus;
      st.style.cssText = 'color:#A8B3BD;font:13px -apple-system,Roboto,sans-serif;margin-top:6px;';
      bar.appendChild(st);
    }
  }

  // The editor: tick who belongs in a category.
  var fcEditing = null;
  function fcEditorRefresh() { if (fcEditing) fcOpenEditor(fcEditing); }
  function fcOpenEditor(id) {
    var cats = fcCats(), cat = null;
    for (var i = 0; i < cats.length; i++) if (cats[i].id === id) cat = cats[i];
    if (!cat) return;
    fcEditing = id;
    var old = document.getElementById('dmf-feedcat-editor');
    var query = old ? (old.querySelector('input[type=search]') || {}).value || '' : '';
    if (old) old.remove();
    var box = document.createElement('div');
    box.id = 'dmf-feedcat-editor';
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483645;background:#0C1014;color:#F2F5F8;' +
      'display:flex;flex-direction:column;font:15px -apple-system,Roboto,sans-serif;';
    function save() {
      var all = fcCats();
      for (var i = 0; i < all.length; i++) if (all[i].id === cat.id) all[i] = cat;
      fcSave(FC_KEY, all);
      fcVersion++;
    }
    var top = document.createElement('div');
    top.style.cssText = 'display:flex;align-items:center;padding:10px;gap:8px;border-bottom:1px solid #262C33;';
    var name = document.createElement('input');
    name.value = cat.name;
    name.style.cssText = 'flex:1;min-width:0;background:#262C33;color:#F2F5F8;border:0;border-radius:10px;padding:10px;font:600 16px sans-serif;';
    name.addEventListener('input', function () { cat.name = name.value.trim() || 'Untitled'; save(); });
    top.appendChild(name);
    if (!cat.auto) {
      top.appendChild(fcPill('Delete', false, function () {
        fcSave(FC_KEY, fcCats().filter(function (c) { return c.id !== cat.id; }));
        box.remove(); fcEditing = null; fcSelect('all');
      }));
    }
    top.appendChild(fcPill('Done', true, function () { box.remove(); fcEditing = null; fcVersion++; fcBarSig = ''; fcRender(); }));
    box.appendChild(top);

    var info = document.createElement('div');
    info.style.cssText = 'padding:8px 12px;color:#A8B3BD;font-size:13px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
    var txt = document.createElement('span');
    var days = fcGraph ? Math.floor((Date.now() - fcGraph.at) / 86400000) : -1;
    txt.textContent = fcLoading ? fcStatus :
      (fcGraph ? 'Who you follow, as of ' + (days < 1 ? 'today' : days + ' day' + (days === 1 ? '' : 's') + ' ago') + '.' :
        'The app hasn\u2019t loaded who you follow yet.') +
      (cat.auto === 'mutual' ? ' Starts with everyone who follows you back.' :
        cat.auto === 'oneway' ? ' Starts with accounts that don\u2019t follow you back.' : ' Tick who you want in it.');
    info.appendChild(txt);
    if (!fcLoading) info.appendChild(fcPill(fcGraph ? 'Refresh' : 'Load', false, fcRefreshGraph));
    box.appendChild(info);

    var search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Search people you follow';
    search.value = query;
    search.style.cssText = 'margin:0 10px 8px;background:#262C33;color:#F2F5F8;border:0;border-radius:10px;padding:10px;font:15px sans-serif;';
    box.appendChild(search);

    var list = document.createElement('div');
    list.style.cssText = 'flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:0 6px 20px;';
    box.appendChild(list);

    function drawList() {
      list.innerHTML = '';
      var members = fcMembers(cat);
      var auto = cat.auto ? fcAutoSet(cat.auto) : {};
      var fol = {};
      if (fcGraph) fcGraph.followers.forEach(function (u) { fol[u] = 1; });
      var people = (fcGraph ? fcGraph.following.slice() : []);
      // Hand-added names that aren't in the list (yet).
      (cat.add || []).forEach(function (u) {
        if (!people.some(function (p) { return p.u === u; })) people.push({ u: u, n: '' });
      });
      var q = search.value.trim().toLowerCase().replace(/^@/, '');
      if (q) people = people.filter(function (p) { return p.u.indexOf(q) >= 0 || p.n.toLowerCase().indexOf(q) >= 0; });
      people.sort(function (a, b) { return (members[b.u] ? 1 : 0) - (members[a.u] ? 1 : 0) || (a.u < b.u ? -1 : 1); });
      if (q && /^[a-z0-9._]{1,30}$/.test(q) && !people.some(function (p) { return p.u === q; })) {
        people.unshift({ u: q, n: 'Add by username' });
      }
      people.slice(0, 400).forEach(function (p) {
        var row = document.createElement('label');
        row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 8px;border-bottom:1px solid #1A1F24;';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!members[p.u];
        cb.style.cssText = 'width:22px;height:22px;flex:none;';
        cb.addEventListener('change', function () {
          cat.add = (cat.add || []).filter(function (u) { return u !== p.u; });
          cat.remove = (cat.remove || []).filter(function (u) { return u !== p.u; });
          if (cb.checked && !auto[p.u]) cat.add.push(p.u);
          if (!cb.checked && auto[p.u]) cat.remove.push(p.u);
          save();
        });
        var t = document.createElement('div');
        t.style.cssText = 'min-width:0;';
        t.innerHTML = '<div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div>' +
          '<div style="color:#A8B3BD;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div>';
        t.children[0].textContent = '@' + p.u;
        t.children[1].textContent = (p.n ? p.n + ' \u00B7 ' : '') +
          (!fcGraph ? '' : fol[p.u] ? 'follows you back' : 'doesn\u2019t follow you back');
        row.appendChild(cb);
        row.appendChild(t);
        list.appendChild(row);
      });
      if (!people.length) {
        var e = document.createElement('div');
        e.style.cssText = 'padding:20px;color:#A8B3BD;text-align:center;';
        e.textContent = fcGraph ? 'Nobody matches.' : 'Tap Load to see the people you follow, or type a username above.';
        list.appendChild(e);
      }
    }
    search.addEventListener('input', drawList);
    drawList();
    document.body.appendChild(box);
  }

  setInterval(function () {
    try {
      fcRender();
      if (!document.getElementById('dmf-feedcats')) {
        var ed = document.getElementById('dmf-feedcat-editor');
        if (ed) { ed.remove(); fcEditing = null; }
        return;
      }
      fcApply();
    } catch (e) {}
  }, 500);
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
    // Our own inbox handles its rows itself; only Instagram's list is handled here.
    if (e.target.closest && e.target.closest('#dmf-inbox')) return;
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

  // ======================================================= DM Focus inbox
  // Instagram's own chat list reuses rows while you scroll, which made the
  // sorting flicker. Instead, Instagram's list now runs hidden underneath and
  // is only read from; what you see is our own list, drawn once, kept in
  // memory between launches, and only changed when something really changes.

  var INBOX_KEY = 'dmfInbox_v1';
  var inboxData = {};            // tab -> { rows: {name: row}, scanned: time }
  try { inboxData = JSON.parse(localStorage.getItem(INBOX_KEY) || '{}') || {}; } catch (e) { inboxData = {}; }
  // Drop rows saved under a screen-reader label instead of a name (older versions).
  Object.keys(inboxData).forEach(function (tab) {
    var rows = (inboxData[tab] && inboxData[tab].rows) || {};
    Object.keys(rows).forEach(function (k) {
      if (/^(Active|Active now|Unread|Online|Verified|Muted)$/i.test(k)) delete rows[k];
      else if (rows[k].time) rows[k].time = rows[k].time.replace(/\s+(Unread|Active now|Active)$/i, '');
    });
  });
  var inboxTab = 'Primary';
  var searchMode = false;
  var scanning = false;
  var scanAbort = false;
  // While a finger is on our list (or it was just scrolled) we don't redraw,
  // so a tap is never lost to a row being swapped out under it.
  var touchBusyUntil = 0, touching = false, renderPending = false;
  function listBusy() { return touching || Date.now() < touchBusyUntil; }
  var lastRenderSig = '';
  var notesData = [];
  var openFolder = null;   // name of the category being shown, or null

  function onInbox() { return location.pathname.indexOf('/direct/inbox') === 0; }

  function tabData() {
    if (!inboxData[inboxTab]) inboxData[inboxTab] = { rows: {}, scanned: 0 };
    return inboxData[inboxTab];
  }

  // Last known look of every chat (picture, message, time), from any tab.
  // Never cleared by a scan, so folders can draw their chats instantly.
  var CARDS_KEY = 'dmfCards_v1';
  var cards = {};
  try { cards = JSON.parse(localStorage.getItem(CARDS_KEY) || '{}') || {}; } catch (e) { cards = {}; }
  function rememberCard(entry) {
    var c = { name: entry.name, preview: entry.preview, time: entry.time, imgs: entry.imgs,
      unread: entry.unread, id: entry.id, t: Date.now() };
    cards['n:' + entry.name] = c;
    if (entry.id) cards['i:' + entry.id] = c;
  }
  function cardFor(id, name) {
    var best = null;
    function take(r) { if (r && (!best || (r.t || 0) > (best.t || 0))) best = r; }
    if (id) take(cards['i:' + id]);
    take(cards['n:' + name]);
    return best;
  }

  var saveTimer = null;
  function saveInbox() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(INBOX_KEY, JSON.stringify(inboxData)); } catch (e) {}
      try {
        var keys = Object.keys(cards);
        if (keys.length > 1200) {
          keys.sort(function (a, b) { return (cards[a].t || 0) - (cards[b].t || 0); })
            .slice(0, keys.length - 1000).forEach(function (k) { delete cards[k]; });
        }
        localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
      } catch (e) {}
    }, 500);
  }

  function esc(t) {
    var d = document.createElement('span');
    d.textContent = t == null ? '' : String(t);
    return d.innerHTML;
  }

  function igScroller(row) {
    var el = row && row.parentElement;
    while (el && el !== document.body) {
      var oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 4) return el;
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function scrollTopOf(sc) {
    return sc === document.scrollingElement || sc === document.documentElement ? window.scrollY : sc.scrollTop;
  }

  function igThreadRows() {
    // Requests often have no time stamp, so any chat-shaped row counts there.
    var loose = inboxTab === 'Requests';
    return findRows().filter(function (r) { return !r.closest('#dmf-inbox') && (loose || isThreadRow(r)); });
  }

  var tabSwitchAt = 0;

  /** Instagram's own "nothing here" text, if it's showing one. */
  function igEmptyText() {
    var leaves = document.querySelectorAll('span, div, h1, h2, h3');
    for (var i = 0; i < leaves.length; i++) {
      var el = leaves[i];
      if (el.children.length || el.closest('#dmf-inbox')) continue;
      var t = (el.textContent || '').trim();
      if (t.length < 80 && /^(no (message )?requests|no messages|you don.t have any|no chats)/i.test(t)) return t;
    }
    return '';
  }

  function currentIgTab() {
    var tabs = document.querySelectorAll('[role="tab"]');
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].getAttribute('aria-selected') === 'true') {
        var t = (tabs[i].innerText || '').trim().split('\n')[0];
        if (t) return t;
      }
    }
    return inboxTab;
  }

  function igTabEl(name) {
    var tabs = document.querySelectorAll('[role="tab"], [role="button"], a, div, span');
    for (var i = 0; i < tabs.length; i++) {
      var el = tabs[i];
      if (el.closest('#dmf-inbox')) continue;
      if ((el.innerText || '').trim() === name && el.getBoundingClientRect().width < window.innerWidth * 0.6) {
        return el.closest('[role="tab"], [role="button"], a') || el;
      }
    }
    return null;
  }

  /** Read whatever chat rows Instagram currently has on its page. */
  function scrapeInbox(seen) {
    if (!onInbox()) return false;
    // Right after you pick a tab, trust your pick over what the page says.
    if (Date.now() - tabSwitchAt > 5000) inboxTab = currentIgTab();
    var rows = igThreadRows();
    if (!rows.length) return false;
    var sc = igScroller(rows[0]);
    var base = scrollTopOf(sc);
    var data = tabData();
    var changed = false;
    rows.forEach(function (row) {
      var l = lines(row);
      // The name is the first piece of text in the row. Reading it from the
      // first text element (not the first line) avoids gluing the name and
      // message together while Instagram is mid-redraw.
      var name = '';
      var leaves = row.querySelectorAll('span, div');
      for (var k = 0; k < leaves.length; k++) {
        if (leaves[k].children.length) continue;
        var lt = (leaves[k].textContent || '').trim();
        if (lt && !STATUS_WORD.test(lt)) { name = lt; break; }
      }
      if (!name || l[0].indexOf(name) !== 0) name = l[0];
      if (!name) return;
      var rest = l.join(' ').slice(name.length).trim();
      var m = /^(.*?)\s*·\s*([^·]+)$/.exec(rest);
      var preview = m ? m[1] : rest;
      var time = m ? m[2].trim().replace(/\s+(Unread|Active now|Active)$/i, '') : '';
      var imgs = [];
      var all = row.querySelectorAll('img');
      for (var i = 0; i < all.length && imgs.length < 2; i++) {
        var w = all[i].getBoundingClientRect().width;
        if (all[i].src && (w === 0 || w > 18)) imgs.push(all[i].src);
      }
      var y = Math.round(row.getBoundingClientRect().top + base);
      var entry = {
        name: name, preview: preview, time: time, imgs: imgs,
        unread: isUnread(row, l), id: rowThreadId(row) || (data.rows[name] && data.rows[name].id) || '',
        y: y, seenAt: Date.now()
      };
      var old = data.rows[name];
      if (!old || old.preview !== entry.preview || old.time !== entry.time || old.unread !== entry.unread ||
          old.y !== entry.y || (old.imgs || []).join() !== imgs.join() || old.id !== entry.id) {
        changed = true;
      }
      data.rows[name] = entry;
      rememberCard(entry);
      if (seen) seen[name] = true;
      // Same chat under another name (renamed, or misread earlier): keep this one.
      if (entry.id) {
        Object.keys(data.rows).forEach(function (k) {
          if (k !== name && data.rows[k].id === entry.id) { delete data.rows[k]; changed = true; }
        });
      }
      // Drop stale copies whose "name" had the message glued onto it.
      Object.keys(data.rows).forEach(function (k) {
        if (k !== name && k.indexOf(name) === 0 && k.length > name.length) { delete data.rows[k]; changed = true; }
      });
    });
    scrapeNotes(rows[0]);
    if (changed) saveInbox();
    return changed;
  }

  function scrapeNotes(firstRow) {
    var top = firstRow.getBoundingClientRect().top;
    var notes = [];
    findRows().forEach(function (r) {
      if (r.closest('#dmf-inbox') || isThreadRow(r)) return;
      if (r.getBoundingClientRect().top >= top) return;
      var l = lines(r);
      var img = r.querySelector('img');
      notes.push({ bubble: l.length > 1 ? l[0] : '', label: l[l.length - 1], img: img ? img.src : '' });
    });
    if (notes.length) notesData = notes;
  }

  /** Scroll Instagram's hidden list from top to bottom once to load every chat. */
  function fullScan() {
    if (scanning || !onInbox()) return;
    // Scrolling the whole list makes Instagram load every page of chats;
    // do it at most once every 30 minutes per tab so we don't get throttled.
    if (Date.now() - (tabData().scanned || 0) < 30 * 60 * 1000) return;
    var rows = igThreadRows();
    if (!rows.length) return;
    scanning = true;
    scanAbort = false;
    var sc = igScroller(rows[0]);
    var isDoc = sc === document.scrollingElement || sc === document.documentElement;
    function setTop(v) { if (isDoc) window.scrollTo(0, v); else sc.scrollTop = v; }
    var seen = {}, steps = 0, still = 0, lastTop = -1, startTab = inboxTab;
    setTop(0);
    function step() {
      if (scanAbort || !onInbox() || currentIgTab() !== startTab) { scanning = false; scanAbort = false; return; }
      scrapeInbox(seen);
      var t = scrollTopOf(sc);
      var h = isDoc ? window.innerHeight : sc.clientHeight;
      if (t === lastTop) still++; else still = 0;
      lastTop = t;
      if (still >= 3 || steps++ > 80 || Object.keys(seen).length > 300) {
        // Done: forget chats that no longer exist, then back to the top.
        var data = tabData();
        if (still >= 3) {
          Object.keys(data.rows).forEach(function (n) {
            var r = data.rows[n];
            if (r.apiOnly && Date.now() - (r.apiAt || 0) < 30 * 60 * 1000) return;
            if (!seen[n]) delete data.rows[n];
          });
        }
        data.scanned = Date.now();
        saveInbox();
        setTop(0);
        scanning = false;
        renderInbox();
        return;
      }
      setTop(t + h * 0.85);
      renderInbox();
      setTimeout(step, 350);
    }
    setTimeout(step, 300);
  }

  // Instagram's own list of the newest chats, straight from its inbox data.
  // Fills in any chat the page hasn't drawn (new or unread ones included),
  // placed in Instagram's order among the rows we already have.
  var apiAt = {};
  function relTime(us) {
    var sec = Math.max(0, (Date.now() - us / 1000) / 1000);
    if (sec < 60) return 'now';
    if (sec < 3600) return Math.floor(sec / 60) + 'm';
    if (sec < 86400) return Math.floor(sec / 3600) + 'h';
    if (sec < 604800) return Math.floor(sec / 86400) + 'd';
    return Math.floor(sec / 604800) + 'w';
  }
  function apiPreview(t, viewer) {
    var it = (t.items || [])[0];
    if (!it) return '';
    var me = viewer && String(it.user_id) === String(viewer);
    var who = me ? 'You' : (((t.users || [])[0] || {}).full_name || '').split(' ')[0] || 'They';
    if (it.item_type === 'text' && it.text) return (me ? 'You: ' : '') + it.text;
    if (it.item_type === 'like') return who + ' sent a \u2764\ufe0f';
    return who + ' sent an attachment.';
  }
  function apiRefresh(force) {
    var tab = inboxTab;
    if (!window.fetch || (tab !== 'Primary' && tab !== 'General')) return;
    if (!force && Date.now() - (apiAt[tab] || 0) < 90000) return;
    apiAt[tab] = Date.now();
    fetch('/api/v1/direct_v2/inbox/?persistentBadging=true&limit=20&thread_message_limit=1&folder=' + (tab === 'Primary' ? 0 : 1),
      { credentials: 'include', headers: {
        'X-IG-App-ID': '936619743392459', 'X-CSRFToken': csrf(), 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (j) {
        var threads = j && j.inbox && j.inbox.threads;
        if (!threads || !threads.length) return;
        var viewer = j.viewer && j.viewer.pk;
        var data = inboxData[tab] || (inboxData[tab] = { rows: {}, scanned: 0 });
        var byId = {};
        Object.keys(data.rows).forEach(function (k) { if (data.rows[k].id) byId[data.rows[k].id] = k; });
        var list = threads.map(function (t) {
          var title = (t.thread_title || '').trim();
          var key = (t.thread_id && byId[t.thread_id]) || title;
          return { t: t, key: key };
        }).filter(function (x) { return x.key; });
        var changed = false;
        list.forEach(function (x) {
          var t = x.t, old = data.rows[x.key];
          var last = (t.items || [])[0];
          var seenBy = t.last_seen_at && viewer && t.last_seen_at[viewer];
          var unread = !!last && String(last.user_id) !== String(viewer) &&
            (t.read_state === 1 || (!!seenBy && seenBy.item_id !== last.item_id));
          if (old && !old.apiOnly) {
            // The page has drawn this chat: trust what it shows.
            if (!old.id && t.thread_id) { old.id = t.thread_id; changed = true; }
            return;
          }
          var users = t.users || [];
          var imgs = users.slice(0, 2).map(function (u) { return u.profile_pic_url; }).filter(Boolean);
          var entry = { name: x.key, preview: apiPreview(t, viewer), time: t.last_activity_at ? relTime(t.last_activity_at) : '',
            imgs: imgs, unread: unread, id: t.thread_id || '', y: old ? old.y : 0, apiOnly: true, apiAt: Date.now(),
            seenAt: Date.now() };
          if (!old || JSON.stringify([old.preview, old.time, old.unread, old.imgs]) !==
              JSON.stringify([entry.preview, entry.time, entry.unread, entry.imgs])) changed = true;
          data.rows[x.key] = entry;
          rememberCard(entry);
        });
        // Chats that should be among these newest ones but aren't have been
        // deleted (or moved to another tab): drop them from the list.
        var inList = {};
        list.forEach(function (x) { inList[x.key] = true; if (x.t.thread_id) inList['#' + x.t.thread_id] = true; });
        // Age (seconds) of the oldest of these chats; anything newer must be listed.
        var oldestAge = -1;
        threads.forEach(function (t) {
          if (t.last_activity_at) oldestAge = Math.max(oldestAge, (Date.now() - t.last_activity_at / 1000) / 1000);
        });
        var complete = j.inbox.has_older === false;
        if (oldestAge >= 0) Object.keys(data.rows).forEach(function (k) {
          var r = data.rows[k];
          // Only chats we know by id: names can differ between the page and this data.
          if (!r.id || inList[k] || inList['#' + r.id]) return;
          var age = ageOf(r.time);
          if (age === null) return;
          var m = /(\d+)\s*([smhdwy])/i.exec(r.time || '');
          var unit = m ? { s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }[m[2].toLowerCase()] : 0;
          var since = r.seenAt ? (Date.now() - r.seenAt) / 1000 : 0;
          if (complete || age + since + unit < oldestAge) { delete data.rows[k]; changed = true; }
        });
        // Place chats the page hasn't drawn just before the next one it has.
        for (var i = 0; i < list.length; i++) {
          var r = data.rows[list[i].key];
          if (!r.apiOnly) continue;
          var y = null;
          for (var k = i + 1; k < list.length && y === null; k++) {
            var nr = data.rows[list[k].key];
            if (!nr.apiOnly) y = nr.y - (k - i);
          }
          for (var k2 = i - 1; k2 >= 0 && y === null; k2--) {
            var pr = data.rows[list[k2].key];
            if (!pr.apiOnly) y = pr.y + (i - k2);
          }
          if (y === null) y = -1000 + i;
          if (r.y !== y) { r.y = y; changed = true; }
        }
        if (changed) { saveInbox(); renderInbox(); }
      })
      .catch(function () {});
  }

  // "9m", "15h", "2d", "24w" -> seconds ago (null if there's no time).
  function ageOf(time) {
    var t = String(time || '').trim();
    if (/^(now|just now)$/i.test(t)) return 0;
    var m = /(\d+)\s*([smhdwy])\b/i.exec(t);
    if (!m) return null;
    var unit = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }[m[2].toLowerCase()];
    return +m[1] * unit;
  }
  function lastActive(r) {
    if (r.ts) return r.ts;
    var a = ageOf(r.time);
    return a === null ? null : Date.now() - a * 1000;
  }

  // Newest chat first, by the time each row shows. Rows with the same time
  // (e.g. two at "2d") keep Instagram's order; rows without a time go last.
  function sortedRows() {
    var data = tabData();
    return Object.keys(data.rows).map(function (n) { return data.rows[n]; })
      .sort(function (a, b) {
        var ta = lastActive(a), tb = lastActive(b);
        if (ta !== null && tb !== null) {
          var ba = ageBucket(a), bb = ageBucket(b);
          if (ba !== bb) return ba - bb;
          return a.y - b.y;
        }
        if (ta !== null) return -1;
        if (tb !== null) return 1;
        return a.y - b.y;
      });
  }
  // Compare at the precision the row shows, so "2d" ties go by page order.
  function ageBucket(r) {
    var a = ageOf(r.time);
    if (a === null) return (Date.now() - (r.ts || 0)) / 1000;
    var m = /(\d+)\s*([smhdwy])/i.exec(r.time || '');
    var unit = m ? { s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }[m[2].toLowerCase()] : 1;
    // Age as of now: the shown age plus however long ago we read it.
    var since = r.seenAt ? (Date.now() - r.seenAt) / 1000 : 0;
    return Math.floor((a + since) / unit) * unit;
  }

  function reportUnread() {
    var report = sortedRows().map(function (r) { return { name: r.name, unread: !!r.unread }; });
    var sig = JSON.stringify(report);
    if (sig !== lastRowsSig) {
      lastRowsSig = sig;
      bridge(function (b) { b.inboxRows(sig); });
    }
  }

  // ------------------------------------------------------------ drawing
  var AV = 'width:56px;height:56px;border-radius:50%;object-fit:cover;background:#262C33;flex:none;';

  function avatarHtml(r) {
    var imgs = r.imgs || [];
    if (imgs.length >= 2) {
      return '<div style="position:relative;width:56px;height:56px;flex:none">' +
        '<img src="' + esc(imgs[0]) + '" style="position:absolute;left:0;top:0;width:40px;height:40px;border-radius:50%;object-fit:cover">' +
        '<img src="' + esc(imgs[1]) + '" style="position:absolute;right:0;bottom:0;width:40px;height:40px;border-radius:50%;object-fit:cover;border:2px solid #0C1014">' +
        '</div>';
    }
    return imgs.length ? '<img src="' + esc(imgs[0]) + '" style="' + AV + '">' : '<div style="' + AV + '"></div>';
  }

  function rowHtml(r) {
    var w = r.unread ? 700 : 400;
    return '<div class="dmf-row" data-name="' + esc(r.name) + '" style="display:flex;align-items:center;gap:14px;padding:9px 16px;">' +
      avatarHtml(r) +
      '<div style="flex:1;min-width:0">' +
      '<div style="font-weight:' + w + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(r.name) + '</div>' +
      '<div style="color:' + (r.unread ? '#F2F5F8' : '#A8B3BD') + ';font-weight:' + w + ';font-size:14px;margin-top:2px;display:flex;gap:4px">' +
      '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(r.preview) + '</span>' +
      (r.time ? '<span style="flex:none">· ' + esc(r.time) + '</span>' : '') + '</div></div>' +
      (r.unread ? '<div style="width:9px;height:9px;border-radius:50%;background:#3797F0;flex:none"></div>' : '') +
      '</div>';
  }

  function folderHtml(f) {
    return '<div class="dmf-folder" data-name="' + esc(f.name) + '" style="display:flex;align-items:center;gap:14px;padding:9px 16px;">' +
      '<div style="' + AV + 'display:flex;align-items:center;justify-content:center">' + folderIcon() + '</div>' +
      '<div style="flex:1;min-width:0"><div style="font-weight:' + (f.unread ? 700 : 400) + '">' + esc(f.name) + '</div>' +
      '<div style="color:#A8B3BD;font-size:14px;margin-top:2px">' + f.count + (f.count === 1 ? ' chat' : ' chats') +
      (f.unread ? ' · <b style="color:#F2F5F8">' + f.unread + ' new</b>' : '') + '</div></div>' +
      (f.unread ? '<div style="width:9px;height:9px;border-radius:50%;background:#3797F0;flex:none"></div>' : '') +
      '</div>';
  }

  function notesHtml() {
    if (hideNotes() || !notesData.length) return '';
    return '<div style="display:flex;gap:14px;overflow-x:auto;padding:12px 16px 4px">' +
      notesData.map(function (n, i) {
        return '<div class="dmf-note" data-i="' + i + '" style="flex:none;width:104px;text-align:center">' +
          '<div style="background:#262C33;border-radius:14px;padding:6px 8px;font-size:12px;line-height:15px;' +
          'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word">' +
          esc((n.bubble || '\u2026').replace(/(\.\.\.|\u2026)$/, '') + ((n.bubble || '').match(/(\.\.\.|\u2026)$/) ? '\u2026' : '')) + '</div>' +
          (n.img ? '<img src="' + esc(n.img) + '" style="width:64px;height:64px;border-radius:50%;object-fit:cover;margin-top:4px">' : '') +
          '<div style="font-size:12px;color:#A8B3BD;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(n.label) + '</div></div>';
      }).join('') + '</div>';
  }

  function ensureOverlay() {
    var o = document.getElementById('dmf-inbox');
    if (o || !document.body) return o;
    o = document.createElement('div');
    o.id = 'dmf-inbox';
    o.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#0C1014;color:#F2F5F8;' +
      'display:flex;flex-direction:column;font:16px -apple-system,Roboto,"Segoe UI",sans-serif;' +
      '-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;';
    var gear = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#F2F5F8" stroke-width="1.8" stroke-linecap="round">' +
      '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>';
    var pen = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#F2F5F8" stroke-width="1.8" stroke-linejoin="round">' +
      '<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z"/></svg>';
    var btn = 'width:44px;height:44px;border:0;background:none;padding:0;display:flex;align-items:center;justify-content:center;';
    o.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 8px 4px">' +
      '<button id="dmf-gear" style="' + btn + '">' + gear + '</button>' +
      '<div id="dmf-user" style="font-weight:700;font-size:20px"></div>' +
      '<button id="dmf-compose" style="' + btn + '">' + pen + '</button></div>' +
      // Tabs and search share one compact row, leaving more room for chats.
      '<div style="display:flex;align-items:center;gap:6px;padding:4px 12px 8px;border-bottom:1px solid #262C33">' +
      '<div id="dmf-tabs" style="display:flex;gap:6px;flex:1;min-width:0"></div>' +
      '<button id="dmf-search" aria-label="Search" style="' + btn + 'flex:none;width:38px;height:34px;border-radius:17px;background:#262C33">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#F2F5F8" stroke-width="2.2" stroke-linecap="round">' +
      '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg></button></div>' +
      '<div id="dmf-list" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding-bottom:16px"></div>';
    document.body.appendChild(o);

    o.querySelector('#dmf-gear').addEventListener('click', function () { bridge(function (b) { b.openSettings(); }); });
    o.querySelector('#dmf-compose').addEventListener('click', function () {
      var c = document.querySelector('svg[aria-label="New message"], svg[aria-label="Compose"], svg[aria-label="New Message"]');
      if (c) (c.closest('a, button, [role="button"]') || c).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    o.querySelector('#dmf-user').addEventListener('click', function () {
      var u = usernameFromHeader();
      if (!u) return;
      var leaves = document.querySelectorAll('span, div, h1, h2');
      for (var i = 0; i < leaves.length; i++) {
        if (!leaves[i].children.length && (leaves[i].textContent || '').trim() === u && !leaves[i].closest('#dmf-inbox')) {
          (leaves[i].closest('button, [role="button"], a') || leaves[i]).click();
          return;
        }
      }
    });
    o.querySelector('#dmf-search').addEventListener('click', function () {
      searchMode = true;
      updateOverlayVisibility();
      var input = document.querySelector('input[placeholder*="Search"], input[type="search"], input[aria-label*="Search"]');
      if (input) { input.focus(); input.click(); }
    });
    wireListGestures(o.querySelector('#dmf-list'));
    return o;
  }

  function renderTabs(o) {
    var tabs = ['Primary', 'General', 'Requests'];
    var el = o.querySelector('#dmf-tabs');
    var sig = inboxTab;
    if (el.getAttribute('data-sig') === sig) return;
    el.setAttribute('data-sig', sig);
    el.innerHTML = tabs.map(function (t) {
      var on = t === inboxTab;
      return '<div class="dmf-tab" data-tab="' + t + '" style="flex:1;text-align:center;padding:7px 0;font-weight:600;font-size:14px;' +
        'border-radius:17px;background:' + (on ? '#F2F5F8' : '#262C33') + ';color:' + (on ? '#0C1014' : '#F2F5F8') + '">' + t + '</div>';
    }).join('');
    Array.prototype.forEach.call(el.querySelectorAll('.dmf-tab'), function (t) {
      t.addEventListener('click', function () {
        var name = t.getAttribute('data-tab');
        if (name === 'Requests') {
          // Requests is its own page on Instagram's site: show it as it is.
          location.assign('/direct/requests/');
          return;
        }
        var ig = igTabEl(name);
        inboxTab = name;
        tabSwitchAt = Date.now();
        renderInbox();
        if (ig) ig.click();
        setTimeout(function () { scrapeInbox(); renderInbox(); fullScan(); }, 900);
      });
    });
  }

  /** Remember a chat's permanent id (from its /direct/t/ID link) for its row. */
  function learnId(name, id) {
    var changed = false;
    Object.keys(inboxData).forEach(function (tab) {
      var rows = inboxData[tab].rows || {};
      Object.keys(rows).forEach(function (k) {
        if (rows[k].id === id && k !== name) { delete rows[k]; changed = true; }
      });
      if (rows[name] && rows[name].id !== id) { rows[name].id = id; changed = true; }
    });
    if (changed) saveInbox();
  }

  // Ask Instagram's own inbox data (the same request its web page makes) for
  // every chat's permanent id, so a chat in a folder opens straight away by
  // its link instead of scrolling the hidden list down to find it.
  var idFetchAt = 0, idFetching = false;
  function csrf() {
    var m = /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie);
    return m ? m[1] : '';
  }
  function needIds() {
    return folders.some(function (f) { return (f.chats || []).some(function (c) { return !c.id; }); });
  }
  function fetchThreadIds(force) {
    if (idFetching || !window.fetch) return;
    var since = Date.now() - idFetchAt;
    if (since < 30 * 60 * 1000) return;
    if (!force) return;
    idFetching = true;
    idFetchAt = Date.now();
    var learned = [];
    var folderNames = {};
    folders.forEach(function (f) { (f.chats || []).forEach(function (c) { if (!c.id) folderNames[c.name] = true; }); });
    function page(folder, cursor, n, done) {
      var url = '/api/v1/direct_v2/inbox/?persistentBadging=true&limit=20&thread_message_limit=1' +
        (folder !== null ? '&folder=' + folder : '') + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
      fetch(url, { credentials: 'include', headers: {
        'X-IG-App-ID': '936619743392459', 'X-CSRFToken': csrf(), 'X-Requested-With': 'XMLHttpRequest' } })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (j) {
          var inbox = j && j.inbox;
          if (!inbox) { done(); return; }
          (inbox.threads || []).forEach(function (t) {
            var id = t.thread_id, title = (t.thread_title || '').trim();
            if (!id || !title) return;
            learned.push({ id: id, name: title });
            delete folderNames[title];
            if (!cardFor(id, title)) {
              var u = (t.users || [])[0] || {};
              var it = (t.items || [])[0] || {};
              rememberCard({ name: title, id: id, preview: it.text || '', time: '', unread: false,
                imgs: u.profile_pic_url ? [u.profile_pic_url] : [] });
            }
          });
          if (inbox.has_older && inbox.oldest_cursor && n < 3 && Object.keys(folderNames).length) {
            setTimeout(function () { page(folder, inbox.oldest_cursor, n + 1, done); }, 400);
          } else done();
        })
        .catch(function () { done(); });
    }
    page(0, null, 0, function () {
      page(1, null, 0, function () {
        idFetching = false;
        if (!learned.length) return;
        learned.forEach(function (x) {
          Object.keys(inboxData).forEach(function (tab) {
            var r = (inboxData[tab].rows || {})[x.name];
            if (r && !r.id) r.id = x.id;
          });
        });
        saveInbox();
        var json = JSON.stringify(learned);
        bridge(function (b) { if (b.chatIds) b.chatIds(json); });
      });
    });
  }


  function forgetThread(id) {
    if (!id) return;
    var changed = false;
    Object.keys(inboxData).forEach(function (tab) {
      var rows = inboxData[tab].rows || {};
      Object.keys(rows).forEach(function (k) { if (rows[k].id === id) { delete rows[k]; changed = true; } });
    });
    if (changed) { saveInbox(); lastRenderSig = ''; try { renderInbox(); } catch (e) {} }
  }
  window.__dmfTab = function () { return inboxTab; };
  // Instagram's own "Move to General / Primary" for a chat.
  window.__dmfMoveThread = function (id, folder, name) {
    if (!id) {
      var r = tabData().rows[name];
      id = (r && r.id) || ((cardFor('', name) || {}).id) || '';
    }
    if (!id) {
      bridge(function (b) { b.notice('Open this chat once, then try again (DM Focus needs its id).'); });
      return;
    }
    fetch('/api/v1/direct_v2/threads/' + id + '/move/', {
      method: 'POST', credentials: 'include',
      headers: { 'X-IG-App-ID': '936619743392459', 'X-CSRFToken': csrf(), 'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'folder=' + folder
    }).then(function (res) {
      return res.text().then(function (t) { return { ok: res.ok && /"ok"/.test(t), text: res.status + ' ' + t.slice(0, 160) }; });
    }).then(function (x) {
      if (!x.ok) { bridge(function (b) { b.notice('Instagram didn\u2019t move the chat: ' + x.text); }); return; }
      forgetThread(id);
      apiAt = {};
    }).catch(function (e) { bridge(function (b) { b.notice('Couldn\u2019t reach Instagram: ' + e); }); });
  };

  /** Which folder a row belongs to: by chat id first, display name as a fallback. */
  function folderOf(r) {
    for (var i = 0; i < folders.length; i++) {
      var chats = folders[i].chats || [];
      for (var j = 0; j < chats.length; j++) {
        if ((chats[j].id && r.id && chats[j].id === r.id) || chats[j].name === r.name) return folders[i];
      }
    }
    return null;
  }

  // When a sorted chat is renamed, its id still matches: tell the app the new name.
  function syncRenames(rows) {
    folders.forEach(function (f) {
      (f.chats || []).forEach(function (c) {
        if (!c.id) return;
        rows.forEach(function (r) {
          if (r.id === c.id && r.name !== c.name) {
            var oldName = c.name;
            c.name = r.name;
            bridge(function (b) { b.chatRenamed(r.id, r.name, oldName); });
          }
        });
      });
    });
  }

  function folderChats(name) {
    for (var i = 0; i < folders.length; i++) if (folders[i].name === name) return folders[i].chats || [];
    return [];
  }

  function renderFolderPage(o) {
    // Look in every tab's list (live first), then the saved chat cards.
    var all = {}, byId = {};
    ['Requests', 'General', 'Primary'].forEach(function (tab) {
      var rs = inboxData[tab] && inboxData[tab].rows || {};
      Object.keys(rs).forEach(function (k) { all[k] = rs[k]; if (rs[k].id) byId[rs[k].id] = rs[k]; });
    });
    var rows = folderChats(openFolder).map(function (c, i) {
      var live = (c.id && byId[c.id]) || all[c.name];
      if (live) return live;
      var card = cardFor(c.id, c.name);
      var r = { name: c.name, preview: '', time: '', imgs: [], unread: false, id: c.id };
      if (card) { r.preview = card.preview; r.time = card.time; r.imgs = card.imgs || []; r.unread = card.unread; }
      r.y = 1e9 + i;
      return r;
    }).sort(function (a, b) {
      if (!!a.unread !== !!b.unread) return a.unread ? -1 : 1;
      return a.y - b.y;
    });
    var sig = JSON.stringify(['folder', openFolder, rows]);
    if (sig === lastRenderSig) return;
    lastRenderSig = sig;
    var list = o.querySelector('#dmf-list');
    list.innerHTML =
      '<div class="dmf-back" style="display:flex;align-items:center;gap:10px;padding:14px 16px;font-weight:700;font-size:20px">' +
      '<span style="font-size:26px">\u2039</span>' + esc(openFolder) + '</div>' +
      (rows.length ? rows.map(rowHtml).join('') :
        '<div style="padding:40px 24px;text-align:center;color:#A8B3BD">No chats here yet. Hold a chat in your inbox to move it here.</div>');
    list.scrollTop = 0;
  }

  function showFolder(name) {
    openFolder = name;
    lastRenderSig = '';
    bridge(function (b) { b.categoryView(!!name); });
    renderInbox();
  }

  window.__dmfCloseCategory = function () { showFolder(null); };

  function renderInbox() {
    if (!onInbox()) return;
    var o = ensureOverlay();
    if (!o) return;
    var bar = o.querySelector('#dmf-tabs');
    if (bar && bar.parentElement) bar.parentElement.style.display = openFolder ? 'none' : 'flex';
    if (openFolder) {
      if (!folders.some(function (f) { return f.name === openFolder; })) { openFolder = null; }
      else { renderFolderPage(o); return; }
    }
    var u = usernameFromHeader() || rememberedUser;
    var userEl = o.querySelector('#dmf-user');
    if (u && userEl.textContent !== u + ' \u2304') userEl.textContent = u + ' \u2304';
    renderTabs(o);

    var rows = sortedRows();
    var unread = [], read = [];
    syncRenames(rows);
    rows.forEach(function (r) {
      if (r.unread) unread.push(r);
      else if (!folderOf(r)) read.push(r);
    });
    if (listBusy()) {
      if (!renderPending) {
        renderPending = true;
        setTimeout(function () { renderPending = false; renderInbox(); }, 300);
      }
      return;
    }
    var sigRows = rows.map(function (r) { return [r.name, r.preview, r.time, r.unread, r.imgs, r.id]; });
    var sig = JSON.stringify([inboxTab, sigRows, folders, notesData, hideNotes(),
      rows.length ? 0 : [Date.now() - tabSwitchAt > 3500, igEmptyText()]]);
    if (sig === lastRenderSig) return;
    lastRenderSig = sig;
    var list = o.querySelector('#dmf-list');
    var keep = list.scrollTop;
    var html = notesHtml() + unread.map(rowHtml).join('');
    if (inboxTab === 'Primary') {
      // New categories are made by holding a chat, so no separate button here.
      html += folders.map(folderHtml).join('');
    }
    html += read.map(rowHtml).join('');
    if (!rows.length) {
      var waited = Date.now() - tabSwitchAt > 3500;
      var empty = igEmptyText();
      if (empty || (waited && inboxTab === 'Requests' && !igThreadRows().length && !document.querySelector('[role="progressbar"], svg[aria-label="Loading..."]'))) {
        html += '<div style="padding:40px 24px;text-align:center;color:#A8B3BD">' +
          esc(empty || (inboxTab === 'Requests' ? 'No message requests' : 'No chats here')) + '</div>';
      } else if (waited) {
        html += '<div style="padding:40px 24px;text-align:center;color:#A8B3BD">Still loading\u2026</div>' +
          '<div class="dmf-passthrough" style="margin:0 auto;width:fit-content;padding:10px 18px;border-radius:20px;background:#262C33;color:#F2F5F8">Show Instagram\u2019s view</div>';
      } else {
        html += '<div style="padding:40px 24px;text-align:center;color:#A8B3BD">Loading your chats\u2026</div>';
      }
    }
    list.innerHTML = html;
    list.scrollTop = keep;
    reportUnread();
  }

  function updateOverlayVisibility() {
    var o = document.getElementById('dmf-inbox');
    var dialog = false;
    var ds = document.querySelectorAll('[role="dialog"]');
    for (var i = 0; i < ds.length; i++) {
      if (ds[i].closest('#dmf-inbox')) continue;
      var dr = ds[i].getBoundingClientRect();
      if (dr.width > 50 && dr.height > 50 && getComputedStyle(ds[i]).visibility !== 'hidden') { dialog = true; break; }
    }
    var show = onInbox() && !searchMode && !dialog;
    if (!o) { if (show) renderInbox(); return; }
    o.style.display = show ? 'flex' : 'none';
  }

  window.__dmfInboxHome = function () {
    searchMode = false;
    updateOverlayVisibility();
  };

  // ---------------------------------------------------------- opening rows
  function findIgRowByName(name) {
    var rows = igThreadRows();
    for (var i = 0; i < rows.length; i++) if (lines(rows[i])[0] === name) return rows[i];
    return null;
  }

  function openRow(name) {
    var r = tabData().rows[name] || (inboxData.Primary && inboxData.Primary.rows[name]) ||
      (inboxData.General && inboxData.General.rows[name]);
    if (!r && openFolder) {
      folderChats(openFolder).forEach(function (c) { if (c.name === name && c.id) r = { id: c.id, y: 0 }; });
    }
    try { sessionStorage.setItem('dmfLastRow', JSON.stringify({ name: name, t: Date.now() })); } catch (e) {}
    // Stop the background scan so it can't scroll the chat away again.
    if (scanning) scanAbort = true;
    var ig = findIgRowByName(name);
    if (ig) { ig.click(); return; }
    var id = (r && r.id) || '';
    if (!id) {
      folders.forEach(function (f) { (f.chats || []).forEach(function (c) { if (c.name === name && c.id) id = c.id; }); });
    }
    if (!id) { var cd = cardFor('', name); if (cd && cd.id) id = cd.id; }
    if (id) { location.assign('/direct/t/' + id + '/'); return; }
    // Scroll Instagram's hidden list to where the chat was, then keep
    // looking for it (searching around that spot) until it appears.
    var any = igThreadRows()[0];
    if (!any || !r) return;
    var sc = igScroller(any);
    var isDoc = sc === document.scrollingElement || sc === document.documentElement;
    function setTop(v) { v = Math.max(0, v); if (isDoc) window.scrollTo(0, v); else sc.scrollTop = v; }
    var h = isDoc ? window.innerHeight : sc.clientHeight;
    var offsets = [0, -0.6, 0.6, -1.2, 1.2, -2, 2, -3, 3];
    var tries = 0;
    function attempt() {
      if (!onInbox()) return;
      var found = findIgRowByName(name);
      if (found) { found.click(); return; }
      if (tries >= offsets.length * 2) return;
      if (tries % 2 === 0) setTop(r.y - 200 + offsets[tries / 2] * h);
      tries++;
      setTimeout(attempt, 200);
    }
    attempt();
  }

  // Tap Instagram's own note (bubble, picture, then the whole item) so its
  // note editor or viewer opens; our inbox hides itself while that's open.
  function tapNote(note) {
    if (!note) return;
    var leaves = document.querySelectorAll('span, div');
    var targets = [];
    for (var i = 0; i < leaves.length; i++) {
      var el = leaves[i];
      if (el.children.length || el.closest('#dmf-inbox')) continue;
      var t = (el.textContent || '').trim();
      if (t && (t === note.bubble || t === note.label)) targets.push(el);
    }
    var tapped = false;
    targets.forEach(function (el) {
      if (tapped) return;
      var c = el.closest('[role="button"], button, a') || el;
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (type) {
        c.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      });
      c.click();
      tapped = true;
    });
    // If nothing opened, also try the note's picture.
    setTimeout(function () {
      if (onInbox() && !document.querySelector('[role="dialog"]')) {
        var imgs = document.querySelectorAll('img');
        for (var j = 0; j < imgs.length; j++) {
          if (imgs[j].src === note.img && !imgs[j].closest('#dmf-inbox')) {
            (imgs[j].closest('[role="button"], button, a') || imgs[j]).click();
            break;
          }
        }
      }
    }, 600);
  }

  function wireListGestures(list) {
    var timer = null, start = null, held = false;
    list.addEventListener('touchstart', function () { touching = true; }, { passive: true });
    ['touchend', 'touchcancel'].forEach(function (ev) {
      list.addEventListener(ev, function () { touching = false; touchBusyUntil = Date.now() + 700; }, { passive: true });
    });
    list.addEventListener('scroll', function () { touchBusyUntil = Math.max(touchBusyUntil, Date.now() + 500); }, { passive: true });
    list.addEventListener('touchstart', function (e) {
      held = false;
      var row = e.target.closest('.dmf-row');
      if (!row) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        held = true;
        var name = row.getAttribute('data-name');
        var r = tabData().rows[name];
        try { navigator.vibrate && navigator.vibrate(15); } catch (err) {}
        bridge(function (b) { b.rowLongPress(r && r.id || '', name); });
      }, 500);
    }, { passive: true });
    list.addEventListener('touchmove', function (e) {
      if (!timer || !start) return;
      var t = e.touches[0];
      if (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10) { clearTimeout(timer); timer = null; }
    }, { passive: true });
    ['touchend', 'touchcancel'].forEach(function (ev) {
      list.addEventListener(ev, function () { clearTimeout(timer); timer = null; }, { passive: true });
    });
    list.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) {
      if (held) { held = false; return; }
      var row = e.target.closest('.dmf-row');
      if (row) { openRow(row.getAttribute('data-name')); return; }
      if (e.target.closest('.dmf-back')) { showFolder(null); return; }
      if (e.target.closest('.dmf-passthrough')) { searchMode = true; updateOverlayVisibility(); return; }
      var f = e.target.closest('.dmf-folder');
      if (f) { showFolder(f.getAttribute('data-name')); return; }
      if (e.target.closest('.dmf-newcat')) { bridge(function (b) { b.newCategory(); }); return; }
      var n = e.target.closest('.dmf-note');
      if (n) tapNote(notesData[+n.getAttribute('data-i')]);
    });
    // Hold a folder to manage it.
    var ftimer = null;
    list.addEventListener('touchstart', function (e) {
      var f = e.target.closest('.dmf-folder');
      if (!f) return;
      ftimer = setTimeout(function () {
        held = true;
        bridge(function (b) { b.manageCategory(f.getAttribute('data-name')); });
      }, 550);
    }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) {
      list.addEventListener(ev, function () { clearTimeout(ftimer); }, { passive: true });
    });
  }

  // ------------------------------------------------------------- driving
  var lastInbox = false;
  var scrapeQueued = false;
  function inboxTick() {
    var now = onInbox();
    if (!now && openFolder) { openFolder = null; bridge(function (b) { b.categoryView(false); }); }
    if (now && !lastInbox) {
      searchMode = false;
      // Arrived at the inbox: draw from memory straight away, then refresh.
      renderInbox();
      setTimeout(fullScan, 800);
      setTimeout(function () { apiRefresh(true); }, 600);
      setTimeout(function () { fetchThreadIds(needIds()); }, 300);
    }
    lastInbox = now;
    if (!now) { updateOverlayVisibility(); return; }
    if (!document.hidden) apiRefresh(false);
    if (!scanning && scrapeInbox()) renderInbox();
    else renderInbox();
    updateOverlayVisibility();
  }
  function queueInboxTick() {
    if (scrapeQueued) return;
    scrapeQueued = true;
    setTimeout(function () { scrapeQueued = false; try { inboxTick(); } catch (e) {} }, 250);
  }
  setInterval(function () { try { inboxTick(); } catch (e) {} }, 1000);
  (function watch() {
    if (!document.body) { setTimeout(watch, 50); return; }
    new MutationObserver(function (muts) {
      if (!onInbox()) return;
      for (var i = 0; i < muts.length; i++) {
        var t = muts[i].target;
        if (t.nodeType === 3) t = t.parentElement;
        if (t && t.closest && t.closest('#dmf-inbox')) continue;
        queueInboxTick();
        return;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  })();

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
    'html.dmf-feedcats-on body { padding-top: 56px !important; }' +
    'html.dmfocus-create body * { visibility: hidden !important; }' +
    'html.dmfocus-create .dmfocus-keep, html.dmfocus-create .dmfocus-keep *,' +
    'html.dmfocus-create [role="dialog"], html.dmfocus-create [role="dialog"] *,' +
    'html.dmfocus-create [role="menu"], html.dmfocus-create [role="menu"] *,' +
    'html.dmfocus-create [role="listbox"], html.dmfocus-create [role="listbox"] *,' +
    'html.dmfocus-create #dmfocus-create-hint, html.dmfocus-create #dmfocus-create-hint *,' +
    'html.dmfocus-create #dmf-posting' +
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

  // Instagram puts the like/comment/share column (and the mute button) on
  // the picture's right edge, where the picture's own box cuts them in half.
  // Slide them left until they sit fully inside the picture.
  function clipRightOf(el) {
    var right = window.innerWidth;
    for (var a = el; a && a !== document.documentElement; a = a.parentElement) {
      var cs = getComputedStyle(a);
      if (cs.overflow !== 'visible' || cs.overflowX !== 'visible' || cs.clipPath !== 'none') {
        right = Math.min(right, a.getBoundingClientRect().right);
      }
    }
    return right;
  }
  function slideInside(el, right, media) {
    // Never move anything that holds the picture itself: moving it moves the
    // edge we measure against, and the whole story drifted off screen.
    if (media && (el.contains(media) || el === document.body)) {
      if (el.hasAttribute('data-dmf-shift')) {
        el.removeAttribute('data-dmf-shift');
        el.style.removeProperty('translate');
      }
      return;
    }
    var applied = +(el.getAttribute('data-dmf-shift') || 0);
    var natural = el.getBoundingClientRect().right + applied;
    var need = Math.min(120, Math.max(0, Math.ceil(natural - right + 6)));
    if (need === applied) return;
    el.setAttribute('data-dmf-shift', String(need));
    el.style.setProperty('translate', need ? (-need) + 'px 0' : 'none', 'important');
  }
  // Instagram sizes the viewer box from the screen height (9:16), pinned to
  // the left, so on tall phones it stops short of the right edge and cuts off
  // the reel's buttons. Stretch that box to the full width.
  function fillWidth(media) {
    var W = window.innerWidth;
    for (var a = media.tagName === "VIDEO" ? media : media.parentElement, n = 0; a && a !== document.body && n < 14; a = a.parentElement, n++) {
      if (a.hasAttribute('data-dmf-wide')) continue;
      var r = a.getBoundingClientRect();
      if (r.left > 2 || r.right >= W - 4 || r.right < W * 0.7) continue;
      a.setAttribute('data-dmf-wide', '1');
      a.style.setProperty('width', W + 'px', 'important');
      a.style.setProperty('max-width', 'none', 'important');
      a.style.setProperty('min-width', W + 'px', 'important');
    }
  }
  function fixStoryButtons() {
    var onStories = location.pathname.indexOf('/stories/') === 0;
    var media = biggestMedia(document);
    if (!media) return;
    // A reel opened from a chat plays full screen outside /stories/ too.
    if (!onStories && !(media.tagName === 'VIDEO' &&
        media.getBoundingClientRect().height > window.innerHeight * 0.6)) return;
    fillWidth(media);
    var right = Math.min(clipRightOf(media), media.getBoundingClientRect().right);
    var like = document.querySelector('svg[aria-label="Like"], svg[aria-label="Unlike"]');
    if (like) {
      var col = like, found = false;
      for (var n = 0; col && n < 12; n++, col = col.parentElement) {
        if (col.querySelector('svg[aria-label="Comment"]')) { found = true; break; }
      }
      if (found && col !== document.body) slideInside(col, right, media);
    }
    var sound = document.querySelectorAll('svg[aria-label]');
    for (var i = 0; i < sound.length; i++) {
      if (!/audio|mute|sound|volume/i.test(sound[i].getAttribute('aria-label'))) continue;
      var b = sound[i].closest('[role="button"], button') || sound[i];
      slideInside(b, right, media);
    }
  }
  setInterval(function () { try { fixStoryButtons(); } catch (e) {} }, 300);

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

  // With a story already live, tapping "Your story" just plays it. So first
  // look for Instagram's own file picker for stories (or the small "+" on
  // your picture) and use that to start a new one.
  function storyFileInput(t) {
    for (var a = t, n = 0; a && n < 12; a = a.parentElement, n++) {
      var ins = a.querySelectorAll ? a.querySelectorAll('input[type="file"]') : [];
      for (var i = 0; i < ins.length; i++) {
        var acc = ins[i].getAttribute('accept') || '';
        if (!acc || /image/.test(acc)) return ins[i];
      }
    }
    // Otherwise any image picker on the page that isn't inside a dialog.
    var all = document.querySelectorAll('input[type="file"]');
    for (var j = 0; j < all.length; j++) {
      var ac = all[j].getAttribute('accept') || '';
      if ((!ac || /image/.test(ac)) && !all[j].closest('[role="dialog"]')) return all[j];
    }
    return null;
  }
  function describeStoryTarget(t) {
    var ins = document.querySelectorAll('input[type="file"]');
    var acc = [];
    for (var i = 0; i < ins.length; i++) acc.push(ins[i].getAttribute('accept') || 'any');
    var a = t && t.closest && t.closest('a[href]');
    return 'Pickers on page: ' + ins.length + (acc.length ? ' (' + acc.join(' | ').slice(0, 120) + ')' : '') +
      '. Story button: ' + (t ? (t.tagName.toLowerCase() + (a ? ' \u2192 ' + a.getAttribute('href') : '') +
      ' "' + ((t.getAttribute && t.getAttribute('aria-label')) || (t.innerText || '').trim()).slice(0, 40) + '"') : 'none');
  }
  function storyPlus(t) {
    var els = t.querySelectorAll ? t.querySelectorAll('[aria-label], svg') : [];
    for (var i = 0; i < els.length; i++) {
      var lab = els[i].getAttribute('aria-label') || '';
      if (/^(plus|add|add to story|new story|create)/i.test(lab)) return els[i].closest('[role="button"], button') || els[i];
    }
    return null;
  }
  var storyTapAt = 0;
  var createNote = '';
  function tapStory() {
    var t = createTargets.story;
    if (!t) return;
    createNote = '';
    bridge(function (b) { b.storyRequested(); });
    storyTapAt = Date.now();
    var input = storyFileInput(t);
    if (input) { input.click(); return; }
    var plus = storyPlus(t);
    if (plus) { plus.click(); return; }
    // The button leads to your live story: don't open it, say what we found.
    var link = t.closest && t.closest('a[href*="/stories/"]');
    if (link || (t.querySelector && t.querySelector('a[href*="/stories/"]'))) {
      storyTapAt = 0;
      createNote = 'Couldn\u2019t find Instagram\u2019s \u201cnew story\u201d picker while a story is live. ' +
        'Please screenshot this for me. ' + describeStoryTarget(t);
      return;
    }
    var img = t.querySelector && t.querySelector('img');
    (img || t).click();
  }
  // If Instagram played your live story instead, come straight back.
  setInterval(function () {
    if (!storyTapAt || Date.now() - storyTapAt > 6000) return;
    if (location.pathname.indexOf('/stories/') === 0 && inCreateMode()) {
      storyTapAt = 0;
      storyBounce = true;
      createNote = 'Instagram opened your live story instead of a new one. Please screenshot this for me. ' +
        describeStoryTarget(createTargets.story);
      history.back();
    }
  }, 200);

  // Instagram's "New post" can open a small menu (Post / Live / ...) first
  // instead of the photo picker. Our panel used to cover that menu, so the
  // button looked dead. Now we step aside, tap "Post" in that menu for you,
  // and say what we found if nothing opens.
  var postTapAt = 0, postMenuDone = false, pickerOpened = false;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && postTapAt && Date.now() - postTapAt < 8000) pickerOpened = true;
  });
  function postMenuItem() {
    var leaves = document.querySelectorAll('span, div, a, button');
    for (var i = 0; i < leaves.length; i++) {
      var el = leaves[i];
      if (el.children.length > 1) continue;
      if (!/^Post$/i.test((el.textContent || '').trim())) continue;
      if (el.closest('#dmfocus-create-hint, article')) continue;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      var c = clickable(el);
      if (createTargets.post && (c === createTargets.post || createTargets.post.contains(c))) continue;
      return c;
    }
    return null;
  }
  function tapPost() {
    var t = createTargets.post;
    if (!t) return;
    createNote = '';
    postTapAt = Date.now();
    postMenuDone = false;
    pickerOpened = false;
    t.click();
  }
  setInterval(function () {
    if (!postTapAt) return;
    var age = Date.now() - postTapAt;
    if (pickerOpened || age > 8000) { postTapAt = 0; return; }
    if (!postMenuDone) {
      var item = postMenuItem();
      if (item) { postMenuDone = true; item.click(); return; }
    }
    if (age > 3500 && !document.querySelector('[role="dialog"]') &&
        (location.pathname === '/' || location.pathname === '')) {
      var t = createTargets.post;
      var a = t && t.closest && t.closest('a[href]');
      var ins = document.querySelectorAll('input[type="file"]');
      var acc = [];
      for (var i = 0; i < ins.length; i++) acc.push(ins[i].getAttribute('accept') || 'any');
      createNote = 'Instagram\u2019s post screen didn\u2019t open. Please screenshot this for me. Post button: ' +
        (t ? t.tagName.toLowerCase() + (a ? ' \u2192 ' + a.getAttribute('href') : '') + ' "' +
          ((t.getAttribute('aria-label') || t.innerText || '').trim()).slice(0, 30) + '"' : 'none') +
        '. Menu: ' + (postMenuDone ? 'tapped Post' : 'none seen') +
        '. Pickers: ' + ins.length + (acc.length ? ' (' + acc.join(' | ').slice(0, 120) + ')' : '');
      postTapAt = 0;
    }
  }, 150);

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
    var dialogOpen = !!document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') ||
      (postTapAt && Date.now() - postTapAt < 3500);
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
    if (st) st.textContent = createNote || ((createTargets.story && createTargets.post) ? '' : 'Loading\u2026');
    // A repost from the share menu: open the story upload by itself.
    if (/(^|[?&])dmf_autostory=1/.test(location.search) && createTargets.story && !autoStoryDone) {
      autoStoryDone = true;
      tapStory();
    }
  }
  var autoStoryDone = false;
  setInterval(sweepCreate, 500);

  // ------------------------------------------------- repost to your story
  // Instagram's mobile site has no "Add to story" in its share menu. When
  // the share menu is open we show our own button; it closes the menu, and
  // the app copies the post's picture into the story editor.
  var shareContext = null;
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest || t.closest('#dmf-repost')) return;
    var btn = t.closest('[role="button"], button, a, svg');
    if (!btn) return;
    var svg = btn.matches('svg[aria-label]') ? btn : btn.querySelector('svg[aria-label]');
    var lab = (svg && svg.getAttribute('aria-label')) || btn.getAttribute('aria-label') || '';
    if (/^(Share|Share Post|Send post|Direct)$/i.test(lab.trim())) shareContext = btn;
  }, true);

  function biggestMedia(root) {
    var vw = window.innerWidth, vh = window.innerHeight, best = null, bestA = 0;
    var els = (root || document).querySelectorAll('video, img');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest('#dmf-inbox, [role="dialog"]')) continue;
      var r = el.getBoundingClientRect();
      var w = Math.min(r.right, vw) - Math.max(r.left, 0);
      var h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
      if (w < 120 || h < 120) continue;
      if (w * h > bestA) { bestA = w * h; best = el; }
    }
    return best;
  }

  function postAuthor(around) {
    var m = /^\/stories\/([^\/]+)/.exec(location.pathname);
    if (m) return m[1];
    var scope = around;
    for (var n = 0; scope && n < 12; n++, scope = scope.parentElement) {
      var links = scope.querySelectorAll('a[href]');
      for (var i = 0; i < links.length; i++) {
        var u = /^\/([A-Za-z0-9._]{1,30})\/$/.exec(links[i].getAttribute('href') || '');
        if (u && (links[i].textContent || '').trim() === u[1]) return u[1];
      }
    }
    return '';
  }

  function shareDialog() {
    var ds = document.querySelectorAll('[role="dialog"]');
    for (var i = 0; i < ds.length; i++) {
      var leaves = ds[i].querySelectorAll('span, div, h1, h2');
      for (var j = 0; j < leaves.length; j++) {
        if (leaves[j].children.length) continue;
        if (/^(Copy link|Share to\.?\.?\.?|Share)$/i.test((leaves[j].textContent || '').trim())) return ds[i];
      }
    }
    return null;
  }

  function closeDialog(d) {
    var close = d.querySelector('svg[aria-label="Close"]');
    if (close) { (close.closest('[role="button"], button') || close).click(); return; }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
  }

  function startRepost() {
    var d = shareDialog();
    var ctx = shareContext;
    if (d) closeDialog(d);
    setTimeout(function () {
      // Look near the share button first (feed-style pages), then the page.
      var media = null, scope = ctx;
      for (var n = 0; scope && n < 15 && !media; n++, scope = scope.parentElement) media = biggestMedia(scope);
      if (!media) media = biggestMedia(document);
      var left = 0, top = 0, w = 0, h = 0, author = '';
      if (media) {
        var r = media.getBoundingClientRect();
        var vw = window.innerWidth, vh = window.innerHeight;
        left = Math.max(r.left, 0); top = Math.max(r.top, 0);
        w = Math.min(r.right, vw) - left; h = Math.min(r.bottom, vh) - top;
        author = postAuthor(media);
      }
      // Ask Instagram for the post's video file, so a reel can go up as a video.
      mediaInfo(mediaIdNear(ctx || media), function (info) {
        var a = (info && info.author) || author;
        var v = (info && info.video) || '';
        bridge(function (b) { b.repostToStory(left, top, w, h, a, v); });
      });
    }, 600);
  }

  // Instagram's short post codes (/reel/CODE/) are the post's number written
  // in a 64-letter alphabet.
  function codeToId(code) {
    if (typeof BigInt === 'undefined') return '';
    var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var n = BigInt(0);
    code = code.slice(0, 11);
    for (var i = 0; i < code.length; i++) {
      var k = abc.indexOf(code[i]);
      if (k < 0) return '';
      n = n * BigInt(64) + BigInt(k);
    }
    return n.toString();
  }

  function mediaIdNear(el) {
    var re = /\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/;
    var m = re.exec(location.pathname);
    if (m) return codeToId(m[1]);
    var st = /^\/stories\/[^\/]+\/(\d+)/.exec(location.pathname);
    if (st) return st[1];
    for (var s2 = el, n = 0; s2 && n < 15; s2 = s2.parentElement, n++) {
      var links = s2.querySelectorAll ? s2.querySelectorAll('a[href*="/reel/"], a[href*="/p/"]') : [];
      for (var i = 0; i < links.length; i++) {
        var lm = re.exec(links[i].getAttribute('href') || '');
        if (lm) return codeToId(lm[1]);
      }
    }
    return '';
  }

  function mediaInfo(id, cb) {
    if (!id || !window.fetch) { cb(null); return; }
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; cb(null); } }, 6000);
    fetch('/api/v1/media/' + id + '/info/', { credentials: 'include', headers: {
      'X-IG-App-ID': '936619743392459', 'X-CSRFToken': csrf(), 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (j) {
        var it = j && j.items && j.items[0];
        if (it && it.carousel_media && it.carousel_media.length && !it.video_versions) it = it.carousel_media[0];
        var info = null;
        if (it) {
          var vv = it.video_versions || [];
          info = { video: vv.length ? vv[0].url : '', author: (j.items[0].user && j.items[0].user.username) || '' };
        }
        if (!done) { done = true; clearTimeout(timer); cb(info); }
      })
      .catch(function () { if (!done) { done = true; clearTimeout(timer); cb(null); } });
  }

  function sweepRepost() {
    var d = shareDialog();
    var btn = document.getElementById('dmf-repost');
    if (!d) { if (btn) btn.remove(); return; }
    if (btn || !document.body) return;
    btn = document.createElement('button');
    btn.id = 'dmf-repost';
    btn.textContent = 'Add to your story';
    btn.style.cssText = 'position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483647;' +
      'padding:12px 22px;border:0;border-radius:22px;background:#0095F6;color:#fff;' +
      'font:600 16px -apple-system,Roboto,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4)';
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      btn.remove();
      startRepost();
    });
    document.body.appendChild(btn);
  }
  setInterval(function () { try { sweepRepost(); } catch (e) {} }, 400);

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
  // (settings gear now lives in the DM Focus inbox header)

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

  var lastFileChange = 0;
  window.__dmfPicked = function (n) {
    var at = Date.now();
    setTimeout(function () {
      if (lastFileChange >= at - 500) return;
      bridge(function (b) {
        if (b.notice) b.notice('The app handed ' + n + ' photo(s) to Instagram, but the page never received them.');
      });
    }, 3000);
  };

  // Chat photos: report what happened after you pick one, so a failed send
  // isn't silent.
  document.addEventListener('change', function (e) {
    var inp = e.target;
    if (!inp || inp.type !== 'file') return;
    lastFileChange = Date.now();
    if (location.pathname.indexOf('/direct/') !== 0) return;
    var files = inp.files || [];
    var desc = files.length ? Array.prototype.map.call(files, function (f) {
      return (f.type || 'no type') + ', ' + Math.round(f.size / 1024) + ' KB';
    }).join('; ') : 'nothing';
    var startedBefore = uploads.started;
    setTimeout(function () {
      // Instagram puts the photo in the tray and waits for you to tap send,
      // so only speak up if it actually refused an upload, or dropped a
      // video it didn't want.
      if (!uploads.failed) return;
      var msg = 'Photo picked (' + desc + ') but Instagram ' +
        (uploads.failed ? 'refused it: ' + uploads.log.slice(-2).join(' / ') : 'didn\u2019t start sending it.');
      uploads.failed = false;
      bridge(function (b) { if (b.notice) b.notice(msg); });
    }, 8000);
  }, true);

  addStyle();
  document.addEventListener('DOMContentLoaded', addStyle);
  setInterval(function () { addStyle(); markReel(); }, 1000);
})();
