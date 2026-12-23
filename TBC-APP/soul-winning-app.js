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
  if (canManageTerritories()) {
    var tools = document.getElementById('mapTools');
    if (tools) tools.classList.add('visible');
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
  showToast(straightLineDraw ? 'Straight-line mode: tap corners, then Finish area' : 'Tap streets to snap the area, then Finish area');
}

function toggleStraightLineDraw() {
  straightLineDraw = !straightLineDraw;
  if (soulMap) soulMap.setStraightLine(straightLineDraw);
  var btn = document.getElementById('straightLineToggle');
  if (btn) btn.classList.toggle('active', straightLineDraw);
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
  var corridor = window.SoulStreets ? SoulStreets.corridorFromPoints(pts) : null;
  if (corridor) payload.corridorGeoJSON = corridor;
  try {
    await db.collection('soulWinningTerritories').doc(id).update(payload);
    showToast('Area re-snapped to streets');
  } catch (err) {
    showToast('Could not update area: ' + err.message);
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
}

function cancelTerritoryDrawMode() {
  if (soulMap) soulMap.cancelDraw();
  pendingShape = null;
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
      territories.push(Object.assign({ id: doc.id }, doc.data()));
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
  document.getElementById('filterAll').classList.toggle('active', mode === 'all');
  document.getElementById('filterMine').classList.toggle('active', mode === 'mine');
  renderTerritoriesList();
  renderTerritoriesOnMap();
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
      ? '<button type="button" class="btn-secondary menu-btn" style="margin-top:8px" onclick="resnapTerritory(\'' + escapeJsSq(t.id) + '\')">Re-snap to streets</button>' +
        '<button type="button" class="btn-secondary menu-btn" style="margin-top:8px" onclick="deleteTerritory(\'' + escapeJsSq(t.id) + '\')">Remove area</button>'
      : '';
    return '<div class="territory-item">' +
      '<h3>' + escapeHtml(t.name || 'Area') + mine + '</h3>' +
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
    try { await resyncTerritoryHouseAccess(ref.id, terrSelected.map(function (p) { return p.uid; })); } catch (e) { console.warn('house access resync', e); }
    showToast('Area assigned — notifications sent');
    var corridor = window.SoulStreets ? SoulStreets.corridorFromPoints(pendingShape) : null;
    if (corridor) {
      try { await ref.update({ corridorGeoJSON: corridor }); } catch (e) { console.warn('corridor', e); }
    }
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
    await db.collection('soulWinningTerritories').doc(id).delete();
    try {
      var rs = await db.collection('soulWinningAssignments').where('territoryId', '==', id).get();
      var batch = db.batch();
      rs.forEach(function (doc) { batch.delete(doc.ref); });
      await batch.commit();
    } catch (e) { console.warn(e); }
    showToast('Area removed');
  } catch (err) {
    showToast('Error: ' + err.message);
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

function renderMyAssignments() {
  var section = document.getElementById('my-assignments-section');
  var list = document.getElementById('my-assignments-list');
  if (!section || !list) return;
  if (!myAssignments.length) {
    section.style.display = 'none';
    list.innerHTML = '';
    return;
  }
  section.style.display = 'block';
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

async function commitHouseAssignedUidUpdates(updates) {
  var chunks = SoulHouses.chunkItems(updates, 450);
  for (var c = 0; c < chunks.length; c++) {
    var batch = db.batch();
    chunks[c].forEach(function (item) {
      batch.update(db.collection('soulWinningHouses').doc(item.id), {
        assignedUids: item.assignedUids,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    });
    await batch.commit();
  }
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
  return updates.length;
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
    showToast(updates.length ? ('Updated house access on ' + updates.length + ' houses') : 'House access already up to date');
  } catch (err) {
    showToast('Could not backfill house access: ' + err.message);
  }
}

function houseFeatures() {
  return houses.filter(function (h) { return h.lat != null && h.lng != null && canAccessHouse(h); }).map(function (h) {
    return {
      type: 'Feature',
      properties: {
        id: h.id,
        outcome: h.lastOutcome || '',
        color: SoulHouses.outcomeColor(h.lastOutcome)
      },
      geometry: { type: 'Point', coordinates: [h.lng, h.lat] }
    };
  });
}

function renderHousePins() {
  if (soulMap) soulMap.setHouses(houseFeatures());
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
  var territoryIds = SoulHouses.territoryIdsForPoint(lat, lng, territories);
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
  houseVisits = [];
  houseHistoryOpen = false;
  var sheet = document.getElementById('houseSheet');
  if (sheet) sheet.classList.remove('open');
}

function toggleHouseHistory() {
  houseHistoryOpen = !houseHistoryOpen;
  refreshOpenHouse();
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
    '</div>' +
    '<button type="button" class="btn-secondary menu-btn" id="toggleHistoryBtn" onclick="toggleHouseHistory()">' +
    (houseHistoryOpen ? 'Hide history' : 'Visit history') + '</button>' +
    '<div id="houseHistory" class="house-history"' + (houseHistoryOpen ? '' : ' hidden') + '>' + historyHtml + '</div>' +
    '</div>';
  sheet.classList.add('open');
}

async function logHouseVisit(outcome) {
  if (!currentHouseId || SoulHouses.OUTCOMES.indexOf(outcome) === -1) return;
  var notesEl = document.getElementById('visitNotes');
  var notes = notesEl ? notesEl.value.trim() : '';
  var house = houses.find(function (h) { return h.id === currentHouseId; }) || { id: currentHouseId };
  var visitorName = (currentProfile && (currentProfile.name || currentProfile.email)) || 'Member';
  var visit = {
    outcome: outcome,
    notes: notes,
    visitorUids: [auth.currentUser.uid],
    visitorNames: [visitorName],
    outingId: null,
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
