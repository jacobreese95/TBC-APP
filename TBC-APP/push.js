/* TBC App – web push registration (Firebase Cloud Messaging).
 * - Adds a "Push notifications" box to profile.html (#push-settings is created if missing).
 * - Asks permission only when the user taps "Enable" (no surprise prompts).
 * - Stores tokens per user: users/{uid}/fcmTokens/{hash} (conversations/rules mode) or
 *   users/{uid}.fcmTokens{hash: {...}} (compat mode, until firestore.rules is deployed).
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
  function supported() {
    return 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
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
    var entry = { token: token, platform: navigator.userAgent.slice(0, 120), updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    var C = window.TBCComms;
    var modeP = C ? C.detectMode() : Promise.resolve('compat');
    return modeP.then(function (mode) {
      if (mode === 'conversations') {
        return db.collection('users').doc(uid).collection('fcmTokens').doc(id).set(entry, { merge: true });
      }
      var upd = {};
      upd['fcmTokens.' + id] = entry;
      return db.collection('users').doc(uid).update(upd);
    }).then(function () {
      try { localStorage.setItem('tbc-push-token', token); localStorage.setItem('tbc-push-token-id', id); } catch (e) {}
      return id;
    });
  }

  function removeToken(uid) {
    var id = null, token = null;
    try { id = localStorage.getItem('tbc-push-token-id'); token = localStorage.getItem('tbc-push-token'); } catch (e) {}
    var C = window.TBCComms;
    var modeP = C ? C.detectMode() : Promise.resolve('compat');
    return modeP.then(function (mode) {
      if (!id) return;
      if (mode === 'conversations') return db.collection('users').doc(uid).collection('fcmTokens').doc(id).delete();
      var upd = {};
      upd['fcmTokens.' + id] = firebase.firestore.FieldValue.delete();
      return db.collection('users').doc(uid).update(upd);
    }).then(function () {
      try { localStorage.removeItem('tbc-push-token'); localStorage.removeItem('tbc-push-token-id'); } catch (e) {}
      return loadMessagingSdk().then(function () { return firebase.messaging().deleteToken(); }).catch(function () {});
    });
  }

  async function enable() {
    var user = auth.currentUser;
    if (!user) throw new Error('Please log in first');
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
    t.style.cssText = 'position:fixed;left:12px;right:12px;bottom:16px;z-index:9999;background:#404040;color:#fff;padding:12px 14px;border-radius:12px;display:flex;flex-direction:column;gap:2px;box-shadow:0 4px 16px rgba(0,0,0,.3);cursor:pointer';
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
    var off = document.createElement('button'); off.type = 'button'; off.className = 'menu-btn'; off.id = 'push-disable'; off.textContent = 'Turn off on this device'; off.style.background = '#7a8fac';
    box.appendChild(p); box.appendChild(on); box.appendChild(off);
    var saveBtn = form.querySelector('button[onclick="saveProfile()"]');
    form.insertBefore(label, saveBtn);
    form.insertBefore(box, saveBtn);

    function refresh() {
      var st = status();
      p.textContent = st.text;
      on.style.display = (st.state === 'off') ? 'inline-block' : 'none';
      off.style.display = (st.state === 'enabled') ? 'inline-block' : 'none';
      box.setAttribute('data-state', st.state);
    }
    on.addEventListener('click', async function () {
      on.disabled = true;
      try { await enable(); } catch (e) { p.textContent = e.message || String(e); }
      on.disabled = false;
      refresh();
    });
    off.addEventListener('click', async function () {
      off.disabled = true;
      try { await removeToken(auth.currentUser && auth.currentUser.uid); } catch (e) {}
      off.disabled = false;
      refresh();
    });
    refresh();
  }

  window.TBCPush = { status: status, enable: enable, disable: function () { return removeToken(auth.currentUser && auth.currentUser.uid); }, hashToken: hashToken };

  function boot() {
    if (typeof auth === 'undefined') { setTimeout(boot, 200); return; }
    auth.onAuthStateChanged(function (user) {
      if (!user) return;
      if (/profile\.html$/.test(location.pathname)) setTimeout(renderProfileBox, 300);
      var saved = null;
      try { saved = localStorage.getItem('tbc-push-token'); } catch (e) {}
      if (saved && supported() && Notification.permission === 'granted') listenForeground();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
