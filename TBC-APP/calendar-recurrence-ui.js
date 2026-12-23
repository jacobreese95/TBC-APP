/* TBC App – calendar integration for recurring events, public flag, and per-instance edits.
 * Loaded after the calendar-app parts and role modules. Wraps loadEvents, prevMonth/nextMonth,
 * startEditEvent, deleteEvent and addEvent (including the Media/Nursery/Sentry overrides). */
(function () {
  'use strict';
  var R = window.TBCRecurrence;
  if (!R || typeof loadEvents !== 'function') return;

  var MAX_SERIES_REQUESTS = 60; // cap volunteer requests generated per recurring series
  var rawEvents = [];
  window.__tbcRawEvents = function () { return rawEvents; };
  var editScope = 'series';      // 'series' | 'instance'
  var editOccurrence = null;     // original occurrence date being edited
  var editingSeriesId = null;

  function $(id) { return document.getElementById(id); }
  function pad(n) { return String(n).padStart(2, '0'); }

  function visibleRange() {
    var y = currentDate.getFullYear(), m = currentDate.getMonth();
    return [y + '-' + pad(m + 1) + '-01', y + '-' + pad(m + 1) + '-' + pad(new Date(y, m + 1, 0).getDate())];
  }

  function expandVisible() {
    var r = visibleRange();
    allEvents = R.expandAll(rawEvents, r[0], r[1]);
  }

  /* ---------- form UI ---------- */
  function buildForm() {
    var section = $('add-event-section');
    if (!section || $('recur-box')) return;
    var anchor = $('saveEventBtn');
    var box = document.createElement('div');
    box.id = 'recur-box';
    box.className = 'recur-box';
    box.innerHTML =
      '<label class="form-label" for="recur-freq">Repeat</label>' +
      '<select id="recur-freq" class="form-input">' +
      '<option value="none">Does not repeat</option>' +
      '<option value="daily">Daily</option>' +
      '<option value="weekly">Weekly</option>' +
      '<option value="monthly-date">Monthly (same date)</option>' +
      '<option value="monthly-nth">Monthly (same weekday, e.g. 2nd Tuesday)</option>' +
      '</select>' +
      '<div id="recur-options" style="display:none">' +
      '<div class="recur-row"><label class="form-label" for="recur-interval">Every</label>' +
      '<input type="number" id="recur-interval" class="form-input" min="1" max="52" value="1"><span id="recur-interval-unit">week(s)</span></div>' +
      '<div id="recur-weekdays-wrap"><label class="form-label">On days</label><div class="recur-weekdays" id="recur-weekdays"></div></div>' +
      '<label class="form-label" for="recur-end">Ends</label>' +
      '<select id="recur-end" class="form-input"><option value="never">Never (no end date)</option><option value="until">On date</option><option value="count">After a number of times</option></select>' +
      '<input type="date" id="recur-until" class="form-input" style="display:none">' +
      '<input type="number" id="recur-count" class="form-input" min="1" max="500" placeholder="Number of occurrences" style="display:none">' +
      '<p id="recur-summary" style="font-size:.8rem;color:var(--muted);margin:6px 0 0"></p>' +
      '</div>' +
      '<label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-weight:600"><input type="checkbox" id="event-public"> Show on the public events page (no login)</label>' +
      '<p id="recur-scope-note" class="recur-badge" style="display:none"></p>';
    section.insertBefore(box, anchor);

    var wd = $('recur-weekdays');
    ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(function (lbl, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = lbl; b.setAttribute('data-day', String(i));
      b.setAttribute('aria-label', ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]);
      b.addEventListener('click', function () { if (b.disabled) return; b.classList.toggle('on'); updateSummary(); });
      wd.appendChild(b);
    });
    ['recur-freq', 'recur-interval', 'recur-end', 'recur-until', 'recur-count'].forEach(function (id) {
      $(id).addEventListener('change', syncForm);
      $(id).addEventListener('input', updateSummary);
    });
    var dateEl = $('event-date');
    if (dateEl) dateEl.addEventListener('change', function () {
      // default public for Whole Church on new events
      var min = $('event-ministry');
      if (!editingEventId && $('event-public') && !$('event-public').dataset.touched) $('event-public').checked = !min || min.value === 'Whole Church';
    });
    var pub = $('event-public');
    pub.addEventListener('change', function () { pub.dataset.touched = '1'; });
    var min = $('event-ministry');
    if (min) min.addEventListener('change', function () {
      if (!editingEventId && !pub.dataset.touched) pub.checked = min.value === 'Whole Church';
    });
    pub.checked = !min || min.value === 'Whole Church';
    syncForm();
  }

  function syncForm() {
    var f = $('recur-freq').value;
    $('recur-options').style.display = f === 'none' ? 'none' : 'block';
    $('recur-weekdays-wrap').style.display = f === 'weekly' ? 'block' : 'none';
    $('recur-interval-unit').textContent = f === 'daily' ? 'day(s)' : (f === 'weekly' ? 'week(s)' : 'month(s)');
    var end = $('recur-end').value;
    $('recur-until').style.display = end === 'until' ? 'block' : 'none';
    $('recur-count').style.display = end === 'count' ? 'block' : 'none';
    updateSummary();
  }

  function updateSummary() {
    var rule = readRule();
    $('recur-summary').textContent = rule ? R.describe(rule, $('event-date').value) : '';
  }

  function selectedWeekdays() {
    return [].slice.call(document.querySelectorAll('#recur-weekdays button.on')).map(function (b) { return parseInt(b.getAttribute('data-day'), 10); });
  }

  function readRule() {
    var f = $('recur-freq') ? $('recur-freq').value : 'none';
    if (f === 'none') return null;
    var startKey = $('event-date').value;
    var rule = { freq: f.indexOf('monthly') === 0 ? 'monthly' : f, interval: parseInt($('recur-interval').value, 10) || 1 };
    if (f === 'weekly') rule.byWeekday = selectedWeekdays();
    if (f === 'monthly-date') rule.monthlyMode = 'date';
    if (f === 'monthly-nth') {
      rule.monthlyMode = 'nthWeekday';
      var d = R.parseKey(startKey) || new Date();
      var nth = Math.ceil(d.getUTCDate() / 7);
      var dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      rule.nth = (d.getUTCDate() + 7 > dim) ? -1 : nth; // 5th occurrence is treated as "last"
      rule.weekday = d.getUTCDay();
    }
    var end = $('recur-end').value;
    if (end === 'until' && $('recur-until').value) rule.until = $('recur-until').value;
    if (end === 'count' && $('recur-count').value) rule.count = parseInt($('recur-count').value, 10);
    return R.normalizeRule(rule);
  }

  function fillRule(rule, ev) {
    buildForm();
    rule = R.normalizeRule(rule);
    var f = 'none';
    if (rule) f = rule.freq === 'monthly' ? (rule.monthlyMode === 'nthWeekday' ? 'monthly-nth' : 'monthly-date') : rule.freq;
    $('recur-freq').value = f;
    $('recur-interval').value = rule ? rule.interval : 1;
    [].slice.call(document.querySelectorAll('#recur-weekdays button')).forEach(function (b) {
      var on = !!(rule && rule.byWeekday && rule.byWeekday.indexOf(parseInt(b.getAttribute('data-day'), 10)) !== -1);
      b.classList.toggle('on', on);
    });
    $('recur-end').value = rule && rule.until ? 'until' : (rule && rule.count ? 'count' : 'never');
    $('recur-until').value = rule && rule.until ? rule.until : '';
    $('recur-count').value = rule && rule.count ? rule.count : '';
    var pub = $('event-public');
    pub.disabled = false; // re-enabled here; single-occurrence edits disable it afterwards
    pub.checked = ev ? isPublic(ev) : (!$('event-ministry') || $('event-ministry').value === 'Whole Church');
    delete pub.dataset.touched;
    syncForm();
  }

  // Only an explicit public === true counts (Jacob, Dec 22). Older Whole Church events
  // without the flag are NOT public, so editing and saving one does not silently
  // write public: true.
  function isPublic(ev) {
    return !!ev && ev.public === true;
  }
  window.tbcEventIsPublic = isPublic;

  function resetForm() {
    if (!$('recur-box')) return;
    fillRule(null, null);
    editScope = 'series'; editOccurrence = null; editingSeriesId = null;
    $('recur-scope-note').style.display = 'none';
    $('recur-freq').disabled = false;
    setRepeatLocked(false);
  }

  // ux/instance-edit-lock-repeat: a single-occurrence edit only saves that date's overrides, so the
  // repeat controls (interval, weekdays, end) are locked too, not just the Repeat dropdown.
  function setRepeatLocked(locked) {
    ['recur-interval', 'recur-end', 'recur-until', 'recur-count'].forEach(function (id) {
      if ($(id)) $(id).disabled = locked;
    });
    [].slice.call(document.querySelectorAll('#recur-weekdays button')).forEach(function (b) { b.disabled = locked; });
  }

  /* ---------- load + expand ---------- */
  window.loadEvents = async function () {
    var statusEl = document.getElementById('calendar-status');
    var S = window.TBCListState;
    if (statusEl && S) S.loading(statusEl, 'Loading events…');
    var failed = false;
    try {
      var snapshot = await db.collection('events').get();
      rawEvents = [];
      snapshot.forEach(function (doc) { rawEvents.push(Object.assign({ id: doc.id }, doc.data())); });
    } catch (err) { console.error(err); failed = true; }
    if (statusEl && S) {
      if (failed) S.error(statusEl, 'Could not load events right now. Check your connection and try again.', function () { window.loadEvents(); });
      else if (!rawEvents.length) S.empty(statusEl, 'No events yet.');
      else S.clear(statusEl);
    }
    expandVisible();
    renderCalendar();
  };

  function wrapNav(name) {
    var orig = window[name];
    if (typeof orig !== 'function') return;
    window[name] = function () {
      var before = currentDate.getTime();
      var r = orig.apply(this, arguments);
      expandVisible();
      renderCalendar();
      return r;
    };
  }

  /* Does a volunteer request belong to the occurrence whose ORIGINAL date is occ?
   * Series copies carry occurrenceDate (the original date). Moving an occurrence changes the
   * request's date but not occurrenceDate, so match on occurrenceDate when present.
   * Requests without occurrenceDate (the first occurrence's originals, or legacy docs) match when
   * their date is the original date, or the occurrence's current (possibly moved) date cur. */
  function requestForOccurrence(r, occ, cur) {
    r = r || {};
    if (r.occurrenceDate) return r.occurrenceDate === occ;
    return r.date === occ || (!!cur && cur !== occ && r.date === cur);
  }
  if (typeof window !== 'undefined') window.TBCRequestForOccurrence = requestForOccurrence;

  /* ---------- edit / delete with scope ---------- */
  function findInstance(id) {
    return allEvents.find(function (e) { return e.id === id; }) || null;
  }
  function seriesDoc(seriesId) {
    return rawEvents.find(function (e) { return e.id === seriesId; }) || null;
  }

  function chooseScope(action, cb) {
    var modal = document.createElement('div');
    modal.className = 'day-modal open';
    modal.style.zIndex = '2600'; // above the day modal (z-index 2500), which used to cover this dialog
    var c = document.createElement('div');
    c.className = 'day-modal-content';
    // ux/scope-dialog-a11y: announce as a dialog, move focus in, close on Escape, return focus.
    var opener = document.activeElement;
    c.setAttribute('role', 'dialog');
    c.setAttribute('aria-modal', 'true');
    c.setAttribute('aria-labelledby', 'recur-scope-title');
    c.setAttribute('tabindex', '-1');
    var h = document.createElement('h3');
    h.id = 'recur-scope-title';
    h.textContent = action === 'delete' ? 'Delete repeating event' : 'Edit repeating event';
    c.appendChild(h);
    [['instance', action === 'delete' ? 'Only this occurrence' : 'Only this occurrence'],
     ['series', action === 'delete' ? 'The whole series' : 'The whole series']].forEach(function (opt) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'menu-btn'; b.style.marginTop = '8px';
      b.textContent = opt[1]; b.setAttribute('data-scope', opt[0]);
      b.addEventListener('click', function () {
        modal.remove();
        cb(opt[0]);
        // Edit opens the form below; put keyboard focus there instead of leaving it on <body>.
        if (action !== 'delete' && $('event-date') && $('cancelEditBtn') && $('cancelEditBtn').style.display !== 'none') $('event-date').focus({ preventScroll: true });
      });
      c.appendChild(b);
    });
    var x = document.createElement('button');
    x.type = 'button'; x.className = 'menu-btn'; x.classList.add('btn-secondary'); x.style.cssText = 'margin-top:8px';
    x.textContent = 'Cancel';
    x.addEventListener('click', function () { closeScope(); });
    c.appendChild(x);
    modal.appendChild(c);
    // The day modal closes itself on any click inside it; keep clicks in this dialog from doing that,
    // so the Edit/Delete button that opened the dialog is still there to get focus back.
    c.addEventListener('click', function (e) { e.stopPropagation(); });
    function closeScope() {
      modal.remove();
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    }
    modal.addEventListener('click', function (e) { if (e.target === modal) closeScope(); });
    modal.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeScope(); return; }
      if (e.key !== 'Tab') return;
      var f = [].slice.call(c.querySelectorAll('button'));
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === c)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    document.body.appendChild(modal);
    var firstBtn = c.querySelector('button');
    if (firstBtn) firstBtn.focus();
  }

  // fix/role-ministry-edit-dupes: let the role-ministry save handlers respect edit mode.
  window.tbcGetEditContext = function () {
    return { editingEventId: typeof editingEventId !== 'undefined' ? editingEventId : null, scope: editScope, occurrence: editOccurrence, seriesId: editingSeriesId };
  };
  window.tbcSaveInstanceEdit = function (seriesId, occ) { return saveInstanceEdit(seriesId, occ); };

  var origStartEdit = window.startEditEvent;
  window.startEditEvent = function (eventId) {
    var inst = findInstance(eventId);
    if (!inst || !inst.isRecurring) {
      resetForm();
      origStartEdit(eventId);
      var base = inst ? seriesDoc(inst.id) : null;
      if (base) fillRule(base.recurrence, base);
      return;
    }
    if (!canEditEvent(inst)) { alert('You cannot edit this event.'); return; }
    chooseScope('edit', function (scope) {
      var series = seriesDoc(inst.seriesId);
      if (!series) return;
      editScope = scope;
      editOccurrence = inst.occurrenceDate;
      editingSeriesId = inst.seriesId;
      origStartEdit(inst.seriesId + '@' + inst.occurrenceDate);
      // origStartEdit looks up by id in allEvents; for instances that is the instance id, so fill manually if needed
      editingEventId = inst.seriesId;
      if (scope === 'instance') {
        $('event-date').value = inst.date || inst.occurrenceDate;
        if ($('event-time')) $('event-time').value = inst.time || '';
        if ($('event-title') && inst.title) $('event-title').value = inst.title;
        if ($('event-desc')) $('event-desc').value = inst.description || '';
      } else {
        $('event-date').value = series.date || '';
      }
      fillRule(series.recurrence, scope === 'instance' ? inst : series);
      if ($('event-public')) {
        // Public flag is per series; show the series value and lock it for single-occurrence edits.
        $('event-public').checked = isPublic(series);
        $('event-public').disabled = scope === 'instance';
      }
      var note = $('recur-scope-note');
      note.style.display = 'block';
      note.textContent = scope === 'instance' ? 'Editing only the occurrence on ' + inst.occurrenceDate + '.' : 'Editing the whole series.';
      $('recur-freq').disabled = scope === 'instance';
      setRepeatLocked(scope === 'instance');
    });
  };

  var origCancel = window.cancelEditEvent;
  window.cancelEditEvent = function () {
    origCancel.apply(this, arguments);
    resetForm();
  };

  var origDelete = window.deleteEvent;
  window.deleteEvent = async function (eventId) {
    var inst = findInstance(eventId);
    if (!inst || !inst.isRecurring) return origDelete(eventId);
    if (!canEditEvent(inst)) { alert('You cannot delete this event.'); return; }
    chooseScope('delete', async function (scope) {
      try {
        if (scope === 'series') {
          if (!confirm('Delete every occurrence of this series?')) return;
          await db.collection('events').doc(inst.seriesId).delete();
          try {
            var rs = await db.collection('scheduleRequests').where('eventId', '==', inst.seriesId).where('ministry', '==', inst.ministry || '').get();
            var batch = db.batch();
            rs.forEach(function (doc) { batch.delete(doc.ref); });
            await batch.commit();
          } catch (e) { console.warn(e); }
        } else {
          var upd = { updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedByUid: auth.currentUser.uid };
          upd['exceptions.' + inst.occurrenceDate] = { cancelled: true };
          await db.collection('events').doc(inst.seriesId).update(upd);
          try {
            var rs2 = await db.collection('scheduleRequests').where('eventId', '==', inst.seriesId).where('ministry', '==', inst.ministry || '').get();
            var b2 = db.batch(), n = 0;
            rs2.forEach(function (doc) { if (requestForOccurrence(doc.data(), inst.occurrenceDate, inst.date)) { b2.delete(doc.ref); n++; } });
            if (n) await b2.commit();
          } catch (e) { console.warn(e); }
        }
        closeDayModal();
        await loadEvents();
      } catch (err) { alert('Error deleting: ' + (err.message || err)); }
    });
  };

  /* ---------- save ---------- */
  function seriesOccurrences(startKey, rule) {
    if (!rule) return [startKey];
    var occ = R.occurrenceDates(startKey, rule, null);
    return occ.slice(0, MAX_SERIES_REQUESTS);
  }

  async function saveInstanceEdit(seriesId, occ) {
    var series = seriesDoc(seriesId);
    if (!series) throw new Error('Series not found');
    var ex = {};
    var newDate = $('event-date').value;
    var timeEl = $('event-time');
    var titleEl = $('event-title');
    var descEl = $('event-desc');
    if (newDate && newDate !== occ) ex.date = newDate;
    if (timeEl && series.ministry === 'Whole Church') ex.time = timeEl.value || null;
    if (titleEl && titleEl.value.trim() && titleEl.value.trim() !== series.title) ex.title = titleEl.value.trim();
    if (descEl && descEl.value.trim() !== (series.description || '')) ex.description = descEl.value.trim();
    // No per-occurrence public override: the public flag belongs to the series doc only.
    if (!Object.keys(ex).length) ex.unchanged = true;
    var upd = { updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedByUid: auth.currentUser.uid };
    upd['exceptions.' + occ] = ex;
    await db.collection('events').doc(seriesId).update(upd);
    if (ex.date) {
      try {
        var rs = await db.collection('scheduleRequests').where('eventId', '==', seriesId).where('ministry', '==', series.ministry || '').get();
        var b = db.batch(), n = 0;
        rs.forEach(function (doc) { if ((doc.data() || {}).date === occ) { b.update(doc.ref, { date: ex.date }); n++; } });
        if (n) await b.commit();
      } catch (e) { console.warn(e); }
    }
  }

  async function tagCreatedEvent(beforeIds, rule, isPub) {
    // find the event created by the role modules (they don't return the ref)
    var snap = await db.collection('events').where('createdByUid', '==', auth.currentUser.uid).get();
    var newest = null;
    snap.forEach(function (doc) {
      if (beforeIds[doc.id]) return;
      var d = doc.data() || {};
      if (!newest || (d.createdAt && newest.data.createdAt && d.createdAt.toMillis() > newest.data.createdAt.toMillis()) || !newest.data.createdAt) newest = { id: doc.id, data: d };
    });
    if (!newest) return null;
    var upd = { public: isPub };
    if (rule) { upd.recurrence = rule; upd.exceptions = {}; upd.recurEnd = R.lastPossibleDate(newest.data.date, rule); }
    await db.collection('events').doc(newest.id).update(upd);
    if (rule) await createSeriesRequests(newest.id, newest.data, rule);
    return newest.id;
  }

  function isSeriesRequestCopy(r) {
    return !!(r && (r.seriesId || r.occurrenceDate));
  }

  function seriesRequestKey(r, occDate) {
    var uid = (r && r.assignedToUid) || '';
    var role = (r && r.role) || '';
    var d = occDate || (r && (r.occurrenceDate || r.date)) || '';
    return uid + '|' + role + '|' + d;
  }

  function seriesRequestDocId(seriesId, r, occDate) {
    var clean = function (s) { return String(s || '').replace(/[^A-Za-z0-9_-]/g, '_'); };
    var parts = ['sr', clean(seriesId), clean(r && r.assignedToUid)];
    if (r && r.role) parts.push(clean(r.role));
    parts.push(clean(occDate));
    return parts.join('_').slice(0, 150);
  }

  // Idempotent planner: copies ONLY from the series's original/master requests (never from
  // existing copies), skips dates that already have a request (preserving responses and
  // moved occurrences), skips cancelled exceptions, and assigns deterministic doc IDs.
  function planSeriesRequestCopies(existingDocs, seriesId, seriesData, occDates, actorUid) {
    var docs = existingDocs || [];
    var exceptions = (seriesData && seriesData.exceptions) || {};
    var startDate = (seriesData && seriesData.date) || '';
    var ministry = (seriesData && seriesData.ministry) || '';

    var existingKeys = Object.create(null);
    var masters = [];
    var seenMaster = Object.create(null);
    docs.forEach(function (r) {
      if (!r) return;
      existingKeys[seriesRequestKey(r)] = true;
      if (isSeriesRequestCopy(r)) return;
      var mk = ((r.assignedToUid || '') + '|' + (r.role || ''));
      if (seenMaster[mk]) return;
      seenMaster[mk] = true;
      masters.push(r);
    });
    if (!masters.length) return [];

    var copies = [];
    (occDates || []).forEach(function (d) {
      if (!d || d === startDate) return;
      if (exceptions[d] && exceptions[d].cancelled) return;
      masters.forEach(function (base) {
        if (copies.length >= 450) return;
        var key = seriesRequestKey(base, d);
        if (existingKeys[key]) return;
        existingKeys[key] = true;
        var copy = Object.assign({}, base, {
          eventId: seriesId,
          date: d,
          seriesId: seriesId,
          occurrenceDate: d,
          status: 'pending',
          ministry: base.ministry || ministry
        });
        if (actorUid) copy.createdByUid = actorUid;
        delete copy.respondedAt;
        copies.push({ id: seriesRequestDocId(seriesId, base, d), data: copy });
      });
    });
    return copies;
  }

  async function createSeriesRequests(seriesId, seriesData, rule) {
    try {
      var rs = await db.collection('scheduleRequests').where('eventId', '==', seriesId).where('ministry', '==', seriesData.ministry || '').get();
      if (rs.empty) return;
      var occ = seriesOccurrences(seriesData.date, rule).filter(function (d) { return d !== seriesData.date; });
      if (!occ.length) return;
      var existing = [];
      rs.forEach(function (doc) { existing.push(doc.data() || {}); });
      var actorUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
      var planned = planSeriesRequestCopies(existing, seriesId, seriesData, occ, actorUid);
      if (!planned.length) return;
      var batch = db.batch();
      planned.forEach(function (item) {
        batch.set(db.collection('scheduleRequests').doc(item.id), item.data);
      });
      await batch.commit();
    } catch (e) { console.warn('series requests', e); }
  }

  // Role modules re-patch window.addEvent on timers and detect their patch via flags on the
  // function. Carry every *Patched flag across wrappers so neither side re-wraps repeatedly.
  function patchedFlags(fn) {
    var out = [];
    for (var k in fn) if (/Patched$/.test(k) && fn[k]) out.push(k);
    return out;
  }
  function chainHasRecurPatch(fn) {
    var seen = 0;
    while (fn && seen++ < 20) {
      if (fn._recurPatched) return true;
      fn = fn._recurOrig;
    }
    return false;
  }

  /* New-event hook: called explicitly by each create path (base addEvent in calendar-app-part2.js and the
   * Media/Nursery/Sentry overrides), because those modules replace window.addEvent independently. */
  // fix/series-recurrence-on-create: attach public, recurrence, exceptions and recurEnd to the
  // initial eventData before db.collection('events').add(...) so every create path writes them
  // atomically on the first add rather than relying solely on a deferred follow-up update.
  window.tbcApplyRecurrenceFields = function (eventData) {
    if (!eventData || typeof eventData !== 'object') return eventData;
    buildForm();
    var rule = readRule();
    var isPub = $('event-public') ? $('event-public').checked : false;
    eventData.public = isPub;
    if (rule) {
      eventData.recurrence = rule;
      eventData.exceptions = {};
      eventData.recurEnd = R.lastPossibleDate(eventData.date, rule);
    }
    return eventData;
  };

  var pendingCreate = null;
  var processing = false;
  window.tbcOnEventCreated = function (eventId) {
    if (!eventId) return Promise.resolve();
    return processPendingCreate(eventId);
  };
  async function processPendingCreate(eventId) {
    if (!eventId || processing) return;
    processing = true;
    try {
      var pc = pendingCreate;
      pendingCreate = null;
      var ref = db.collection('events').doc(eventId);
      var snap = await ref.get();
      if (!snap.exists) return;
      var data = snap.data() || {};
      var rule = (pc && pc.rule) || R.normalizeRule(data.recurrence);
      var needUpdate = false;
      var u2 = {};
      if (typeof data.public !== 'boolean') {
        u2.public = pc ? pc.isPub : ($('event-public') ? $('event-public').checked : false);
        needUpdate = true;
      }
      if (rule && (!data.recurrence || data.recurEnd === undefined)) {
        u2.recurrence = rule;
        if (!data.exceptions) u2.exceptions = {};
        u2.recurEnd = R.lastPossibleDate(data.date, rule);
        needUpdate = true;
      }
      if (needUpdate) {
        await ref.update(u2);
        data = Object.assign({}, data, u2);
      }
      if (rule) await createSeriesRequests(eventId, data, rule);
      if (window.TBCComms) window.TBCComms.notifyPush({ kind: 'event', eventId: eventId });
      await loadEvents();
    } catch (e) { console.warn('recurrence save', e); }
    finally { processing = false; }
  }


  function installSaveCapture() {
    var btn = $('saveEventBtn');
    if (!btn || btn.dataset.recurCapture === '1') return;
    btn.dataset.recurCapture = '1';
    btn.addEventListener('click', function () {
      buildForm();
      if (editingEventId) { pendingCreate = null; return; }
      pendingCreate = {
        rule: readRule(),
        isPub: $('event-public') ? $('event-public').checked : false,
        ministry: $('event-ministry') ? $('event-ministry').value : '',
        at: Date.now()
      };
    }, true);
  }

  function installAddEvent() {
    if (typeof addEvent !== 'function' || chainHasRecurPatch(window.addEvent)) return;
    var orig = window.addEvent;
    var carried = patchedFlags(orig);
    window.addEvent = async function () {
      buildForm();
      var rule = readRule();
      var isPub = $('event-public') ? $('event-public').checked : false;
      var ministry = $('event-ministry') ? $('event-ministry').value : '';
      var wasEdit = !!editingEventId;

      if (wasEdit && editScope === 'instance' && editingSeriesId) {
        var series = seriesDoc(editingSeriesId);
        if (!series || !canEditEvent(series)) { alert('You cannot edit this event.'); return; }
        try {
          await saveInstanceEdit(editingSeriesId, editOccurrence);
          cancelEditEvent();
          closeDayModal();
          await loadEvents();
          alert('Occurrence updated.');
        } catch (err) { alert('Error: ' + (err.message || err)); }
        return;
      }

      var roleHandled = ['Media', 'Nursery', 'Sentry'].indexOf(ministry) !== -1 && !wasEdit;
      var editId = wasEdit ? editingEventId : null;
      var editDate = wasEdit && $('event-date') ? $('event-date').value : null;
      var beforeCount = rawEvents.length;
      var result = await orig.apply(this, arguments);

      try {
        if (editId && !editingEventId) {
          var seriesDate = editDate || (seriesDoc(editId) || {}).date;
          var upd = { public: isPub, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
          upd.recurrence = rule ? rule : firebase.firestore.FieldValue.delete();
          upd.recurEnd = rule ? R.lastPossibleDate(seriesDate, rule) : firebase.firestore.FieldValue.delete();
          await db.collection('events').doc(editId).update(upd);
          if (rule) {
            var sSnap = await db.collection('events').doc(editId).get();
            var sData = (sSnap && sSnap.exists) ? (sSnap.data() || {}) : Object.assign({}, seriesDoc(editId) || {}, { date: seriesDate, ministry: ministry });
            await createSeriesRequests(editId, sData, rule);
          }
        }
        // new events: pendingCreate was recorded by the Save button listener before any handler ran
      } catch (e) { console.warn('recurrence save', e); }
      await loadEvents();
      if (!editingEventId) resetForm();
      return result;
    };
    window.addEvent._recurPatched = true;
    window.addEvent._recurOrig = orig;
    carried.forEach(function (k) { window.addEvent[k] = true; });
  }

  /* ---------- day modal: recurrence badge ---------- */
  function decorateDayModal() {
    if (typeof showDayEvents !== 'function' || showDayEvents._recurDecorated) return;
    var orig = window.showDayEvents;
    window.showDayEvents = function (dateStr, events) {
      orig(dateStr, events);
      try {
        var kids = [].slice.call($('day-modal-events').children).filter(function (k) { return k.classList.contains('day-event'); });
        (events || []).forEach(function (ev, i) {
          if (!kids[i]) return;
          if (kids[i].querySelector('.recur-decor')) return;
          var mark = document.createElement('span');
          mark.className = 'recur-decor'; mark.style.display = 'none';
          kids[i].appendChild(mark);
          if (ev.isRecurring) {
            var b = document.createElement('div');
            b.className = 'recur-badge';
            b.textContent = '🔁 ' + R.describe(ev.recurrence, (seriesDoc(ev.seriesId) || ev).date) + (ev.isException ? ' · changed for this date' : '');
            kids[i].appendChild(b);
          }
          if (auth.currentUser && currentProfile) {
            var sid = ev.seriesId || ev.id;
            var rb = document.createElement('button');
            rb.type = 'button';
            rb.className = 'remind-btn';
            rb.style.cssText = 'margin-top:6px;padding:6px 10px;border-radius:10px;border:1px solid var(--accent);background:transparent;color:var(--accent);font-weight:700;cursor:pointer';
            var prefs = currentProfile.reminderPrefs || {};
            var on = Array.isArray(prefs.eventIds) && prefs.eventIds.indexOf(sid) !== -1;
            rb.textContent = on ? '🔔 Reminder on' : '🔕 Remind me';
            rb.addEventListener('click', function () {
              var p2 = currentProfile.reminderPrefs || {};
              var ids = Array.isArray(p2.eventIds) ? p2.eventIds.slice() : [];
              var idx = ids.indexOf(sid);
              if (idx === -1) ids.push(sid); else ids.splice(idx, 1);
              var next = Object.assign({ enabled: true, offsets: [1440] }, p2, { eventIds: ids });
              if (idx === -1) next.enabled = true;
              db.collection('users').doc(auth.currentUser.uid).set({ reminderPrefs: next }, { merge: true }).then(function () {
                currentProfile.reminderPrefs = next;
                rb.textContent = idx === -1 ? '🔔 Reminder on' : '🔕 Remind me';
              }).catch(function (e) { alert('Could not save reminder: ' + (e.message || e)); });
            });
            kids[i].appendChild(rb);
          }
          if (isPublic(ev.seriesId ? (seriesDoc(ev.seriesId) || ev) : ev) && currentProfile && (currentProfile.role === 'admin' || (currentProfile.leaderOf || []).indexOf(ev.ministry) !== -1)) {
            var p = document.createElement('div');
            p.style.cssText = 'font-size:.72rem;color:var(--muted);margin-top:2px';
            p.textContent = '🌐 Public';
            kids[i].appendChild(p);
          }
        });
      } catch (e) {}
    };
    window.showDayEvents._recurDecorated = true;
  }

  function install() {
    buildForm();
    installSaveCapture();
    installAddEvent();
    decorateDayModal();
  }

  wrapNav('prevMonth');
  wrapNav('nextMonth');
  install();
  var tries = 0;
  var iv = setInterval(function () {
    install();
    if (++tries > 80) clearInterval(iv);
  }, 300);
})();
