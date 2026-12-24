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
  // Unsend (delete own message) UI state. Keyed by clientId so re-renders (listeners) keep it.
  var actionMenuFor = null;     // clientId whose Delete menu is open
  var confirmDeleteFor = null;  // clientId awaiting "Delete this message for everyone?"
  var deletingIds = {};         // clientId -> true while the delete is in flight
  var deleteErrors = {};        // clientId -> error text shown under that message
  var focusAfterRender = null;  // selector to focus after the next renderThread()
  var LONG_PRESS_MS = 500;
  var longPressFiredAt = 0;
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

  var currentView = 'dm-list-view';

  function show(view) {
    currentView = view;
    ['dm-list-view', 'dm-picker-view', 'dm-thread-view'].forEach(function (id) { $(id).hidden = id !== view; });
    $('dm-header-title').textContent = view === 'dm-picker-view' ? 'New message' : 'Messages';
    updateSplit();
  }

  /* Desktop split view (CSS, >= 900px): marks the open conversation in the list and toggles the
     empty right-pane placeholder. Harmless on smaller screens, where the list is hidden. */
  function updateSplit() {
    var container = document.querySelector('.dm-container');
    if (container) {
      container.classList.add('dm-split');
      container.classList.toggle('dm-split-idle', currentView === 'dm-list-view');
    }
    var openUid = currentView === 'dm-thread-view' ? currentOther : null;
    var items = document.querySelectorAll('#dm-conv-list .dm-conv[data-uid]');
    for (var i = 0; i < items.length; i++) {
      if (openUid && items[i].getAttribute('data-uid') === openUid) items[i].setAttribute('aria-current', 'true');
      else items[i].removeAttribute('aria-current');
    }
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

  /* ---------- read receipts in the conversation list ---------- */
  // cid -> other participant's lastReadAt (ms), filled by one reads listener per conversation
  // whose latest message is mine. Same data the thread uses for "Seen" / "Delivered".
  var otherReadAt = {}, receiptSubs = {};

  function receiptFor(c) {
    if (!c.last || c.last.senderId !== myUid) return '';
    if (c.last.pending || !c.last.ms) return '';
    if (!Object.prototype.hasOwnProperty.call(otherReadAt, c.cid)) return '';
    return otherReadAt[c.cid] >= c.last.ms ? 'Seen' : 'Delivered';
  }

  function syncReceiptListeners(convs) {
    var want = {};
    convs.forEach(function (c) {
      if (c.last && c.last.senderId === myUid && c.otherUid) want[c.cid] = c.otherUid;
    });
    Object.keys(receiptSubs).forEach(function (cid) {
      if (!want[cid]) {
        try { receiptSubs[cid](); } catch (e) {}
        delete receiptSubs[cid];
        delete otherReadAt[cid];
      }
    });
    Object.keys(want).forEach(function (cid) {
      if (receiptSubs[cid]) return;
      var other = want[cid];
      receiptSubs[cid] = C.listenDMReads(cid, [myUid, other], function (r) {
        otherReadAt[cid] = (r && r[other]) || 0;
        renderList();
      });
    });
  }

  /* ---------- conversation list ---------- */
  function renderList() {
    var box = $('dm-conv-list');
    var convs = C.summarizeConversations(allMsgs, myUid, readMap);
    syncReceiptListeners(convs);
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
      // Read receipt for my own last message, so the list shows whether it was seen.
      var rcpt = receiptFor(c);
      if (rcpt) {
        var rs = document.createElement('span');
        rs.className = 'dm-conv-receipt' + (rcpt === 'Seen' ? ' is-seen' : '');
        rs.textContent = rcpt;
        meta.appendChild(rs);
      }
      if (c.unread) { var u = document.createElement('span'); u.className = 'dm-unread'; u.textContent = c.unread > 99 ? '99+' : String(c.unread); meta.appendChild(u); }
      btn.appendChild(body); btn.appendChild(meta);
      btn.addEventListener('click', function () { openThread(c.otherUid); });
      box.appendChild(btn);
    });
    updateSplit();
  }

  /* ---------- picker ---------- */
  function renderPicker(filter) {
    var q = String(filter || '').trim().toLowerCase();
    var box = $('dm-picker-list');
    box.textContent = '';
    // Only leaders and admins can receive direct messages.
    var list = directory.filter(function (p) { return p.uid !== myUid && C.canReceiveDM(p) && (!q || p.name.toLowerCase().indexOf(q) !== -1); });
    if (!list.length) { var e = document.createElement('p'); e.className = 'dm-empty'; e.textContent = 'No leaders or admins found.'; box.appendChild(e); return; }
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
    pendingBelow = {};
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
      // Own, fully sent messages can be deleted ("unsend"). Not other people's, not while "Sending…".
      if (mine && !m.pending && m.createdAt) {
        div.classList.add('dm-can-delete');
        attachDeleteControls(div, m);
      }
      box.appendChild(div);
      // The Delete menu / confirm sit BELOW the bubble (sibling), right-aligned under it.
      if (mine && !m.pending && m.createdAt) {
        var below = buildDeleteBelow(m);
        if (below) box.appendChild(below);
      }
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
    positionDeletePopover();
    if (focusAfterRender) {
      var f = document.querySelector(focusAfterRender);
      focusAfterRender = null;
      if (f) { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
    }
  }

  function msgSelector(clientId, suffix) {
    return '.dm-messages .message[data-client-id="' + String(clientId).replace(/"/g, '\\"') + '"]' + (suffix || '');
  }

  function belowSelector(clientId, suffix) {
    return '.dm-messages .dm-msg-below[data-for="' + String(clientId).replace(/"/g, '\\"') + '"]' + (suffix || '');
  }

  function findMsg(clientId) {
    for (var i = 0; i < threadMsgs.length; i++) if (threadMsgs[i].clientId === clientId) return threadMsgs[i];
    return null;
  }

  function closeDeleteUi(refocus) {
    var id = actionMenuFor || confirmDeleteFor;
    actionMenuFor = null; confirmDeleteFor = null;
    if (refocus && id) focusAfterRender = msgSelector(id, ' .dm-msg-more');
    renderThread();
  }

  function openActionMenu(clientId) {
    actionMenuFor = clientId; confirmDeleteFor = null;
    focusAfterRender = belowSelector(clientId, ' .dm-msg-menu-delete');
    renderThread();
  }

  /* Adds the "⋯" button, long-press / right-click / keyboard handlers, and (when open)
     the Delete menu, confirm prompt or inline error for one of my own messages. */
  var pendingBelow = {};

  /* Wraps the open Delete menu or confirm for this message in a right-aligned row placed
     below the bubble. Returns null when nothing is open for it. */
  function buildDeleteBelow(m) {
    var el = pendingBelow[m.clientId];
    if (!el) return null;
    delete pendingBelow[m.clientId];
    var row = document.createElement('div');
    row.className = 'dm-msg-below';
    row.setAttribute('data-for', m.clientId);
    row.appendChild(el);
    return row;
  }

  /* Keep the popover visible inside the scrolling thread: if it would be cut off at the
     bottom (e.g. the last message, just above the composer), flip it above the bubble. */
  function positionDeletePopover() {
    var row = document.querySelector('.dm-messages .dm-msg-below');
    if (!row) return;
    var box = $('dm-messages');
    var view = box.getBoundingClientRect();
    var r = row.getBoundingClientRect();
    if (r.bottom > view.bottom - 4) {
      var bubble = document.querySelector(msgSelector(row.getAttribute('data-for'), ''));
      if (bubble) {
        row.classList.add('dm-msg-above');
        box.insertBefore(row, bubble);
        var r2 = row.getBoundingClientRect();
        if (r2.top < view.top) row.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    if (r.top < view.top) row.scrollIntoView({ block: 'nearest' });
  }

  function attachDeleteControls(div, m) {
    var id = m.clientId;
    var busy = !!deletingIds[id];
    var more = document.createElement('button');
    more.type = 'button';
    more.className = 'dm-msg-more';
    more.textContent = '\u22ef';
    more.setAttribute('aria-label', 'Message options: delete your message');
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', actionMenuFor === id ? 'true' : 'false');
    more.title = 'Message options';
    if (busy) more.disabled = true;
    more.addEventListener('click', function (e) {
      e.stopPropagation();
      if (actionMenuFor === id) closeDeleteUi(true); else openActionMenu(id);
    });
    div.appendChild(more);

    // Desktop: right-click. Touch: long-press. Keyboard: the button above (or Shift+F10 / ContextMenu key on the bubble).
    div.addEventListener('contextmenu', function (e) {
      if (e.target.closest && e.target.closest('.dm-msg-actions')) return;
      e.preventDefault();
      if (!deletingIds[id]) openActionMenu(id);
    });
    div.setAttribute('tabindex', '0');
    div.addEventListener('keydown', function (e) {
      if (e.target !== div) return;
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (!deletingIds[id]) openActionMenu(id);
      }
    });
    var pressTimer = null, startX = 0, startY = 0;
    function cancelPress() { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } }
    div.addEventListener('touchstart', function (e) {
      if (!e.touches || e.touches.length !== 1) return;
      if (e.target.closest && e.target.closest('button')) return;
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
      cancelPress();
      pressTimer = setTimeout(function () {
        pressTimer = null;
        if (!deletingIds[id]) { longPressFiredAt = Date.now(); openActionMenu(id); }
      }, LONG_PRESS_MS);
    }, { passive: true });
    div.addEventListener('touchmove', function (e) {
      if (!pressTimer || !e.touches || !e.touches.length) return;
      if (Math.abs(e.touches[0].clientX - startX) > 10 || Math.abs(e.touches[0].clientY - startY) > 10) cancelPress();
    }, { passive: true });
    div.addEventListener('touchend', cancelPress);
    div.addEventListener('touchcancel', cancelPress);

    if (busy) {
      var b = document.createElement('div'); b.className = 'dm-msg-deleting'; b.setAttribute('role', 'status');
      b.textContent = 'Deleting…';
      div.appendChild(b);
    }

    if (actionMenuFor === id && !busy) {
      var menu = document.createElement('div');
      menu.className = 'dm-msg-actions dm-msg-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', 'Message options');
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'dm-msg-menu-delete'; del.setAttribute('role', 'menuitem');
      var ico = document.createElement('span'); ico.className = 'dm-msg-menu-ico'; ico.setAttribute('aria-hidden', 'true');
      ico.textContent = '\u{1F5D1}';
      del.appendChild(ico);
      del.appendChild(document.createTextNode(' Delete'));
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        actionMenuFor = null; confirmDeleteFor = id;
        focusAfterRender = belowSelector(id, ' .dm-msg-confirm-cancel');
        renderThread();
      });
      menu.appendChild(del);
      menu.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeDeleteUi(true); }
      });
      pendingBelow[id] = menu;
    }

    if (confirmDeleteFor === id && !busy) {
      var box = document.createElement('div');
      box.className = 'dm-msg-actions dm-msg-confirm';
      box.setAttribute('role', 'alertdialog');
      var qid = 'dm-del-q-' + id;
      box.setAttribute('aria-labelledby', qid);
      var q = document.createElement('p'); q.id = qid; q.className = 'dm-msg-confirm-text';
      q.textContent = 'Delete this message for everyone?';
      var row = document.createElement('div'); row.className = 'dm-msg-confirm-row';
      var cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'dm-msg-confirm-cancel'; cancel.textContent = 'Cancel';
      cancel.addEventListener('click', function (e) { e.stopPropagation(); closeDeleteUi(true); });
      var yes = document.createElement('button');
      yes.type = 'button'; yes.className = 'dm-msg-confirm-delete'; yes.textContent = 'Delete';
      yes.addEventListener('click', function (e) { e.stopPropagation(); doDelete(id); });
      row.appendChild(cancel); row.appendChild(yes);
      box.appendChild(q); box.appendChild(row);
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeDeleteUi(true); }
      });
      pendingBelow[id] = box;
    }

    if (deleteErrors[id]) {
      var err = document.createElement('p');
      err.className = 'dm-msg-delete-error';
      err.setAttribute('role', 'alert');
      err.textContent = deleteErrors[id];
      div.appendChild(err);
    }
  }

  function doDelete(clientId) {
    var cid = currentCid;
    if (!cid || deletingIds[clientId]) return;
    var m = findMsg(clientId);
    if (!m || m.senderId !== myUid || m.pending) return;
    confirmDeleteFor = null; actionMenuFor = null;
    delete deletingIds[clientId]; delete deleteErrors[clientId];
    deletingIds[clientId] = true;
    renderThread();
    C.deleteDM({ cid: cid, clientId: clientId }).then(function () {
      delete deletingIds[clientId];
      delete deleteErrors[clientId];
      // The thread listener removes the message for both participants.
      if (currentCid === cid) { focusAfterRender = '#dm-input'; renderThread(); }
    }, function (e) {
      console.warn('deleteDM', e && e.code);
      delete deletingIds[clientId];
      deleteErrors[clientId] = isPermissionDenied(e) || (e && e.code === 'not-own-message')
        ? "Couldn't delete this message: you don't have permission. It was not deleted."
        : "Couldn't delete this message. It was not deleted. Check your connection and try again.";
      if (currentCid === cid) { focusAfterRender = msgSelector(clientId, ' .dm-msg-more'); renderThread(); }
    });
  }

  function markIfVisible() {
    if (document.visibilityState === 'visible' && currentCid && threadExists && !$('dm-thread-view').hidden) C.markDMRead(currentCid);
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
    // A brand-new conversation has no conversations/{cid} doc until the first send. Reading its
    // messages or reads before that is permission-denied, so show the empty state and only
    // attach the thread listeners (and mark read) once the conversation doc exists.
    threadExists = false;
    renderThread();
    var watchCid = currentCid;
    convWatchUnsub = C.watchConversationExists(watchCid, function (exists) {
      if (currentCid !== watchCid) return;
      if (exists) attachThreadListeners(watchCid, otherUid);
    });
    if (!$('dm-composer').hidden) $('dm-input').focus();
  }

  var convWatchUnsub = null, threadExists = false;

  function attachThreadListeners(cid, otherUid) {
    if (threadExists || currentCid !== cid) return;
    threadExists = true;
    threadUnsub = C.listenThread(cid, function (msgs) {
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
    readsUnsub = C.listenDMReads(cid, [myUid, otherUid], function (r) { threadReads = r; renderThread(); });
    markIfVisible();
  }

  function closeThread() {
    actionMenuFor = null; confirmDeleteFor = null; deletingIds = {}; deleteErrors = {}; focusAfterRender = null;
    if (convWatchUnsub) { convWatchUnsub(); convWatchUnsub = null; }
    if (threadUnsub) { threadUnsub(); threadUnsub = null; }
    if (readsUnsub) { readsUnsub(); readsUnsub = null; }
    if (currentCid && threadExists) C.markDMRead(currentCid);
    threadExists = false;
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
    // Direct messages are for leaders and admins only. Everyone else goes to Ministry Chats.
    if (!C || typeof C.canUseDMs !== 'function' || !C.canUseDMs(p)) {
      window.location.replace('chat.html');
      return;
    }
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
    // A long-press is followed by a synthetic click; don't let it close the menu it just opened.
    // (Chromium does not always fire touchend for that gesture, so key off the click itself.)
    document.addEventListener('click', function (e) {
      if (!actionMenuFor) return;
      if (longPressFiredAt && Date.now() - longPressFiredAt < 1000) { longPressFiredAt = 0; return; }
      if (e.target.closest && (e.target.closest('.dm-msg-actions') || e.target.closest('.dm-msg-more'))) return;
      closeDeleteUi(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && (actionMenuFor || confirmDeleteFor)) closeDeleteUi(true);
    });
    document.addEventListener('visibilitychange', markIfVisible);
    window.addEventListener('focus', markIfVisible);

    var to = new URLSearchParams(location.search).get('to');
    if (to) openThread(to); else show('dm-list-view');
  }
})();
