let room = new URLSearchParams(window.location.search).get('room') || 'Whole Church';
let currentUser = null;
let displayName = 'User';
let myPhotoURL = '';
let isSending = false;
let weekEvents = [];
var photoCache = {};

function toggleDrawer() {
  document.getElementById('drawer').classList.toggle('open');
  document.getElementById('overlay').classList.toggle('open');
}

function closeDayModal() {
  document.getElementById('day-modal').classList.remove('open');
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function getEventsForDate(dateStr) {
  return weekEvents.filter(e =>
    e.date === dateStr &&
    (e.ministry === room || e.ministry === 'Whole Church')
  );
}

function showDayPreview(date) {
  const modal = document.getElementById('day-modal');
  const titleEl = document.getElementById('day-modal-title');
  const eventsEl = document.getElementById('day-modal-events');
  const dateStr = dateKey(date);
  titleEl.textContent = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  eventsEl.innerHTML = '';
  const events = getEventsForDate(dateStr);
  if (events.length === 0) {
    eventsEl.innerHTML = '<p style="color:var(--muted);">No events scheduled for this day.</p>';
  } else {
    events.forEach(ev => {
      const div = document.createElement('div');
      div.className = 'day-event';
      div.innerHTML =
        '<strong>' + escapeHtml(ev.title || 'Event') + '</strong>' +
        (ev.description ? '<br>' + escapeHtml(ev.description) : '') +
        '<div class="ministry-tag">' + escapeHtml(ev.ministry || '') + '</div>';
      eventsEl.appendChild(div);
    });
  }
  modal.classList.add('open');
}

function renderWeekHeader() {
  const header = document.getElementById('week-header');
  if (!header) return;
  header.innerHTML = '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const dateStr = dateKey(d);
    const events = getEventsForDate(dateStr);
    const dayEl = document.createElement('div');
    dayEl.className = 'week-day' + (i === 0 ? ' today' : '');
    dayEl.onclick = () => showDayPreview(d);
    let eventsHtml = '';
    events.slice(0, 3).forEach(ev => {
      const cls = ev.ministry === 'Whole Church' ? 'week-event church' : 'week-event';
      eventsHtml += '<div class="' + cls + '">' + escapeHtml(ev.title || 'Event') + '</div>';
    });
    if (events.length > 3) {
      eventsHtml += '<div class="week-event-more">+' + (events.length - 3) + ' more</div>';
    }
    dayEl.innerHTML =
      '<div class="week-day-name">' + d.toLocaleDateString('en-US', { weekday: 'short' }) + '</div>' +
      '<div class="week-day-num">' + d.getDate() + '</div>' +
      '<div class="week-day-events">' + eventsHtml + '</div>';
    header.appendChild(dayEl);
  }
}

async function loadWeekEvents() {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date(today);
    end.setDate(end.getDate() + 7);
    const startStr = dateKey(today);
    const endStr = dateKey(end);
    const snap = await db.collection('events').get();
    weekEvents = [];
    const raw = [];
    snap.forEach(doc => { raw.push(Object.assign({ id: doc.id }, doc.data() || {})); });
    // expand recurring series for the 7-day window when the recurrence module is loaded
    const expanded = window.TBCRecurrence ? window.TBCRecurrence.expandAll(raw, startStr, endStr) : raw;
    expanded.forEach(d => {
      if (!d.date) return;
      if (d.date >= startStr && d.date <= endStr) {
        weekEvents.push(d);
      }
    });
    renderWeekHeader();
  } catch (e) {
    console.warn('week events', e);
    renderWeekHeader();
  }
}

async function resolvePhoto(uid) {
  if (!uid) return '';
  if (photoCache[uid] !== undefined) return photoCache[uid];
  try {
    const doc = await db.collection('users').doc(uid).get();
    const url = (doc.exists && doc.data() && doc.data().photoURL) || '';
    photoCache[uid] = url;
    return url;
  } catch (e) {
    photoCache[uid] = '';
    return '';
  }
}

function safeUrl(url) {
  var s = String(url == null ? '' : url).trim();
  if (!s) return '';
  var probe = s.replace(/[\u0000-\u0020\u007f]+/g, '');
  if (/^https?:\/\//i.test(probe)) return s;
  if (/^[a-z][a-z0-9+.\-]*:/i.test(probe) || probe.indexOf('//') === 0) return '';
  return s;
}

function avatarHtml(photoURL, name) {
  if (photoURL) {
    return '<img class="msg-avatar" data-fallback="avatar" data-fallback-name="' + escapeHtml(name || '') + '" src="' + escapeHtml(safeUrl(photoURL)) + '" alt="">';
  }
  const initial = (name || '?').charAt(0).toUpperCase();
  return '<div class="msg-avatar-ph">' + escapeHtml(initial) + '</div>';
}

let lastRenderedDocs = [];
let chatReadMap = {};
let chatReadsUnsub = null;

function chatSeenLabel(m) {
  if (!currentUser || m.uid !== currentUser.uid) return '';
  const ms = m.createdAt && m.createdAt.toMillis ? m.createdAt.toMillis() : 0;
  if (!ms) return '';
  let n = 0;
  Object.keys(chatReadMap).forEach(uid => {
    if (uid !== currentUser.uid && chatReadMap[uid] >= ms) n++;
  });
  return n ? '<div class="chat-seen">Seen by ' + n + '</div>' : '<div class="chat-seen">Sent</div>';
}

async function renderMessages(docs) {
  lastRenderedDocs = docs;
  const container = document.getElementById('chat-messages');
  if (!container) return;
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
  const items = [];
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const m = doc.data() || {};
    const uid = m.uid || '';
    const photo = await resolvePhoto(uid);
    items.push({ id: doc.id, m: m, photo: photo });
  }
  container.innerHTML = '';
  // Read receipt only under my latest fully saved message (same as DMs), not under every message I sent.
  let lastMineIdx = -1;
  items.forEach((item, i) => {
    const m = item.m;
    if (currentUser && m.uid === currentUser.uid && m.createdAt && m.createdAt.toMillis) lastMineIdx = i;
  });
  items.forEach((item, i) => {
    const m = item.m;
    let classes = 'message ';
    if (m.isPrayer) classes += 'prayer';
    else if (currentUser && m.uid === currentUser.uid) classes += 'sent';
    else classes += 'received';
    const name = m.name || 'Member';
    let html = avatarHtml(item.photo, name);
    html += '<div class="msg-content">';
    html += '<strong>' + escapeHtml(name) + '</strong>';
    html += '<div>' + escapeHtml(m.text || '') + '</div>';
    if (m.isPrayer) html += '<div class="prayer-tag">🙏 Prayer Request</div>';
    if (i === lastMineIdx) html += chatSeenLabel(m);
    html += '</div>';
    const div = document.createElement('div');
    div.className = classes;
    div.innerHTML = html;
    container.appendChild(div);
  });
  if (nearBottom || !container.dataset.rendered) container.scrollTop = container.scrollHeight;
  container.dataset.rendered = '1';
}

let markChatTimer = null;
function scheduleMarkChatRead() {
  if (!window.TBCComms || document.visibilityState !== 'visible') return;
  clearTimeout(markChatTimer);
  markChatTimer = setTimeout(function () { window.TBCComms.markChatRead(room); }, 400);
}

async function loadMessages() {
  const container = document.getElementById('chat-messages');
  if (container && !container.dataset.rendered && window.TBCListState) TBCListState.loading(container, 'Loading messages…');
  try {
    const snapshot = await db.collection('chats').doc(room).collection('messages').orderBy('createdAt').get();
    await renderMessages(snapshot.docs);
    if (container && !snapshot.docs.length && window.TBCListState) TBCListState.empty(container, 'No messages yet. Say hello!');
  } catch (e) {
    console.warn(e);
    if (container && window.TBCListState) TBCListState.error(container, 'Could not load messages right now. Check your connection and try again.', loadMessages);
    else if (container) container.innerHTML = '<p style="color:var(--muted);text-align:center;">Could not load messages right now.</p>';
  }
}

function sendMessage(isPrayer) {
  if (isSending) return;
  const input = document.getElementById('message-input');
  const text = input.value.trim();
  const F = window.TBCForm;
  if (F) F.clearStatus('composer-status');
  if (!text) {
    if (F) F.status('composer-status', isPrayer ? 'Type your prayer request before sending.' : 'Type a message before sending.', 'error');
    input.focus();
    return;
  }
  if (!currentUser) return;
  isSending = true;
  const sendBtn = document.getElementById('sendBtn');
  const prayerBtn = document.getElementById('prayerBtn');
  if (F) { F.setBusy(sendBtn, true, 'Sending…'); if (prayerBtn) prayerBtn.disabled = true; }
  input.value = '';
  input.focus();
  db.collection('chats').doc(room).collection('messages').add({
    text: text,
    name: displayName,
    uid: currentUser.uid,
    isPrayer: !!isPrayer,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  }).then(function (docRef) {
    isSending = false;
    if (F) { F.setBusy(sendBtn, false); if (prayerBtn) prayerBtn.disabled = false; }
    if (F && isPrayer) F.status('composer-status', 'Prayer request sent.', 'success');
    input.focus();
    if (window.TBCComms) window.TBCComms.notifyPush({ kind: 'chat', room: room, prayer: !!isPrayer, messageId: docRef && docRef.id });
  }).catch(function (e) {
    isSending = false;
    if (F) { F.setBusy(sendBtn, false); if (prayerBtn) prayerBtn.disabled = false; }
    console.error('sendMessage', e);
    if (F) F.status('composer-status', F.friendlyError(e, 'Could not send your message. Your text is back in the box; please try again.'), 'error');
    else alert('Error sending: ' + e.message);
    input.value = text;
    input.focus();
  });
}

/* Readable room name in the header and page title (perf/first-load chat-name fix).
   Ministry rooms keep their names ("Whole Church"). A slug such as "whole-church" maps to its
   ministry name; a group room uses the display name stored on its Firestore room doc
   (chats/{room}, or musicGroups/{room}: name, displayName or title); otherwise the slug is title-cased. */
var ROOM_MINISTRY_NAMES = ['Whole Church', 'Music Ministry', 'Sentry', 'Nursery', 'Media'];
function roomSlug(s) { return String(s || '').trim().toLowerCase().replace(/[\s_]+/g, '-'); }
function titleCaseSlug(s) {
  return String(s || '').split(/[-_\s]+/).filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
}
function roomDisplayFallback(r) {
  if (ROOM_MINISTRY_NAMES.indexOf(r) !== -1) return r;
  var slug = roomSlug(r);
  for (var i = 0; i < ROOM_MINISTRY_NAMES.length; i++) {
    if (roomSlug(ROOM_MINISTRY_NAMES[i]) === slug) return ROOM_MINISTRY_NAMES[i];
  }
  return /[-_]/.test(r) || r === slug ? titleCaseSlug(r) : r;
}
function setRoomTitle(name) {
  var el = document.getElementById('room-title');
  if (el) el.textContent = name;
  document.title = name + ' Chat - TBC Church App';
}
async function resolveRoomTitle() {
  var fallback = roomDisplayFallback(room);
  if (ROOM_MINISTRY_NAMES.indexOf(fallback) !== -1) return;
  try {
    var snap = await db.collection('chats').doc(room).get();
    var d = (snap && snap.exists && snap.data()) || {};
    var name = [d.name, d.displayName, d.title].find(function (v) { return typeof v === 'string' && v.trim(); });
    if (name) { setRoomTitle(name.trim()); return; }
  } catch (e) { console.warn('room name', e); }
  // Fall back to a saved music group's name when the room id is the group id.
  try {
    var g = await db.collection('musicGroups').doc(room).get();
    var gd = (g && g.exists && g.data()) || {};
    if (typeof gd.name === 'string' && gd.name.trim()) setRoomTitle(gd.name.trim());
  } catch (e) { /* not a group id, or no access: keep the fallback */ }
}

async function init() {
  setRoomTitle(roomDisplayFallback(room));
  const profile = await requireApprovedUser();
  if (!profile) return;
  resolveRoomTitle();
  currentUser = auth.currentUser;
  displayName = profile.name || profile.email || 'Member';
  myPhotoURL = profile.photoURL || '';
  if (myPhotoURL && currentUser) photoCache[currentUser.uid] = myPhotoURL;

  document.getElementById('prayerBtn').style.display = 'inline-flex';

  const input = document.getElementById('message-input');
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(false);
    }
  });
  document.getElementById('sendBtn').addEventListener('click', function () {
    sendMessage(false);
  });
  document.getElementById('prayerBtn').addEventListener('click', function () {
    sendMessage(true);
  });

  await loadWeekEvents();
  await loadMessages();

  for (let w = 0; !window.TBCComms && w < 40; w++) {
    await new Promise(r => setTimeout(r, 100));
  }
  if (window.TBCComms) {
    chatReadsUnsub = window.TBCComms.listenChatReads(room, function (reads) {
      chatReadMap = reads || {};
      if (lastRenderedDocs.length) renderMessages(lastRenderedDocs);
    });
    scheduleMarkChatRead();
    document.addEventListener('visibilitychange', scheduleMarkChatRead);
    window.addEventListener('focus', scheduleMarkChatRead);
  }

  db.collection('chats').doc(room).collection('messages')
    .orderBy('createdAt')
    .onSnapshot(function (snap) {
      renderMessages(snap.docs).then(function () {
        var c = document.getElementById('chat-messages');
        if (c && !snap.docs.length && window.TBCListState) TBCListState.empty(c, 'No messages yet. Say hello!');
      });
      scheduleMarkChatRead();
    }, function (err) {
      console.warn(err);
      var c = document.getElementById('chat-messages');
      if (c && window.TBCListState && !c.dataset.rendered) TBCListState.error(c, 'Could not load messages right now. Check your connection and try again.', function () { window.location.reload(); });
    });
}

init();
