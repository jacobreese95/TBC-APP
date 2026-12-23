/* Soul winning outing helpers. Chat messages reuse the DM field shape. */
(function (root) {
  'use strict';

  var STATUSES = ['planned', 'active', 'done', 'canceled'];

  function defaultMemberUids(territory) {
    var ids = (territory && territory.assignedUids) || [];
    var out = [];
    ids.forEach(function (uid) {
      if (uid && out.indexOf(uid) === -1) out.push(uid);
    });
    return out;
  }

  function isParticipant(outing, uid) {
    if (!outing || !uid) return false;
    return (outing.memberUids || []).indexOf(uid) !== -1 || (outing.leaderUids || []).indexOf(uid) !== -1;
  }

  function canManageOuting(outing, profile, uid) {
    if (!profile) return false;
    if (profile.role === 'admin') return true;
    if ((profile.leaderOf || []).indexOf('Soul Winning') !== -1) return true;
    return !!(outing && uid && (outing.leaderUids || []).indexOf(uid) !== -1);
  }

  function unreadCount(messages, readAt, uid) {
    var since = readAt || 0;
    var n = 0;
    (messages || []).forEach(function (m) {
      if (!m || m.senderId === uid) return;
      var ms = 0;
      if (m.createdAt && typeof m.createdAt.toMillis === 'function') ms = m.createdAt.toMillis();
      else if (m.createdAt) ms = new Date(m.createdAt).getTime() || 0;
      if (ms > since) n++;
    });
    return n;
  }

  function statusLabel(status) {
    var s = STATUSES.indexOf(status) === -1 ? 'planned' : status;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  root.SoulOutings = {
    STATUSES: STATUSES,
    defaultMemberUids: defaultMemberUids,
    isParticipant: isParticipant,
    canManageOuting: canManageOuting,
    unreadCount: unreadCount,
    statusLabel: statusLabel
  };
})(typeof window !== 'undefined' ? window : globalThis);
