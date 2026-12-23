var TBC = [37.6872, -97.3301];
var currentProfile = null;
var leads = [];
var territories = [];
var directory = [];
var map, mapAdd, addMarker;
var soulMap = null, soulMapAdd = null;
var pendingShape = null;
var terrSelected = [];
var pinLat = null, pinLng = null;
var territoryFilter = 'all';
var myAssignments = [];
var mapsReady = null;
var pendingStreetSnap = null;
var editingTerritoryId = null;
var selectedTerritoryId = null;
var straightLineDraw = false;
var houses = [];
var currentHouseId = null;
var houseVisits = [];
var houseHistoryOpen = false;
var houseUnsubs = [];
var peopleMet = [];
var decisions = [];
var peopleUnsub = null;
var decisionUnsub = null;
var houseFilter = 'all';
var currentPersonId = null;
var personCardReturnHouseId = null;
var coverageOn = false;
var coverageWindowDays = 90;
var coverageVisits = {};
var coverageFailedIds = {};
var coverageLoading = false;
var coverageFeatureCache = SoulCoverage.createCoverageCache();
var coverageLoadStats = { maxInFlight: 0, requests: 0, failed: 0, skipped: 0 };
var pendingStreetPerson = null;
var outings = [];
var outingUnsubs = [];
var currentOutingId = null;
var outingChatUnsub = null;
var outingMessages = [];
var outingReads = {};
var outingReadMarked = {};
var teams = [];
var teamUnsubs = [];
var editingTeamId = null;

function toggleDrawer() {
  document.getElementById('drawer').classList.toggle('open');
  document.getElementById('overlay').classList.toggle('open');
}
function showToast(msg) {
  var t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  setTimeout(function () { t.style.display = 'none'; }, 2800);
}
function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-tab') === name);
  });
  document.querySelectorAll('.panel').forEach(function (p) {
    p.classList.toggle('active', p.id === 'panel-' + name);
  });
  if (name === 'map' && soulMap) setTimeout(function () { soulMap.resize(); }, 50);
  if (name === 'add' && soulMapAdd) setTimeout(function () { soulMapAdd.resize(); }, 50);
}
function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function escapeJsSq(str) {
  return escapeHtml(String(str == null ? '' : str).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
}
function statusBadge(status) {
  var s = (status || 'new').toLowerCase();
  var label = status || 'new';
  if (s === 'pending') label = 'Pending';
  if (s === 'accepted' || s === 'available') label = 'Accepted';
  if (s === 'declined' || s === 'unavailable') label = 'Declined';
  return '<span class="badge ' + escapeHtml(s) + '">' + escapeHtml(label) + '</span>';
}
function canManageTerritories() {
  if (!currentProfile) return false;
  if (currentProfile.role === 'admin') return true;
  var lo = currentProfile.leaderOf || [];
  return lo.indexOf('Soul Winning') !== -1;
}

requireApprovedUser().then(function (profile) {
  if (!profile) return;
  currentProfile = profile;
  initMaps();
  loadLeads();
  loadDirectory();
  loadTerritories();
  loadMyAssignments();
  loadHouses();
  loadPeopleMet();
  loadDecisions();
  loadOutings();
    loadTeams();
    loadResearchKeepDue();
    if (canManageTerritories()) {
    var teamsTab = document.getElementById('teamsTab');
    if (teamsTab) teamsTab.hidden = false;
    var tools = document.getElementById('mapTools');
    if (tools) tools.classList.add('visible');
    var areaToggle = document.getElementById('areaToolsToggle');
    if (areaToggle) areaToggle.hidden = false;
    setupDraw();
  }
});

function currentMapStyle() {
  return (window.SoulMap && SoulMap.preferredStyleName) ? SoulMap.preferredStyleName() : 'light';
}

function syncStyleButtons(name) {
  ['mapStyleLight', 'mapStyleLightAdd'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.classList.toggle('active', name !== 'dark');
  });
  ['mapStyleDark', 'mapStyleDarkAdd'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.classList.toggle('active', name === 'dark');
  });
  var phoneToggle = document.getElementById('mapStyleToggle');
  if (phoneToggle) {
    var dark = name === 'dark';
    phoneToggle.textContent = dark ? '☀' : '☾';
    phoneToggle.setAttribute('aria-label', dark ? 'Switch to light map' : 'Switch to dark map');
  }
}

function toggleMapStylePhone() {
  setSoulMapStyle(currentMapStyle() === 'dark' ? 'light' : 'dark');
}

function toggleAreaTools() {
  var tools = document.getElementById('mapTools');
  var btn = document.getElementById('areaToolsToggle');
  if (!tools || !canManageTerritories()) return;
  var open = !tools.classList.contains('open');
  tools.classList.toggle('open', open);
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (soulMap) setTimeout(function () { soulMap.resize(); }, 50);
}

function syncMapDrawUi() {
  var drawing = !!(soulMap && soulMap.drawing);
  var panel = document.getElementById('panel-map');
  if (panel) panel.classList.toggle('drawing', drawing);
  var bar = document.getElementById('drawModeBar');
  if (bar) bar.hidden = !drawing;
  if (soulMap) setTimeout(function () { soulMap.resize(); }, 50);
}

function setSoulMapStyle(name) {
  name = name === 'dark' ? 'dark' : 'light';
  syncStyleButtons(name);
  var jobs = [];
  if (soulMapAdd) jobs.push(soulMapAdd.setStyleName(name).then(function () {
    renderAddTerritories();
    if (pinLat != null && pinLng != null) soulMapAdd.setPin(pinLat, pinLng);
  }));
  if (soulMap) jobs.push(soulMap.setStyleName(name).then(function () {
    renderTerritoriesOnMap();
    renderMapMarkers();
    renderHousePins();
    if (coverageOn) renderCoverageLayer();
  }));
  return Promise.all(jobs);
}

function initMaps() {
  var styleName = currentMapStyle();
  syncStyleButtons(styleName);

  soulMapAdd = new SoulMap({
    container: 'mapAdd',
    pinOnClick: true,
    interactiveInspect: true,
    styleName: styleName,
    onPin: function (lat, lng) {
      pinLat = lat;
      pinLng = lng;
      addMarker = true;
    }
  });
  soulMap = new SoulMap({
    container: 'map',
    pinOnClick: false,
    interactiveInspect: true,
    styleName: styleName,
    onLeadClick: function (feature) {
      var id = feature.properties && feature.properties.id;
      var l = leads.find(function (x) { return x.id === id; });
      if (!l || !soulMap.map) return;
      soulMap.popup.setLngLat([l.lng, l.lat]).setHTML(
        '<strong>' + escapeHtml(l.name) + '</strong><br>' +
        statusBadge(l.status) + '<br>' +
        (l.address ? escapeHtml(l.address) + '<br>' : '') +
        '<button onclick="openEdit(\'' + escapeJsSq(l.id) + '\')" style="margin-top:6px;padding:6px 10px;">Edit</button>'
      ).addTo(soulMap.map);
    },
    onHouseClick: function (feature) {
      var id = feature.properties && feature.properties.id;
      if (id) openHouseById(id);
    },
    onHousePlace: function (info) {
      openHouseAt(info.lat, info.lng, {
        buildingId: buildingIdFromFeature(info.building),
        address: addressFromBuilding(info.building, info.lat, info.lng)
      });
    },
    onTerritoryClick: function (feature, lngLat) {
      var id = feature.properties && feature.properties.id;
      selectedTerritoryId = id || null;
      renderTerritoriesOnMap();
      var t = territories.find(function (x) { return x.id === id; });
      if (!t || !soulMap.map) return;
      soulMap.popup.setLngLat(lngLat).setHTML(
        '<strong>' + escapeHtml(t.name || 'Area') + '</strong><br>' +
        escapeHtml((t.assignedPeople || []).map(function (p) { return p.name; }).join(', ')) +
        (t.notes ? '<br><em>' + escapeHtml(t.notes) + '</em>' : '') +
        '<br>' + statusBadge(t.status || 'open')
      ).addTo(soulMap.map);
    }
  });
  soulMap.onDrawComplete = function (pts, snap) {
    pendingShape = pts;
    pendingStreetSnap = snap || null;
    if (editingTerritoryId) {
      saveResnappedTerritory(pts, snap);
      return;
    }
    openTerritoryModal();
  };

  mapsReady = Promise.all([soulMapAdd.init(), soulMap.init()]).then(function () {
    mapAdd = soulMapAdd.map;
    map = soulMap.map;
    renderAddTerritories();
    renderTerritoriesOnMap();
    renderMapMarkers();
    renderHousePins();
    window.__soulMapTest = {
      soulMap: soulMap,
      soulMapAdd: soulMapAdd,
      setStyle: setSoulMapStyle
    };
    return true;
  }).catch(function (err) {
    console.error(err);
    showToast('Map failed to load');
  });
  return mapsReady;
}

function setupDraw() {
  if (!soulMap) return;
  var tools = document.getElementById('mapTools');
  if (tools) tools.classList.add('visible');
}

function startTerritoryDraw() {
  if (!soulMap) return;
  switchTab('map');
  editingTerritoryId = null;
  soulMap.setStraightLine(straightLineDraw);
  soulMap.startDraw();
  syncMapDrawUi();
  showToast(straightLineDraw ? 'Straight-line mode: tap corners, then Finish area' : 'Tap streets to snap the area, then Finish area');
}

function toggleStraightLineDraw() {
  straightLineDraw = !straightLineDraw;
  if (soulMap) soulMap.setStraightLine(straightLineDraw);
  var btn = document.getElementById('straightLineToggle');
  if (btn) btn.classList.toggle('active', straightLineDraw);
  var phoneBtn = document.getElementById('straightLineTogglePhone');
  if (phoneBtn) phoneBtn.classList.toggle('active', straightLineDraw);
  showToast(straightLineDraw ? 'Straight-line fallback on' : 'Street snapping on');
}

function resnapTerritory(id) {
  if (!soulMap || !canManageTerritories()) return;
  var t = territories.find(function (x) { return x.id === id; });
  if (!t || !t.points || t.points.length < 3) return;
  switchTab('map');
  editingTerritoryId = id;
  soulMap.setStraightLine(straightLineDraw);
  soulMap.startDraw(t.points);
  syncMapDrawUi();
  showToast('Re-snapping this area. Adjust taps if needed, then Finish area');
}

async function saveResnappedTerritory(pts, snap) {
  var id = editingTerritoryId;
  editingTerritoryId = null;
  if (!id || !pts || pts.length < 3) return;
  var payload = {
    points: pts,
    streetSnap: {
      version: 1,
      segments: (snap && snap.segments) || [],
      snappedAt: firebase.firestore.FieldValue.serverTimestamp(),
      snappedByUid: auth.currentUser.uid
    }
  };
  try {
    await db.collection('soulWinningTerritories').doc(id).update(payload);
    var local = territories.find(function (t) { return t.id === id; });
    if (local) local.points = pts;
    try {
      await recomputeRecordsForTerritories();
      hideRetryResyncButton();
    } catch (resyncErr) {
      showResyncFailure('Area saved, but house access resync failed: ' + resyncErr.message);
    }
    showToast('Area re-snapped to streets');
    await retagHousesInsideTerritory(id, pts);
    await saveTerritoryCorridor(id, pts);
  } catch (err) {
    showToast('Could not update area: ' + err.message);
  }
}

async function saveTerritoryCorridor(territoryId, points) {
  if (!territoryId || !window.SoulStreets) return;
  var corridor = SoulStreets.corridorFromPoints(points);
  var encoded = SoulStreets.encodeCorridorForFirestore(corridor);
  if (!encoded) return;
  try {
    await db.collection('soulWinningTerritories').doc(territoryId).update({ corridorGeoJSON: encoded });
  } catch (err) {
    console.warn('corridor', err);
  }
}

function locateMe() {
  if (!navigator.geolocation) {
    showToast('Location is not available in this browser');
    return;
  }
  showToast('Finding your location…');
  navigator.geolocation.getCurrentPosition(function (pos) {
    var lat = pos.coords.latitude, lng = pos.coords.longitude;
    if (soulMap) soulMap.setLocate(lat, lng, pos.coords.accuracy || 0);
    showToast('Location found');
  }, function (err) {
    var msg = (err && err.code === 1) ? 'Location permission denied' : 'Could not get your location';
    showToast(msg);
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 });
}

function finishTerritoryDraw() {
  if (!soulMap) return;
  var pts = soulMap.finishDraw();
  if (!pts) showToast('Area needs at least 3 points');
  syncMapDrawUi();
}

function cancelTerritoryDrawMode() {
  if (soulMap) soulMap.cancelDraw();
  pendingShape = null;
  syncMapDrawUi();
}

function undoTerritoryVertex() {
  if (soulMap) soulMap.undoDrawVertex();
}

async function geocodeAddress(address) {
  var q = encodeURIComponent(address + ', Wichita, KS');
  try {
    var r = await fetch('https://photon.komoot.io/api/?q=' + q + '&limit=1');
    var data = await r.json();
    if (data.features && data.features.length) {
      var c = data.features[0].geometry.coordinates;
      return { lat: c[1], lng: c[0] };
    }
  } catch (e) {}
  try {
    var r2 = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + q, {
      headers: { Accept: 'application/json' }
    });
    var d2 = await r2.json();
    if (d2 && d2.length) return { lat: parseFloat(d2[0].lat), lng: parseFloat(d2[0].lon) };
  } catch (e) {}
  return null;
}

async function previewAddress() {
  var address = document.getElementById('leadAddress').value.trim();
  if (!address) { showToast('Enter an address first'); return; }
  showToast('Finding address…');
  var loc = await geocodeAddress(address);
  if (!loc) { showToast('Could not find that address'); return; }
  pinLat = loc.lat;
  pinLng = loc.lng;
  addMarker = true;
  if (soulMapAdd) {
    soulMapAdd.setPin(pinLat, pinLng);
    soulMapAdd.setViewLatLng(pinLat, pinLng, 16);
  }
  showToast('Pin placed — adjust by tapping the map if needed');
}

async function saveLead() {
  var name = document.getElementById('leadName').value.trim();
  if (!name) { showToast('Name is required'); return; }
  var phone = document.getElementById('leadPhone').value.trim();
  var address = document.getElementById('leadAddress').value.trim();
  var status = document.getElementById('leadStatus').value;
  var notes = document.getElementById('leadNotes').value.trim();
  var lat = pinLat, lng = pinLng;
  if ((lat == null || lng == null) && address) {
    var loc = await geocodeAddress(address);
    if (loc) { lat = loc.lat; lng = loc.lng; }
  }
  try {
    await db.collection('soulWinningLeads').add({
      name: name,
      phone: phone,
      address: address,
      status: status,
      notes: notes,
      lat: lat,
      lng: lng,
      createdByUid: auth.currentUser.uid,
      createdByName: currentProfile.name || currentProfile.email || 'Member',
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    showToast('Lead saved');
    document.getElementById('leadName').value = '';
    document.getElementById('leadPhone').value = '';
    document.getElementById('leadAddress').value = '';
    document.getElementById('leadNotes').value = '';
    document.getElementById('leadStatus').value = 'new';
    pinLat = pinLng = null;
    if (soulMapAdd) soulMapAdd.clearPin();
    addMarker = null;
    switchTab('list');
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

function loadLeads() {
  db.collection('soulWinningLeads').orderBy('createdAt', 'desc').onSnapshot(function (snap) {
    leads = [];
    snap.forEach(function (doc) { leads.push(Object.assign({ id: doc.id }, doc.data())); });
    renderList();
    renderMapMarkers();
  }, function (err) {
    document.getElementById('leadsList').innerHTML = '<div class="empty-state">Error: ' + escapeHtml(err.message) + '</div>';
  });
}

function loadDirectory() {
  // Rules: approved members may only query approved == true (listing all users is admin-only).
  db.collection('users').where('approved', '==', true).get().then(function (snap) {
    directory = [];
    snap.forEach(function (doc) {
      var d = doc.data() || {};
      if (d.status && d.status !== 'approved') return;
      directory.push({
        uid: doc.id,
        name: d.name || d.displayName || d.email || 'Member',
        email: d.email || ''
      });
    });
  }).catch(function () {});
}

function loadTerritories() {
  db.collection('soulWinningTerritories').orderBy('createdAt', 'desc').onSnapshot(function (snap) {
    territories = [];
    snap.forEach(function (doc) {
      var data = Object.assign({ id: doc.id }, doc.data());
      if (window.SoulStreets && data.corridorGeoJSON != null) {
        data.corridorGeoJSON = SoulStreets.decodeCorridor(data.corridorGeoJSON);
      }
      territories.push(data);
    });
    renderTerritoriesList();
    renderTerritoriesOnMap();
    renderAddTerritories();
    if (!canManageTerritories()) loadHouses();
    renderHousePins();
  }, function (err) {
    console.warn(err);
    document.getElementById('territoriesList').innerHTML =
      '<div class="empty-state">Could not load areas. You may need Firestore rules for soulWinningTerritories.</div>';
  });
}

function setTerritoryFilter(mode) {
  territoryFilter = mode;
  houseFilter = 'all';
  document.getElementById('filterAll').classList.toggle('active', mode === 'all');
  document.getElementById('filterMine').classList.toggle('active', mode === 'mine');
  var prayerBtn = document.getElementById('filterPrayer');
  if (prayerBtn) prayerBtn.classList.remove('active');
  renderTerritoriesList();
  renderTerritoriesOnMap();
  renderHousePins();
}

function setHouseFilter(mode) {
  houseFilter = mode;
  var prayerBtn = document.getElementById('filterPrayer');
  if (prayerBtn) prayerBtn.classList.toggle('active', mode === 'prayer');
  renderHousePins();
}

function isAssignedToMe(t) {
  if (!auth.currentUser) return false;
  var uid = auth.currentUser.uid;
  return (t.assignedPeople || []).some(function (p) { return p.uid === uid; });
}

function filteredTerritories() {
  if (territoryFilter === 'mine') return territories.filter(isAssignedToMe);
  return territories;
}

function renderTerritoriesList() {
  var el = document.getElementById('territoriesList');
  var list = filteredTerritories();
  if (!list.length) {
    el.innerHTML = '<div class="empty-state">' +
      (territoryFilter === 'mine' ? 'No areas assigned to you yet.' : 'No areas drawn yet.') +
      '</div>';
    return;
  }
  el.innerHTML = list.map(function (t) {
    var peopleLine = (t.assignedPeople || []).map(function (p) {
      var st = p.responseStatus || p.status || 'pending';
      return escapeHtml(p.name) + ' ' + statusBadge(st);
    }).join('<br>');
    var mine = isAssignedToMe(t) ? ' <span class="badge open">Yours</span>' : '';
    var del = canManageTerritories()
      ? '<button type="button" class="menu-btn" style="margin-top:8px" onclick="startOuting(\'' + escapeJsSq(t.id) + '\')">Start outing</button>' +
        '<button type="button" class="btn-secondary menu-btn" style="margin-top:8px" onclick="resnapTerritory(\'' + escapeJsSq(t.id) + '\')">Re-snap to streets</button>' +
        '<button type="button" class="btn-secondary menu-btn" style="margin-top:8px" onclick="deleteTerritory(\'' + escapeJsSq(t.id) + '\')">Remove area</button>'
      : '';
    return '<div class="territory-item">' +
      '<h3>' + escapeHtml(t.name || 'Area') + mine + '</h3>' +
      teamChipsHtml(t.id) +
      '<div style="font-size:0.85rem;color:var(--muted);margin-bottom:6px">' + statusBadge(t.status || 'open') + '</div>' +
      '<div style="font-size:0.9rem;margin-bottom:6px"><strong>Assigned:</strong><br>' + (peopleLine || '—') + '</div>' +
      (t.notes ? '<p style="margin:0;font-size:0.9rem">' + escapeHtml(t.notes) + '</p>' : '') +
      del +
      '</div>';
  }).join('');
}

function territoryFeatures(list) {
  return (list || []).map(function (t) {
    if (!t.points || t.points.length < 3) return null;
    var ring = t.points.map(function (p) { return [p.lng, p.lat]; });
    var first = ring[0], last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);
    var status = t.status || 'open';
    var color = status === 'completed' ? '#27ae60' : (isAssignedToMe(t) ? '#8845a5' : '#4f7394');
    return {
      type: 'Feature',
      properties: {
        id: t.id,
        name: t.name || 'Area',
        mine: isAssignedToMe(t),
        selected: selectedTerritoryId === t.id,
        status: status,
        color: color
      },
      geometry: { type: 'Polygon', coordinates: [ring] }
    };
  }).filter(Boolean);
}

function renderAddTerritories() {
  if (!soulMapAdd) return;
  soulMapAdd.setTerritories(territoryFeatures(territories));
}

function renderTerritoriesOnMap() {
  if (!soulMap) return;
  soulMap.setTerritories(territoryFeatures(filteredTerritories()));
}

function openTerritoryModal() {
  terrSelected = [];
  document.getElementById('terrName').value = '';
  document.getElementById('terrNotes').value = '';
  document.getElementById('terrPersonSearch').value = '';
  document.getElementById('terrSelectedChips').innerHTML = '';
  document.getElementById('territoryModal').classList.add('open');
  bindTerrPersonSearch();
}
function cancelTerritoryDraw() {
  pendingShape = null;
  pendingStreetSnap = null;
  editingTerritoryId = null;
  terrSelected = [];
  if (soulMap) soulMap.cancelDraw();
  document.getElementById('territoryModal').classList.remove('open');
}
function renderTerrChips() {
  document.getElementById('terrSelectedChips').innerHTML = terrSelected.map(function (p) {
    return '<span class="person-chip">' + escapeHtml(p.name) +
      ' <button type="button" onclick="removeTerrPerson(\'' + escapeJsSq(p.uid) + '\')">&times;</button></span>';
  }).join('');
}
function removeTerrPerson(uid) {
  terrSelected = terrSelected.filter(function (p) { return p.uid !== uid; });
  renderTerrChips();
}
function selectTerrPerson(uid) {
  var p = directory.find(function (x) { return x.uid === uid; });
  if (!p) return;
  if (terrSelected.some(function (x) { return x.uid === uid; })) return;
  terrSelected.push({ uid: p.uid, name: p.name });
  document.getElementById('terrPersonSearch').value = '';
  document.getElementById('terrPersonResults').classList.remove('open');
  renderTerrChips();
}
function bindTerrPersonSearch() {
  var input = document.getElementById('terrPersonSearch');
  var results = document.getElementById('terrPersonResults');
  if (!input || input.dataset.bound === '1') return;
  input.dataset.bound = '1';
  function showMatches() {
    var q = input.value.trim().toLowerCase();
    if (!q) { results.classList.remove('open'); results.innerHTML = ''; return; }
    var matches = directory.filter(function (p) {
      return (p.name.toLowerCase().indexOf(q) !== -1 || (p.email && p.email.toLowerCase().indexOf(q) !== -1)) &&
        !terrSelected.some(function (s) { return s.uid === p.uid; });
    }).slice(0, 10);
    if (!matches.length) {
      results.innerHTML = '<div class="person-result-item" style="color:var(--muted)">No matches</div>';
      results.classList.add('open');
      return;
    }
    results.innerHTML = matches.map(function (p) {
      return '<div class="person-result-item" data-uid="' + escapeHtml(p.uid) + '">' + escapeHtml(p.name) + '</div>';
    }).join('');
    results.querySelectorAll('.person-result-item[data-uid]').forEach(function (el) {
      el.addEventListener('mousedown', function (e) {
        e.preventDefault();
        selectTerrPerson(el.getAttribute('data-uid'));
      });
    });
    results.classList.add('open');
  }
  input.addEventListener('input', showMatches);
  input.addEventListener('focus', function () { if (input.value.trim()) showMatches(); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest('.person-wrap')) results.classList.remove('open');
  });
}

async function saveTerritory() {
  if (!pendingShape || pendingShape.length < 3) {
    showToast('Draw an area on the map first');
    return;
  }
  var name = document.getElementById('terrName').value.trim();
  if (!name) { showToast('Give the area a name'); return; }
  if (!terrSelected.length) { showToast('Assign at least one person'); return; }
  var notes = document.getElementById('terrNotes').value.trim();
  try {
    var ref = await db.collection('soulWinningTerritories').add({
      name: name,
      notes: notes,
      points: pendingShape,
      streetSnap: pendingStreetSnap ? {
        version: 1,
        segments: pendingStreetSnap.segments || [],
        snappedAt: firebase.firestore.FieldValue.serverTimestamp(),
        snappedByUid: auth.currentUser.uid
      } : null,
      assignedPeople: terrSelected.map(function (p) { return { uid: p.uid, name: p.name, responseStatus: 'pending' }; }),
      assignedUids: terrSelected.map(function (p) { return p.uid; }),
      status: 'open',
      createdByUid: auth.currentUser.uid,
      createdByName: currentProfile.name || currentProfile.email || 'Leader',
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    for (var i = 0; i < terrSelected.length; i++) {
      var person = terrSelected[i];
      await db.collection('soulWinningAssignments').add({
        territoryId: ref.id,
        territoryName: name,
        assignedToUid: person.uid,
        assignedToName: person.name,
        status: 'pending',
        notes: notes,
        createdByUid: auth.currentUser.uid,
        createdByName: currentProfile.name || currentProfile.email || 'Leader',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    }
    try {
      await resyncTerritoryHouseAccess(ref.id, terrSelected.map(function (p) { return p.uid; }));
      hideRetryResyncButton();
    } catch (e) {
      showResyncFailure('Area saved, but house access resync failed: ' + e.message);
    }
    showToast('Area assigned — notifications sent');
    await retagHousesInsideTerritory(ref.id, pendingShape);
    await saveTerritoryCorridor(ref.id, pendingShape);
    pendingStreetSnap = null;
    cancelTerritoryDraw();
    switchTab('map');
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

async function deleteTerritory(id) {
  if (!confirm('Remove this area?')) return;
  try {
    await resyncTerritoryHouseAccess(id, []);
    await detachTerritoryFromRecords(id);
    await db.collection('soulWinningTerritories').doc(id).delete();
    try {
      var rs = await db.collection('soulWinningAssignments').where('territoryId', '==', id).get();
      var batch = db.batch();
      rs.forEach(function (doc) { batch.delete(doc.ref); });
      await batch.commit();
    } catch (e) {
      showResyncFailure('Area removed, but assignment cleanup failed: ' + e.message);
    }
    showToast('Area removed');
  } catch (err) {
    showResyncFailure('Could not remove area: ' + err.message);
  }
}

function loadMyAssignments() {
  if (!auth.currentUser) return;
  var uid = auth.currentUser.uid;
  db.collection('soulWinningAssignments')
    .where('assignedToUid', '==', uid)
    .where('status', '==', 'pending')
    .onSnapshot(function (snap) {
      myAssignments = [];
      snap.forEach(function (doc) {
        myAssignments.push(Object.assign({ id: doc.id }, doc.data()));
      });
      renderMyAssignments();
    }, function (err) {
      console.warn('my assignments', err);
      db.collection('soulWinningAssignments')
        .where('assignedToUid', '==', uid)
        .onSnapshot(function (snap2) {
          myAssignments = [];
          snap2.forEach(function (doc) {
            var d = doc.data() || {};
            if (d.status !== 'pending') return;
            myAssignments.push(Object.assign({ id: doc.id }, d));
          });
          renderMyAssignments();
        }, function (e2) { console.warn(e2); });
    });
}

function toggleAssignmentsPanel() {
  var section = document.getElementById('my-assignments-section');
  var btn = document.getElementById('assignmentsToggle');
  if (!section) return;
  var open = !section.classList.contains('open');
  section.classList.toggle('open', open);
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function renderMyAssignments() {
  var section = document.getElementById('my-assignments-section');
  var list = document.getElementById('my-assignments-list');
  var toggle = document.getElementById('assignmentsToggle');
  if (!section || !list) return;
  if (!myAssignments.length) {
    section.style.display = 'none';
    section.classList.remove('open');
    list.innerHTML = '';
    if (toggle) {
      toggle.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }
    return;
  }
  section.style.display = 'block';
  if (toggle) {
    toggle.hidden = false;
    toggle.textContent = 'Area assignments (' + myAssignments.length + ' pending)';
  }
  list.innerHTML = myAssignments.map(function (a) {
    return '<div class="req-card">' +
      '<h4 style="margin:0 0 6px">' + escapeHtml(a.territoryName || 'Soul winning area') + '</h4>' +
      '<div style="font-size:0.85rem;color:var(--muted);margin-bottom:6px">Assigned by ' + escapeHtml(a.createdByName || 'Leader') + '</div>' +
      (a.notes ? '<p style="margin:0 0 8px;font-size:0.9rem">' + escapeHtml(a.notes) + '</p>' : '') +
      '<p style="margin:0 0 8px">Can you cover this area?</p>' +
      '<div class="req-actions">' +
      '<button type="button" class="btn-available" onclick="respondTerritoryAssignment(\'' + escapeJsSq(a.id) + '\',\'accepted\',\'' + escapeJsSq((a.territoryId || '')) + '\')">Accept</button>' +
      '<button type="button" class="btn-unavailable" onclick="respondTerritoryAssignment(\'' + escapeJsSq(a.id) + '\',\'declined\',\'' + escapeJsSq((a.territoryId || '')) + '\')">Decline</button>' +
      '</div></div>';
  }).join('');
}

async function respondTerritoryAssignment(assignmentId, status, territoryId) {
  if (!auth.currentUser) return;
  try {
    await db.collection('soulWinningAssignments').doc(assignmentId).update({
      status: status,
      respondedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    if (territoryId) {
      try {
        var ref = db.collection('soulWinningTerritories').doc(territoryId);
        var snap = await ref.get();
        if (snap.exists) {
          var data = snap.data() || {};
          var people = (data.assignedPeople || []).map(function (p) {
            if (p.uid === auth.currentUser.uid) {
              return Object.assign({}, p, { responseStatus: status });
            }
            return p;
          });
          await ref.update({ assignedPeople: people });
        }
      } catch (e) {
        console.warn('territory person status', e);
      }
    }
    showToast(status === 'accepted' ? 'Area accepted — thank you!' : 'Area declined.');
    switchTab('map');
    setTerritoryFilter('mine');
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

function renderList() {
  var el = document.getElementById('leadsList');
  if (!leads.length) {
    el.innerHTML = '<div class="empty-state">No leads yet. Add one from the Add Lead tab.</div>';
    return;
  }
  el.innerHTML = leads.map(function (l) {
    return '<div class="lead-item">' +
      '<h3>' + escapeHtml(l.name) + ' ' + statusBadge(l.status) + '</h3>' +
      (l.phone ? '<div>' + escapeHtml(l.phone) + '</div>' : '') +
      (l.address ? '<div style="color:var(--muted);font-size:0.9rem">' + escapeHtml(l.address) + '</div>' : '') +
      (l.notes ? '<p style="margin:8px 0 0;font-size:0.9rem">' + escapeHtml(l.notes) + '</p>' : '') +
      '<button type="button" class="btn-secondary menu-btn" style="margin-top:8px" onclick="openEdit(\'' + escapeJsSq(l.id) + '\')">Edit</button>' +
      '</div>';
  }).join('');
}

function openEdit(id) {
  var l = leads.find(function (x) { return x.id === id; });
  if (!l) return;
  document.getElementById('editId').value = id;
  document.getElementById('editName').value = l.name || '';
  document.getElementById('editPhone').value = l.phone || '';
  document.getElementById('editAddress').value = l.address || '';
  document.getElementById('editStatus').value = l.status || 'new';
  document.getElementById('editNotes').value = l.notes || '';
  document.getElementById('editModal').classList.add('open');
}
function closeEditModal() {
  document.getElementById('editModal').classList.remove('open');
}
async function updateLead() {
  var id = document.getElementById('editId').value;
  var name = document.getElementById('editName').value.trim();
  if (!name) { showToast('Name is required'); return; }
  try {
    await db.collection('soulWinningLeads').doc(id).update({
      name: name,
      phone: document.getElementById('editPhone').value.trim(),
      address: document.getElementById('editAddress').value.trim(),
      status: document.getElementById('editStatus').value,
      notes: document.getElementById('editNotes').value.trim()
    });
    closeEditModal();
    showToast('Lead updated');
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}
async function deleteLead() {
  var id = document.getElementById('editId').value;
  if (!confirm('Delete this lead?')) return;
  try {
    await db.collection('soulWinningLeads').doc(id).delete();
    closeEditModal();
    showToast('Lead deleted');
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

function leadFeatures() {
  return leads.filter(function (l) { return l.lat != null && l.lng != null; }).map(function (l) {
    return {
      type: 'Feature',
      properties: { id: l.id, name: l.name || '', status: l.status || 'new' },
      geometry: { type: 'Point', coordinates: [l.lng, l.lat] }
    };
  });
}

function renderMapMarkers() {
  var feats = leadFeatures();
  if (soulMap) soulMap.setLeads(feats);
  if (soulMapAdd) soulMapAdd.setLeads(feats);
}

function buildingIdFromFeature(feature) {
  if (!feature) return null;
  if (feature.id != null && feature.id !== '') return String(feature.id);
  var p = feature.properties || {};
  return p.id || p.buildingId || p.osm_id || null;
}

function addressFromBuilding(feature, lat, lng) {
  var p = (feature && feature.properties) || {};
  var parts = [p.housenumber || p.addr_housenumber, p.street || p.addr_street || p.name].filter(Boolean);
  if (parts.length) return parts.join(' ');
  return 'Near ' + Number(lat).toFixed(5) + ', ' + Number(lng).toFixed(5);
}

function canAccessHouse(house) {
  if (canManageTerritories()) return true;
  if (!auth.currentUser || !house) return false;
  return (house.assignedUids || []).indexOf(auth.currentUser.uid) !== -1;
}

function territoriesWithAssignedUids(territoryId, assignedUids) {
  return territories.map(function (t) {
    if (t.id !== territoryId) return t;
    return Object.assign({}, t, { assignedUids: assignedUids || [] });
  });
}

function hideRetryResyncButton() {
  var btn = document.getElementById('retryResyncBtn');
  if (btn) btn.hidden = true;
}

function showResyncFailure(message) {
  showToast(message);
  var btn = document.getElementById('retryResyncBtn');
  if (btn) btn.hidden = false;
}

async function retryHouseAccessResync() {
  try {
    await recomputeRecordsForTerritories();
    hideRetryResyncButton();
    showToast('House access resync finished');
  } catch (err) {
    showResyncFailure('House access resync failed: ' + err.message);
  }
}

async function commitRecordUpdates(collectionName, updates) {
  var chunks = SoulHouses.chunkItems(updates, 450);
  for (var c = 0; c < chunks.length; c++) {
    var batch = db.batch();
    chunks[c].forEach(function (item) {
      var payload = {};
      if (collectionName !== 'soulWinningDecisions') payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
      if (Array.isArray(item.assignedUids)) payload.assignedUids = item.assignedUids;
      if (Array.isArray(item.territoryIds)) payload.territoryIds = item.territoryIds;
      batch.update(db.collection(collectionName).doc(item.id), payload);
    });
    await batch.commit();
  }
}

async function commitHouseAssignedUidUpdates(updates) {
  await commitRecordUpdates('soulWinningHouses', updates);
}

function houseAssignedUidUpdates(houseDocs, territoryList) {
  var updates = [];
  (houseDocs || []).forEach(function (house) {
    var next = SoulHouses.assignedUidsForTerritories(house.territoryIds || [], territoryList);
    if (!SoulHouses.sameUidList(house.assignedUids || [], next)) {
      updates.push({ id: house.id, assignedUids: next });
    }
  });
  return updates;
}

async function resyncTerritoryHouseAccess(territoryId, assignedUids) {
  if (!canManageTerritories() || !territoryId) return 0;
  var snap = await db.collection('soulWinningHouses').where('territoryIds', 'array-contains', territoryId).get();
  var docs = [];
  snap.forEach(function (doc) { docs.push(Object.assign({ id: doc.id }, doc.data())); });
  var updates = houseAssignedUidUpdates(docs, territoriesWithAssignedUids(territoryId, assignedUids));
  if (updates.length) await commitHouseAssignedUidUpdates(updates);
  var peopleSnap = await db.collection('soulWinningPeopleMet').where('territoryIds', 'array-contains', territoryId).get();
  var peopleDocs = [];
  peopleSnap.forEach(function (doc) { peopleDocs.push(Object.assign({ id: doc.id }, doc.data())); });
  var peopleUpdates = houseAssignedUidUpdates(peopleDocs, territoriesWithAssignedUids(territoryId, assignedUids));
  if (peopleUpdates.length) await commitPeopleAssignedUidUpdates(peopleUpdates);
  var decisionUpdates = await decisionUpdatesForTerritory(territoryId, territoriesWithAssignedUids(territoryId, assignedUids));
  if (decisionUpdates.length) await commitRecordUpdates('soulWinningDecisions', decisionUpdates);
  return updates.length + peopleUpdates.length + decisionUpdates.length;
}

function decisionTerritoryIds(decision) {
  if (Array.isArray(decision.territoryIds)) return decision.territoryIds.slice();
  if (decision.houseId) {
    var house = houses.find(function (h) { return h.id === decision.houseId; });
    if (house && house.territoryIds) return house.territoryIds.slice();
  }
  if (decision.personMetId) {
    var person = peopleMet.find(function (p) { return p.id === decision.personMetId; });
    if (person && person.territoryIds) return person.territoryIds.slice();
  }
  return [];
}

function decisionAccessUpdate(decision, territoryList) {
  var linked = null;
  if (decision.houseId) linked = houses.find(function (h) { return h.id === decision.houseId; }) || null;
  if (!linked && decision.personMetId) linked = peopleMet.find(function (p) { return p.id === decision.personMetId; }) || null;
  var doc = Object.assign({}, decision, { territoryIds: decisionTerritoryIds(decision) });
  if (linked && linked.lat != null && linked.lng != null) {
    doc.lat = linked.lat;
    doc.lng = linked.lng;
  }
  return recordAccessUpdate(doc, territoryList);
}

async function loadDecisionDocs() {
  var snap = await db.collection('soulWinningDecisions').get();
  var docs = [];
  snap.forEach(function (doc) { docs.push(Object.assign({ id: doc.id }, doc.data())); });
  return docs;
}

async function decisionUpdatesForTerritory(territoryId, territoryList) {
  var docs = await loadDecisionDocs();
  var updates = [];
  docs.forEach(function (decision) {
    var ids = decisionTerritoryIds(decision);
    if (ids.indexOf(territoryId) === -1 && (decision.territoryIds || []).indexOf(territoryId) === -1) return;
    var next = houseAssignedUidUpdates([Object.assign({}, decision, { territoryIds: ids })], territoryList)[0];
    if (next) updates.push(next);
    else if (!(decision.territoryIds || []).length && ids.length) {
      updates.push({ id: decision.id, territoryIds: ids, assignedUids: SoulHouses.assignedUidsForTerritories(ids, territoryList) });
    }
  });
  return updates;
}

async function commitPeopleAssignedUidUpdates(updates) {
  await commitRecordUpdates('soulWinningPeopleMet', updates);
}

function recordAccessUpdate(doc, territoryList) {
  var next = SoulHouses.unionRecordAccess(doc, territoryList, 4);
  var ids = next.territoryIds;
  var uids = next.assignedUids;
  if (SoulHouses.sameUidList(doc.assignedUids || [], uids) && SoulHouses.sameUidList(doc.territoryIds || [], ids)) return null;
  return { id: doc.id, territoryIds: ids, assignedUids: uids };
}

async function detachTerritoryFromRecords(territoryId) {
  var remaining = territories.filter(function (t) { return t.id !== territoryId; });
  async function detach(collectionName) {
    var snap = await db.collection(collectionName).where('territoryIds', 'array-contains', territoryId).get();
    var updates = [];
    snap.forEach(function (doc) {
      var data = Object.assign({ id: doc.id }, doc.data());
      data.territoryIds = (data.territoryIds || []).filter(function (id) { return id !== territoryId; });
      var next = recordAccessUpdate(data, remaining);
      updates.push(next || { id: data.id, territoryIds: data.territoryIds, assignedUids: SoulHouses.assignedUidsForTerritories(data.territoryIds, remaining) });
    });
    if (updates.length) await commitRecordUpdates(collectionName, updates);
  }
  await detach('soulWinningHouses');
  await detach('soulWinningPeopleMet');
  var decisionDocs = await loadDecisionDocs();
  var decisionUpdates = [];
  decisionDocs.forEach(function (decision) {
    var data = Object.assign({}, decision, { territoryIds: decisionTerritoryIds(decision).filter(function (id) { return id !== territoryId; }) });
    var next = decisionAccessUpdate(data, remaining);
    if ((decision.territoryIds || []).indexOf(territoryId) !== -1 || decisionTerritoryIds(decision).indexOf(territoryId) !== -1) {
      decisionUpdates.push(next || { id: data.id, territoryIds: data.territoryIds, assignedUids: SoulHouses.assignedUidsForTerritories(data.territoryIds, remaining) });
    }
  });
  if (decisionUpdates.length) await commitRecordUpdates('soulWinningDecisions', decisionUpdates);
}

async function loadHousesForTerritoryRetag() {
  var docs = [];
  try {
    var snap = await db.collection('soulWinningHouses').get();
    snap.forEach(function (doc) { docs.push(Object.assign({ id: doc.id }, doc.data())); });
    return docs;
  } catch (err) {
    console.warn('retag could not list every house', err);
  }
  if (!auth.currentUser) throw new Error('Sign in to tag houses');
  var scoped = await db.collection('soulWinningHouses').where('assignedUids', 'array-contains', auth.currentUser.uid).get();
  scoped.forEach(function (doc) { docs.push(Object.assign({ id: doc.id }, doc.data())); });
  return docs;
}

async function resyncRetaggedHouseAccess(houseDocs, retaggedIds) {
  var wanted = {};
  (retaggedIds || []).forEach(function (id) { wanted[id] = true; });
  var updates = [];
  (houseDocs || []).forEach(function (house) {
    if (!house || !wanted[house.id]) return;
    var local = houses.find(function (h) { return h.id === house.id; }) || house;
    var computed = SoulHouses.assignedUidsForTerritories(local.territoryIds || house.territoryIds || [], territories);
    var next = SoulHouses.addOnlyAssignedUids(house.assignedUids || local.assignedUids || [], computed);
    if (SoulHouses.sameUidList(house.assignedUids || [], next)) return;
    updates.push({ id: house.id, assignedUids: next });
    local.assignedUids = next;
  });
  if (updates.length) await commitHouseAssignedUidUpdates(updates);
}

async function retagHousesInsideTerritory(territoryId, points) {
  if (!canManageTerritories() || !territoryId || !points || points.length < 3) return 0;
  try {
    var houseDocs = await loadHousesForTerritoryRetag();
    var selection = SoulHouses.housesToAddToTerritory(houseDocs, territoryId, points, 4);
    (selection.skippedCap || []).forEach(function (houseId) {
      console.warn('skip house already in 4 areas', houseId, territoryId);
    });
    var ids = selection.add || [];
    var chunks = SoulHouses.chunkItems(ids, 400);
    for (var c = 0; c < chunks.length; c++) {
      var batch = db.batch();
      chunks[c].forEach(function (houseId) {
        batch.update(db.collection('soulWinningHouses').doc(houseId), {
          territoryIds: firebase.firestore.FieldValue.arrayUnion(territoryId),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      await batch.commit();
    }
    ids.forEach(function (houseId) {
      var local = houses.find(function (h) { return h.id === houseId; });
      if (!local) return;
      var next = (local.territoryIds || []).slice();
      if (next.indexOf(territoryId) === -1) next.push(territoryId);
      local.territoryIds = next;
    });
    await resyncRetaggedHouseAccess(houseDocs, ids);
    if (ids.length) showToast('Added ' + ids.length + ' houses to this area.');
    return ids.length;
  } catch (err) {
    console.warn('retag houses', err);
    showToast('Area saved, but some houses could not be added to this area.');
    return 0;
  }
}

async function recomputeRecordsForTerritories() {
  if (!canManageTerritories()) return;
  async function recompute(collectionName) {
    var snap = await db.collection(collectionName).get();
    var updates = [];
    snap.forEach(function (doc) {
      var next = recordAccessUpdate(Object.assign({ id: doc.id }, doc.data()), territories);
      if (next) updates.push(next);
    });
    if (updates.length) await commitRecordUpdates(collectionName, updates);
  }
  await recompute('soulWinningHouses');
  await recompute('soulWinningPeopleMet');
  var decisionDocs = await loadDecisionDocs();
  var decisionUpdates = [];
  decisionDocs.forEach(function (decision) {
    var next = decisionAccessUpdate(decision, territories);
    if (next) decisionUpdates.push(next);
  });
  if (decisionUpdates.length) await commitRecordUpdates('soulWinningDecisions', decisionUpdates);
}

async function backfillHouseAssignedUids() {
  if (!canManageTerritories()) {
    showToast('Only soul winning leaders can backfill house access');
    return;
  }
  try {
    var snap = await db.collection('soulWinningHouses').get();
    var docs = [];
    snap.forEach(function (doc) { docs.push(Object.assign({ id: doc.id }, doc.data())); });
    var updates = houseAssignedUidUpdates(docs, territories);
    if (updates.length) await commitHouseAssignedUidUpdates(updates);
    var peopleSnap = await db.collection('soulWinningPeopleMet').get();
    var peopleDocs = [];
    peopleSnap.forEach(function (doc) { peopleDocs.push(Object.assign({ id: doc.id }, doc.data())); });
    var peopleUpdates = houseAssignedUidUpdates(peopleDocs, territories);
    if (peopleUpdates.length) await commitPeopleAssignedUidUpdates(peopleUpdates);
    var decisionDocs = await loadDecisionDocs();
    var decisionUpdates = [];
    decisionDocs.forEach(function (decision) {
      var ids = decisionTerritoryIds(decision);
      var nextUids = SoulHouses.assignedUidsForTerritories(ids, territories);
      if (!SoulHouses.sameUidList(decision.assignedUids || [], nextUids) || !SoulHouses.sameUidList(decision.territoryIds || [], ids)) {
        decisionUpdates.push({ id: decision.id, territoryIds: ids, assignedUids: nextUids });
      }
    });
    if (decisionUpdates.length) await commitRecordUpdates('soulWinningDecisions', decisionUpdates);
    var total = updates.length + peopleUpdates.length + decisionUpdates.length;
    showToast(total ? ('Updated house access on ' + total + ' records') : 'House access already up to date');
  } catch (err) {
    showToast('Could not backfill house access: ' + err.message);
  }
}

function houseFeatures() {
  return houses.filter(function (h) {
    if (h.lat == null || h.lng == null || !canAccessHouse(h)) return false;
    if (houseFilter === 'prayer' && !(window.SoulPeople && SoulPeople.prayerActive(h.prayerRequest))) return false;
    return true;
  }).map(function (h) {
    return {
      type: 'Feature',
      properties: {
        id: h.id,
        outcome: h.lastOutcome || '',
        prayer: !!(window.SoulPeople && SoulPeople.prayerActive(h.prayerRequest)),
        color: SoulHouses.outcomeColor(h.lastOutcome)
      },
      geometry: { type: 'Point', coordinates: [h.lng, h.lat] }
    };
  });
}

function renderHousePins() {
  if (soulMap) soulMap.setHouses(houseFeatures());
  if (coverageOn) renderCoverageLayer();
}

function coverageHouses() {
  return houses.filter(canAccessHouse).filter(function (h) {
    return h && h.id && !coverageFailedIds[h.id];
  });
}

function setCoverageStatus(text, show) {
  var el = document.getElementById('coverageStatus');
  if (!el) return;
  el.hidden = !show;
  el.textContent = text || '';
}

function coverageFeatures() {
  var list = coverageHouses();
  var key = SoulCoverage.coverageCacheKey(list, coverageVisits, coverageWindowDays);
  return coverageFeatureCache.read(key, function () {
    var points = SoulCoverage.buildCoveragePoints(list, coverageVisits, {
      windowDays: coverageWindowDays,
      maxPoints: SoulCoverage.MAX_POINTS
    });
    return points.map(function (p) {
      return {
        type: 'Feature',
        properties: { id: p.id, weight: p.weight, covered: p.covered },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] }
      };
    });
  });
}

async function loadCoverageVisits() {
  var list = houses.filter(canAccessHouse).slice(0, SoulCoverage.MAX_POINTS);
  var pending = list.filter(function (house) { return house && house.id && !coverageVisits[house.id] && !coverageFailedIds[house.id]; });
  coverageLoading = true;
  coverageLoadStats = { maxInFlight: 0, requests: 0, failed: 0, skipped: 0 };
  window.__coverageLoadStats = coverageLoadStats;
  setCoverageStatus('Loading coverage…', coverageOn);
  var stats = { maxInFlight: 0, inFlight: 0 };
  try {
    await SoulCoverage.mapPool(pending, SoulCoverage.COVERAGE_CONCURRENCY, async function (house) {
      var id = house.id;
      coverageLoadStats.requests += 1;
      try {
        var snap = await db.collection('soulWinningHouses').doc(id).collection('visits').get();
        var visits = [];
        snap.forEach(function (doc) { visits.push(Object.assign({ id: doc.id }, doc.data())); });
        coverageVisits[id] = visits;
      } catch (e) {
        coverageFailedIds[id] = true;
        coverageLoadStats.failed += 1;
        coverageLoadStats.skipped += 1;
      }
    }, stats);
    coverageLoadStats.maxInFlight = stats.maxInFlight;
  } finally {
    coverageLoading = false;
    coverageFeatureCache.clear();
    if (coverageLoadStats.failed) {
      setCoverageStatus('Coverage loaded. Skipped ' + coverageLoadStats.failed + ' house' + (coverageLoadStats.failed === 1 ? '' : 's') + ' that could not be loaded.', coverageOn);
    } else {
      setCoverageStatus('', false);
    }
  }
}

function renderCoverageLayer() {
  if (!soulMap) return;
  soulMap.setCoverage(coverageOn ? coverageFeatures() : [], coverageOn);
}

async function toggleCoverageLayer() {
  coverageOn = !coverageOn;
  var btn = document.getElementById('coverageToggle');
  var panel = document.getElementById('coveragePanel');
  if (btn) btn.classList.toggle('active', coverageOn);
  if (panel) panel.hidden = !coverageOn;
  if (coverageOn) await loadCoverageVisits();
  renderCoverageLayer();
}

async function setCoverageWindow(days) {
  coverageWindowDays = days;
  document.querySelectorAll('#coverageFilters button').forEach(function (b) {
    var raw = b.getAttribute('data-days');
    var match = days == null ? raw === 'all' : Number(raw) === days;
    b.classList.toggle('active', match);
  });
  if (coverageOn) {
    await loadCoverageVisits();
    renderCoverageLayer();
  }
}

function loadHouses() {
  if (!auth.currentUser) return;
  houseUnsubs.forEach(function (u) { try { u(); } catch (e) {} });
  houseUnsubs = [];
  if (canManageTerritories()) {
    houseUnsubs.push(db.collection('soulWinningHouses').onSnapshot(function (snap) {
      houses = [];
      snap.forEach(function (doc) { houses.push(Object.assign({ id: doc.id }, doc.data())); });
      renderHousePins();
      if (currentHouseId) refreshOpenHouse();
    }, function (err) { console.warn('houses', err); }));
    return;
  }
  var uid = auth.currentUser.uid;
  houseUnsubs.push(db.collection('soulWinningHouses').where('assignedUids', 'array-contains', uid).onSnapshot(function (snap) {
    houses = [];
    snap.forEach(function (doc) { houses.push(Object.assign({ id: doc.id }, doc.data())); });
    renderHousePins();
    if (currentHouseId) refreshOpenHouse();
  }, function (err) { console.warn('houses', err); }));
}

function findHouseByKey(key) {
  return houses.find(function (h) { return h.id === key || h.addressKey === key; }) || null;
}

async function openHouseById(id) {
  var h = houses.find(function (x) { return x.id === id; });
  if (!h) {
    try {
      var snap = await db.collection('soulWinningHouses').doc(id).get();
      if (snap.exists) h = Object.assign({ id: snap.id }, snap.data());
    } catch (e) {
      showToast('Could not open that house');
      return;
    }
  }
  if (!h) return;
  currentHouseId = h.id;
  houseHistoryOpen = false;
  await loadHouseVisits(h.id);
  renderHouseSheet(h);
}

async function openHouseAt(lat, lng, opts) {
  opts = opts || {};
  var address = (opts.address || '').trim();
  var key = SoulHouses.addressKey(address, lat, lng);
  var existing = findHouseByKey(key);
  if (!existing) {
    existing = houses.find(function (h) {
      return h.lat != null && SoulHouses.distanceMeters(lat, lng, h.lat, h.lng) <= 25;
    }) || null;
  }
  if (existing) {
    await openHouseById(existing.id);
    return existing;
  }
  var clamped = SoulHouses.clampTerritoryIds(SoulHouses.territoryIdsForPoint(lat, lng, territories), 4);
  if (clamped.truncated) showToast('This house is in more than 4 areas. Only the first 4 were kept.');
  var territoryIds = clamped.ids;
  if (!canManageTerritories()) {
    var uid = auth.currentUser.uid;
    territoryIds = territoryIds.filter(function (id) {
      var t = territories.find(function (x) { return x.id === id; });
      return t && (t.assignedUids || []).indexOf(uid) !== -1;
    });
    if (!territoryIds.length) {
      showToast('This house is not in an area assigned to you');
      return null;
    }
    if (territoryIds.length > 1) {
      showToast('This house is in more than one area. A leader needs to save it.');
      return null;
    }
  }
  var draft = {
    address: address,
    normalizedAddress: SoulHouses.normalizeAddress(address),
    addressKey: key,
    lat: lat,
    lng: lng,
    buildingId: opts.buildingId || null,
    territoryIds: territoryIds,
    assignedUids: SoulHouses.assignedUidsForTerritories(territoryIds, territories),
    prayerRequest: false,
    lastVisitAt: null,
    lastOutcome: null,
    lastVisitorNames: [],
    summaryBullets: ['No visits yet', 'Log the first visit below'],
    visitCount: 0,
    legacyLeadIds: []
  };
  draft.legacyLeadIds = SoulHouses.matchingLeadIds(draft, leads);
  try {
    await db.collection('soulWinningHouses').doc(key).set(Object.assign({}, draft, {
      createdByUid: auth.currentUser.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }));
    currentHouseId = key;
    houseVisits = [];
    houseHistoryOpen = false;
    renderHouseSheet(Object.assign({ id: key }, draft));
    return draft;
  } catch (err) {
    showToast('Could not save house: ' + err.message);
    return null;
  }
}

async function searchHouseAddress() {
  var input = document.getElementById('houseAddressSearch');
  var address = input ? input.value.trim() : '';
  if (!address) { showToast('Enter an address first'); return; }
  showToast('Finding address…');
  var loc = await geocodeAddress(address);
  if (!loc) { showToast('Could not find that address'); return; }
  if (soulMap) soulMap.setViewLatLng(loc.lat, loc.lng, 17);
  await openHouseAt(loc.lat, loc.lng, { address: address });
}

async function loadHouseVisits(houseId) {
  try {
    var snap = await db.collection('soulWinningHouses').doc(houseId).collection('visits').orderBy('createdAt', 'desc').get();
    houseVisits = [];
    snap.forEach(function (doc) { houseVisits.push(Object.assign({ id: doc.id }, doc.data())); });
  } catch (e) {
    houseVisits = [];
    console.warn('visits', e);
  }
}

function refreshOpenHouse() {
  var h = houses.find(function (x) { return x.id === currentHouseId; });
  if (h) renderHouseSheet(h);
}

function closeHouseSheet() {
  currentHouseId = null;
  currentPersonId = null;
  personCardReturnHouseId = null;
  houseVisits = [];
  houseHistoryOpen = false;
  var sheet = document.getElementById('houseSheet');
  if (sheet) sheet.classList.remove('open');
}

function toggleHouseHistory() {
  houseHistoryOpen = !houseHistoryOpen;
  refreshOpenHouse();
}

function canEditHouseAddress() {
  return canManageTerritories();
}

function houseAddressFormHtml(house) {
  if (!canEditHouseAddress()) return '';
  return '<div id="houseAddressForm">' +
    '<label for="houseAddressEdit">Street address</label>' +
    '<input type="text" id="houseAddressEdit" maxlength="300" value="' + escapeHtml(house.address || '') + '">' +
    '<button type="button" class="menu-btn" id="saveHouseAddressBtn" onclick="saveHouseAddress()">Save address</button>' +
    '</div>';
}

async function saveHouseAddress() {
  if (!currentHouseId || !canEditHouseAddress()) return;
  var input = document.getElementById('houseAddressEdit');
  var address = input ? String(input.value || '').trim() : '';
  if (!address) { showToast('Enter a street address'); return; }
  if (address.length > 300) { showToast('Address is too long'); return; }
  var house = houses.find(function (h) { return h.id === currentHouseId; }) || null;
  try {
    await db.collection('soulWinningHouses').doc(currentHouseId).update({
      address: address,
      normalizedAddress: SoulHouses.normalizeAddress(address),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    if (house) {
      house.address = address;
      house.normalizedAddress = SoulHouses.normalizeAddress(address);
    }
    showToast('Address saved');
    refreshOpenHouse();
  } catch (err) {
    showToast('Could not save address: ' + err.message);
  }
}

function renderHouseSheet(house) {
  var sheet = document.getElementById('houseSheet');
  if (!sheet || !house) return;
  var summary = (house.summaryBullets && house.summaryBullets.length)
    ? house.summaryBullets
    : SoulHouses.summaryFromVisits(houseVisits).summaryBullets;
  var visitors = (house.lastVisitorNames || []).join(', ') || '—';
  var historyHtml = SoulHouses.sortedVisits(houseVisits).map(function (v) {
    return '<div class="visit-item" data-outcome="' + escapeHtml(v.outcome || '') + '">' +
      '<strong>' + escapeHtml(SoulHouses.outcomeLabel(v.outcome)) + '</strong>' +
      '<div>' + escapeHtml(SoulHouses.formatWhen(v.createdAt) || '') +
      ' · ' + escapeHtml((v.visitorNames || []).join(', ')) + '</div>' +
      (v.notes ? '<p>' + escapeHtml(v.notes) + '</p>' : '') +
      '</div>';
  }).join('') || '<div class="empty-state">No visits yet.</div>';
  var outcomeBtns = SoulHouses.OUTCOMES.map(function (o) {
    return '<button type="button" class="outcome-btn outcome-' + o + '" data-outcome="' + o + '" onclick="logHouseVisit(\'' + o + '\')">' +
      escapeHtml(SoulHouses.outcomeLabel(o)) + '</button>';
  }).join('');
  sheet.innerHTML =
    '<div class="house-sheet-card">' +
    '<div class="house-sheet-head">' +
    '<h3>' + escapeHtml(house.address || 'House') + '</h3>' +
    '<button type="button" class="btn-secondary menu-btn" onclick="closeHouseSheet()">Close</button>' +
    '</div>' +
    houseAddressFormHtml(house) +
    '<div class="house-summary" id="houseSummary">' +
    '<p class="house-bullet" id="houseBullet1">' + escapeHtml(summary[0] || '') + '</p>' +
    '<p class="house-bullet" id="houseBullet2">' + escapeHtml(summary[1] || '') + '</p>' +
    '<p class="house-visitors">Last visitors: ' + escapeHtml(visitors) + '</p>' +
    '</div>' +
    '<div class="log-visit" id="logVisitForm">' +
    '<p class="map-hint">Log visit</p>' +
    '<div class="outcome-grid">' + outcomeBtns + '</div>' +
    '<label for="visitNotes">Note (optional)</label>' +
    '<textarea id="visitNotes" placeholder="What happened at the door…"></textarea>' +
    '<label class="check-row"><input type="checkbox" id="logDecisionCheck"> <span>Log a decision with a good conversation</span></label>' +
    '<select id="decisionType">' +
    SoulPeople.DECISION_TYPES.map(function (t) { return '<option value="' + t + '">' + escapeHtml(SoulPeople.decisionLabel(t)) + '</option>'; }).join('') +
    '</select>' +
    '</div>' +
    housePeopleHtml(house.id) +
    houseDecisionsHtml(house.id) +
    prayerFormHtml(house) +
    researchHtml(house) +
    personFormHtml('house') +
    '<button type="button" class="btn-secondary menu-btn" id="toggleHistoryBtn" onclick="toggleHouseHistory()">' +
    (houseHistoryOpen ? 'Hide history' : 'Visit history') + '</button>' +
    '<div id="houseHistory" class="house-history"' + (houseHistoryOpen ? '' : ' hidden') + '>' + historyHtml + '</div>' +
    '</div>';
  sheet.classList.add('open');
  if (canManageTerritories()) loadHouseResearch(house);
}

function houseHasContactVisit() {
  return (houseVisits || []).some(function (visit) {
    return visit && (visit.outcome === 'talked_good' || visit.outcome === 'talked_bad' || visit.outcome === 'follow_up');
  });
}

function showResearchSectionMessage(text, isError) {
  var hint = document.getElementById('researchAreaHint');
  var errEl = document.getElementById('researchRequestError');
  if (isError) {
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = text;
    }
    return;
  }
  if (hint) {
    hint.hidden = false;
    hint.textContent = text;
  }
}

function researchHtml(house) {
  var hasArea = SoulHouses.houseHasTerritory(house);
  var requestBtn = canManageTerritories()
    ? '<button type="button" class="menu-btn" id="requestResearchBtn" onclick="requestHouseResearch()"' +
      (hasArea ? '' : ' disabled') + '>Request research</button>' +
      '<div id="researchAreaHint" class="research-area-hint"' + (hasArea ? ' hidden' : '') + '>' +
      escapeHtml(SoulHouses.RESEARCH_NEEDS_AREA_MESSAGE) + '</div>' +
      '<div id="researchRequestError" class="research-request-error" hidden></div>' +
      '<div id="researchStatus" class="map-hint">No research request yet.</div>'
    : '';
  if (!canManageTerritories()) return '';
  return '<div id="houseResearch" class="card">' +
    '<h3 style="margin-top:0">Research</h3>' +
    requestBtn +
    '<div id="researchNotes"></div>' +
    '</div>';
}

async function requestHouseResearch() {
  var house = houses.find(function (h) { return h.id === currentHouseId; });
  if (!house || !canManageTerritories() || !auth.currentUser) return;
  if (!SoulHouses.houseHasTerritory(house)) {
    showResearchSectionMessage(SoulHouses.RESEARCH_NEEDS_AREA_MESSAGE, false);
    return;
  }
  try {
    await db.collection('soulWinningResearchRequests').add({
      houseId: house.id,
      personMetId: null,
      territoryIds: SoulHouses.houseTerritoryIds(house).slice(0, 4),
      requestedByUid: auth.currentUser.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      status: 'queued',
      note: '',
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    showToast('Research requested');
    loadHouseResearch(house);
  } catch (err) {
    var friendly = SoulHouses.researchRequestErrorMessage(err);
    showResearchSectionMessage(friendly, true);
    showToast(friendly);
  }
}

async function loadHouseResearch(house) {
  var statusEl = document.getElementById('researchStatus');
  var notesEl = document.getElementById('researchNotes');
  if (!notesEl || !house) return;
  var latest = null;
  try {
    var snap = await db.collection('soulWinningResearchRequests').where('houseId', '==', house.id).get();
    var rows = [];
    snap.forEach(function (doc) {
      rows.push(Object.assign({ id: doc.id }, doc.data()));
    });
    latest = window.SoulResearchDisplay
      ? SoulResearchDisplay.latestResearchRequest(rows)
      : (rows[0] || null);
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Could not load research status.';
  }
  var notes = [];
  var isAdmin = !!(currentProfile && currentProfile.role === 'admin');
  var skipNotes = !isAdmin && !SoulHouses.houseHasTerritory(house);
  if (!skipNotes) {
    try {
      var token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      var res = await fetch('/api/research/notes?houseId=' + encodeURIComponent(house.id), {
        headers: { Authorization: 'Bearer ' + token }
      });
      if (res.status === 403) {
        notes = [];
      } else {
        var body = await res.json();
        notes = (res.ok && body && body.notes) ? body.notes : [];
      }
    } catch (err) {
      notes = [];
    }
  }
  var label = window.SoulResearchDisplay
    ? SoulResearchDisplay.researchStateLabel(latest, notes)
    : (latest ? String(latest.status || '') : 'No research request yet.');
  if (statusEl && statusEl.textContent !== 'Could not load research status.') {
    statusEl.textContent = label || (notes.length ? '' : 'No research request yet.');
  }
  notesEl.replaceChildren();
  if (notes.length) {
    notes.forEach(function (note) {
      notesEl.appendChild(renderResearchNote(note));
    });
  }
}

function renderResearchNote(note) {
  var item = document.createElement('div');
  item.className = 'visit-item research-note';
  var summary = document.createElement('p');
  summary.textContent = note && note.summary ? String(note.summary) : '';
  item.appendChild(summary);

  var display = window.SoulResearchDisplay;
  var sources = display ? display.httpSources(note && note.sources) : [];
  if (sources.length) {
    var list = document.createElement('ul');
    list.className = 'research-sources';
    sources.forEach(function (source) {
      var li = document.createElement('li');
      var link = document.createElement('a');
      link.href = source.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = source.label;
      li.appendChild(link);
      list.appendChild(li);
    });
    item.appendChild(list);
  }

  var expiry = display ? display.expiryLabel(note && note.expires_at) : '';
  if (expiry) {
    var expiryEl = document.createElement('p');
    expiryEl.className = 'research-meta';
    expiryEl.textContent = expiry;
    item.appendChild(expiryEl);
  }

  var keepLabel = display ? display.keepStateLabel(note) : '';
  if (keepLabel) {
    var keepEl = document.createElement('p');
    keepEl.className = 'research-meta';
    keepEl.textContent = keepLabel;
    item.appendChild(keepEl);
  }

  if (houseHasContactVisit()) {
    var keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.className = 'menu-btn';
    keepBtn.textContent = 'Keep research';
    keepBtn.addEventListener('click', function () { requestKeepResearch(note.id); });
    item.appendChild(keepBtn);
  }
  if (canManageTerritories()) {
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-secondary menu-btn';
    delBtn.textContent = 'Delete note';
    delBtn.addEventListener('click', function () { deleteResearchNote(note.id); });
    item.appendChild(delBtn);
  }
  return item;
}

async function requestKeepResearch(noteId) {
  if (!auth.currentUser) return;
  try {
    var token = await auth.currentUser.getIdToken();
    var res = await fetch('/api/research/notes/' + encodeURIComponent(noteId) + '/keep-request', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token }
    });
    if (!res.ok) throw new Error('keep failed');
    showToast('Keep request sent to the area leader');
  } catch (err) {
    showToast('Could not ask to keep this research');
  }
}

async function loadResearchKeepDue() {
  if (!canManageTerritories() || !auth.currentUser) return;
  var box = document.getElementById('researchKeepInbox');
  var list = document.getElementById('researchKeepList');
  var badge = document.getElementById('researchKeepBadge');
  if (!box || !list) return;
  try {
    var token = await auth.currentUser.getIdToken();
    var res = await fetch('/api/research/keep-due', { headers: { Authorization: 'Bearer ' + token } });
    var body = await res.json();
    var items = (body && body.items) || [];
    if (!res.ok || !items.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    if (badge) badge.textContent = String(items.length);
    list.innerHTML = items.map(function (item) {
      var noteId = escapeJsSq(item.noteId || item.id);
      var requestId = item.kind === 'keep_request' ? escapeJsSq(item.id) : '';
      return '<div class="visit-item"><p>' + escapeHtml(item.text || 'Keep this research or let it go?') + '</p>' +
        '<button type="button" class="menu-btn" onclick="answerResearchKeep(\'' + noteId + '\', \'' + requestId + '\', true)">Keep</button>' +
        '<button type="button" class="btn-secondary menu-btn" onclick="answerResearchKeep(\'' + noteId + '\', \'' + requestId + '\', false)">Let it go</button></div>';
    }).join('');
    var bell = document.getElementById('notif-badge');
    if (bell) {
      bell.style.display = 'flex';
      bell.textContent = String(items.length);
    }
  } catch (err) {
    box.hidden = true;
  }
}

async function answerResearchKeep(noteId, requestId, keep) {
  if (!auth.currentUser) return;
  try {
    var token = await auth.currentUser.getIdToken();
    var url = keep
      ? (requestId ? '/api/research/keep-requests/' + encodeURIComponent(requestId) + '/approve' : '/api/research/notes/' + encodeURIComponent(noteId) + '/keep')
      : (requestId ? '/api/research/keep-requests/' + encodeURIComponent(requestId) + '/deny' : '/api/research/notes/' + encodeURIComponent(noteId) + '/let-go');
    var res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) throw new Error('answer failed');
    showToast(keep ? 'Research kept for 30 more days' : 'Research let go');
    loadResearchKeepDue();
  } catch (err) {
    showToast('Could not update research');
  }
}

async function deleteResearchNote(noteId) {
  if (!canManageTerritories() || !auth.currentUser) return;
  try {
    var token = await auth.currentUser.getIdToken();
    var res = await fetch('/api/research/notes/' + encodeURIComponent(noteId), {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + token }
    });
    if (!res.ok) throw new Error('delete failed');
    var house = houses.find(function (h) { return h.id === currentHouseId; });
    if (house) loadHouseResearch(house);
  } catch (err) {
    showToast('Could not delete note');
  }
}

async function logHouseVisit(outcome) {
  if (!currentHouseId || SoulHouses.OUTCOMES.indexOf(outcome) === -1) return;
  var notesEl = document.getElementById('visitNotes');
  var notes = notesEl ? notesEl.value.trim() : '';
  var house = houses.find(function (h) { return h.id === currentHouseId; }) || { id: currentHouseId };
  var visitorName = (currentProfile && (currentProfile.name || currentProfile.email)) || 'Member';
  var decisionId = null;
  var decisionCheck = document.getElementById('logDecisionCheck');
  if (outcome === 'talked_good' && decisionCheck && decisionCheck.checked) {
    decisionId = await saveDecision({ houseId: currentHouseId, personMetId: null });
    if (!decisionId) return;
  }
  var visit = {
    outcome: outcome,
    notes: notes,
    visitorUids: [auth.currentUser.uid],
    visitorNames: [visitorName],
    outingId: null,
    decision: decisionId,
    createdByUid: auth.currentUser.uid,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  };
  var nextVisits = [{ outcome: outcome, notes: notes, visitorNames: [visitorName], createdAt: new Date() }].concat(houseVisits);
  var summary = SoulHouses.summaryFromVisits(nextVisits);
  var legacy = SoulHouses.matchingLeadIds(house, leads);
  var mergedLeads = (house.legacyLeadIds || []).slice();
  legacy.forEach(function (id) { if (mergedLeads.indexOf(id) === -1) mergedLeads.push(id); });
  try {
    var houseRef = db.collection('soulWinningHouses').doc(currentHouseId);
    var visitRef = houseRef.collection('visits').doc();
    var batch = db.batch();
    batch.set(visitRef, visit);
    batch.update(houseRef, {
      lastVisitAt: firebase.firestore.FieldValue.serverTimestamp(),
      lastOutcome: summary.lastOutcome,
      lastVisitorNames: summary.lastVisitorNames,
      summaryBullets: summary.summaryBullets,
      visitCount: summary.visitCount,
      legacyLeadIds: mergedLeads,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    await batch.commit();
    houseVisits = nextVisits;
    houseHistoryOpen = true;
    var updated = Object.assign({}, house, {
      lastOutcome: summary.lastOutcome,
      lastVisitorNames: summary.lastVisitorNames,
      summaryBullets: summary.summaryBullets,
      visitCount: summary.visitCount,
      legacyLeadIds: mergedLeads
    });
    renderHouseSheet(updated);
    showToast('Visit logged');
  } catch (err) {
    showToast('Could not log visit: ' + err.message);
  }
}

function canAccessAssigned(doc) {
  if (canManageTerritories()) return true;
  return !!(auth.currentUser && doc && (doc.assignedUids || []).indexOf(auth.currentUser.uid) !== -1);
}

function loadPeopleMet() {
  if (!auth.currentUser) return;
  if (peopleUnsub) try { peopleUnsub(); } catch (e) {}
  var q = canManageTerritories()
    ? db.collection('soulWinningPeopleMet')
    : db.collection('soulWinningPeopleMet').where('assignedUids', 'array-contains', auth.currentUser.uid);
  peopleUnsub = q.onSnapshot(function (snap) {
    peopleMet = [];
    snap.forEach(function (doc) { peopleMet.push(Object.assign({ id: doc.id }, doc.data())); });
    renderPeopleList();
    if (currentHouseId) refreshOpenHouse();
    if (currentPersonId) openPersonCard(currentPersonId);
  }, function (err) { console.warn('people', err); });
}

function loadDecisions() {
  if (!auth.currentUser) return;
  if (decisionUnsub) try { decisionUnsub(); } catch (e) {}
  var q = canManageTerritories()
    ? db.collection('soulWinningDecisions')
    : db.collection('soulWinningDecisions').where('assignedUids', 'array-contains', auth.currentUser.uid);
  decisionUnsub = q.onSnapshot(function (snap) {
    decisions = [];
    snap.forEach(function (doc) { decisions.push(Object.assign({ id: doc.id }, doc.data())); });
    if (currentHouseId) refreshOpenHouse();
    if (currentPersonId) openPersonCard(currentPersonId);
  }, function (err) { console.warn('decisions', err); });
}

function housePeopleHtml(houseId) {
  var linked = peopleMet.filter(function (p) { return p.homeHouseId === houseId; });
  var rows = linked.map(function (p) {
    return '<button type="button" class="btn-secondary menu-btn person-link" onclick="openPersonCard(\'' + escapeJsSq(p.id) + '\')">' +
      escapeHtml(SoulPeople.personName(p)) + '</button>';
  }).join('') || '<p class="map-hint">No people linked yet.</p>';
  return '<div id="housePeople"><p class="map-hint">People met</p>' + rows + '</div>';
}

function houseDecisionsHtml(houseId) {
  var rows = decisions.filter(function (d) { return d.houseId === houseId; }).map(function (d) {
    return '<span class="decision-badge">' + escapeHtml(SoulPeople.decisionLabel(d.type)) + '</span>';
  }).join('');
  return rows ? '<div id="houseDecisions">' + rows + '</div>' : '';
}

function prayerFormHtml(house) {
  var text = SoulPeople.prayerText(house.prayerRequest);
  var active = SoulPeople.prayerActive(house.prayerRequest);
  return '<div id="prayerForm">' +
    '<label for="prayerText">Prayer request</label>' +
    '<textarea id="prayerText" placeholder="What should we pray for?">' + escapeHtml(text) + '</textarea>' +
    '<label class="check-row"><input type="checkbox" id="prayerActive"' + (active ? ' checked' : '') + '> <span>Prayer request active</span></label>' +
    '<button type="button" class="menu-btn" onclick="saveHousePrayer()">Save prayer request</button>' +
    '</div>';
}

function personFormHtml(mode) {
  return '<div id="personForm" data-mode="' + mode + '">' +
    '<p class="map-hint">Add person met</p>' +
    '<label for="personFirstName">First name *</label>' +
    '<input type="text" id="personFirstName">' +
    '<label for="personLastName">Last name</label>' +
    '<input type="text" id="personLastName">' +
    '<label for="personAgeGroup">Age group</label>' +
    '<select id="personAgeGroup"><option value="adult">Adult</option><option value="teen">Teen</option></select>' +
    '<label for="personPhone">Phone</label>' +
    '<input type="tel" id="personPhone">' +
    '<label for="personNotes">Notes</label>' +
    '<textarea id="personNotes"></textarea>' +
    '<label class="check-row"><input type="checkbox" id="personFollowUp"> <span>Follow-up wanted</span></label>' +
    '<button type="button" class="menu-btn" onclick="savePersonMet()">Save person met</button>' +
    '</div>';
}

function territoryAccessForPoint(lat, lng) {
  var clamped = SoulHouses.clampTerritoryIds(SoulHouses.territoryIdsForPoint(lat, lng, territories), 4);
  if (clamped.truncated) showToast('This spot is in more than 4 areas. Only the first 4 were kept.');
  var ids = clamped.ids;
  if (!canManageTerritories()) {
    var uid = auth.currentUser.uid;
    ids = ids.filter(function (id) {
      var t = territories.find(function (x) { return x.id === id; });
      return t && (t.assignedUids || []).indexOf(uid) !== -1;
    });
    if (ids.length > 1) ids = ids.slice(0, 1);
  }
  return ids;
}

async function saveHousePrayer() {
  if (!currentHouseId) return;
  var textEl = document.getElementById('prayerText');
  var activeEl = document.getElementById('prayerActive');
  try {
    await db.collection('soulWinningHouses').doc(currentHouseId).update({
      prayerRequest: {
        text: textEl ? textEl.value.trim() : '',
        active: !!(activeEl && activeEl.checked),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedByUid: auth.currentUser.uid
      },
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    showToast('Prayer request saved');
  } catch (err) {
    showToast('Could not save prayer request: ' + err.message);
  }
}

function startStreetPerson() {
  if (!soulMap || !soulMap.map) return;
  var c = soulMap.map.getCenter();
  pendingStreetPerson = { lat: c.lat, lng: c.lng };
  switchTab('people');
  var list = document.getElementById('peopleList');
  if (list) list.insertAdjacentHTML('afterbegin', personFormHtml('street'));
  showToast('Add the person you met at the map center');
}

async function savePersonMet() {
  var first = (document.getElementById('personFirstName') || {}).value || '';
  first = first.trim();
  if (!first) { showToast('First name is required'); return; }
  var age = (document.getElementById('personAgeGroup') || {}).value || 'adult';
  if (SoulPeople.AGE_GROUPS.indexOf(age) === -1) { showToast('Record adults or teens only'); return; }
  var form = document.getElementById('personForm');
  var mode = form ? form.getAttribute('data-mode') : 'house';
  var house = currentHouseId ? houses.find(function (h) { return h.id === currentHouseId; }) : null;
  var lat = null, lng = null, homeHouseId = null, territoryIds = [];
  if (mode === 'street' && pendingStreetPerson) {
    lat = pendingStreetPerson.lat;
    lng = pendingStreetPerson.lng;
    territoryIds = territoryAccessForPoint(lat, lng);
  } else if (house) {
    homeHouseId = house.id;
    lat = house.lat;
    lng = house.lng;
    territoryIds = house.territoryIds || [];
    if (!canManageTerritories()) territoryIds = territoryAccessForPoint(house.lat, house.lng);
  }
  if (!territoryIds.length) {
    showToast('This person is not in an area assigned to you');
    return;
  }
  var payload = {
    firstName: first,
    lastName: ((document.getElementById('personLastName') || {}).value || '').trim(),
    approxAgeGroup: age,
    phone: ((document.getElementById('personPhone') || {}).value || '').trim(),
    email: '',
    notes: ((document.getElementById('personNotes') || {}).value || '').trim(),
    homeHouseId: homeHouseId,
    lat: lat,
    lng: lng,
    territoryIds: territoryIds,
    assignedUids: homeHouseId && house
      ? (house.assignedUids || []).slice()
      : SoulHouses.assignedUidsForTerritories(territoryIds, territories),
    metAt: firebase.firestore.FieldValue.serverTimestamp(),
    metByUids: [auth.currentUser.uid],
    metByNames: [(currentProfile && (currentProfile.name || currentProfile.email)) || 'Member'],
    followUpWanted: !!(document.getElementById('personFollowUp') && document.getElementById('personFollowUp').checked),
    prayerRequest: false,
    createdByUid: auth.currentUser.uid,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };
  try {
    var ref = await db.collection('soulWinningPeopleMet').add(payload);
    pendingStreetPerson = null;
    showToast('Person met saved');
    openPersonCard(ref.id);
  } catch (err) {
    showToast('Could not save person: ' + err.message);
  }
}

async function saveDecision(opts) {
  opts = opts || {};
  var typeEl = document.getElementById('decisionType');
  var type = typeEl ? typeEl.value : 'salvation';
  if (SoulPeople.DECISION_TYPES.indexOf(type) === -1) type = 'other';
  var house = opts.houseId ? houses.find(function (h) { return h.id === opts.houseId; }) : null;
  var person = opts.personMetId ? peopleMet.find(function (p) { return p.id === opts.personMetId; }) : null;
  var assigned = (house && house.assignedUids) || (person && person.assignedUids) || [];
  var territoryIds = (house && house.territoryIds) || (person && person.territoryIds) || [];
  if (!opts.houseId && !opts.personMetId) return null;
  try {
    var ref = await db.collection('soulWinningDecisions').add({
      personMetId: opts.personMetId || null,
      houseId: opts.houseId || null,
      type: type,
      notes: ((document.getElementById('visitNotes') || {}).value || '').trim(),
      decidedAt: firebase.firestore.FieldValue.serverTimestamp(),
      recordedByUids: [auth.currentUser.uid],
      recordedByNames: [(currentProfile && (currentProfile.name || currentProfile.email)) || 'Member'],
      outingId: null,
      assignedUids: (assigned || []).slice(),
      territoryIds: (territoryIds || []).slice(0, 4),
      createdByUid: auth.currentUser.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    return ref.id;
  } catch (err) {
    showToast('Could not save decision: ' + err.message);
    return null;
  }
}

function renderPeopleList() {
  var el = document.getElementById('peopleList');
  if (!el) return;
  var q = (document.getElementById('peopleSearch') || {}).value || '';
  var rows = peopleMet.filter(function (p) { return canAccessAssigned(p) && SoulPeople.matchesSearch(p, q); });
  el.innerHTML = rows.map(function (p) {
    return '<button type="button" class="lead-item person-link" onclick="openPersonCard(\'' + escapeJsSq(p.id) + '\')"><strong>' +
      escapeHtml(SoulPeople.personName(p)) + '</strong>' +
      (p.approxAgeGroup ? '<span class="age-pill">' + escapeHtml(p.approxAgeGroup) + '</span>' : '') +
      (p.followUpWanted ? '<div>Follow up</div>' : '') + '</button>';
  }).join('') || '<div class="empty-state">No people met yet.</div>';
}

function openPersonCard(id) {
  var person = peopleMet.find(function (p) { return p.id === id; });
  var sheet = document.getElementById('houseSheet');
  if (!person || !sheet) return;
  if (currentHouseId) personCardReturnHouseId = currentHouseId;
  currentPersonId = id;
  var house = person.homeHouseId ? houses.find(function (h) { return h.id === person.homeHouseId; }) : null;
  var badges = decisions.filter(function (d) { return d.personMetId === id || (person.homeHouseId && d.houseId === person.homeHouseId); })
    .map(function (d) { return '<span class="decision-badge">' + escapeHtml(SoulPeople.decisionLabel(d.type)) + '</span>'; }).join('');
  var mentions = houseVisits.filter(function (v) {
    return (v.notes || '').toLowerCase().indexOf(String(person.firstName || '').toLowerCase()) !== -1;
  }).map(function (v) {
    return '<div class="visit-item visit-mentions">' + escapeHtml(SoulHouses.outcomeLabel(v.outcome)) + ': ' + escapeHtml(v.notes || '') + '</div>';
  }).join('') || '<p class="visit-mentions-empty">No visit notes mention this person yet.</p>';
  var back = personCardReturnHouseId
    ? '<button type="button" class="btn-secondary menu-btn" id="personBackBtn" onclick="backFromPersonCard()">Back</button>'
    : '<button type="button" class="btn-secondary menu-btn" onclick="closePersonCard()">Close</button>';
  sheet.innerHTML =
    '<div class="house-sheet-card" id="personCard">' +
    '<div class="house-sheet-head"><h3>' + escapeHtml(SoulPeople.personName(person)) + '</h3>' + back + '</div>' +
    '<p>' + (person.approxAgeGroup ? '<span class="age-pill">' + escapeHtml(person.approxAgeGroup) + '</span>' : '') +
    (person.followUpWanted ? ' Follow-up wanted' : '') + '</p>' +
    (person.notes ? '<p class="visit-mentions">' + escapeHtml(person.notes) + '</p>' : '') +
    (house ? '<button type="button" class="menu-btn" onclick="openHouseById(\'' + escapeJsSq(house.id) + '\')">Open house: ' + escapeHtml(house.address || 'House') + '</button>' : '<p class="visit-mentions">Met on the street</p>') +
    badges +
    '<p class="visit-mentions">Visit history mentions</p>' + mentions +
    '</div>';
  sheet.classList.add('open');
  var personSheet = document.getElementById('personSheet');
  if (personSheet) personSheet.classList.remove('open');
}

function backFromPersonCard() {
  var houseId = personCardReturnHouseId;
  currentPersonId = null;
  personCardReturnHouseId = null;
  if (houseId) openHouseById(houseId);
  else closeHouseSheet();
}

function closePersonCard() {
  currentPersonId = null;
  personCardReturnHouseId = null;
  closeHouseSheet();
}

function outingName(uid) {
  var person = directory.find(function (p) { return p.uid === uid; });
  if (person) return person.name;
  if (currentProfile && auth.currentUser && uid === auth.currentUser.uid) return currentProfile.name || currentProfile.email || 'You';
  return 'Member';
}

function loadOutings() {
  if (!auth.currentUser) return;
  outingUnsubs.forEach(function (unsub) { try { unsub(); } catch (e) {} });
  outingUnsubs = [];
  var uid = auth.currentUser.uid;
  var queries = canManageTerritories()
    ? [db.collection('soulWinningOutings')]
    : [
        db.collection('soulWinningOutings').where('memberUids', 'array-contains', uid),
        db.collection('soulWinningOutings').where('leaderUids', 'array-contains', uid)
      ];
  var buckets = queries.map(function () { return []; });
  queries.forEach(function (q, idx) {
    outingUnsubs.push(q.onSnapshot(function (snap) {
      var rows = [];
      snap.forEach(function (doc) { rows.push(Object.assign({ id: doc.id }, doc.data())); });
      buckets[idx] = rows;
      var merged = {};
      buckets.forEach(function (list) { list.forEach(function (row) { merged[row.id] = row; }); });
      outings = Object.keys(merged).map(function (id) { return merged[id]; });
      outings.sort(function (a, b) {
        var am = a.startAt && a.startAt.toMillis ? a.startAt.toMillis() : new Date(a.startAt || 0).getTime();
        var bm = b.startAt && b.startAt.toMillis ? b.startAt.toMillis() : new Date(b.startAt || 0).getTime();
        return bm - am;
      });
      renderOutingsList();
      refreshOutingUnread();
      if (currentOutingId) renderOutingDetail(currentOutingId);
    }, function (err) { console.warn('outings', err); }));
  });
}

function refreshOutingUnread() {
  if (!auth.currentUser) return;
  var uid = auth.currentUser.uid;
  outings.forEach(function (outing) {
    Promise.all([
      db.collection('soulWinningChats').doc(outing.id).collection('messages').get(),
      db.collection('soulWinningChats').doc(outing.id).collection('reads').doc(uid).get()
    ]).then(function (pair) {
      var readAt = 0;
      if (pair[1].exists) {
        var read = pair[1].data() || {};
        readAt = window.TBCComms ? TBCComms.tsMillis(read.readAt) : new Date(read.readAt || 0).getTime();
      }
      var rows = [];
      pair[0].forEach(function (doc) { rows.push(doc.data()); });
      outingReads[outing.id] = SoulOutings.unreadCount(rows, readAt, uid);
      if (!currentOutingId) renderOutingsList();
    }).catch(function () {});
  });
}

function renderOutingsList() {
  var el = document.getElementById('outingsList');
  if (!el) return;
  if (currentOutingId) { el.hidden = true; return; }
  el.hidden = false;
  if (!outings.length) {
    el.innerHTML = '<div class="empty-state">No outings yet.</div>';
    return;
  }
  el.innerHTML = outings.map(function (outing) {
    var unread = outingReads[outing.id] || 0;
    var when = outing.startAt && outing.startAt.toDate ? outing.startAt.toDate() : new Date(outing.startAt || Date.now());
    return '<button type="button" class="outing-item person-link" onclick="openOuting(\'' + escapeJsSq(outing.id) + '\')">' +
      '<h3>' + escapeHtml(outing.title || 'Outing') + (unread ? '<span class="outing-unread">' + unread + '</span>' : '') + '</h3>' +
      teamChipsHtml((outing.territoryIds || [])[0]) +
      '<div>' + escapeHtml(SoulOutings.statusLabel(outing.status)) + ' · ' + escapeHtml(SoulOutings.formatWhen(outing.startAt || when)) + '</div>' +
      '</button>';
  }).join('');
}

function startOuting(territoryId) {
  if (!canManageTerritories()) return;
  var territory = territories.find(function (t) { return t.id === territoryId; });
  if (!territory) return;
  switchTab('outings');
  var form = document.getElementById('outingStartForm');
  var members = SoulOutings.defaultMemberUids(territory);
  form.hidden = false;
  form.innerHTML = '<div class="card">' +
    '<h3 style="margin-top:0">Start outing</h3>' +
    '<label for="outingTitle">Title</label>' +
    '<input id="outingTitle" value="' + escapeHtml((territory.name || 'Area') + ' outing') + '">' +
    '<label for="outingStartAt">Start time</label>' +
    '<input id="outingStartAt" type="datetime-local">' +
    '<label for="outingMeetingLabel">Meeting point</label>' +
    '<input id="outingMeetingLabel" placeholder="Church parking lot">' +
    '<p class="map-hint">Members start as the people assigned to this area. You can add or remove people after saving.</p>' +
    '<button type="button" class="menu-btn" onclick="saveNewOuting(\'' + escapeJsSq(territoryId) + '\')">Save outing</button>' +
    '<button type="button" class="btn-secondary menu-btn" onclick="cancelStartOuting()">Cancel</button>' +
    '</div>';
  form.setAttribute('data-members', JSON.stringify(members));
}

function cancelStartOuting() {
  var form = document.getElementById('outingStartForm');
  if (form) { form.hidden = true; form.innerHTML = ''; }
}

async function saveNewOuting(territoryId) {
  var territory = territories.find(function (t) { return t.id === territoryId; });
  if (!territory || !auth.currentUser) return;
  var title = ((document.getElementById('outingTitle') || {}).value || '').trim();
  if (!title) { showToast('Title is required'); return; }
  var startRaw = (document.getElementById('outingStartAt') || {}).value;
  var startAt = startRaw ? new Date(startRaw) : new Date();
  var label = ((document.getElementById('outingMeetingLabel') || {}).value || '').trim();
  var point = territory.points && territory.points[0] ? territory.points[0] : { lat: TBC[0], lng: TBC[1] };
  var members = SoulOutings.defaultMemberUids(territory);
  try {
    var ref = await db.collection('soulWinningOutings').add({
      territoryIds: [territoryId],
      title: title,
      startAt: startAt,
      meetingPoint: { label: label || 'Meeting point', lat: point.lat, lng: point.lng },
      leaderUids: [auth.currentUser.uid],
      memberUids: members,
      createdByUid: auth.currentUser.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      status: 'planned',
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    cancelStartOuting();
    openOuting(ref.id);
    showToast('Outing saved');
  } catch (err) {
    showToast('Could not save outing: ' + err.message);
  }
}

function openOuting(id) {
  currentOutingId = id;
  switchTab('outings');
  renderOutingDetail(id);
}

function closeOuting() {
  currentOutingId = null;
  if (outingChatUnsub) { try { outingChatUnsub(); } catch (e) {} outingChatUnsub = null; }
  var detail = document.getElementById('outingDetail');
  if (detail) { detail.hidden = true; detail.innerHTML = ''; }
  if (soulMap) soulMap.setMeetingPoint(null, null);
  renderOutingsList();
}

function renderOutingDetail(id) {
  var outing = outings.find(function (o) { return o.id === id; });
  var detail = document.getElementById('outingDetail');
  var list = document.getElementById('outingsList');
  if (!detail || !outing) return;
  var chatOpen = !!(document.getElementById('outingChatPanel') && !document.getElementById('outingChatPanel').hidden);
  if (list) list.hidden = true;
  detail.hidden = false;
  var manage = SoulOutings.canManageOuting(outing, currentProfile, auth.currentUser && auth.currentUser.uid);
  var when = outing.startAt && outing.startAt.toDate ? outing.startAt.toDate() : new Date(outing.startAt || Date.now());
  var meet = outing.meetingPoint || {};
  var members = (outing.memberUids || []).map(function (uid) {
    var remove = manage ? '<button type="button" class="btn-secondary menu-btn" onclick="removeOutingMember(\'' + escapeJsSq(uid) + '\')">Remove</button>' : '';
    return '<div class="outing-member-row"><span>' + escapeHtml(outingName(uid)) + '</span>' + remove + '</div>';
  }).join('');
  var add = manage
    ? '<label for="outingAddMember">Add person</label><select id="outingAddMember"><option value="">Choose a person</option>' +
      directory.map(function (p) { return '<option value="' + escapeHtml(p.uid) + '">' + escapeHtml(p.name) + '</option>'; }).join('') +
      '</select><button type="button" class="menu-btn" onclick="addOutingMember()">Add to outing</button>'
    : '';
  detail.innerHTML = '<button type="button" class="btn-secondary menu-btn" onclick="closeOuting()">Back to outings</button>' +
    '<div class="card"><h3 style="margin-top:0">' + escapeHtml(outing.title || 'Outing') + '</h3>' +
    teamChipsHtml((outing.territoryIds || [])[0]) +
    '<p>' + escapeHtml(SoulOutings.statusLabel(outing.status)) + ' · ' + escapeHtml(SoulOutings.formatWhen(outing.startAt || when)) + '</p>' +
    '<p><strong>Meeting point:</strong> ' + escapeHtml(meet.label || 'Not set') + '</p>' +
    '<button type="button" class="menu-btn" onclick="showOutingMeetingPoint()">Show meeting point on map</button>' +
    '<h3>Members</h3>' + (members || '<p>No members yet.</p>') + add +
    '<button type="button" class="menu-btn" onclick="openOutingChat()">Open chat</button></div>' +
    '<div id="outingChatPanel" hidden>' +
    '<div class="dm-messages" id="outingChatMessages"></div>' +
    '<div class="dm-composer" id="outingComposer">' +
    '<textarea id="outingChatInput" rows="1" maxlength="4000" placeholder="Type a message..." aria-label="Outing message"></textarea>' +
    '<button type="button" id="outingChatSend" onclick="sendOutingMessage()">Send</button></div></div>';
  if (chatOpen) {
    var panel = document.getElementById('outingChatPanel');
    if (panel) panel.hidden = false;
    renderOutingChat();
  }
}

function showOutingMeetingPoint() {
  var outing = outings.find(function (o) { return o.id === currentOutingId; });
  var meet = outing && outing.meetingPoint;
  if (!meet || meet.lat == null || meet.lng == null || !soulMap) { showToast('No meeting point on this outing'); return; }
  switchTab('map');
  soulMap.setMeetingPoint(meet.lat, meet.lng);
}

async function addOutingMember() {
  var outing = outings.find(function (o) { return o.id === currentOutingId; });
  var sel = document.getElementById('outingAddMember');
  var uid = sel && sel.value;
  if (!outing || !uid) return;
  var next = (outing.memberUids || []).slice();
  if (next.indexOf(uid) === -1) next.push(uid);
  try {
    await db.collection('soulWinningOutings').doc(outing.id).update({ memberUids: next, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
  } catch (err) { showToast('Could not update members: ' + err.message); }
}

async function removeOutingMember(uid) {
  var outing = outings.find(function (o) { return o.id === currentOutingId; });
  if (!outing) return;
  var next = (outing.memberUids || []).filter(function (id) { return id !== uid; });
  try {
    await db.collection('soulWinningOutings').doc(outing.id).update({ memberUids: next, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
  } catch (err) { showToast('Could not update members: ' + err.message); }
}

function openOutingChat() {
  var panel = document.getElementById('outingChatPanel');
  if (panel) panel.hidden = false;
  listenOutingChat(currentOutingId);
}

function listenOutingChat(outingId) {
  if (!outingId) return;
  if (outingChatUnsub) { try { outingChatUnsub(); } catch (e) {} }
  outingChatUnsub = db.collection('soulWinningChats').doc(outingId).collection('messages').orderBy('createdAt').onSnapshot(function (snap) {
    outingMessages = [];
    snap.forEach(function (doc) {
      var row = Object.assign({ id: doc.id }, doc.data());
      row.ms = window.TBCComms ? TBCComms.tsMillis(row.createdAt) : new Date(row.createdAt || 0).getTime();
      outingMessages.push(row);
    });
    if (window.TBCComms && TBCComms.sortMsgs) outingMessages = TBCComms.sortMsgs(outingMessages);
    renderOutingChat();
    markOutingChatRead(outingId);
  }, function (err) { showToast('Could not load chat: ' + err.message); });
}

function renderOutingChat() {
  var box = document.getElementById('outingChatMessages');
  if (!box) return;
  var myUid = auth.currentUser && auth.currentUser.uid;
  var escape = (window.TBCComms && TBCComms.escapeHtml) || escapeHtml;
  if (!outingMessages.length) {
    box.innerHTML = '<p class="dm-empty">No messages yet. Say hello!</p>';
    return;
  }
  box.innerHTML = outingMessages.map(function (m) {
    var mine = m.senderId === myUid;
    var ms = window.TBCComms ? TBCComms.tsMillis(m.createdAt) : new Date(m.createdAt || Date.now()).getTime();
    var unsend = mine ? '<button type="button" class="btn-secondary menu-btn" onclick="unsendOutingMessage(\'' + escapeJsSq(m.id) + '\')">Unsend</button>' : '';
    return '<div class="message ' + (mine ? 'sent' : 'received') + '">' +
      '<strong>' + escape(m.senderName || 'Member') + '</strong>' +
      '<div class="dm-msg-text">' + escape(m.text || '') + '</div>' +
      '<div class="dm-msg-time">' + escape(SoulOutings.formatWhen(ms || Date.now())) + '</div>' +
      unsend + '</div>';
  }).join('');
  box.scrollTop = box.scrollHeight;
}

async function sendOutingMessage() {
  var input = document.getElementById('outingChatInput');
  var text = input ? input.value.trim() : '';
  if (!text || !currentOutingId || !auth.currentUser) return;
  if (text.length > 4000) { showToast('Message is too long'); return; }
  var clientId = window.TBCComms ? TBCComms.newClientId() : ('LOADTEST-' + Date.now());
  try {
    await db.collection('soulWinningChats').doc(currentOutingId).collection('messages').doc(clientId).set({
      senderId: auth.currentUser.uid,
      senderName: (currentProfile && (currentProfile.name || currentProfile.email)) || 'Member',
      text: text,
      clientId: clientId,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    input.value = '';
  } catch (err) {
    showToast('Could not send message: ' + err.message);
  }
}

async function unsendOutingMessage(msgId) {
  if (!currentOutingId) return;
  try {
    await db.collection('soulWinningChats').doc(currentOutingId).collection('messages').doc(msgId).delete();
  } catch (err) {
    showToast('Could not unsend: ' + err.message);
  }
}

async function markOutingChatRead(outingId) {
  if (!auth.currentUser || !outingId || outingReadMarked[outingId]) return;
  outingReadMarked[outingId] = true;
  try {
    await db.collection('soulWinningChats').doc(outingId).collection('reads').doc(auth.currentUser.uid).set({
      uid: auth.currentUser.uid,
      readAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    outingReads[outingId] = 0;
  } catch (err) {
    outingReadMarked[outingId] = false;
    console.warn('outing read', err);
  }
}

function teamChipsHtml(territoryId) {
  if (!territoryId) return '';
  return teams.filter(function (team) {
    return (team.territoryIds || []).indexOf(territoryId) !== -1;
  }).map(function (team) {
    var color = team.color ? ' style="border:2px solid ' + escapeHtml(team.color) + '"' : '';
    return '<span class="team-chip"' + color + '>' + escapeHtml(team.name || 'Team') + '</span>';
  }).join('');
}

function loadTeams() {
  if (!auth.currentUser) return;
  teamUnsubs.forEach(function (unsub) { try { unsub(); } catch (e) {} });
  teamUnsubs = [];
  var uid = auth.currentUser.uid;
  var queries = canManageTerritories()
    ? [db.collection('soulWinningTeams')]
    : [
        db.collection('soulWinningTeams').where('memberUids', 'array-contains', uid),
        db.collection('soulWinningTeams').where('leaderUids', 'array-contains', uid)
      ];
  var buckets = queries.map(function () { return []; });
  queries.forEach(function (q, idx) {
    teamUnsubs.push(q.onSnapshot(function (snap) {
      var rows = [];
      snap.forEach(function (doc) { rows.push(Object.assign({ id: doc.id }, doc.data())); });
      buckets[idx] = rows;
      var merged = {};
      buckets.forEach(function (list) { list.forEach(function (row) { merged[row.id] = row; }); });
      teams = Object.keys(merged).map(function (id) { return merged[id]; });
      renderTeamsList();
      renderTerritoriesList();
      renderOutingsList();
    }, function (err) { console.warn('teams', err); }));
  });
}

function renderTeamsList() {
  var el = document.getElementById('teamsList');
  if (!el) return;
  var create = canManageTerritories()
    ? '<button type="button" class="menu-btn" id="newTeamBtn" onclick="openTeamEditor()">New team</button>'
    : '';
  if (!teams.length) {
    el.innerHTML = create + '<div class="empty-state">No teams yet.</div>';
    return;
  }
  el.innerHTML = create + teams.map(function (team) {
    return '<div class="territory-item" data-team-id="' + escapeHtml(team.id) + '">' +
      '<h3>' + escapeHtml(team.name || 'Team') + '</h3>' +
      '<p>' + escapeHtml((team.memberUids || []).length + ' members') + '</p>' +
      '<button type="button" class="menu-btn" onclick="openTeamEditor(\'' + escapeJsSq(team.id) + '\')">Edit team</button>' +
      '</div>';
  }).join('');
}

function openTeamEditor(teamId) {
  if (!canManageTerritories() && !teamId) return;
  editingTeamId = teamId || null;
  var team = teams.find(function (t) { return t.id === teamId; }) || { name: '', leaderUids: [], memberUids: [], territoryIds: [], color: '#4f7394' };
  var editor = document.getElementById('teamEditor');
  if (!editor) return;
  editor.hidden = false;
  var manager = canManageTerritories();
  var people = manager ? directory.map(function (p) {
    var checked = (team.memberUids || []).indexOf(p.uid) !== -1 ? ' checked' : '';
    return '<label class="check-row"><input type="checkbox" class="team-member" value="' + escapeHtml(p.uid) + '"' + checked + '> <span>' + escapeHtml(p.name) + '</span></label>';
  }).join('') : '';
  var leaders = directory.map(function (p) {
    var selected = (team.leaderUids || [])[0] === p.uid ? ' selected' : '';
    return '<option value="' + escapeHtml(p.uid) + '"' + selected + '>' + escapeHtml(p.name) + '</option>';
  }).join('');
  var areas = territories.map(function (t) {
    var selected = (team.territoryIds || []).indexOf(t.id) !== -1 ? ' selected' : '';
    return '<option value="' + escapeHtml(t.id) + '"' + selected + '>' + escapeHtml(t.name || 'Area') + '</option>';
  }).join('');
  editor.innerHTML = '<h3 style="margin-top:0">' + (teamId ? 'Edit team' : 'New team') + '</h3>' +
    '<label for="teamName">Team name</label><input id="teamName" maxlength="60" value="' + escapeHtml(team.name || '') + '">' +
    (manager ? '<label for="teamLeader">Leader</label><select id="teamLeader"><option value="">Choose a leader</option>' + leaders + '</select>' : '') +
    '<label for="teamColor">Color</label><input id="teamColor" value="' + escapeHtml(team.color || '#4f7394') + '">' +
    (manager ? '<label for="teamArea">Area</label><select id="teamArea"><option value="">No area</option>' + areas + '</select>' : '') +
    (manager ? '<p class="map-hint">Members</p>' + people : '<p class="map-hint">A manager chooses team members.</p>') +
    '<button type="button" class="menu-btn" onclick="saveTeam()">Save team</button>' +
    (teamId && manager ? '<button type="button" class="btn-secondary menu-btn" onclick="assignTeamToArea()">Assign team to area</button>' : '');
}

async function saveTeam() {
  if (!auth.currentUser) return;
  var name = ((document.getElementById('teamName') || {}).value || '').trim();
  var color = ((document.getElementById('teamColor') || {}).value || '').trim();
  if (!name || name.length > 60) { showToast('Team name must be 1 to 60 characters'); return; }
  if (!canManageTerritories()) {
    if (!editingTeamId) return;
    try {
      await db.collection('soulWinningTeams').doc(editingTeamId).update({
        name: name,
        color: color || null,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      showToast('Team saved');
      openTeamEditor(editingTeamId);
    } catch (err) {
      showToast('Could not save team: ' + err.message);
    }
    return;
  }
  var leader = ((document.getElementById('teamLeader') || {}).value || '').trim();
  var area = ((document.getElementById('teamArea') || {}).value || '').trim();
  var members = Array.prototype.map.call(document.querySelectorAll('.team-member:checked'), function (el) { return el.value; });
  if (!leader) { showToast('Choose a team leader'); return; }
  if (members.indexOf(leader) === -1) members.push(leader);
  var payload = {
    name: name,
    leaderUids: [leader],
    memberUids: members.slice(0, 50),
    territoryIds: area ? [area] : [],
    color: color || null,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };
  try {
    if (editingTeamId) {
      await db.collection('soulWinningTeams').doc(editingTeamId).update(payload);
    } else {
      payload.createdByUid = auth.currentUser.uid;
      payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      var ref = await db.collection('soulWinningTeams').add(payload);
      editingTeamId = ref.id;
    }
    showToast('Team saved');
    openTeamEditor(editingTeamId);
  } catch (err) {
    showToast('Could not save team: ' + err.message);
  }
}

async function assignTeamToArea() {
  var team = teams.find(function (t) { return t.id === editingTeamId; });
  var areaId = ((document.getElementById('teamArea') || {}).value || (team && team.territoryIds && team.territoryIds[0]) || '');
  var territory = territories.find(function (t) { return t.id === areaId; });
  if (!team || !territory || !canManageTerritories()) { showToast('Choose an area first'); return; }
  var people = (territory.assignedPeople || []).slice();
  var uids = (territory.assignedUids || []).slice();
  var added = [];
  (team.memberUids || []).concat(team.leaderUids || []).forEach(function (uid) {
    if (!uid || uids.indexOf(uid) !== -1) return;
    var person = directory.find(function (p) { return p.uid === uid; });
    people.push({ uid: uid, name: (person && person.name) || 'Member', responseStatus: 'pending' });
    uids.push(uid);
    added.push({ uid: uid, name: (person && person.name) || 'Member' });
  });
  try {
    await db.collection('soulWinningTerritories').doc(territory.id).update({
      assignedPeople: people,
      assignedUids: uids,
      teamId: team.id
    });
    for (var i = 0; i < added.length; i++) {
      await db.collection('soulWinningAssignments').add({
        territoryId: territory.id,
        territoryName: territory.name || 'Area',
        assignedToUid: added[i].uid,
        assignedToName: added[i].name,
        status: 'pending',
        notes: '',
        createdByUid: auth.currentUser.uid,
        createdByName: (currentProfile && (currentProfile.name || currentProfile.email)) || 'Leader',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    }
    await resyncTerritoryHouseAccess(territory.id, uids);
    showToast(added.length ? ('Added ' + added.length + ' team members to the area') : 'Team members are already on this area');
  } catch (err) {
    showToast('Could not assign team: ' + err.message);
  }
}

document.addEventListener('DOMContentLoaded', function () {
  var em = document.getElementById('editModal');
  if (em) em.addEventListener('click', function (e) {
    if (e.target === this) closeEditModal();
  });
  var tm = document.getElementById('territoryModal');
  if (tm) tm.addEventListener('click', function (e) {
    if (e.target === this) cancelTerritoryDraw();
  });
});
