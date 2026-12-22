const MINISTRY_CHATS = ['Whole Church', 'Music Ministry', 'Sentry', 'Nursery', 'Media'];
        // Ministries a person can lead (calendar + Soul Winning map areas)
        const LEADER_MINISTRIES = ['Whole Church', 'Music Ministry', 'Sentry', 'Nursery', 'Media', 'Soul Winning'];
        const storage = firebase.storage();
        var allAdminUsers = [];

// Escape user-controlled text before putting it into innerHTML (stored XSS fix).
function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeUrl(url) {
  var s = String(url == null ? '' : url).trim();
  if (!s) return '';
  var probe = s.replace(/[\u0000-\u0020\u007f]+/g, '');
  if (/^https?:\/\//i.test(probe)) return s;
  if (/^[a-z][a-z0-9+.\-]*:/i.test(probe) || probe.indexOf('//') === 0) return '';
  return s;
}

        var adminSavedNotice = null; // success message to restore after the list re-renders
        var adminSavingUids = {};

        function filterAdminUsers() {
            const container = document.getElementById('users-list');
            const countEl = document.getElementById('adminSearchCount');
            const q = ((document.getElementById('adminSearch') || {}).value || '').trim().toLowerCase();
            if (!container) return;
            container.innerHTML = '';
            var shown = 0;
            allAdminUsers.forEach(function(user) {
                var name = (user.name || '').toLowerCase();
                var email = (user.email || '').toLowerCase();
                var phone = (user.phone || '').toLowerCase();
                if (!q || name.indexOf(q) !== -1 || email.indexOf(q) !== -1 || phone.indexOf(q) !== -1) {
                    var card = createUserCard(user);
                    container.appendChild(card);
                    if (adminSavedNotice && adminSavedNotice.uid === user.uid && window.TBCForm) {
                        window.TBCForm.status('user-status-' + user.uid, adminSavedNotice.text, 'success');
                    }
                    shown++;
                }
            });
            if (countEl) {
                if (!allAdminUsers.length) countEl.textContent = '';
                else if (!q) countEl.textContent = allAdminUsers.length + ' member' + (allAdminUsers.length === 1 ? '' : 's');
                else countEl.textContent = shown + ' of ' + allAdminUsers.length + ' match' + (shown === 1 ? '' : 'es');
            }
            if (!shown) {
                container.innerHTML = q
                    ? '<p class="hint">No members match "' + escapeHtml(q) + '".</p>'
                    : '<p class="hint">No users found.</p>';
            }
        }

        async function loadUsers() {
            const container = document.getElementById('users-list');
            container.innerHTML = 'Loading users...';
            try {
                const snapshot = await db.collection('users').get();
                var groupsByUid = {};
                try {
                    const gsnap = await db.collection('musicGroups').get();
                    gsnap.forEach(function(doc) {
                        var d = doc.data() || {};
                        var name = (d.name || '').trim();
                        if (!name) return;
                        var uids = d.memberUids || [];
                        if ((!uids || !uids.length) && Array.isArray(d.members)) {
                            uids = d.members.map(function(m){ return m.uid; }).filter(Boolean);
                        }
                        uids.forEach(function(uid) {
                            if (!groupsByUid[uid]) groupsByUid[uid] = [];
                            if (groupsByUid[uid].indexOf(name) === -1) groupsByUid[uid].push(name);
                        });
                    });
                } catch (ge) { console.warn('musicGroups load for admin', ge); }

                allAdminUsers = [];
                if (snapshot.empty) {
                    container.innerHTML = 'No users found in the database.';
                    var countEl = document.getElementById('adminSearchCount');
                    if (countEl) countEl.textContent = '';
                    return;
                }
                snapshot.forEach(function(doc) {
                    const user = { uid: doc.id, ...doc.data() };
                    var fromProfile = Array.isArray(user.musicGroupNames) ? user.musicGroupNames.filter(Boolean) : [];
                    var fromGroups = groupsByUid[user.uid] || [];
                    var merged = fromProfile.slice();
                    fromGroups.forEach(function(n) {
                        if (merged.indexOf(n) === -1) merged.push(n);
                    });
                    user.musicGroupNames = merged;
                    allAdminUsers.push(user);
                });
                allAdminUsers.sort(function(a, b) {
                    return (a.name || a.email || '').localeCompare(b.name || b.email || '');
                });
                filterAdminUsers();
            } catch (err) {
                console.error('loadUsers error', err);
                container.innerHTML = 'Error loading users: ' + escapeHtml(err.message);
            }
        }

        function createUserCard(user) {
            const div = document.createElement('div');
            div.className = 'user-card ' + (user.approved ? 'approved' : 'pending');
            // ux/admin-readability: status in words (plus the card tint), not color alone.
            const statusBadge = user.approved
                ? '<span class="status-badge is-approved"><span class="status-icon" aria-hidden="true">\u2713</span>Approved</span>'
                : '<span class="status-badge is-pending"><span class="status-icon" aria-hidden="true">\u23f3</span>Pending approval</span>';
            div.dataset.uid = user.uid;

            const userMinistries = user.ministries || ['Whole Church'];
            const leaderOf = user.leaderOf || [];

            let ministryHTML = '<div class="ministry-checkboxes">';
            MINISTRY_CHATS.forEach(chat => {
                const checked = userMinistries.includes(chat) ? 'checked' : '';
                const disabled = chat === 'Whole Church' ? 'disabled' : '';
                ministryHTML += `
                    <label>
                        <input type="checkbox" data-field="ministries" data-uid="${user.uid}" value="${chat}" ${checked} ${disabled}>
                        ${chat}
                    </label>`;
            });
            ministryHTML += '</div>';

            let leaderHTML = '<div class="ministry-checkboxes">';
            LEADER_MINISTRIES.forEach(chat => {
                const checked = leaderOf.includes(chat) ? 'checked' : '';
                leaderHTML += `
                    <label>
                        <input type="checkbox" data-field="leaderOf" data-uid="${user.uid}" value="${chat}" ${checked}>
                        ${chat}
                    </label>`;
            });
            leaderHTML += '</div>';

            const joinedVal = escapeHtml(user.churchJoinedYear || (user.churchJoinedDate ? String(user.churchJoinedDate).slice(0,4) : ''));
            const birthdayVal = escapeHtml(user.birthday || '');
            const phoneVal = escapeHtml(user.phone || '');
            const addressVal = escapeHtml(user.address || '');
            const nameVal = escapeHtml(user.name || '');

            let profileHTML = '<div class="profile-fields">';
            profileHTML += '<label class="section-label" style="margin-top:0">Member info (admin can edit)</label>';
            profileHTML += '<label class="section-label" for="name-' + user.uid + '" style="margin-top:6px;font-weight:500">Name <span class="tbc-req" aria-hidden="true">*</span></label>';
            profileHTML += '<input class="role-select" type="text" id="name-' + user.uid + '" value="' + nameVal + '" placeholder="Full name">';
            profileHTML += '<label class="section-label" for="birthday-' + user.uid + '" style="font-weight:500">Birthday</label>';
            profileHTML += '<input class="role-select" type="date" id="birthday-' + user.uid + '" value="' + birthdayVal + '">';
            profileHTML += '<label class="section-label" for="joined-' + user.uid + '" style="font-weight:500">Year Joined Church</label>';
            profileHTML += '<input class="role-select" type="number" id="joined-' + user.uid + '" min="1900" max="2100" step="1" placeholder="e.g. 2015" value="' + joinedVal + '">';
            profileHTML += '<label class="section-label" for="phone-' + user.uid + '" style="font-weight:500">Phone</label>';
            profileHTML += '<input class="role-select" type="tel" id="phone-' + user.uid + '" value="' + phoneVal + '" placeholder="Phone">';
            profileHTML += '<label class="section-label" for="address-' + user.uid + '" style="font-weight:500">Address</label>';
            profileHTML += '<input class="role-select" type="text" id="address-' + user.uid + '" value="' + addressVal + '" placeholder="Address">';

            var songs = Array.isArray(user.songs) ? user.songs.filter(Boolean) : [];
            var groupNames = Array.isArray(user.musicGroupNames) ? user.musicGroupNames.filter(Boolean) : [];
            var photoURL = user.photoURL || '';

            profileHTML += '<label class="section-label" style="margin-top:10px">Profile photo</label>';
            profileHTML += '<div class="admin-avatar-row">';
            if (photoURL) {
                profileHTML += '<img class="admin-avatar" data-fallback="avatar" data-fallback-name="' + escapeHtml(user.name || '') + '" id="avatar-img-' + user.uid + '" src="' + escapeHtml(safeUrl(photoURL)) + '" alt="Photo">';
            } else {
                profileHTML += '<div class="admin-avatar-placeholder" id="avatar-ph-' + user.uid + '">No<br>photo</div>';
                profileHTML += '<img class="admin-avatar" id="avatar-img-' + user.uid + '" src="" alt="Photo" style="display:none">';
            }
            profileHTML += '<div style="flex:1">';
            profileHTML += '<input type="file" accept="image/*" aria-label="Choose a profile photo for ' + escapeHtml(user.name || 'this member') + '" id="photo-file-' + user.uid + '" onchange="adminUploadPhoto(\'' + user.uid + '\', this)">';
            profileHTML += '<div class="photo-status" id="photo-status-' + user.uid + '" role="status" aria-live="polite"></div>';
            profileHTML += '<input type="hidden" id="photoURL-' + user.uid + '" value="' + escapeHtml(photoURL) + '">';
            profileHTML += '</div></div>';

            profileHTML += '<label class="section-label" for="songs-' + user.uid + '">Songs (one per line)</label>';
            profileHTML += '<p class="hint" style="margin-top:0">These are songs this person can sing. Edit freely — as many as you want.</p>';
            profileHTML += '<textarea class="admin-edit-area" id="songs-' + user.uid + '" rows="5" placeholder="Amazing Grace\nHow Great Thou Art">' + songs.map(function(s){ return escapeHtml(s); }).join('\n') + '</textarea>';

            profileHTML += '<label class="section-label" for="groups-' + user.uid + '">Music groups (unlimited — one per line)</label>';
            profileHTML += '<p class="hint" style="margin-top:0">Add as many groups as needed, same as songs. Example: Reese Family, Youth Trio, Choir.</p>';
            profileHTML += '<textarea class="admin-edit-area" id="groups-' + user.uid + '" rows="5" placeholder="Reese Family\nYouth Trio\nChoir">' + groupNames.map(function(s){ return escapeHtml(s); }).join('\n') + '</textarea>';

            profileHTML += '</div>';

            const roleBadge = user.role === 'admin'
                ? '<span class="badge admin">Admin</span>'
                : (user.role === 'leader' ? '<span class="badge leader">Leader</span>' : '');

            div.innerHTML = `
                <div class="user-header">
                    <div>
                        <div class="user-name">${escapeHtml(user.name || 'No name')}${roleBadge}</div>
                        <div class="user-email">${escapeHtml(user.email || '')}</div>
                        <div class="status-badges">${statusBadge}</div>
                    </div>
                    <div class="user-meta">
                        <div><strong>Role:</strong> ${escapeHtml(user.role || 'member')}</div>
                        ${leaderOf.length ? `<div class="user-leads"><strong>Leads:</strong> ${escapeHtml(leaderOf.join(', '))}</div>` : ''}
                    </div>
                </div>

                ${profileHTML}

                <label class="section-label" for="role-${user.uid}">Role</label>
                <select class="role-select" id="role-${user.uid}" data-original-role="${escapeHtml(user.role || 'member')}" onchange="toggleLeaderSection('${user.uid}')">
                    <option value="member" ${user.role === 'member' ? 'selected' : ''}>Member (Regular User)</option>
                    <option value="leader" ${user.role === 'leader' ? 'selected' : ''}>Leader</option>
                    <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>Admin</option>
                </select>

                <label class="section-label">Ministry Chats (what they can see in chat)</label>
                <p class="hint">Whole Church is always included.</p>
                ${ministryHTML}

                <div class="leader-box" id="leader-section-${user.uid}" style="display:${user.role === 'leader' || user.role === 'admin' || leaderOf.length ? 'block' : 'none'};">
                    <label class="section-label" style="margin-top:0;">Leader of</label>
                    <p class="hint">Check ministries they lead. Calendar ministries can create events. <strong>Soul Winning</strong> lets them draw and assign map areas.</p>
                    ${leaderHTML}
                </div>

                <label class="section-label" for="approved-${user.uid}">Approval Status</label>
                <select class="role-select" id="approved-${user.uid}">
                    <option value="true" ${user.approved ? 'selected' : ''}>Approved</option>
                    <option value="false" ${!user.approved ? 'selected' : ''}>Pending Approval</option>
                </select>
                <p class="hint" id="approved-note-${user.uid}" style="display:none;">Promoting a member to Leader or Admin approves them automatically when saved.</p>

                <button class="save-btn" id="save-user-${user.uid}" onclick="saveUser('${user.uid}')">Save Changes</button>
                <p class="tbc-form-status" id="user-status-${user.uid}" role="status" aria-live="polite" style="display:none"></p>
            `;
            return div;
        }

        window.adminUploadPhoto = async function(uid, input) {
            const status = document.getElementById('photo-status-' + uid);
            const file = input && input.files && input.files[0];
            if (!file) return;
            if (!file.type || file.type.indexOf('image/') !== 0) {
                if (status) status.textContent = 'Please choose an image file.';
                return;
            }
            try {
                if (status) status.textContent = 'Uploading…';
                const blob = await new Promise(function(resolve, reject) {
                    const reader = new FileReader();
                    reader.onerror = function() { reject(new Error('Could not read photo')); };
                    reader.onload = function() {
                        const img = new Image();
                        img.onerror = function() { reject(new Error('Could not load photo')); };
                        img.onload = function() {
                            const max = 1200;
                            let w = img.width, h = img.height;
                            if (w > max || h > max) {
                                if (w > h) { h = Math.round(h * max / w); w = max; }
                                else { w = Math.round(w * max / h); h = max; }
                            }
                            const canvas = document.createElement('canvas');
                            canvas.width = w; canvas.height = h;
                            const ctx = canvas.getContext('2d');
                            ctx.drawImage(img, 0, 0, w, h);
                            canvas.toBlob(function(b) {
                                if (!b) reject(new Error('Could not process photo'));
                                else resolve(b);
                            }, 'image/jpeg', 0.85);
                        };
                        img.src = reader.result;
                    };
                    reader.readAsDataURL(file);
                });
                const path = 'profile-pics/' + uid + '/avatar.jpg';
                const ref = storage.ref(path);
                await ref.put(blob, { contentType: 'image/jpeg' });
                const url = await ref.getDownloadURL();
                await db.collection('users').doc(uid).set({
                    photoURL: url,
                    photoPath: path,
                    photoUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
                const hidden = document.getElementById('photoURL-' + uid);
                if (hidden) hidden.value = url;
                const imgEl = document.getElementById('avatar-img-' + uid);
                const ph = document.getElementById('avatar-ph-' + uid);
                if (imgEl) { imgEl.src = url; imgEl.style.display = 'block'; }
                if (ph) ph.style.display = 'none';
                if (status) status.textContent = 'Photo saved.';
            } catch (err) {
                // Friendly message for Storage/network failures; the real error goes to the console.
                var msg = (window.TBCImgFallback ? window.TBCImgFallback.friendlyUploadError(err, 'Admin profile photo upload failed') : (console.error(err), 'Photo uploads are temporarily unavailable. Please try again later.'));
                if (status) { status.textContent = msg; status.setAttribute('role', 'alert'); }
                else alert(msg);
                if (input) input.value = '';
            }
        };

        // When the role dropdown changes a member to Leader or Admin, select
        // Approved and say so. The field is never locked, so an existing leader
        // or admin can still be set back to Pending (suspended).
        function syncApprovedWithRole(uid) {
            const roleEl = document.getElementById('role-' + uid);
            const approvedEl = document.getElementById('approved-' + uid);
            const note = document.getElementById('approved-note-' + uid);
            if (!roleEl || !approvedEl) return;
            const previousRole = roleEl.getAttribute('data-original-role') || 'member';
            const helper = window.TBCAdminUserUpdate;
            const promoted = helper ? helper.isPromotion(previousRole, roleEl.value)
                                    : (previousRole !== 'leader' && previousRole !== 'admin' && (roleEl.value === 'leader' || roleEl.value === 'admin'));
            if (promoted) approvedEl.value = 'true';
            if (note) note.style.display = promoted ? 'block' : 'none';
        }

        window.toggleLeaderSection = function(uid) {
            const role = document.getElementById('role-' + uid).value;
            const section = document.getElementById('leader-section-' + uid);
            if (section) {
                if (role === 'leader' || role === 'admin') section.style.display = 'block';
            }
            syncApprovedWithRole(uid);
        };

        window.saveUser = async function(uid) {
            const F = window.TBCForm;
            const saveBtn = document.getElementById('save-user-' + uid);
            if (adminSavingUids[uid] || (F && F.isBusy(saveBtn))) return; // no double-submits
            adminSavedNotice = null;
            if (F) F.clearStatus('user-status-' + uid);
            const role = document.getElementById('role-' + uid).value;
            const approvedEl = document.getElementById('approved-' + uid);
            const approved = approvedEl ? approvedEl.value === 'true' : false;

            const ministries = [];
            document.querySelectorAll('input[data-field="ministries"][data-uid="' + uid + '"]').forEach(cb => {
                if (cb.checked || cb.disabled) ministries.push(cb.value);
            });
            if (!ministries.includes('Whole Church')) ministries.unshift('Whole Church');

            const leaderOf = [];
            document.querySelectorAll('input[data-field="leaderOf"][data-uid="' + uid + '"]').forEach(cb => {
                if (cb.checked) leaderOf.push(cb.value);
            });

            const nameEl = document.getElementById('name-' + uid);
            const birthdayEl = document.getElementById('birthday-' + uid);
            const joinedEl = document.getElementById('joined-' + uid);
            const phoneEl = document.getElementById('phone-' + uid);
            const addressEl = document.getElementById('address-' + uid);
            const songsEl = document.getElementById('songs-' + uid);
            const groupsEl = document.getElementById('groups-' + uid);
            const photoURLEl = document.getElementById('photoURL-' + uid);

            function linesToList(el) {
                if (!el) return [];
                return String(el.value || '').split(/\n|,/).map(function(s){ return s.trim(); }).filter(Boolean);
            }
            const songs = linesToList(songsEl);
            const musicGroupNames = linesToList(groupsEl);

            const joinedVal = joinedEl ? String(joinedEl.value || '').trim() : '';
            const phoneVal = phoneEl ? phoneEl.value.trim() : '';
            if (nameEl && !nameEl.value.trim()) {
                if (F) { F.fieldError(nameEl, 'Name is required.'); return; }
            }
            if (joinedEl && joinedVal && (!/^[0-9]{4}$/.test(joinedVal) || +joinedVal < 1900 || +joinedVal > new Date().getFullYear())) {
                if (F) { F.fieldError(joinedEl, 'Enter a 4-digit year between 1900 and ' + new Date().getFullYear() + '.'); return; }
            }
            if (phoneEl && phoneVal && phoneVal.replace(/[^0-9]/g, '').length < 7) {
                if (F) { F.fieldError(phoneEl, 'Enter a valid phone number, or leave it blank.'); return; }
            }

            adminSavingUids[uid] = true;
            if (F) F.setBusy(saveBtn, true, 'Saving…');
            try {
                const fields = {
                    role: role,
                    ministries: ministries,
                    leaderOf: leaderOf,
                    approved: approved,
                    name: nameEl ? nameEl.value.trim() : '',
                    birthday: birthdayEl ? birthdayEl.value : '',
                    churchJoinedYear: joinedEl ? String(joinedEl.value || '').trim() : '',
                    phone: phoneEl ? phoneEl.value.trim() : '',
                    address: addressEl ? addressEl.value.trim() : '',
                    songs: songs,
                    musicGroupNames: musicGroupNames
                };
                if (photoURLEl && photoURLEl.value) fields.photoURL = photoURLEl.value;
                // Promotion to Leader/Admin => approved: true; otherwise keep the
                // Approval Status field (see admin-user-update.js).
                const previousRole = document.getElementById('role-' + uid).getAttribute('data-original-role') || 'member';
                const promoted = previousRole !== 'leader' && previousRole !== 'admin' && (role === 'leader' || role === 'admin');
                const payload = window.TBCAdminUserUpdate
                    ? window.TBCAdminUserUpdate.buildUserUpdate(fields, previousRole)
                    : Object.assign({}, fields, promoted ? { approved: true } : { approved: approved === true });
                await db.collection('users').doc(uid).set(payload, { merge: true });
                adminSavingUids[uid] = false;
                if (F) {
                    adminSavedNotice = { uid: uid, text: 'Saved changes for ' + (fields.name || 'this member') + '.' };
                    F.status('user-status-' + uid, adminSavedNotice.text, 'success');
                } else {
                    alert('User updated successfully!');
                }
                await loadUsers();
            } catch (err) {
                console.error('saveUser', err);
                const text = F ? F.friendlyError(err, 'Could not save this member. Please try again.') : ('Error saving: ' + err.message);
                if (F) F.status('user-status-' + uid, text, 'error');
                else alert('Error saving: ' + err.message);
            } finally {
                adminSavingUids[uid] = false;
                if (F) F.setBusy(saveBtn, false);
            }
        };

        auth.onAuthStateChanged(async function(user) {
            if (!user) {
                window.location.href = 'login.html';
                return;
            }
            const profile = await getUserProfile(user.uid);
            if (!profile || profile.role !== 'admin') {
                alert('Access denied. Admins only.');
                window.location.href = 'index.html';
                return;
            }
            var search = document.getElementById('adminSearch');
            if (search && !search.dataset.bound) {
                search.dataset.bound = '1';
                search.addEventListener('input', filterAdminUsers);
            }
            loadUsers();
        });
