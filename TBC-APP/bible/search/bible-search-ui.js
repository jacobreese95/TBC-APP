/* Bible search UI for bible/index.html (feat/bible-search).
 * Reference + full-text search over the KJV, backed by bible-search-worker.js. */
(function () {
  'use strict';

  var input = document.getElementById('refSearch');
  var form = document.getElementById('bibleSearchForm');
  var panel = document.getElementById('searchPanel');
  var filters = document.getElementById('searchFilters');
  var statusEl = document.getElementById('searchStatus');
  var list = document.getElementById('searchResults');
  var moreBtn = document.getElementById('searchMore');
  var bookSel = document.getElementById('searchBook');
  var testamentBtns = Array.prototype.slice.call(document.querySelectorAll('[data-testament]'));
  if (!input || !panel) return;

  var PAGE = 20;
  var DEBOUNCE = 180;
  var worker = null;
  var workerFailed = false;
  var loaded = false;
  var loadingPromise = null;
  var books = [];
  var seq = 0;
  var pending = {};
  var timer = null;
  var state = { query: '', testament: '', book: '', shown: 0, total: 0, items: [] };
  var activeIdx = -1;

  // Make offline search possible even if the visitor opened the Bible before the home page.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('../sw.js').catch(function () {});
    });
  }

  function call(msg) {
    return new Promise(function (resolve, reject) {
      msg.id = ++seq;
      pending[msg.id] = { resolve: resolve, reject: reject };
      worker.postMessage(msg);
    });
  }

  // Fallback when Web Workers are unavailable: run the core on the main thread.
  function mainThreadWorker() {
    var core = null, idx = null;
    function script(src) {
      return new Promise(function (res, rej) {
        var s = document.createElement('script');
        s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      });
    }
    function gunzip(buf) {
      var u8 = new Uint8Array(buf);
      if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return Promise.resolve(buf);
      return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    var loading = null;
    function load() {
      if (idx) return Promise.resolve();
      if (!loading) loading = script('search/bible-search-core.js').then(function () {
        core = window.BibleSearchCore;
        return fetch('search/kjv-search.bin.gz');
      }).then(function (r) { if (!r.ok) throw new Error('Could not load the Bible search index'); return r.arrayBuffer(); })
        .then(gunzip).then(function (buf) { idx = core.decodeIndex(buf); core.ensureTokens(idx); });
      return loading;
    }
    return {
      postMessage: function (msg) {
        load().then(function () {
          if (msg.type === 'load') {
            self_reply({ type: 'loaded', id: msg.id, books: idx.books.map(function (b) { return { name: b.name, testament: b.testament }; }) });
          } else {
            var r = core.search(idx, msg.query, msg.options || {});
            var offset = msg.offset || 0, limit = msg.limit || 20;
            var ref = r.ref ? { bookIndex: r.ref.bookIndex, book: r.ref.book.name, chapter: r.ref.chapter, verse: r.ref.verse || null, verseEnd: r.ref.verseEnd || null, bookOnly: !!r.ref.bookOnly, invalid: r.ref.invalid || null, label: core.refLabel(idx.books, r.ref), testament: r.ref.book.testament } : null;
            self_reply({ type: 'results', id: msg.id, query: msg.query, ref: ref, total: r.total, offset: offset, results: r.results.slice(offset, offset + limit).map(function (x) {
              var v = core.verseRef(idx, x.id);
              return { id: x.id, book: v.book, bookIndex: v.bookIndex, chapter: v.chapter, verse: v.verse, text: idx.texts[x.id], tier: x.tier, segments: core.highlightSegments(idx, x.id, r.queryTerms) };
            }) });
          }
        }).catch(function (err) { self_reply({ type: 'error', id: msg.id, message: err.message }); });
      }
    };
  }
  function self_reply(data) { setTimeout(function () { handleMessage(data); }, 0); }

  function handleMessage(d) {
    var p = pending[d.id];
    if (d.type === 'loaded') {
      loaded = true;
      books = d.books || [];
      fillBooks();
      window.__bibleSearchLoadInfo = d.info || null;
    }
    if (!p) return;
    delete pending[d.id];
    if (d.type === 'error') p.reject(new Error(d.message));
    else p.resolve(d);
  }

  function ensureWorker() {
    if (worker) return loadingPromise;
    if (typeof Worker !== 'undefined' && !workerFailed) {
      try {
        worker = new Worker('search/bible-search-worker.js');
        worker.onmessage = function (e) { handleMessage(e.data || {}); };
        worker.onerror = function () { workerFailed = true; };
      } catch (e) { worker = null; }
    }
    if (!worker) worker = mainThreadWorker();
    loadingPromise = call({ type: 'load' });
    return loadingPromise;
  }

  function fillBooks() {
    if (!bookSel || bookSel.options.length > 1) return;
    var groups = { OT: document.createElement('optgroup'), NT: document.createElement('optgroup') };
    groups.OT.label = 'Old Testament';
    groups.NT.label = 'New Testament';
    books.forEach(function (b, i) {
      var o = document.createElement('option');
      o.value = String(i);
      o.textContent = b.name;
      groups[b.testament].appendChild(o);
    });
    bookSel.appendChild(groups.OT);
    bookSel.appendChild(groups.NT);
  }

  function readerUrl(book, chapter, verse, verseEnd) {
    var url = 'reader.html?book=' + encodeURIComponent(book) + '&chapter=' + chapter;
    if (verse) url += '&verse=' + verse;
    if (verseEnd && verse && verseEnd > verse) url += '&verseEnd=' + verseEnd;
    return url;
  }

  function setStatus(text) { statusEl.textContent = text; }

  function clearList() {
    list.innerHTML = '';
    activeIdx = -1;
    input.removeAttribute('aria-activedescendant');
  }

  function showPanel(show) {
    panel.hidden = !show;
    filters.hidden = !show;
  }

  function showMessage(text, kind) {
    clearList();
    moreBtn.hidden = true;
    var li = document.createElement('li');
    li.className = 'search-message' + (kind ? ' ' + kind : '');
    li.textContent = text;
    list.appendChild(li);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function renderRef(ref, prepend) {
    var li = el('li', 'search-result search-jump');
    li.id = 'sr-jump';
    var a = el('a', 'search-link');
    a.href = readerUrl(ref.book, ref.chapter, ref.verse, ref.verseEnd);
    a.tabIndex = -1;
    var label = ref.bookOnly ? ref.book : ref.label;
    a.appendChild(el('span', 'search-ref', 'Go to ' + label));
    var note = ref.bookOnly ? 'Open ' + ref.book + ' chapter 1' : 'Open this passage in the reader';
    if (ref.invalid === 'chapter') note = 'That chapter is not in ' + ref.book + '; opening chapter 1';
    if (ref.invalid === 'verse') note = 'That verse is not in ' + ref.book + ' ' + ref.chapter + '; opening the chapter';
    a.appendChild(el('span', 'search-jump-note', note));
    li.appendChild(a);
    if (prepend && list.firstChild) list.insertBefore(li, list.firstChild);
    else list.appendChild(li);
  }

  function renderResult(r, n) {
    var li = el('li', 'search-result');
    li.id = 'sr-' + n;
    var a = el('a', 'search-link');
    a.href = readerUrl(r.book, r.chapter, r.verse);
    a.tabIndex = -1;
    a.appendChild(el('span', 'search-ref', r.book + ' ' + r.chapter + ':' + r.verse));
    var t = el('span', 'search-text');
    r.segments.forEach(function (s) {
      if (s.mark) t.appendChild(el('mark', '', s.text));
      else t.appendChild(document.createTextNode(s.text));
    });
    a.appendChild(t);
    li.appendChild(a);
    list.appendChild(li);
  }

  function options() {
    return Array.prototype.slice.call(list.querySelectorAll('li.search-result'));
  }

  function setActive(i) {
    var opts = options();
    opts.forEach(function (o) { o.classList.remove('active'); });
    if (i < 0 || i >= opts.length) { activeIdx = -1; input.removeAttribute('aria-activedescendant'); return; }
    activeIdx = i;
    opts[i].classList.add('active');
    input.setAttribute('aria-activedescendant', opts[i].id);
    opts[i].scrollIntoView({ block: 'nearest' });
  }

  function plural(n, word) { return n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's'); }

  function refInFilter(ref) {
    if (!ref) return false;
    if (state.book !== '' && Number(state.book) !== ref.bookIndex) return false;
    if (state.testament && ref.testament !== state.testament) return false;
    return true;
  }

  var currentReq = 0;
  function runSearch(reset) {
    var q = input.value.trim();
    state.query = q;
    if (!q) {
      showPanel(false);
      clearList();
      setStatus('');
      return;
    }
    showPanel(true);
    var reqId = ++currentReq;
    if (reset || !list.children.length) showMessage('Searching\u2026', 'loading');
    ensureWorker().then(function () {
      if (reqId !== currentReq) return null;
      var opts = {};
      if (state.testament) opts.testament = state.testament;
      if (state.book !== '') opts.book = Number(state.book);
      return call({ type: 'search', query: q, options: opts, offset: 0, limit: PAGE });
    }).then(function (d) {
      if (!d || reqId !== currentReq) return;
      window.__bibleSearchLastMs = d.ms;
      render(d, false);
    }).catch(function (err) {
      if (reqId !== currentReq) return;
      showMessage('Search is unavailable right now. ' + (navigator.onLine === false ? 'You appear to be offline, and the search data has not been downloaded yet.' : (err.message || '')), 'error');
      setStatus('Search unavailable');
    });
  }

  function render(d, append) {
    var ref = d.ref && refInFilter(d.ref) ? d.ref : null;
    if (!append) {
      clearList();
      state.items = [];
      if (ref) renderRef(ref);
    }
    d.results.forEach(function (r, i) { renderResult(r, d.offset + i); });
    state.shown = d.offset + d.results.length;
    state.total = d.total;
    var parts = [];
    if (ref) parts.push('Go to ' + (ref.bookOnly ? ref.book : ref.label));
    if (d.total) parts.push(plural(d.total, 'verse') + ' found' + (state.shown < d.total ? ', showing ' + state.shown : ''));
    else if (!ref) parts.push('No verses found');
    setStatus(parts.join('. '));
    if (!d.total && !ref && !append) {
      showMessage('No verses found for \u201c' + state.query + '\u201d. Try fewer words, a different spelling, or a reference like John 3:16.', 'empty');
    }
    moreBtn.hidden = !(state.shown < d.total);
  }

  moreBtn.addEventListener('click', function () {
    var opts = {};
    if (state.testament) opts.testament = state.testament;
    if (state.book !== '') opts.book = Number(state.book);
    moreBtn.disabled = true;
    call({ type: 'search', query: state.query, options: opts, offset: state.shown, limit: PAGE }).then(function (d) {
      render(d, true);
      moreBtn.disabled = false;
      if (!moreBtn.hidden) moreBtn.focus();
      else input.focus();
    }).catch(function () { moreBtn.disabled = false; });
  });

  function schedule() {
    clearTimeout(timer);
    if (input.value.trim()) { showPanel(true); }
    timer = setTimeout(function () { runSearch(true); }, DEBOUNCE);
  }

  input.addEventListener('focus', function () { ensureWorker().catch(function () {}); });
  input.addEventListener('pointerdown', function () { ensureWorker().catch(function () {}); });
  input.addEventListener('input', schedule);

  input.addEventListener('keydown', function (e) {
    var opts = options();
    if (e.key === 'ArrowDown' && opts.length) {
      e.preventDefault();
      setActive(activeIdx + 1 >= opts.length ? 0 : activeIdx + 1);
    } else if (e.key === 'ArrowUp' && opts.length) {
      e.preventDefault();
      setActive(activeIdx - 1 < 0 ? opts.length - 1 : activeIdx - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(timer);
      var target = activeIdx >= 0 ? opts[activeIdx] : opts[0];
      if (target && state.query === input.value.trim()) {
        var a = target.querySelector('a');
        if (a) window.location.href = a.href;
      } else if (input.value.trim()) {
        // Results not rendered yet for this text: search now, then open the top hit.
        currentReq++;
        runSearchAndOpen();
      }
    } else if (e.key === 'Escape') {
      if (input.value) { input.value = ''; runSearch(true); }
    }
  });

  function runSearchAndOpen() {
    var q = input.value.trim();
    showPanel(true);
    showMessage('Searching\u2026', 'loading');
    ensureWorker().then(function () {
      var o = {};
      if (state.testament) o.testament = state.testament;
      if (state.book !== '') o.book = Number(state.book);
      return call({ type: 'search', query: q, options: o, offset: 0, limit: PAGE });
    }).then(function (d) {
      state.query = q;
      render(d, false);
      var first = options()[0];
      var a = first && first.querySelector('a');
      if (a) window.location.href = a.href;
    }).catch(function () {});
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    clearTimeout(timer);
    runSearchAndOpen();
  });

  testamentBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      state.testament = b.getAttribute('data-testament') || '';
      state.book = '';
      if (bookSel) bookSel.value = '';
      testamentBtns.forEach(function (x) {
        var on = x === b;
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
        x.classList.toggle('on', on);
      });
      runSearch(true);
    });
  });

  if (bookSel) {
    bookSel.addEventListener('change', function () {
      state.book = bookSel.value;
      if (state.book !== '') {
        state.testament = '';
        testamentBtns.forEach(function (x) { x.setAttribute('aria-pressed', 'false'); x.classList.remove('on'); });
      }
      runSearch(true);
    });
  }

  // Returning with the Back button can restore the typed text.
  if (input.value.trim()) { ensureWorker().then(function () { runSearch(true); }).catch(function () {}); }
})();
