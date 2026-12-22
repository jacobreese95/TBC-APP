/* TBC App – web push registration (Firebase Cloud Messaging).
 * - Adds a "Push notifications" box to profile.html (#push-settings is created if missing).
 * - Asks permission only when the user taps "Enable" (no surprise prompts).
 * - Stores tokens per user only in users/{uid}/fcmTokens/{hash} (owner-only under the new rules).
 * - Pending (not approved) users cannot enable push.
 * - iPhone/iPad in Safari: explains Add to Home Screen instead of offering Enable.
 * - Degrades gracefully: no VAPID key, unsupported browser, or denied permission => status text only.
 * - Foreground messages are shown as a small in-app toast; the in-app bell keeps working.
 */
(function () {
  if (window.TBCPush) return;
  var SW_URL_NAME = 'firebase-messaging-sw.js';
  var SW_SCOPE_SUFFIX = 'firebase-cloud-messaging-push-scope';

  function prefix() { return (typeof getAssetPrefixForPage === 'function') ? getAssetPrefixForPage() : ''; }
  function vapidKey() {
    var k = window.TBC_FCM_VAPID_KEY || '';
    return (!k || k.indexOf('REPLACE_WITH') === 0) ? '' : k;
  }
  function isIos() {
    var ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    try {
      if (navigator.standalone === true) return true;
      return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    } catch (e) { return false; }
  }
  function supported() {
    // On iPhone/iPad, Safari only offers web push once the app is added to the Home Screen (iOS 16.4+).
    if (isIos() && !isStandalone()) return false;
    return 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
  }

  // Approval of the signed-in user (users/{uid}.approved === true). Pending users can't register.
  var approval = {};
  function checkApproved(uid) {
    if (!uid) return Promise.resolve(false);
    if (approval[uid] !== undefined) return Promise.resolve(approval[uid]);
    return db.collection('users').doc(uid).get().then(function (doc) {
      var d = (doc && doc.exists && doc.data()) || {};
      approval[uid] = d.approved === true;
      return approval[uid];
    }).catch(function () { return false; });
  }
  function hashToken(t) {
    var h = 5381;
    for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
    return 't' + h.toString(16) + '_' + t.length;
  }

  var sdkPromise = null;
  function loadMessagingSdk() {
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise(function (resolve, reject) {
      if (window.firebase && firebase.messaging) return resolve();
      var s = document.createElement('script');
      s.src = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js';
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Could not load Firebase Messaging')); };
      document.head.appendChild(s);
    }).then(function () {
      return firebase.messaging.isSupported ? firebase.messaging.isSupported() : true;
    }).then(function (ok) {
      if (!ok) throw new Error('Push is not supported in this browser');
    });
    return sdkPromise;
  }

  function status() {
    if (isIos() && !isStandalone()) return { state: 'ios-install', text: 'On iPhone or iPad, add this app to your Home Screen first (Share, then Add to Home Screen; needs iOS 16.4 or later), then open it from the Home Screen icon to turn on notifications.' };
    if (!supported()) return { state: 'unsupported', text: 'Push notifications are not supported in this browser.' };
    if (!vapidKey()) return { state: 'unconfigured', text: 'Push notifications are not set up yet (missing web push key).' };
    if (Notification.permission === 'denied') return { state: 'blocked', text: 'Notifications are blocked for this site in your browser settings.' };
    var saved = null;
    try { saved = localStorage.getItem('tbc-push-token'); } catch (e) {}
    if (Notification.permission === 'granted' && saved) return { state: 'enabled', text: 'Push notifications are on for this device.' };
    return { state: 'off', text: 'Get notified about new messages and events on this device.' };
  }

  function storeToken(uid, token) {
    var id = hashToken(token);
    // Doc id is a hash of the token, so re-enabling the same device updates one doc (dedupe).
    var ref = db.collection('users').doc(uid).collection('fcmTokens').doc(id);
    var ts = firebase.firestore.FieldValue.serverTimestamp();
    var ua = String(navigator.userAgent || '').slice(0, 200);
    // Tokens live only in users/{uid}/fcmTokens/{hash} (owner-only under the new rules).
    return ref.get().catch(function () { return null; }).then(function (snap) {
      var entry = { token: token, platform: ua.slice(0, 120), userAgent: ua, lastSeen: ts, updatedAt: ts };
      if (!snap || !snap.exists) entry.createdAt = ts;
      return ref.set(entry, { merge: true });
    }).then(function () {
      try { localStorage.setItem('tbc-push-token', token); localStorage.setItem('tbc-push-token-id', id); } catch (e) {}
      return id;
    });
  }

  function removeToken(uid) {
    var id = null, token = null;
    try { id = localStorage.getItem('tbc-push-token-id'); token = localStorage.getItem('tbc-push-token'); } catch (e) {}
    return Promise.resolve().then(function () {
      if (!id) return;
      return db.collection('users').doc(uid).collection('fcmTokens').doc(id).delete();
    }).then(function () {
      try { localStorage.removeItem('tbc-push-token'); localStorage.removeItem('tbc-push-token-id'); } catch (e) {}
      return loadMessagingSdk().then(function () { return firebase.messaging().deleteToken(); }).catch(function () {});
    });
  }

  async function enable() {
    var user = auth.currentUser;
    if (!user) throw new Error('Please log in first');
    if (!(await checkApproved(user.uid))) throw new Error('Notifications become available once your account is approved.');
    var st = status();
    if (st.state === 'unsupported' || st.state === 'unconfigured' || st.state === 'blocked') throw new Error(st.text);
    var perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notification permission was not granted');
    await loadMessagingSdk();
    var reg = await navigator.serviceWorker.register(prefix() + SW_URL_NAME, { scope: prefix() + SW_SCOPE_SUFFIX });
    var token = await firebase.messaging().getToken({ vapidKey: vapidKey(), serviceWorkerRegistration: reg });
    if (!token) throw new Error('Could not get a push token');
    await storeToken(user.uid, token);
    listenForeground();
    return token;
  }

  var fgListening = false;
  function listenForeground() {
    if (fgListening || !vapidKey()) return;
    fgListening = true;
    loadMessagingSdk().then(function () {
      firebase.messaging().onMessage(function (payload) {
        var n = (payload && payload.notification) || {};
        var d = (payload && payload.data) || {};
        toast((n.title || d.title || 'New notification'), (n.body || d.body || ''), d.link);
      });
    }).catch(function () { fgListening = false; });
  }

  function toast(title, body, link) {
    var t = document.createElement('div');
    t.className = 'push-toast';
    t.setAttribute('role', 'status');
    var s1 = document.createElement('strong'); s1.textContent = title;
    var s2 = document.createElement('span'); s2.textContent = body;
    t.appendChild(s1); t.appendChild(s2);
    t.style.cssText = 'position:fixed;left:12px;right:12px;bottom:16px;z-index:9999;background:var(--toast-bg);color:var(--toast-fg);padding:12px 14px;border-radius:12px;display:flex;flex-direction:column;gap:2px;box-shadow:0 4px 16px rgba(0,0,0,.3);cursor:pointer';
    t.addEventListener('click', function () { if (link) location.href = link; else t.remove(); });
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }

  /* ---------- profile UI ---------- */
  function renderProfileBox() {
    var form = document.querySelector('.profile-form');
    if (!form || document.getElementById('push-settings')) return;
    var label = document.createElement('label');
    label.textContent = 'Push Notifications';
    var box = document.createElement('div');
    box.id = 'push-settings';
    box.className = 'push-settings';
    var p = document.createElement('p'); p.id = 'push-status';
    var on = document.createElement('button'); on.type = 'button'; on.className = 'menu-btn'; on.id = 'push-enable'; on.textContent = 'Enable push notifications';
    var off = document.createElement('button'); off.type = 'button'; off.className = 'menu-btn'; off.id = 'push-disable'; off.textContent = 'Turn off on this device'; off.classList.add('btn-secondary');
    box.appendChild(p); box.appendChild(on); box.appendChild(off);
    var saveBtn = form.querySelector('button[onclick="saveProfile()"]');
    form.insertBefore(label, saveBtn);
    form.insertBefore(box, saveBtn);

    var approved = null;
    function refresh(message) {
      var st = status();
      p.textContent = message || st.text;
      var canEnable = st.state === 'off' && approved !== false;
      on.style.display = canEnable ? 'inline-block' : 'none';
      off.style.display = (st.state === 'enabled') ? 'inline-block' : 'none';
      box.setAttribute('data-state', approved === false ? 'pending' : st.state);
      if (approved === false && !message) p.textContent = 'Notifications become available once your account is approved.';
    }
    on.addEventListener('click', async function () {
      on.disabled = true;
      var err = null;
      try { await enable(); } catch (e) { err = e.message || String(e); }
      on.disabled = false;
      refresh(err);
    });
    if (auth.currentUser) checkApproved(auth.currentUser.uid).then(function (ok) { approved = ok; refresh(); });
    off.addEventListener('click', async function () {
      off.disabled = true;
      try { await removeToken(auth.currentUser && auth.currentUser.uid); } catch (e) {}
      off.disabled = false;
      refresh();
    });
    refresh();
  }


  /* ---------- event reminder preferences (users/{uid}.reminderPrefs) ---------- */
  var REMINDER_MINISTRIES = ['Whole Church', 'Music Ministry', 'Sentry', 'Nursery', 'Media'];
  function renderReminderBox() {
    var pushBox = document.getElementById('push-settings');
    if (!pushBox || document.getElementById('reminder-settings') || !auth.currentUser) return;
    var uid = auth.currentUser.uid;
    var label = document.createElement('label');
    label.textContent = 'Event Reminders';
    var box = document.createElement('div');
    box.id = 'reminder-settings';
    box.className = 'push-settings';
    function check(id, text) {
      var l = document.createElement('label');
      l.style.cssText = 'display:flex;align-items:center;gap:8px;margin:4px 0;font-weight:500';
      var c = document.createElement('input'); c.type = 'checkbox'; c.id = id;
      var s = document.createElement('span'); s.textContent = text;
      l.appendChild(c); l.appendChild(s);
      return l;
    }
    box.appendChild(check('rem-enabled', 'Send me event reminders'));
    box.appendChild(check('rem-all', 'All public events'));
    var ml = document.createElement('p'); ml.textContent = 'Or choose ministries:'; ml.style.marginTop = '8px';
    box.appendChild(ml);
    REMINDER_MINISTRIES.forEach(function (m, i) { box.appendChild(check('rem-min-' + i, m)); });
    var ol = document.createElement('p'); ol.textContent = 'Remind me:'; ol.style.marginTop = '8px';
    box.appendChild(ol);
    box.appendChild(check('rem-off-1440', '1 day before'));
    box.appendChild(check('rem-off-60', '1 hour before'));
    var save = document.createElement('button');
    save.type = 'button'; save.className = 'menu-btn'; save.id = 'rem-save'; save.textContent = 'Save reminder settings';
    var msg = document.createElement('p'); msg.id = 'rem-msg';
    box.appendChild(save); box.appendChild(msg);
    pushBox.parentNode.insertBefore(label, pushBox.nextSibling);
    pushBox.parentNode.insertBefore(box, label.nextSibling);

    db.collection('users').doc(uid).get().then(function (doc) {
      var p = ((doc.data() || {}).reminderPrefs) || {};
      document.getElementById('rem-enabled').checked = !!p.enabled;
      document.getElementById('rem-all').checked = !!p.allPublic;
      REMINDER_MINISTRIES.forEach(function (m, i) {
        document.getElementById('rem-min-' + i).checked = Array.isArray(p.ministries) && p.ministries.indexOf(m) !== -1;
      });
      var offs = Array.isArray(p.offsets) ? p.offsets : [1440];
      document.getElementById('rem-off-1440').checked = offs.indexOf(1440) !== -1;
      document.getElementById('rem-off-60').checked = offs.indexOf(60) !== -1;
    }).catch(function () {});

    save.addEventListener('click', function () {
      var mins = REMINDER_MINISTRIES.filter(function (m, i) { return document.getElementById('rem-min-' + i).checked; });
      var offs = [];
      if (document.getElementById('rem-off-1440').checked) offs.push(1440);
      if (document.getElementById('rem-off-60').checked) offs.push(60);
      var prefs = {
        enabled: document.getElementById('rem-enabled').checked,
        allPublic: document.getElementById('rem-all').checked,
        ministries: mins,
        offsets: offs.length ? offs : [1440]
      };
      db.collection('users').doc(uid).get().then(function (doc) {
        var prev = ((doc.data() || {}).reminderPrefs) || {};
        if (Array.isArray(prev.eventIds)) prefs.eventIds = prev.eventIds;
        return db.collection('users').doc(uid).set({ reminderPrefs: prefs }, { merge: true });
      }).then(function () { msg.textContent = 'Saved.'; })
        .catch(function (e) { msg.textContent = 'Could not save: ' + (e.message || e); });
    });
  }

  // Updates lastSeen on this device's token doc at most once a day (no permission prompt).
  function touchToken(uid) {
    var id = null;
    try {
      id = localStorage.getItem('tbc-push-token-id');
      var last = parseInt(localStorage.getItem('tbc-push-touched') || '0', 10);
      if (!id || Date.now() - last < 86400000) return;
    } catch (e) { return; }
    checkApproved(uid).then(function (ok) {
      if (!ok) return;
      return db.collection('users').doc(uid).collection('fcmTokens').doc(id)
        .set({ lastSeen: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true })
        .then(function () { try { localStorage.setItem('tbc-push-touched', String(Date.now())); } catch (e) {} });
    }).catch(function () {});
  }

  window.TBCPush = { status: status, enable: enable, disable: function () { return removeToken(auth.currentUser && auth.currentUser.uid); }, hashToken: hashToken };

  function boot() {
    if (typeof auth === 'undefined') { setTimeout(boot, 200); return; }
    auth.onAuthStateChanged(function (user) {
      if (!user) return;
      if (/\/profile(\.html)?$/.test(location.pathname)) { setTimeout(renderProfileBox, 300); setTimeout(renderReminderBox, 900); }
      var saved = null;
      try { saved = localStorage.getItem('tbc-push-token'); } catch (e) {}
      if (saved && supported() && Notification.permission === 'granted') {
        listenForeground();
        touchToken(user.uid);
      }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
