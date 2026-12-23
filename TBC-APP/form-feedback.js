/* TBC form feedback helper (ux/form-feedback).
 * Inline field errors (aria-invalid + aria-describedby), a busy/disabled submit
 * state that also blocks double-submits, and inline success/error status messages
 * (role=status / role=alert). Messages are set as text, never HTML. */
(function () {
  'use strict';
  var seq = 0;

  function el(target) {
    return typeof target === 'string' ? document.getElementById(target) : target;
  }

  function errorNodeFor(input) {
    if (!input.id) input.id = 'tbc-field-' + (++seq);
    var id = input.id + '-error';
    var node = document.getElementById(id);
    if (!node) {
      node = document.createElement('p');
      node.id = id;
      node.className = 'tbc-field-error';
      node.hidden = true;
      // Put the message after the field (after its wrapper when the field sits in one).
      var anchor = input;
      if (input.parentNode && input.parentNode.classList && input.parentNode.classList.contains('person-wrap')) anchor = input.parentNode;
      anchor.parentNode.insertBefore(node, anchor.nextSibling);
    }
    return node;
  }

  function addDescribedBy(input, id) {
    var cur = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (cur.indexOf(id) === -1) cur.push(id);
    input.setAttribute('aria-describedby', cur.join(' '));
  }

  function removeDescribedBy(input, id) {
    var cur = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).filter(function (x) { return x !== id; });
    if (cur.length) input.setAttribute('aria-describedby', cur.join(' '));
    else input.removeAttribute('aria-describedby');
  }

  var api = {
    /* Show an inline error under a field. Returns false so callers can write
     * "return TBCForm.fieldError(...)". focus defaults to true for the first error. */
    fieldError: function (target, message, opts) {
      var input = el(target);
      if (!input) return false;
      var node = errorNodeFor(input);
      node.textContent = message;
      node.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      addDescribedBy(input, node.id);
      if (!opts || opts.focus !== false) { try { input.focus(); } catch (e) {} }
      if (!input.__tbcClearOnInput) {
        input.__tbcClearOnInput = true;
        var clear = function () { api.clearField(input); };
        input.addEventListener('input', clear);
        input.addEventListener('change', clear);
      }
      return false;
    },

    clearField: function (target) {
      var input = el(target);
      if (!input) return;
      var node = input.id && document.getElementById(input.id + '-error');
      if (node) { node.textContent = ''; node.hidden = true; removeDescribedBy(input, node.id); }
      input.removeAttribute('aria-invalid');
    },

    /* Inline status message in a container. kind: 'success' | 'error' | 'info'. */
    status: function (target, message, kind) {
      var box = el(target);
      if (!box) return;
      kind = kind || 'info';
      box.classList.add('tbc-form-status');
      box.classList.remove('tbc-status-success', 'tbc-status-error', 'tbc-status-info');
      box.classList.add('tbc-status-' + kind);
      box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
      box.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
      box.textContent = message || '';
      box.style.display = message ? '' : 'none';
      if (box.hidden) box.hidden = false;
    },

    clearStatus: function (target) {
      var box = el(target);
      if (!box) return;
      box.textContent = '';
      box.style.display = 'none';
    },

    /* Mark a button busy: disabled + aria-busy, label swapped, original kept. */
    setBusy: function (target, busy, label) {
      var btn = el(target);
      if (!btn) return;
      if (busy) {
        if (!btn.__tbcBusy) {
          btn.__tbcBusy = true;
          btn.__tbcLabel = btn.textContent;
          btn.__tbcDisabled = btn.disabled;
        }
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.classList.add('tbc-busy');
        if (label) btn.textContent = label;
      } else if (btn.__tbcBusy) {
        btn.disabled = !!btn.__tbcDisabled;
        btn.removeAttribute('aria-busy');
        btn.classList.remove('tbc-busy');
        btn.textContent = btn.__tbcLabel;
        btn.__tbcBusy = false;
      }
    },

    isBusy: function (target) {
      var btn = el(target);
      return !!(btn && btn.__tbcBusy);
    },

    /* Run an async submit once: ignores calls while the button is busy.
     * Always clears the busy state afterwards. */
    guard: function (target, busyLabel, fn) {
      var btn = el(target);
      if (btn && btn.__tbcBusy) return Promise.resolve();
      api.setBusy(btn, true, busyLabel);
      var done = function () { api.setBusy(btn, false); };
      var p;
      try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
      return p.then(function (v) { done(); return v; }, function (e) { done(); throw e; });
    },

    /* Friendly text for Firebase/network errors (never shows raw codes alone). */
    friendlyError: function (e, fallback) {
      var code = (e && e.code) || '';
      if (/network|unavailable/i.test(code) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return 'Could not save. Check your connection and try again.';
      }
      if (/permission-denied/i.test(code)) return 'You do not have permission to save this.';
      return fallback || 'Something went wrong while saving. Please try again.';
    }
  };

  window.TBCForm = api;
})();
