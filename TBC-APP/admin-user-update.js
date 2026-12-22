// Pure helper for the admin "Save Changes" form (admin-app.js saveUser).
// Loaded as a plain <script> in admin.html (exposes window.TBCAdminUserUpdate)
// and required by the node:test unit tests in tests/unit/.
//
// Rule: approved: true is written only when the role CHANGES to 'leader' or
// 'admin' (previous role 'member' or unset, new role 'leader' or 'admin').
// Re-saving an existing leader or admin keeps whatever the Approval Status
// field says, so a leader or admin can be suspended (approved: false).
// Changing between 'leader' and 'admin', or demoting to 'member', keeps the
// Approval Status field too.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TBCAdminUserUpdate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var PRIVILEGED_ROLES = ['leader', 'admin'];

  function isPrivileged(role) {
    return PRIVILEGED_ROLES.indexOf(role) !== -1;
  }

  // True when previousRole -> newRole is a promotion from member/unset to leader/admin.
  function isPromotion(previousRole, newRole) {
    var prev = previousRole == null || previousRole === '' ? 'member' : previousRole;
    return !isPrivileged(prev) && isPrivileged(newRole);
  }

  // Kept for callers that only care whether a role is leader/admin.
  function roleImpliesApproved(role) {
    return isPrivileged(role);
  }

  // fields: the values read from the form. previousRole: the role stored on the
  // user before this save. Returns a new payload object for
  // db.collection('users').doc(uid).set(payload, { merge: true }).
  function buildUserUpdate(fields, previousRole) {
    var payload = Object.assign({}, fields);
    if (isPromotion(previousRole, payload.role)) payload.approved = true;
    else payload.approved = fields.approved === true;
    return payload;
  }

  return {
    PRIVILEGED_ROLES: PRIVILEGED_ROLES.slice(),
    roleImpliesApproved: roleImpliesApproved,
    isPromotion: isPromotion,
    buildUserUpdate: buildUserUpdate
  };
});
