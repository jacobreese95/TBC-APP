/* TBC App – direct messages page (conversation list, new-message picker, 1:1 thread, unread, Seen) */
(function () {
  var C = window.TBCComms;
  var profile = null, myUid = null, myName = '';
  var directory = [], dirByUid = {};
  var allMsgs = [], readMap = {};
  var threadUnsub = null, readsUnsub = null;
  var currentOther = null, currentCid = null;
  var threadMsgs = [], threadReads = {};
  var sending = false;
  var UNAVAILABLE_TEXT = "This person can't receive messages right now.";
  // Recipient availability for the open thread: null = still checking / unknown, true, false.
  var recipientOk = null, recipientSeq = 0, recipientDenied = false;

  function isPermissionDenied(e) {
    return !!e && (e.code === 'permission-denied' || /permission[- ]denied|insufficient permissions/i.test(String(e.message || '')));
  }

  /* Show or hide the inline "can't receive messages" notice in place of the composer. */
  function setRecipientUnavailable(unavailable) {
    var composer = $('dm-composer'), notice = $('dm-unavailable');
    if (composer) composer.hidden = !!unavailable;
    if (notice) {
      notice.textContent = unavailable ? UNAVAILABLE_TEXT : '';
      notice.hidden = !unavailable;
    }
    if (unavailable) {
      var F = window.TBCForm;
      if (F) F.clearStatus('dm-send-status');
    }
  }

  /* Up-front recipient check. Current rules let an approved member read users/{uid} only when
     that user is approved, so an unapproved/suspended recipient (suspension sets approved: false)
     or a missing doc comes back as permission-denied or as a non-existent doc. Admins can read
     any user doc, so also look at the approved field. Other errors (offline etc.) leave the
     composer alone; a blocked send is still caught by the permission-denied mapping in send(). */
  function checkRecipient(otherUid) {
    var seq = ++recipientSeq;
    recipientOk = null;
    var database = (typeof db !== 'undefined') ? db : window.db;
    return database.collection('users').doc(otherUid).get().then(function (snap) {
      if (seq !== recipientSeq || currentOther !== otherUid) return;
      var d = snap && snap.exists ? (snap.data() || {}) : null;
      var ok = !!d && d.approved === true && d.suspended !== true;
      recipientOk = ok;
      if (!ok) setRecipientUnavailable(true);
      else if (!recipientDenied) setRecipientUnavailable(false);
    }).catch(function (e) {
      if (seq !== recipientSeq || currentOther !== otherUid) return;
      if (isPermissionDenied(e)) { recipientOk = false; setRecipientUnavailable(true); }
      else console.warn('dm recipient check', e && e.code);
    });
  }

  function $(id) { return document.getElementById(id); }
  function esc(s) { return C.escapeHtml(s); }

  window.toggleDrawer = function () {
    $('drawer').classList.toggle('open');
    $('overlay').classList.toggle('open');
  };
  window.logoutUser = function () {
    signOutUser().then(function () { window.location.href = 'index.html'; });
  };

  function show(view) {
    ['dm-list-view', 'dm-picker-view', 'dm-thread-view'].forEach(function (id) { $(id).hidden = id !== view; });
    $('dm-header-title').textContent = view === 'dm-picker-view' ? 'New message' : 'Messages';
  }

  function nameOf(uid) { return (dirByUid[uid] && dirByUid[uid].name) || 'Member'; }

  function avatar(parent, uid) {
    var p = dirByUid[uid];
    if (p && p.photoURL && /^https?:\/\//i.test(p.photoURL)) {
      var img = document.createElement('img');
      img.className = 'dm-avatar'; img.alt = '';
      img.setAttribute('data-fallback', 'avatar');
      img.setAttribute('data-fallback-name', nameOf(uid));
      img.src = p.photoURL;
      parent.appendChild(img);
    } else {
      var ph = document.createElement('div');
      ph.className = 'dm-avatar-ph';
      ph.textContent = nameOf(uid).charAt(0).toUpperCase();
      parent.appendChild(ph);
    }
  }

  function fmtTime(ms) {
    if (!ms) return '';
    var d = new Date(ms), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /* ---------- conversation list ---------- */
  function renderList() {
    var box = $('dm-conv-list');
    var convs = C.summarizeConversations(allMsgs, myUid, readMap);
    box.textContent = '';
    if (!convs.length) {
      if (window.TBCListState) { TBCListState.empty(box, 'No messages yet. Tap "New message" to start a conversation.'); return; }
      var p = document.createElement('p'); p.className = 'dm-empty';
      p.textContent = 'No messages yet. Tap "New message" to start a conversation.';
      box.appendChild(p); return;
    }
    convs.forEach(function (c) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dm-conv' + (c.unread ? ' has-unread' : '');
      btn.setAttribute('data-uid', c.otherUid);
      avatar(btn, c.otherUid);
      var body = document.createElement('div'); body.className = 'dm-conv-body';
      var nm = document.createElement('span'); nm.className = 'dm-conv-name'; nm.textContent = nameOf(c.otherUid);
      var last = document.createElement('span'); last.className = 'dm-conv-last';
      last.textContent = c.last ? ((c.last.senderId === myUid ? 'You: ' : '') + c.last.text) : '';
      body.appendChild(nm); body.appendChild(last);
      var meta = document.createElement('div'); meta.className = 'dm-conv-meta';
      var t = document.createElement('span'); t.textContent = c.last ? fmtTime(c.last.ms) : '';
      meta.appendChild(t);
      if (c.unread) { var u = document.createElement('span'); u.className = 'dm-unread'; u.textContent = c.unread > 99 ? '99+' : String(c.unread); meta.appendChild(u); }
      btn.appendChild(body); btn.appendChild(meta);
      btn.addEventListener('click', function () { openThread(c.otherUid); });
      box.appendChild(btn);
    });
  }

  /* ---------- picker ---------- */
  function renderPicker(filter) {
    var q = String(filter || '').trim().toLowerCase();
    var box = $('dm-picker-list');
    box.textContent = '';
    var list = directory.filter(function (p) { return p.uid !== myUid && (!q || p.name.toLowerCase().indexOf(q) !== -1); });
    if (!list.length) { var e = document.createElement('p'); e.className = 'dm-empty'; e.textContent = 'No members found.'; box.appendChild(e); return; }
    list.forEach(function (p) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'dm-conv'; btn.setAttribute('data-uid', p.uid);
      avatar(btn, p.uid);
      var body = document.createElement('div'); body.className = 'dm-conv-body';
      var nm = document.createElement('span'); nm.className = 'dm-conv-name'; nm.textContent = p.name;
      body.appendChild(nm); btn.appendChild(body);
      btn.addEventListener('click', function () { openThread(p.uid); });
      box.appendChild(btn);
    });
  }

  /* ---------- thread ---------- */
  function renderThread() {
    var box = $('dm-messages');
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.textContent = '';
    var lastDay = '';
    var lastMineIdx = -1;
    threadMsgs.forEach(function (m, i) { if (m.senderId === myUid) lastMineIdx = i; });
    threadMsgs.forEach(function (m, i) {
      var ms = m.ms || Date.now();
      var day = new Date(ms).toDateString();
      if (day !== lastDay) {
        lastDay = day;
        var sep = document.createElement('div'); sep.className = 'dm-day-sep';
        sep.textContent = new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        box.appendChild(sep);
      }
      var div = document.createElement('div');
      var mine = m.senderId === myUid;
      div.className = 'message ' + (mine ? 'sent' : 'received') + (m.pending ? ' pending' : '');
      div.setAttribute('data-client-id', m.clientId);
      var tx = document.createElement('div'); tx.className = 'dm-msg-text'; tx.textContent = m.text;
      var tm = document.createElement('div'); tm.className = 'dm-msg-time';
      tm.textContent = m.pending ? 'Sending…' : new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      div.appendChild(tx); div.appendChild(tm);
      box.appendChild(div);
      if (i === lastMineIdx) {
        var otherRead = threadReads[currentOther] || 0;
        var seen = document.createElement('div'); seen.className = 'dm-seen';
        if (m.pending) seen.textContent = '';
        else if (m.ms && otherRead >= m.ms) seen.textContent = 'Seen' + (otherRead ? ' · ' + fmtTime(otherRead) : '');
        else seen.textContent = 'Delivered';
        seen.id = 'dm-seen-indicator';
        box.appendChild(seen);
      }
    });
    if (!threadMsgs.length) {
      var e = document.createElement('p'); e.className = 'dm-empty'; e.textContent = 'Say hello to ' + nameOf(currentOther) + '.';
      box.appendChild(e);
    }
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  function markIfVisible() {
    if (document.visibilityState === 'visible' && currentCid && !$('dm-thread-view').hidden) C.markDMRead(currentCid);
  }

  function openThread(otherUid) {
    if (!otherUid || otherUid === myUid) return;
    closeThread();
    currentOther = otherUid;
    currentCid = C.conversationId(myUid, otherUid);
    threadMsgs = []; threadReads = {};
    $('dm-thread-name').textContent = nameOf(otherUid);
    recipientDenied = false;
    setRecipientUnavailable(false);
    show('dm-thread-view');
    checkRecipient(otherUid);
    history.replaceState(null, '', 'messages.html?to=' + encodeURIComponent(otherUid));
    threadUnsub = C.listenThread(currentCid, function (msgs) {
      threadMsgs = msgs;
      renderThread();
      // mark read when new incoming messages arrive while viewing
      var last = msgs[msgs.length - 1];
      if (last && last.senderId !== myUid) markIfVisible();
    }, function (err) {
      console.warn('dm thread', err);
      var box = $('dm-messages'); box.textContent = '';
      if (window.TBCListState) { TBCListState.error(box, 'Could not load this conversation right now. Check your connection and try again.', function () { openThread(otherUid); }); return; }
      var e = document.createElement('p'); e.className = 'dm-empty'; e.textContent = 'Could not load this conversation right now.';
      box.appendChild(e);
    });
    readsUnsub = C.listenDMReads(currentCid, [myUid, otherUid], function (r) { threadReads = r; renderThread(); });
    markIfVisible();
    if (!$('dm-composer').hidden) $('dm-input').focus();
  }

  function closeThread() {
    if (threadUnsub) { threadUnsub(); threadUnsub = null; }
    if (readsUnsub) { readsUnsub(); readsUnsub = null; }
    if (currentCid) C.markDMRead(currentCid);
    currentOther = null; currentCid = null;
    recipientSeq++; recipientOk = null; recipientDenied = false;
  }

  function send() {
    if (sending || !currentOther || recipientOk === false || recipientDenied) return;
    var input = $('dm-input');
    var text = input.value.trim();
    var F = window.TBCForm;
    if (F) F.clearStatus('dm-send-status');
    if (!text) {
      if (F) F.status('dm-send-status', 'Type a message before sending.', 'error');
      input.focus();
      return;
    }
    sending = true;
    if (F) F.setBusy('dm-send-btn', true, 'Sending…');
    input.value = '';
    var names = {}; names[myUid] = myName; names[currentOther] = nameOf(currentOther);
    C.sendDM({ toUid: currentOther, text: text, senderName: myName, participantNames: names, loadtest: /^LOADTEST/.test(myName) ? 'LOADTEST-feat' : null })
      .catch(function (e) {
        console.error('sendDM', e);
        input.value = text;
        if (isPermissionDenied(e)) {
          // The rules refused the write (e.g. the recipient is no longer approved): show the
          // persistent inline notice instead of the generic error.
          recipientDenied = true;
          setRecipientUnavailable(true);
        } else if (F) F.status('dm-send-status', F.friendlyError(e, 'Could not send your message. Your text is back in the box; please try again.'), 'error');
        else alert('Error sending: ' + (e.message || e));
      })
      .then(function () { sending = false; if (F) F.setBusy('dm-send-btn', false); input.focus(); var b = $('dm-messages'); b.scrollTop = b.scrollHeight; });
  }

  /* ---------- init ---------- */
  requireApprovedUser().then(function (p) {
    if (!p) return;
    profile = p; myUid = p.uid; myName = p.name || p.email || 'Member';
    C.loadDirectory().then(function (list) {
      directory = list;
      list.forEach(function (d) { dirByUid[d.uid] = d; });
      renderList();
      renderPicker('');
      if (currentOther) { $('dm-thread-name').textContent = nameOf(currentOther); renderThread(); }
    }).catch(function () {});
    C.detectMode().then(function (mode) {
      if (mode === 'compat') {
        var n = $('dm-mode-note');
        n.hidden = false;
        n.textContent = 'Direct messages are running in compatibility mode until the new security rules are deployed.';
      }
    });
    listenConversations();
  });
  var dmListUnsub = null;
  function listenConversations() {
    if (dmListUnsub) { try { dmListUnsub(); } catch (e) {} dmListUnsub = null; }
    if (window.TBCListState) TBCListState.loading('dm-conv-list', 'Loading messages…', { skeleton: true });
    dmListUnsub = C.listenMyDMs(function (m) { allMsgs = m; renderList(); }, function (e) {
      console.warn('dm list', e);
      var box = $('dm-conv-list');
      if (window.TBCListState) { TBCListState.error(box, 'Could not load your messages right now. Check your connection and try again.', listenConversations); return; }
      box.textContent = '';
      var el = document.createElement('p'); el.className = 'dm-empty'; el.textContent = 'Could not load messages right now.';
      box.appendChild(el);
    });
    C.listenMyDMReadMap(function (r) { readMap = r; renderList(); });

    $('dm-new-btn').addEventListener('click', function () { show('dm-picker-view'); $('dm-picker-search').focus(); });
    $('dm-picker-back').addEventListener('click', function () { show('dm-list-view'); history.replaceState(null, '', 'messages.html'); });
    $('dm-picker-search').addEventListener('input', function () { renderPicker(this.value); });
    $('dm-thread-back').addEventListener('click', function () { closeThread(); show('dm-list-view'); renderList(); history.replaceState(null, '', 'messages.html'); });
    $('dm-send-btn').addEventListener('click', send);
    $('dm-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    document.addEventListener('visibilitychange', markIfVisible);
    window.addEventListener('focus', markIfVisible);

    var to = new URLSearchParams(location.search).get('to');
    if (to) openThread(to); else show('dm-list-view');
  }
})();
