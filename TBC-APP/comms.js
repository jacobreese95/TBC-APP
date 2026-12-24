/* TBC App – shared comms helpers: direct messages, read receipts, push trigger.
 * Loaded on every page by auth.js (after firebase compat + auth.js).
 *
 * Backend: 'conversations' only – conversations/{cid} + conversations/{cid}/messages + .../reads,
 * chat read receipts in chats/{room}/reads/{uid}. Requires the security/firestore-rules rules deployed.
 * The old 'compat' paths (top-level messages, dmReads/chatReads on user docs) are kept in the code
 * but are no longer selected.
 */
(function () {
  if (window.TBCComms) return;

  var MODE_KEY = 'tbc-comms-mode';
  var modePromise = null;
  var FV = function () { return firebase.firestore.FieldValue; };

  function fdb() { return (typeof db !== 'undefined') ? db : window.db; }
  function me() { var a = (typeof auth !== 'undefined') ? auth : window.auth; return a && a.currentUser; }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function conversationId(a, b) { return [String(a), String(b)].sort().join('__'); }

  function newClientId() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function tsMillis(ts) {
    if (!ts) return 0;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (ts.seconds != null) return ts.seconds * 1000;
    var d = new Date(ts);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  function isPermissionDenied(e) { return e && (e.code === 'permission-denied' || /permission/i.test(e.message || '')); }

  /* ---------- backend detection ---------- */
  // The new rules allow conversations/{cid} for participants, so comms always uses conversations mode.
  // Compat mode (top-level messages, receipts/tokens on the user doc) is no longer selected.
  function detectMode() {
    return Promise.resolve('conversations');
  }

  function resetMode() { modePromise = null; try { sessionStorage.removeItem(MODE_KEY); } catch (e) {} }

  /* ---------- directory ---------- */
  var dirCache = null;
  function loadDirectory(force) {
    if (dirCache && !force) return Promise.resolve(dirCache);
    var q = fdb().collection('users').where('approved', '==', true);
    // Rules allow approved members to query only approved == true; listing all users is admin-only,
    // so there is no list-all fallback. On failure return an empty list instead of throwing.
    return q.get().catch(function (e) { console.warn('directory unavailable', e && e.code); return null; }).then(function (snap) {
      if (!snap) return dirCache || [];
      var list = [];
      snap.forEach(function (doc) {
        var d = doc.data() || {};
        if (d.approved === false) return;
        list.push({ uid: doc.id, name: d.name || d.email || 'Member', photoURL: d.photoURL || '', ministries: d.ministries || [], role: d.role || 'member', isBot: d.isBot === true, leaderOf: Array.isArray(d.leaderOf) ? d.leaderOf : [] });
      });
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
      dirCache = list;
      return list;
    });
  }

  /* ---------- DM messages ---------- */
  function normalizeMsg(id, m, pending) {
    return {
      id: id,
      senderId: m.senderId || m.uid || '',
      senderName: m.senderName || m.name || '',
      text: m.text || '',
      clientId: m.clientId || id,
      createdAt: m.createdAt || null,
      ms: tsMillis(m.createdAt),
      pending: !!pending
    };
  }

  function sortMsgs(arr) {
    arr.sort(function (a, b) {
      // pending local writes have no server timestamp yet: keep them last, by client order
      var am = a.ms || (a.pending ? Number.MAX_SAFE_INTEGER : 0);
      var bm = b.ms || (b.pending ? Number.MAX_SAFE_INTEGER : 0);
      if (am !== bm) return am - bm;
      return String(a.clientId).localeCompare(String(b.clientId));
    });
    // dedupe by clientId (retries reuse the same clientId / doc id)
    var seen = {}, out = [];
    arr.forEach(function (m) { if (seen[m.clientId]) return; seen[m.clientId] = 1; out.push(m); });
    return out;
  }

  function listenThread(cid, cb, errCb) {
    var unsub = null, cancelled = false;
    detectMode().then(function (mode) {
      if (cancelled) return;
      var ref = mode === 'conversations'
        ? fdb().collection('conversations').doc(cid).collection('messages').orderBy('createdAt')
        : fdb().collection('messages').where('cid', '==', cid);
      unsub = ref.onSnapshot({ includeMetadataChanges: true }, function (snap) {
        var arr = [];
        snap.forEach(function (doc) {
          var m = doc.data() || {};
          if (mode === 'compat' && m.kind !== 'dm') return;
          arr.push(normalizeMsg(doc.id, m, !m.createdAt));
        });
        cb(sortMsgs(arr), { mode: mode, fromCache: snap.metadata.fromCache });
      }, function (err) { if (errCb) errCb(err); });
    });
    return function () { cancelled = true; if (unsub) unsub(); };
  }

  function sendDM(opts) {
    var user = me();
    if (!user) return Promise.reject(new Error('Not signed in'));
    var toUid = opts.toUid;
    var text = String(opts.text || '').trim();
    if (!toUid || !text) return Promise.reject(new Error('Missing recipient or text'));
    if (toUid === user.uid) return Promise.reject(new Error('You cannot message yourself'));
    var cid = conversationId(user.uid, toUid);
    var clientId = opts.clientId || newClientId();
    var parts = [user.uid, toUid].sort();
    return detectMode().then(function (mode) {
      if (mode === 'conversations') {
        var convRef = fdb().collection('conversations').doc(cid);
        // Write the conversation doc first, then the message: the message rule reads the parent
        // conversation with get(), which does not see writes from the same batch.
        var convData = {
          participants: parts,
          updatedAt: FV().serverTimestamp(),
          lastMessage: text.slice(0, 200),
          lastSenderId: user.uid,
          lastMessageAt: FV().serverTimestamp()
        };
        if (opts.participantNames) convData.participantNames = opts.participantNames;
        var msg = { senderId: user.uid, senderName: opts.senderName || '', text: text, clientId: clientId, createdAt: FV().serverTimestamp() };
        return convRef.set(convData, { merge: true }).then(function () {
          return convRef.collection('messages').doc(clientId).set(msg);
        });
      }
      var doc = {
        kind: 'dm', cid: cid, participants: parts, senderId: user.uid, recipientId: toUid,
        senderName: opts.senderName || '', text: text, clientId: clientId,
        createdAt: FV().serverTimestamp()
      };
      if (opts.loadtest) doc.loadtest = opts.loadtest;
      // doc id = clientId so a retry overwrites instead of duplicating
      return fdb().collection('messages').doc(clientId).set(doc);
    }).then(function () {
      noteConversationCreated(cid);
      notifyPush({ kind: 'dm', cid: cid, toUid: toUid, messageId: clientId });
      return { cid: cid, clientId: clientId };
    });
  }

  function previewMatches(c, m) {
    return String(c.lastMessage || '') === String(m.text || '').slice(0, 200) &&
      (!c.lastSenderId || !m.senderId || c.lastSenderId === m.senderId);
  }

  /* Delete ("unsend") one of my own DM messages. Messages can't be edited.
   * Rules: conversations/{cid}/messages delete is allowed for the sender (or an admin).
   * If the conversation preview (lastMessage) described the deleted message, it is moved
   * back to the newest remaining message, or cleared when nothing is left. The conversation
   * update rule lets a participant change those fields as long as participants stay the
   * same and lastMessage is a string of <= 200 chars.
   * opts: { cid, clientId, toUid }. Resolves { deleted, previewUpdated }. */
  function deleteDM(opts) {
    var user = me();
    if (!user) return Promise.reject(new Error('Not signed in'));
    var cid = opts.cid || (opts.toUid ? conversationId(user.uid, opts.toUid) : '');
    var clientId = opts.clientId;
    if (!cid || !clientId) return Promise.reject(new Error('Missing message'));
    var convRef = fdb().collection('conversations').doc(cid);
    var msgsRef = convRef.collection('messages');
    var msgRef = msgsRef.doc(clientId);
    var deletedMsg = null;
    return msgRef.get().then(function (snap) {
      if (!snap.exists) return null; // already gone
      var d = snap.data() || {};
      if (d.senderId !== user.uid) {
        var e = new Error('You can only delete your own messages.'); e.code = 'not-own-message';
        throw e;
      }
      deletedMsg = d;
      return msgRef.delete();
    }).then(function () {
      if (!deletedMsg) return { deleted: true, previewUpdated: false };
      return refreshConversationPreview(convRef, msgsRef, deletedMsg).then(
        function (updated) { return { deleted: true, previewUpdated: !!updated }; },
        function (e) { console.warn('dm preview refresh', e && e.code); return { deleted: true, previewUpdated: false }; }
      );
    });
  }

  /* After deleting a message: if the conversation preview still describes that message,
     point it at the newest remaining message (or clear it). A preview written by a newer
     send no longer matches the deleted message, so it is left alone. */
  function refreshConversationPreview(convRef, msgsRef, deletedMsg) {
    return convRef.get().then(function (conv) {
      if (!conv.exists || !previewMatches(conv.data() || {}, deletedMsg)) return false;
      return msgsRef.orderBy('createdAt', 'desc').limit(1).get().then(function (top) {
        var prev = top.empty ? null : (top.docs[0].data() || {});
        return fdb().runTransaction(function (tx) {
          return tx.get(convRef).then(function (c2) {
            if (!c2.exists) return false;
            var c = c2.data() || {};
            // Re-check inside the transaction: a concurrent send may have moved the preview on.
            if (!previewMatches(c, deletedMsg)) return false;
            if (prev) {
              tx.update(convRef, { lastMessage: String(prev.text || '').slice(0, 200), lastSenderId: prev.senderId || '', lastMessageAt: prev.createdAt || null });
            } else {
              tx.update(convRef, { lastMessage: '', lastSenderId: '', lastMessageAt: null });
            }
            return true;
          });
        });
      });
    });
  }

  /* Watch whether conversations/{cid} exists and I can read it.
   * A missing conversation doc cannot be get() or listened to directly: the read rule checks
   * resource.data.participants, which is null for a missing doc, so it fails with
   * permission-denied. The list query "participants array-contains me" is allowed and simply
   * does not include a conversation that doesn't exist yet, and it fires when either
   * participant creates it. cb(exists, snap). Returns unsubscribe. */
  var myConvWatchers = [];
  var myConvCreatedListeners = [];
  function watchConversationExists(cid, cb) {
    var user = me();
    if (!user || !cid) return function () {};
    var w = { cid: cid, cb: cb, stopped: false, last: null };
    myConvWatchers.push(w);
    var unsub = fdb().collection('conversations').where('participants', 'array-contains', user.uid)
      .onSnapshot({ includeMetadataChanges: true }, function (snap) {
        if (w.stopped) return;
        var found = null;
        snap.forEach(function (c) { if (c.id === cid) found = c; });
        // Ignore local latency-compensated writes until the server confirms conversations/{cid}
        // (or sendDM resolves and calls noteConversationCreated); subcollection reads are denied
        // by rules before the parent doc exists on the server.
        if (found && found.metadata && found.metadata.hasPendingWrites) return;
        var exists = !!found;
        if (w.last === exists) return;
        w.last = exists;
        cb(exists, found);
      }, function (e) { console.warn('dm conversation watch', e && e.code); });
    return function () {
      w.stopped = true;
      myConvWatchers = myConvWatchers.filter(function (x) { return x !== w; });
      try { unsub(); } catch (e) {}
    };
  }

  // After my own first send created the conversation on the server, tell watchers right away.
  function noteConversationCreated(cid) {
    myConvWatchers.forEach(function (w) {
      if (w.cid === cid && !w.stopped && w.last !== true) { w.last = true; w.cb(true, null); }
    });
    myConvCreatedListeners.slice().forEach(function (fn) {
      try { fn(cid); } catch (e) {}
    });
  }

  /* Listen to every DM that involves me. cb(messages[]) with normalized msgs (+cid, recipientId). */
  function listenMyDMs(cb, errCb) {
    var user = me();
    if (!user) return function () {};
    var unsub = null, cancelled = false;
    detectMode().then(function (mode) {
      if (cancelled) return;
      if (mode === 'compat') {
        unsub = fdb().collection('messages').where('participants', 'array-contains', user.uid)
          .onSnapshot(function (snap) {
            var arr = [];
            snap.forEach(function (doc) {
              var m = doc.data() || {};
              if (m.kind !== 'dm') return;
              var n = normalizeMsg(doc.id, m, !m.createdAt);
              n.cid = m.cid; n.recipientId = m.recipientId; n.participants = m.participants || [];
              arr.push(n);
            });
            cb(sortMsgs(arr), { mode: mode });
          }, errCb || function () {});
      } else {
        // conversations mode: listen to my conversation docs, then to each thread
        var threadUnsubs = {};
        var byCid = {};
        var pendingConvs = {};
        function attachListThread(cid, ref, parts) {
          if (cancelled || threadUnsubs[cid]) return;
          threadUnsubs[cid] = ref.collection('messages').orderBy('createdAt').onSnapshot(function (ms) {
            byCid[cid] = ms.docs.map(function (doc) {
              var m = doc.data() || {};
              var n = normalizeMsg(doc.id, m, !m.createdAt);
              n.cid = cid; n.participants = parts;
              n.recipientId = parts.filter(function (p) { return p !== n.senderId; })[0] || '';
              return n;
            });
            var all = [];
            Object.keys(byCid).forEach(function (k) { all = all.concat(byCid[k]); });
            cb(sortMsgs(all), { mode: mode });
          }, function (e) {
            // A thread listener can be denied if its conversation disappears (or before server
            // commit). Clear threadUnsubs[cid] so a later snapshot can re-subscribe cleanly.
            if (isPermissionDenied(e)) {
              console.info('dm list thread listener stopped', cid);
              delete threadUnsubs[cid];
              return;
            }
            if (errCb) errCb(e);
          });
        }
        var onCreated = function (cid) {
          var p = pendingConvs[cid];
          if (!p) return;
          delete pendingConvs[cid];
          attachListThread(cid, p.ref, p.parts);
        };
        myConvCreatedListeners.push(onCreated);
        unsub = fdb().collection('conversations').where('participants', 'array-contains', user.uid)
          .onSnapshot(function (snap) {
            var live = {};
            snap.forEach(function (c) {
              var parts = (c.data() || {}).participants || [];
              // Defer subscribing to a brand-new conversation until the server confirms it.
              if (c.metadata && c.metadata.hasPendingWrites && !threadUnsubs[c.id]) {
                pendingConvs[c.id] = { ref: c.ref, parts: parts };
                return;
              }
              delete pendingConvs[c.id];
              live[c.id] = 1;
              attachListThread(c.id, c.ref, parts);
            });
            Object.keys(threadUnsubs).forEach(function (k) {
              if (!live[k]) { threadUnsubs[k](); delete threadUnsubs[k]; delete byCid[k]; }
            });
            if (snap.empty) cb([], { mode: mode });
          }, errCb || function () {});
        var outer = unsub;
        unsub = function () {
          myConvCreatedListeners = myConvCreatedListeners.filter(function (fn) { return fn !== onCreated; });
          outer();
          Object.keys(threadUnsubs).forEach(function (k) { threadUnsubs[k](); });
        };
      }
    });
    return function () { cancelled = true; if (unsub) unsub(); };
  }

  /* ---------- read receipts ---------- */
  // DM reads: returns { uid: ms }
  function listenDMReads(cid, participants, cb) {
    var unsubs = [], cancelled = false;
    detectMode().then(function (mode) {
      if (cancelled) return;
      if (mode === 'conversations') {
        unsubs.push(fdb().collection('conversations').doc(cid).collection('reads').onSnapshot(function (snap) {
          var out = {};
          snap.forEach(function (d) { out[d.id] = tsMillis((d.data() || {}).lastReadAt); });
          cb(out);
        }, function () {}));
      } else {
        (participants || []).forEach(function (uid) {
          unsubs.push(fdb().collection('users').doc(uid).onSnapshot(function (doc) {
            listenDMReads._cache = listenDMReads._cache || {};
            var d = doc.data() || {};
            listenDMReads._cache[cid] = listenDMReads._cache[cid] || {};
            listenDMReads._cache[cid][uid] = tsMillis((d.dmReads || {})[cid]);
            cb(Object.assign({}, listenDMReads._cache[cid]));
          }, function () {}));
        });
      }
    });
    return function () { cancelled = true; unsubs.forEach(function (u) { u(); }); };
  }

  var lastMark = {};
  function markDMRead(cid) {
    var user = me();
    if (!user || !cid) return Promise.resolve();
    var now = Date.now();
    if (lastMark['dm:' + cid] && now - lastMark['dm:' + cid] < 1500) return Promise.resolve();
    lastMark['dm:' + cid] = now;
    return detectMode().then(function (mode) {
      if (mode === 'conversations') {
        return fdb().collection('conversations').doc(cid).collection('reads').doc(user.uid)
          .set({ uid: user.uid, lastReadAt: FV().serverTimestamp() }, { merge: true });
      }
      var upd = {}; upd['dmReads.' + cid] = FV().serverTimestamp();
      return fdb().collection('users').doc(user.uid).update(upd);
    }).catch(function (e) { console.warn('markDMRead', e && e.code); });
  }

  function listenChatReads(room, cb) {
    var unsubs = [], cancelled = false;
    detectMode().then(function (mode) {
      if (cancelled) return;
      if (mode === 'conversations') {
        unsubs.push(fdb().collection('chats').doc(room).collection('reads').onSnapshot(function (snap) {
          var out = {};
          snap.forEach(function (d) { out[d.id] = tsMillis((d.data() || {}).lastReadAt); });
          cb(out);
        }, function () {}));
      } else {
        // compat: chatReads live on each user doc; listen to approved users
        unsubs.push(fdb().collection('users').where('approved', '==', true).onSnapshot(function (snap) {
          var out = {};
          snap.forEach(function (d) { out[d.id] = tsMillis(((d.data() || {}).chatReads || {})[room]); });
          cb(out);
        }, function () {}));
      }
    });
    return function () { cancelled = true; unsubs.forEach(function (u) { u(); }); };
  }

  function markChatRead(room) {
    var user = me();
    if (!user || !room) return Promise.resolve();
    var now = Date.now();
    if (lastMark['chat:' + room] && now - lastMark['chat:' + room] < 1500) return Promise.resolve();
    lastMark['chat:' + room] = now;
    return detectMode().then(function (mode) {
      if (mode === 'conversations') {
        return fdb().collection('chats').doc(room).collection('reads').doc(user.uid)
          .set({ uid: user.uid, lastReadAt: FV().serverTimestamp() }, { merge: true });
      }
      var upd = {}; upd['chatReads.' + room] = FV().serverTimestamp();
      return fdb().collection('users').doc(user.uid).update(upd);
    }).catch(function (e) { console.warn('markChatRead', e && e.code); });
  }

  // My own read markers for DM unread counts: cb({ cid: ms })
  function listenMyDMReadMap(cb) {
    var user = me();
    if (!user) return function () {};
    var unsub = null, cancelled = false, threadUnsubs = {};
    detectMode().then(function (mode) {
      if (cancelled) return;
      if (mode === 'compat') {
        unsub = fdb().collection('users').doc(user.uid).onSnapshot(function (doc) {
          var m = ((doc.data() || {}).dmReads) || {};
          var out = {};
          Object.keys(m).forEach(function (k) { out[k] = tsMillis(m[k]); });
          cb(out);
        }, function () {});
      } else {
        var reads = {};
        var pendingReads = {};
        function attachReadSub(cid, ref) {
          if (cancelled || threadUnsubs[cid]) return;
          threadUnsubs[cid] = ref.collection('reads').doc(user.uid).onSnapshot(function (r) {
            reads[cid] = r.exists ? tsMillis((r.data() || {}).lastReadAt) : 0;
            cb(Object.assign({}, reads));
          }, function (e) {
            if (isPermissionDenied(e)) delete threadUnsubs[cid];
          });
        }
        var onReadCreated = function (cid) {
          var ref = pendingReads[cid];
          if (!ref) return;
          delete pendingReads[cid];
          attachReadSub(cid, ref);
        };
        myConvCreatedListeners.push(onReadCreated);
        unsub = fdb().collection('conversations').where('participants', 'array-contains', user.uid).onSnapshot(function (snap) {
          snap.forEach(function (c) {
            if (c.metadata && c.metadata.hasPendingWrites && !threadUnsubs[c.id]) {
              pendingReads[c.id] = c.ref;
              return;
            }
            delete pendingReads[c.id];
            attachReadSub(c.id, c.ref);
          });
        }, function () {});
        var outer = unsub;
        unsub = function () {
          myConvCreatedListeners = myConvCreatedListeners.filter(function (fn) { return fn !== onReadCreated; });
          outer();
          Object.keys(threadUnsubs).forEach(function (k) { threadUnsubs[k](); });
        };
      }
    });
    return function () { cancelled = true; if (unsub) unsub(); };
  }

  /* Group DM list into conversations */
  function summarizeConversations(msgs, myUid, readMap) {
    var convs = {};
    msgs.forEach(function (m) {
      var cid = m.cid;
      if (!cid) return;
      var c = convs[cid] || (convs[cid] = { cid: cid, otherUid: '', last: null, unread: 0, count: 0 });
      var other = (m.participants || []).filter(function (p) { return p !== myUid; })[0] || (m.senderId === myUid ? m.recipientId : m.senderId);
      c.otherUid = other || c.otherUid;
      c.count++;
      if (!c.last || (m.ms || Infinity) >= (c.last.ms || 0)) c.last = m;
      var readAt = (readMap || {})[cid] || 0;
      if (m.senderId !== myUid && m.ms && m.ms > readAt) c.unread++;
    });
    return Object.keys(convs).map(function (k) { return convs[k]; })
      .sort(function (a, b) { return ((b.last && b.last.ms) || Infinity) - ((a.last && a.last.ms) || Infinity); });
  }

  /* ---------- push trigger (best effort) ---------- */
  function notifyPush(payload) {
    try {
      var user = me();
      if (!user || !user.getIdToken) return;
      var prefix = (typeof getAssetPrefixForPage === 'function') ? getAssetPrefixForPage() : '';
      user.getIdToken().then(function (tok) {
        return fetch(prefix + 'api/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok },
          body: JSON.stringify(payload),
          keepalive: true
        });
      }).then(function (r) { return r && r.json ? r.json().catch(function () { return null; }) : null; })
        .then(function (j) { if (j && j.configured === false) console.info('push not configured:', j.reason); })
        .catch(function () {});
    } catch (e) {}
  }

  /* ---------- direct messages: leaders and admins only ---------- */
  // Same notion of "leader" as the admin screen and firestore.rules: an approved user whose
  // leaderOf lists at least one group (leadership is per group). Admins: role 'admin'.
  // Used for the signed-in profile and for directory entries (both carry role + leaderOf).
  // Accounts that are not people and must never be offered as a DM recipient (client-side only).
  var NON_PERSON_UIDS = ['qyV4VdYfi7YeZCttirdxrLEMFNr1']; // Soul Map Research Bot
  function isNonPerson(p) {
    return !!p && (NON_PERSON_UIDS.indexOf(p.uid) !== -1 || p.isBot === true);
  }
  // Directory entry that may be offered as a DM recipient: a leader or admin who is a person.
  function canReceiveDM(p) {
    return canUseDMs(p) && !isNonPerson(p);
  }

  function canUseDMs(p) {
    if (!p) return false;
    if (p.role === 'admin') return p.approved !== false;
    if (p.approved === false) return false;
    return Array.isArray(p.leaderOf) && p.leaderOf.length > 0;
  }

  /* ---------- drawer + home tile injection ---------- */
  // null = profile not loaded yet (nothing injected, so members never see a flash of Messages).
  var dmNavAllowed = null;
  var dmNavProfile = null;
  function injectNav() {
    if (dmNavAllowed !== true) return;
    var prefix = (typeof getAssetPrefixForPage === 'function') ? getAssetPrefixForPage() : '';
    document.querySelectorAll('.nav-drawer').forEach(function (drawer) {
      if (drawer.querySelector('[data-tbc-dm]')) return;
      var a = document.createElement('a');
      a.href = prefix + 'messages.html';
      a.id = 'drawer-messages';
      a.setAttribute('data-tbc-dm', '1');
      a.textContent = 'Messages';
      var badge = document.createElement('span');
      badge.className = 'dm-nav-badge';
      badge.style.display = 'none';
      a.appendChild(badge);
      var anchor = null;
      drawer.querySelectorAll('a').forEach(function (l) {
        if (!anchor && /chat\.html/.test(l.getAttribute('href') || '')) anchor = l;
      });
      if (anchor && anchor.parentNode === drawer) drawer.insertBefore(a, anchor.nextSibling);
      else drawer.appendChild(a);
    });
    var chatsTile = document.getElementById('btn-chats');
    var grid = document.getElementById('homeGrid');
    if (grid && !document.getElementById('btn-messages')) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 'btn-messages';
      b.className = 'home-tile';
      b.setAttribute('data-tile-id', 'messages');
      b.onclick = function () {
        if (typeof goToProtected === 'function') goToProtected('messages.html');
        else window.location.href = 'messages.html';
      };
      var ic = document.createElement('span'); ic.className = 'tile-icon'; ic.setAttribute('aria-hidden', 'true'); ic.textContent = '✉️';
      var lb = document.createElement('span'); lb.className = 'tile-label'; lb.textContent = 'Messages';
      var tb = document.createElement('span'); tb.className = 'dm-tile-badge'; tb.style.display = 'none';
      b.appendChild(ic); b.appendChild(lb); b.appendChild(tb);
      if (chatsTile && chatsTile.parentNode === grid) grid.insertBefore(b, chatsTile.nextSibling);
      else grid.appendChild(b);
      b.style.display = chatsTile ? chatsTile.style.display : '';
    }
  }

  /* Members and pending users get no Messages entry. The group-chat unread count that used to
     ride on the Messages badge moves to the Chats entry for them, so group chat stays visible. */
  function removeDmNav() {
    document.querySelectorAll('[data-tbc-dm]').forEach(function (a) { if (a.parentNode) a.parentNode.removeChild(a); });
    var t = document.getElementById('btn-messages');
    if (t && t.parentNode) t.parentNode.removeChild(t);
  }
  function ensureGroupBadges() {
    document.querySelectorAll('#drawer-chats').forEach(function (a) {
      if (a.querySelector('.dm-group-badge')) return;
      var b = document.createElement('span');
      b.className = 'dm-nav-badge dm-group-badge';
      b.style.display = 'none';
      a.appendChild(b);
    });
    var chatsTile = document.getElementById('btn-chats');
    if (chatsTile && !chatsTile.querySelector('.dm-group-badge')) {
      var tb = document.createElement('span');
      tb.className = 'dm-tile-badge dm-group-badge';
      tb.style.display = 'none';
      chatsTile.appendChild(tb);
    }
  }

  function setNavBadge(n) {
    if (dmNavAllowed === false) {
      removeDmNav();
      ensureGroupBadges();
      n = groupUnread;
      document.querySelectorAll('.dm-group-badge').forEach(function (el) {
        if (n > 0) { el.style.display = 'inline-flex'; el.textContent = n > 99 ? '99+' : String(n); }
        else el.style.display = 'none';
      });
      return;
    }
    document.querySelectorAll('.dm-nav-badge, .dm-tile-badge').forEach(function (el) {
      if (n > 0) { el.style.display = 'inline-flex'; el.textContent = n > 99 ? '99+' : String(n); }
      else el.style.display = 'none';
    });
    // keep home tile visibility in sync with Chats tile (hidden when logged out)
    var chatsTile = document.getElementById('btn-chats');
    var dmTile = document.getElementById('btn-messages');
    if (chatsTile && dmTile) dmTile.style.display = chatsTile.style.display;
  }

  var navUnsubs = [];
  function startNavBadges(profile) {
    navUnsubs.forEach(function (u) { u(); });
    navUnsubs = [];
    groupUnread = 0;
    if (!profile || profile.approved === false) { setNavBadge(0); return; }
    var msgs = [], reads = {};
    var dmOk = canUseDMs(profile);
    function recompute() {
      var user = me(); if (!user) return;
      var convs = summarizeConversations(msgs, user.uid, reads);
      var dm = convs.reduce(function (s, c) { return s + c.unread; }, 0);
      var total = dm + groupUnread;
      setNavBadge(total);
      window.__tbcDMUnread = dm;
      window.__tbcGroupUnread = groupUnread;
      window.__tbcNavUnread = total;
    }
    // Members can't read DM conversations under the leaders-only rules: skip those listeners.
    if (dmOk) {
      navUnsubs.push(listenMyDMs(function (m) { msgs = m; recompute(); }, function () {}));
      navUnsubs.push(listenMyDMReadMap(function (r) { reads = r; recompute(); }));
    }
    startGroupUnread(profile, function (n) { groupUnread = n; recompute(); });
  }

  /* ---------- group chat unread for the nav badge (plan gap 1b.4) ---------- */
  // Same rooms and membership rule as the chat.html list (and firestore.rules canUseRoom).
  var CHAT_ROOMS = ['Whole Church', 'Music Ministry', 'Sentry', 'Nursery', 'Media'];
  var GROUP_UNREAD_LIMIT = 50; // same cap as chat.html's per-room pill
  var groupUnread = 0;
  function myChatRooms(profile) {
    var mins = (profile && profile.ministries) || [];
    var leads = (profile && profile.leaderOf) || [];
    var isAdmin = !!profile && profile.role === 'admin';
    return CHAT_ROOMS.filter(function (room) {
      return room === 'Whole Church' || isAdmin || mins.indexOf(room) !== -1 || leads.indexOf(room) !== -1;
    });
  }

  /* Live unread count across my ministry rooms. Per room: one listener on my own
     chats/{room}/reads/{uid} marker and one on the room's latest 50 messages
     (orderBy createdAt desc, limit 50), exactly the window chat.html counts.
     Counts messages from others newer than my marker. cb(total). */
  function startGroupUnread(profile, cb) {
    var user = me();
    if (!user) return;
    var rooms = myChatRooms(profile);
    var perRoom = {};
    function total() {
      var t = 0;
      Object.keys(perRoom).forEach(function (k) { t += perRoom[k] || 0; });
      cb(t);
    }
    rooms.forEach(function (room) {
      var readAt = 0, msgs = null, readKnown = false;
      function recount() {
        if (!msgs || !readKnown) return;
        var n = 0;
        msgs.forEach(function (m) {
          if (m.uid !== user.uid && m.ms && m.ms > readAt) n++;
        });
        perRoom[room] = Math.min(n, GROUP_UNREAD_LIMIT);
        total();
      }
      var roomRef = fdb().collection('chats').doc(room);
      navUnsubs.push(roomRef.collection('reads').doc(user.uid).onSnapshot(function (r) {
        readAt = r.exists ? tsMillis((r.data() || {}).lastReadAt) : 0;
        readKnown = true;
        recount();
      }, function (e) { console.warn('group unread reads', room, e && e.code); readKnown = true; recount(); }));
      navUnsubs.push(roomRef.collection('messages').orderBy('createdAt', 'desc').limit(GROUP_UNREAD_LIMIT)
        .onSnapshot(function (snap) {
          msgs = snap.docs.map(function (d) {
            var m = d.data() || {};
            return { uid: m.uid || '', ms: tsMillis(m.createdAt) };
          });
          recount();
        }, function (e) { console.warn('group unread messages', room, e && e.code); }));
    });
  }

  function boot() {
    injectNav();
    setTimeout(injectNav, 400);
    if (typeof auth === 'undefined') return;
    auth.onAuthStateChanged(function (user) {
      injectNav();
      resetMode();
      if (!user) { groupUnread = 0; window.__tbcNavUnread = 0; dmNavAllowed = null; dmNavProfile = null; removeDmNav(); setNavBadge(0); return; }
      var p = (typeof ensureUserProfile === 'function') ? ensureUserProfile(user) : Promise.resolve(null);
      p.then(function (profile) {
        dmNavProfile = profile;
        dmNavAllowed = canUseDMs(profile);
        if (dmNavAllowed) injectNav();
        else { removeDmNav(); ensureGroupBadges(); }
        // Only approved users start DM listeners (pending users cannot read messages)
        if (profile && profile.approved !== false) startNavBadges(profile);
        else setNavBadge(0);
      }).catch(function () {});
    });
    setInterval(function () { setNavBadge(window.__tbcNavUnread != null ? window.__tbcNavUnread : (window.__tbcDMUnread || 0)); }, 2000);
  }

  window.TBCComms = {
    escapeHtml: escapeHtml,
    conversationId: conversationId,
    newClientId: newClientId,
    tsMillis: tsMillis,
    detectMode: detectMode,
    loadDirectory: loadDirectory,
    listenThread: listenThread,
    watchConversationExists: watchConversationExists,
    sendDM: sendDM,
    deleteDM: deleteDM,
    listenMyDMs: listenMyDMs,
    listenDMReads: listenDMReads,
    markDMRead: markDMRead,
    listenChatReads: listenChatReads,
    markChatRead: markChatRead,
    listenMyDMReadMap: listenMyDMReadMap,
    summarizeConversations: summarizeConversations,
    notifyPush: notifyPush,
    canUseDMs: canUseDMs,
    canReceiveDM: canReceiveDM,
    NON_PERSON_UIDS: NON_PERSON_UIDS.slice(),
    sortMsgs: sortMsgs
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
