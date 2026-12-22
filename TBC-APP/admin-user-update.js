// Pure helper for the admin "Save Changes" form (admin-app.js saveUser).
// Loaded as a plain <script> in admin.html (exposes window.TBCAdminUserUpdate)
// and required by the node:test unit tests in tests/unit/.
//
// Rule: when an admin sets a user's role to 'leader' or 'admin', the user is
// also approved (approved: true). Saving a 'member' keeps whatever the
// Approval Status field says, so demoting never changes approved by itself.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TBCAdminUserUpdate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var PRIVILEGED_ROLES = ['leader', 'admin'];

  function roleImpliesApproved(role) {
    return PRIVILEGED_ROLES.indexOf(role) !== -1;
  }

  // fields: the values read from the form. Returns a new payload object for
  // db.collection('users').doc(uid).set(payload, { merge: true }).
  function buildUserUpdate(fields) {
    var payload = Object.assign({}, fields);
    if (roleImpliesApproved(payload.role)) payload.approved = true;
    else payload.approved = fields.approved === true;
    return payload;
  }

  return { PRIVILEGED_ROLES: PRIVILEGED_ROLES.slice(), roleImpliesApproved: roleImpliesApproved, buildUserUpdate: buildUserUpdate };
});
