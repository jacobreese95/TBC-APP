#!/usr/bin/env node
/*
 * Builds the prebuilt Bible search index used by bible/index.html (feat/bible-search).
 * Plain Node, no dependencies.
 *
 * Source text: the same KJV JSON the reader loads (bible/data/books.js -> KJV_CDN,
 * https://cdn.jsdelivr.net/gh/aruljohn/Bible-kjv@master/<file>.json). Files are cached in
 * <tmpdir>/tbc-kjv-src (override with --src <dir>).
 *
 * Usage:
 *   node scripts/build-bible-search-index.mjs [--src DIR] [--out FILE]
 * Default output: TBC-APP/bible/search/kjv-search.bin.gz (gzip -9, committed, so CI never rebuilds it).
 * The browser fetches the .gz file as-is and unpacks it with DecompressionStream.
 *
 * Format (little-endian): see TBC-APP/bible/search/bible-search-core.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const core = require(path.join(repo, 'TBC-APP/bible/search/bible-search-core.js'));

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const srcDir = path.resolve(opt('--src', path.join(require('node:os').tmpdir(), 'tbc-kjv-src')));
const outFile = path.resolve(opt('--out', path.join(repo, 'TBC-APP/bible/search/kjv-search.bin.gz')));
const CDN = 'https://cdn.jsdelivr.net/gh/aruljohn/Bible-kjv@master/';

globalThis.window = globalThis.window || {};
require(path.join(repo, 'TBC-APP/bible/data/books.js'));
const BOOKS = globalThis.window.KJV_BOOKS;

async function loadBook(b) {
  const f = path.join(srcDir, b.file + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const res = await fetch(CDN + b.file + '.json');
  if (!res.ok) throw new Error('download failed ' + b.file + ' ' + res.status);
  const txt = await res.text();
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(f, txt);
  return JSON.parse(txt);
}

function pushVarint(arr, n) {
  while (n >= 128) { arr.push((n & 127) | 128); n = Math.floor(n / 128); }
  arr.push(n);
}
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; }

const books = [];
const texts = [];
for (const b of BOOKS) {
  const data = await loadBook(b);
  const verses = [];
  data.chapters.forEach((ch, ci) => {
    if (parseInt(ch.chapter, 10) !== ci + 1) throw new Error('chapter order ' + b.name);
    verses.push(ch.verses.length);
    ch.verses.forEach((v, vi) => {
      if (parseInt(v.verse, 10) !== vi + 1) throw new Error('verse order ' + b.name);
      const t = String(v.text).replace(/\s+/g, ' ').trim();
      if (t.includes('\n')) throw new Error('newline in verse');
      texts.push(t);
    });
  });
  if (verses.length !== b.chapters) throw new Error('chapter count mismatch ' + b.name);
  books.push({ name: b.name, abbr: b.abbr, file: b.file, testament: b.testament, chapters: b.chapters, verses });
}

// Inverted index over stemmed terms (verse ids, each verse once per term).
const postings = new Map();
texts.forEach((t, id) => {
  const seen = new Set();
  for (const w of core.tokenize(t)) {
    const s = core.stem(w);
    if (seen.has(s)) continue;
    seen.add(s);
    if (!postings.has(s)) postings.set(s, []);
    postings.get(s).push(id);
  }
});
const terms = [...postings.keys()].sort();
const dict = [];
const post = [];
let prev = '';
for (const term of terms) {
  const tb = Buffer.from(term, 'utf8');
  const pb = Buffer.from(prev, 'utf8');
  let shared = 0;
  while (shared < tb.length && shared < pb.length && tb[shared] === pb[shared]) shared++;
  if (shared > 255 || tb.length - shared > 255) throw new Error('term too long');
  dict.push(shared, tb.length - shared, ...tb.subarray(shared));
  const list = postings.get(term);
  pushVarint(dict, list.length);
  let p = 0;
  for (const id of list) { pushVarint(post, id - p); p = id; }
  prev = term;
}

const meta = Buffer.from(JSON.stringify({ version: 1, books }), 'utf8');
const dictBuf = Buffer.from(dict);
const postBuf = Buffer.from(post);
const textBuf = Buffer.from(texts.join('\n'), 'utf8');
const out = Buffer.concat([
  Buffer.from(core.MAGIC, 'latin1'),
  u32(meta.length), meta,
  u32(dictBuf.length), dictBuf,
  u32(postBuf.length), postBuf,
  u32(textBuf.length), textBuf,
]);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
const gz = zlib.gzipSync(out, { level: 9 });
// Zero the gzip header mtime so rebuilding unchanged data gives identical bytes.
gz.writeUInt32LE(0, 4);
if (outFile.endsWith('.gz')) fs.writeFileSync(outFile, gz);
else fs.writeFileSync(outFile, out);

// Self-check: decode and confirm the vocabulary round-trips.
const idx = core.decodeIndex(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
if (idx.terms.length !== terms.length || idx.terms.some((t, i) => t !== terms[i])) throw new Error('dictionary round-trip failed');
if (idx.texts.length !== texts.length) throw new Error('text round-trip failed');
console.log(JSON.stringify({
  out: path.relative(repo, outFile), verses: texts.length, terms: terms.length,
  raw: out.length, gzip: gz.length, brotli: zlib.brotliCompressSync(out).length,
  sections: { meta: meta.length, dict: dictBuf.length, postings: postBuf.length, text: textBuf.length },
}));
