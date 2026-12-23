/* People met, prayer flags, and decisions for soul winning. */
(function (root) {
  'use strict';

  var AGE_GROUPS = ['adult', 'teen'];
  var DECISION_TYPES = ['salvation', 'baptism_interest', 'rededication', 'church_visit_interest', 'other'];
  var DECISION_LABELS = {
    salvation: 'Salvation',
    baptism_interest: 'Baptism interest',
    rededication: 'Rededication',
    church_visit_interest: 'Church visit interest',
    other: 'Other decision'
  };

  function personName(p) {
    return [p && p.firstName, p && p.lastName].filter(Boolean).join(' ') || 'Person met';
  }

  function prayerActive(value) {
    if (!value) return false;
    if (value === true) return true;
    return !!(value && typeof value === 'object' && value.active);
  }

  function prayerText(value) {
    if (!value || value === true) return value === true ? 'Prayer requested' : '';
    if (typeof value === 'object') return value.text || '';
    return '';
  }

  function matchesSearch(person, q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return true;
    var hay = [person.firstName, person.lastName, person.phone, person.email, person.notes].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function decisionLabel(type) {
    return DECISION_LABELS[type] || 'Decision';
  }

  var api = {
    AGE_GROUPS: AGE_GROUPS,
    DECISION_TYPES: DECISION_TYPES,
    personName: personName,
    prayerActive: prayerActive,
    prayerText: prayerText,
    matchesSearch: matchesSearch,
    decisionLabel: decisionLabel
  };
  root.SoulPeople = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
