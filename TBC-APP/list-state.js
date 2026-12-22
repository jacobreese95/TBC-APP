/* Shared loading / empty / error states for data lists (ux/loading-empty-error).
   Usage:
     TBCListState.loading(el, 'Loading events…');
     TBCListState.empty(el, 'No events yet.');
     TBCListState.error(el, 'Could not load events right now.', function () { loadEvents(); });
   el may be an element or an element id. Messages are set as text, never as HTML.
   Errors are logged to the console by the caller; users only see the friendly message
   and a Try again button. */
(function () {
  function resolve(el) { return typeof el === 'string' ? document.getElementById(el) : el; }

  function box(kind) {
    var d = document.createElement('div');
    d.className = 'list-state list-state-' + kind;
    d.setAttribute('data-list-state', kind);
    if (kind === 'loading') { d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite'); }
    if (kind === 'error') { d.setAttribute('role', 'alert'); }
    return d;
  }

  function text(cls, msg) {
    var p = document.createElement('p');
    p.className = cls;
    p.textContent = msg;
    return p;
  }

  function put(el, node) {
    el.textContent = '';
    el.appendChild(node);
    el.setAttribute('data-list-state', node.getAttribute('data-list-state'));
  }

  function loading(target, message, opts) {
    var el = resolve(target);
    if (!el) return;
    var b = box('loading');
    b.setAttribute('aria-busy', 'true');
    if (opts && opts.skeleton) {
      var sk = document.createElement('div');
      sk.className = 'list-state-skeleton';
      sk.setAttribute('aria-hidden', 'true');
      var n = (opts && opts.rows) || 3;
      for (var i = 0; i < n; i++) {
        var r = document.createElement('div');
        r.className = 'list-state-skeleton-row';
        sk.appendChild(r);
      }
      b.appendChild(sk);
    } else {
      var sp = document.createElement('span');
      sp.className = 'list-state-spinner';
      sp.setAttribute('aria-hidden', 'true');
      b.appendChild(sp);
    }
    b.appendChild(text('list-state-text', message || 'Loading…'));
    put(el, b);
  }

  function empty(target, message) {
    var el = resolve(target);
    if (!el) return;
    var b = box('empty');
    b.appendChild(text('list-state-text', message || 'Nothing here yet.'));
    put(el, b);
  }

  function error(target, message, retry) {
    var el = resolve(target);
    if (!el) return;
    var b = box('error');
    b.appendChild(text('list-state-text', message || 'Could not load this right now.'));
    if (typeof retry === 'function') {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-state-retry';
      btn.textContent = 'Try again';
      btn.addEventListener('click', function () {
        btn.disabled = true;
        retry();
      });
      b.appendChild(btn);
    }
    put(el, b);
  }

  function clear(target) {
    var el = resolve(target);
    if (!el) return;
    if (el.getAttribute('data-list-state')) { el.textContent = ''; el.removeAttribute('data-list-state'); }
  }

  window.TBCListState = { loading: loading, empty: empty, error: error, clear: clear };
})();
