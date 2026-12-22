/* Bible search Web Worker: loads and decodes the index, runs queries off the main thread. */
/* global BibleSearchCore */
importScripts('bible-search-core.js');

var idx = null;
var loading = null;
var INDEX_URL = 'kjv-search.bin.gz';

function gunzip(buf) {
  var u8 = new Uint8Array(buf);
  if (!(u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b)) return Promise.resolve(buf);
  if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('This browser cannot unpack the Bible search index.'));
  var stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function load() {
  if (idx) return Promise.resolve({ cached: true });
  if (loading) return loading;
  var t0 = performance.now();
  loading = fetch(INDEX_URL).then(function (res) {
    if (!res.ok) throw new Error('Could not load the Bible search index (' + res.status + ')');
    return res.arrayBuffer();
  }).then(gunzip).then(function (buf) {
    var t1 = performance.now();
    idx = BibleSearchCore.decodeIndex(buf);
    var t2 = performance.now();
    BibleSearchCore.ensureTokens(idx);
    var t3 = performance.now();
    return { cached: false, bytes: buf.byteLength, fetchMs: t1 - t0, decodeMs: t2 - t1, tokenMs: t3 - t2 };
  }).catch(function (err) {
    loading = null;
    throw err;
  });
  return loading;
}

function refOut(ref) {
  if (!ref) return null;
  return {
    bookIndex: ref.bookIndex, book: ref.book.name, chapter: ref.chapter, verse: ref.verse || null,
    verseEnd: ref.verseEnd || null, bookOnly: !!ref.bookOnly, invalid: ref.invalid || null,
    label: BibleSearchCore.refLabel(idx.books, ref), testament: ref.book.testament
  };
}

self.onmessage = function (e) {
  var msg = e.data || {};
  if (msg.type === 'load') {
    load().then(function (info) {
      self.postMessage({ type: 'loaded', id: msg.id, info: info, books: idx.books.map(function (b) { return { name: b.name, testament: b.testament }; }) });
    }).catch(function (err) {
      self.postMessage({ type: 'error', id: msg.id, message: err.message || String(err) });
    });
    return;
  }
  if (msg.type === 'search') {
    load().then(function () {
      var t0 = performance.now();
      var r = BibleSearchCore.search(idx, msg.query, msg.options || {});
      var offset = msg.offset || 0;
      var limit = msg.limit || 20;
      var page = r.results.slice(offset, offset + limit).map(function (x) {
        var v = BibleSearchCore.verseRef(idx, x.id);
        return {
          id: x.id, book: v.book, bookIndex: v.bookIndex, chapter: v.chapter, verse: v.verse,
          text: idx.texts[x.id], tier: x.tier,
          segments: BibleSearchCore.highlightSegments(idx, x.id, r.queryTerms)
        };
      });
      self.postMessage({
        type: 'results', id: msg.id, query: msg.query, ref: refOut(r.ref), total: r.total,
        offset: offset, results: page, ms: performance.now() - t0
      });
    }).catch(function (err) {
      self.postMessage({ type: 'error', id: msg.id, message: err.message || String(err) });
    });
  }
};
