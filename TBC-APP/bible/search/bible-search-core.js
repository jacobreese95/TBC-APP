/*
 * TBC Bible search core (feat/bible-search).
 * Shared by the browser Web Worker (importScripts), the index generator (Node) and the
 * unit tests (Node). Pure functions: no DOM, no network.
 *
 * Index file format "TBCBIBLESEARCH1" (little-endian), see scripts/build-bible-search-index.mjs:
 *   magic "TBCBIBLESEARCH1\n"
 *   u32 metaLen,   meta JSON {books:[{name,abbr,testament,file,chapters,verses:[per chapter]}]}
 *   u32 dictLen,   front-coded stemmed vocabulary, sorted: per term [u8 sharedPrefix][u8 suffixLen][suffix utf8][varint df]
 *   u32 postLen,   concatenated postings: per term, delta varints of verse ids (ascending)
 *   u32 textLen,   all 31,102 KJV verses (canonical order) joined by "\n", UTF-8
 */
(function (root) {
  'use strict';

  var MAGIC = 'TBCBIBLESEARCH1\n';

  // ---------------------------------------------------------------- books
  // Common abbreviations and alternate names (keys are normalised: lowercase, no spaces or dots).
  var ALIASES = {
    genesis: ['gen', 'ge', 'gn'],
    exodus: ['exo', 'ex', 'exod'],
    leviticus: ['lev', 'le', 'lv'],
    numbers: ['num', 'nu', 'nm', 'nb'],
    deuteronomy: ['deut', 'deu', 'de', 'dt'],
    joshua: ['josh', 'jos', 'jsh'],
    judges: ['judg', 'jdg', 'jg', 'jdgs'],
    ruth: ['rth', 'ru'],
    '1 samuel': ['1sam', '1sa', '1sm', '1s'],
    '2 samuel': ['2sam', '2sa', '2sm', '2s'],
    '1 kings': ['1kgs', '1ki', '1kin', '1k'],
    '2 kings': ['2kgs', '2ki', '2kin', '2k'],
    '1 chronicles': ['1chr', '1chron', '1ch'],
    '2 chronicles': ['2chr', '2chron', '2ch'],
    ezra: ['ezr'],
    nehemiah: ['neh', 'ne'],
    esther: ['esth', 'est', 'es'],
    job: ['jb'],
    psalms: ['psalm', 'ps', 'psa', 'pslm', 'pss', 'psm', 'psl'],
    proverbs: ['prov', 'pro', 'prv', 'pr'],
    ecclesiastes: ['eccl', 'ecc', 'ec', 'qoh'],
    'song of solomon': ['songofsongs', 'song', 'songs', 'sos', 'sng', 'canticles', 'cant', 'solomon', 'songofsolomon'],
    isaiah: ['isa', 'is'],
    jeremiah: ['jer', 'je', 'jr'],
    lamentations: ['lam', 'la'],
    ezekiel: ['ezek', 'eze', 'ezk'],
    daniel: ['dan', 'da', 'dn'],
    hosea: ['hos', 'ho'],
    joel: ['jl'],
    amos: ['am'],
    obadiah: ['obad', 'oba', 'ob'],
    jonah: ['jnh', 'jon'],
    micah: ['mic', 'mc'],
    nahum: ['nah', 'na'],
    habakkuk: ['hab', 'hb'],
    zephaniah: ['zeph', 'zep', 'zp'],
    haggai: ['hag', 'hg'],
    zechariah: ['zech', 'zec', 'zc'],
    malachi: ['mal', 'ml'],
    matthew: ['matt', 'mat', 'mt'],
    mark: ['mrk', 'mar', 'mk', 'mr'],
    luke: ['luk', 'lk'],
    john: ['jhn', 'joh', 'jn'],
    acts: ['act', 'ac'],
    romans: ['rom', 'ro', 'rm'],
    '1 corinthians': ['1cor', '1co'],
    '2 corinthians': ['2cor', '2co'],
    galatians: ['gal', 'ga'],
    ephesians: ['eph', 'ephes'],
    philippians: ['phil', 'php', 'philip'],
    colossians: ['col', 'co'],
    '1 thessalonians': ['1thess', '1thes', '1th'],
    '2 thessalonians': ['2thess', '2thes', '2th'],
    '1 timothy': ['1tim', '1ti'],
    '2 timothy': ['2tim', '2ti'],
    titus: ['tit', 'ti'],
    philemon: ['philem', 'phm', 'pm'],
    hebrews: ['heb'],
    james: ['jas', 'jm'],
    '1 peter': ['1pet', '1pe', '1pt', '1p'],
    '2 peter': ['2pet', '2pe', '2pt', '2p'],
    '1 john': ['1jn', '1jhn', '1joh', '1j'],
    '2 john': ['2jn', '2jhn', '2joh', '2j'],
    '3 john': ['3jn', '3jhn', '3joh', '3j'],
    jude: ['jud', 'jde'],
    revelation: ['rev', 'revelations', 're', 'apocalypse']
  };
  var ORDINALS = {
    '1': 1, '1st': 1, first: 1, i: 1,
    '2': 2, '2nd': 2, second: 2, ii: 2,
    '3': 3, '3rd': 3, third: 3, iii: 3
  };

  function normKey(s) {
    return String(s || '').toLowerCase().replace(/[.\u2019']/g, '').replace(/\s+/g, '');
  }

  function buildBookLookup(books) {
    var map = {};
    books.forEach(function (b, i) {
      var names = [b.name, b.file, b.abbr].concat(ALIASES[b.name.toLowerCase()] || []);
      names.forEach(function (n) { map[normKey(n)] = i; });
    });
    return map;
  }

  // Parse a reference such as "John 3:16", "jn 3 16", "1 cor 13", "Ps 23", "first corinthians 13:4-7",
  // "song of songs 2", "Jude 3", "John". Returns null if the text is not a reference.
  function parseReference(input, books, lookup) {
    var s = String(input || '').trim().toLowerCase()
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\s+/g, ' ');
    if (!s) return null;
    // Split trailing numbers (chapter / verse / range) from the book part.
    var m = s.match(/^(.*?)[\s.]*?(\d+)(?:\s*[:.\s]\s*(\d+))?(?:\s*(?:-|to|through)\s*(\d+)(?:\s*[:.]\s*(\d+))?)?\s*$/);
    var bookPart = s, chapter = null, verse = null, verseEnd = null, chapEnd = null;
    if (m && /[a-z]/.test(m[1])) {
      bookPart = m[1];
      chapter = parseInt(m[2], 10);
      verse = m[3] ? parseInt(m[3], 10) : null;
      if (m[4]) {
        if (m[5]) { chapEnd = parseInt(m[4], 10); verseEnd = parseInt(m[5], 10); }
        else verseEnd = parseInt(m[4], 10);
      }
    } else if (/\d+\s*[:.]\s*\d+/.test(s)) {
      return null;
    }
    bookPart = bookPart.replace(/[,;]+$/, '').trim();
    // Ordinal prefix: "1", "1st", "first", "ii", "III" ... possibly glued ("1cor").
    var ord = null;
    var om = bookPart.match(/^(1st|2nd|3rd|first|second|third|iii|ii|i|[123])\s*(?=[a-z])/) ;
    var candidates = [];
    if (om) {
      ord = ORDINALS[om[1]];
      candidates.push(String(ord) + normKey(bookPart.slice(om[0].length)));
    }
    candidates.push(normKey(bookPart));
    var bi = -1;
    for (var c = 0; c < candidates.length && bi < 0; c++) {
      if (Object.prototype.hasOwnProperty.call(lookup, candidates[c])) bi = lookup[candidates[c]];
    }
    if (bi < 0) return null;
    var book = books[bi];
    // Single-chapter books: "Jude 3" means Jude verse 3.
    if (book.chapters === 1 && chapter !== null && verse === null) {
      verse = chapter; chapter = 1;
    }
    if (chapter !== null && (chapter < 1 || chapter > book.chapters)) {
      return { bookIndex: bi, book: book, chapter: 1, verse: null, invalid: 'chapter' };
    }
    var ch = chapter || 1;
    var maxV = book.verses ? book.verses[ch - 1] : null;
    if (verse !== null && maxV && (verse < 1 || verse > maxV)) {
      return { bookIndex: bi, book: book, chapter: ch, verse: null, invalid: 'verse' };
    }
    if (verseEnd !== null && maxV && verseEnd > maxV) verseEnd = maxV;
    if (verseEnd !== null && verse !== null && verseEnd < verse) verseEnd = null;
    return {
      bookIndex: bi, book: book, chapter: ch, verse: verse,
      verseEnd: verseEnd, chapterEnd: chapEnd,
      bookOnly: chapter === null
    };
  }

  function refLabel(books, r) {
    var name = books[r.bookIndex].name;
    if (r.bookOnly) return name + ' 1';
    var out = name + ' ' + r.chapter;
    if (r.verse) out += ':' + r.verse;
    if (r.verseEnd && r.chapterEnd) out += '\u2013' + r.chapterEnd + ':' + r.verseEnd;
    else if (r.verseEnd) out += '\u2013' + r.verseEnd;
    return out;
  }

  // ---------------------------------------------------------------- normalisation
  var IRREGULAR = {
    wept: 'weep', spake: 'speak', spakeest: 'speak', spakest: 'speak', bare: 'bare',
    brethren: 'brother', men: 'man', women: 'woman', children: 'child', feet: 'foot',
    teeth: 'tooth', oxen: 'ox', mice: 'mouse', better: 'good', best: 'good',
    saith: 'say', said: 'say', sayest: 'say', sayeth: 'say', saying: 'say', says: 'say',
    hath: 'have', hast: 'have', had: 'have', has: 'have', having: 'have', hadst: 'have',
    doth: 'do', dost: 'do', did: 'do', didst: 'do', done: 'do', does: 'do', doest: 'do', doeth: 'do',
    art: 'be', wast: 'be', wert: 'be', are: 'be', is: 'be', was: 'be', were: 'be', been: 'be', am: 'be',
    shalt: 'shall', wilt: 'will', wouldst: 'would', shouldst: 'should', couldst: 'could', canst: 'can', mayest: 'may', mightest: 'might',
    goeth: 'go', went: 'go', gone: 'go', goest: 'go', cometh: 'come', came: 'com',
    made: 'make', maketh: 'make', took: 'take', taketh: 'take', taken: 'take', gave: 'give', given: 'give',
    saw: 'see', seen: 'see', knew: 'know', known: 'know', thought: 'think', brought: 'bring',
    sought: 'seek', taught: 'teach', bought: 'buy', heard: 'hear', held: 'hold', told: 'tell',
    stood: 'stand', sent: 'send', kept: 'keep', slept: 'sleep', left: 'leave', lost: 'lose',
    found: 'find', fell: 'fall', fallen: 'fall', sat: 'sit', wrote: 'write', written: 'write',
    slew: 'slay', slain: 'slay', smote: 'smite', smitten: 'smite', rose: 'rise', risen: 'rise',
    laid: 'lay', lay: 'lay', lied: 'lie', died: 'die', dying: 'die', dwelt: 'dwell',
    shewed: 'show', shew: 'show', shewn: 'show', shewing: 'show', sheweth: 'show', shewedst: 'show',
    throughly: 'thoroughly', alway: 'always', brethren2: 'brother', stablish: 'establish',
    enquire: 'inquire', enquiry: 'inquiry', marvellous: 'marvelous',
    jesus: 'jesus', christ: 'christ'
  };

  function stem(w) {
    if (Object.prototype.hasOwnProperty.call(IRREGULAR, w)) return IRREGULAR[w];
    if (w.length <= 3) return w;
    var s = w;
    // plural / 3rd person
    if (s.length > 4 && /ies$/.test(s)) s = s.slice(0, -3) + 'y';
    else if (s.length > 4 && /(sses|shes|ches|xes|zes)$/.test(s)) s = s.slice(0, -2);
    else if (/ss$/.test(s) || /us$/.test(s) || /is$/.test(s)) { /* keep: bless, Jesus, his */ }
    else if (s.length > 3 && /s$/.test(s)) s = s.slice(0, -1);
    // KJV -eth / -est, past -ed, -ing
    if (s.length >= 6 && /(eth|est)$/.test(s)) s = s.slice(0, -3);
    else if (s.length >= 5 && /ed$/.test(s)) s = s.slice(0, -2);
    else if (s.length >= 6 && /ing$/.test(s)) s = s.slice(0, -3);
    if (s !== w && s.length >= 3) {
      // doubled consonant: sinneth -> sinn -> sin, stopped -> stopp -> stop
      if (/([bdgklmnprtvz])\1$/.test(s)) s = s.slice(0, -1);
      // loveth -> lov -> love, maketh -> mak -> make, loved -> lov -> love
      else if (/[^aeiou][aeiou][bdgklmnprstvz]$/.test(s) && !/[wxy]$/.test(s)) s = s + 'e';
      else if (/i$/.test(s)) s = s.slice(0, -1) + 'y';
    }
    // Silent trailing e: believe/believed/believeth -> believ, love -> lov.
    if (s.length >= 4 && /e$/.test(s) && !/ee$/.test(s)) s = s.slice(0, -1);
    return s;
  }

  // Tokenise text into words with their character offsets (for highlighting).
  function tokenizeWithOffsets(text) {
    var out = [];
    var re = /[A-Za-z\u00C0-\u024F]+(?:['\u2019][A-Za-z]+)?/g;
    var m;
    while ((m = re.exec(text))) {
      var raw = m[0].toLowerCase().replace(/[\u2019]/g, "'");
      raw = raw.replace(/'s$/, '').replace(/'/g, '');
      if (!raw) continue;
      out.push({ w: raw, start: m.index, end: m.index + m[0].length });
    }
    return out;
  }
  function tokenize(text) {
    return tokenizeWithOffsets(text).map(function (t) { return t.w; });
  }

  var STOP = {};
  ('a an the and of to in that it is was for on with as by at from or be this but not are his he i they them their ' +
   'thou thee thy ye you your my me we us our shall will unto which who whom have hath had has do did were am been ' +
   'so if then there when all any her she him its also into up out than these those what said upon').split(' ')
    .forEach(function (w) { STOP[w] = 1; STOP[stem(w)] = 1; });
  function isStop(word, st) { return !!(STOP[word] || STOP[st]); }

  // Modern -> KJV synonyms, applied at query time. Symmetric groups.
  var SYN_GROUPS = [
    ['you', 'thee', 'thou', 'ye'],
    ['your', 'thy', 'thine', 'yours'],
    ['yourself', 'thyself'],
    ['yourselves', 'yourselves'],
    ['has', 'hath'],
    ['have', 'hast', 'hath'],
    ['does', 'doth', 'doeth'],
    ['says', 'saith'],
    ['shall', 'will', 'shalt', 'wilt'],
    ['to', 'unto'],
    ['are', 'art'],
    ['is', 'be'],
    ['was', 'wast'],
    ['were', 'wert'],
    ['can', 'canst'],
    ['could', 'couldest', 'couldst'],
    ['would', 'wouldest', 'wouldst'],
    ['should', 'shouldest', 'shouldst'],
    ['did', 'didst'],
    ['among', 'amongst'],
    ['while', 'whilst'],
    ['always', 'alway'],
    ['show', 'shew', 'shewed', 'shewn'],
    ['yes', 'yea'],
    ['no', 'nay'],
    ['holy spirit', 'holy ghost'],
    ['brothers', 'brethren'],
    ['speaker', 'spokesman']
  ];
  var SYN = {};
  SYN_GROUPS.forEach(function (g) {
    g.forEach(function (w) {
      var st = stem(w);
      SYN[st] = SYN[st] || {};
      g.forEach(function (o) { var os = stem(o); if (os !== st) SYN[st][os] = 1; });
    });
  });

  // ---------------------------------------------------------------- index decoding
  function readVarint(u8, pos) {
    var n = 0, shift = 0, b;
    do { b = u8[pos.i++]; n += (b & 127) * Math.pow(2, shift); shift += 7; } while (b & 128);
    return n;
  }

  function decodeIndex(buffer) {
    var u8 = new Uint8Array(buffer);
    var magic = '';
    for (var k = 0; k < MAGIC.length; k++) magic += String.fromCharCode(u8[k]);
    if (magic !== MAGIC) throw new Error('Bad Bible search index');
    var dv = new DataView(buffer);
    var p = MAGIC.length;
    var dec = new TextDecoder('utf-8');
    function section() {
      var len = dv.getUint32(p, true); p += 4;
      var s = u8.subarray(p, p + len); p += len; return s;
    }
    var meta = JSON.parse(dec.decode(section()));
    var dict = section();
    var post = section();
    var textBytes = section();
    var texts = dec.decode(textBytes).split('\n');

    var terms = [];
    var offsets = [];
    var dfs = [];
    var dp = { i: 0 };
    var prev = '';
    var postOff = 0;
    while (dp.i < dict.length) {
      var shared = dict[dp.i++], slen = dict[dp.i++];
      var term = prev.slice(0, shared) + dec.decode(dict.subarray(dp.i, dp.i + slen));
      dp.i += slen;
      var df = readVarint(dict, dp);
      terms.push(term); dfs.push(df); offsets.push(postOff);
      // skip postings bytes for this term: df varints
      var count = 0;
      while (count < df) { if (!(post[postOff++] & 128)) count++; }
      prev = term;
    }
    offsets.push(postOff);

    // verse id -> book / chapter / verse
    var books = meta.books;
    var N = texts.length;
    var vBook = new Uint8Array(N), vChap = new Uint16Array(N), vNum = new Uint16Array(N);
    var id = 0;
    books.forEach(function (b, bi) {
      b.start = id;
      b.verses.forEach(function (cnt, ci) {
        for (var v = 1; v <= cnt; v++) { vBook[id] = bi; vChap[id] = ci + 1; vNum[id] = v; id++; }
      });
      b.end = id;
    });

    var termIndex = new Map();
    for (var t = 0; t < terms.length; t++) termIndex.set(terms[t], t);

    // per-verse stemmed tokens (built lazily on first search)
    var idx = {
      meta: meta, books: books, texts: texts, N: N,
      terms: terms, dfs: dfs, offsets: offsets, post: post, termIndex: termIndex,
      vBook: vBook, vChap: vChap, vNum: vNum,
      lookup: buildBookLookup(books),
      tokens: null, avgLen: 0
    };
    return idx;
  }

  function ensureTokens(idx) {
    if (idx.tokens) return;
    var tokens = new Array(idx.N);
    var total = 0;
    for (var i = 0; i < idx.N; i++) {
      var ws = tokenize(idx.texts[i]);
      var st = new Array(ws.length);
      for (var j = 0; j < ws.length; j++) st[j] = stem(ws[j]);
      tokens[i] = st;
      total += st.length;
    }
    idx.tokens = tokens;
    idx.avgLen = total / idx.N;
  }

  function postings(idx, termId) {
    var df = idx.dfs[termId];
    var out = new Int32Array(df);
    var pos = { i: idx.offsets[termId] };
    var cur = 0;
    for (var k = 0; k < df; k++) { cur += readVarint(idx.post, pos); out[k] = cur; }
    return out;
  }

  // Damerau-Levenshtein distance <= 1 (optimal string alignment)
  function withinEdit1(a, b) {
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    var i = 0, j = 0, edits = 0;
    while (i < la && j < lb) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (la === lb) {
        if (i + 1 < la && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; }
        else { i++; j++; }
      } else if (la > lb) i++;
      else j++;
    }
    if (i < la || j < lb) edits++;
    return edits <= 1;
  }

  function fuzzyTerms(idx, st) {
    var out = [];
    var terms = idx.terms;
    for (var t = 0; t < terms.length; t++) {
      var cand = terms[t];
      if (Math.abs(cand.length - st.length) > 1) continue;
      if (cand === st) continue;
      if (withinEdit1(st, cand)) out.push(t);
    }
    // Prefer more common words if many candidates.
    out.sort(function (a, b) { return idx.dfs[b] - idx.dfs[a]; });
    return out.slice(0, 6);
  }

  function idf(N, df) { return Math.log(1 + (N - df + 0.5) / (df + 0.5)); }

  var K1 = 1.2, B = 0.6;
  var STOP_WEIGHT = 0.25;
  var SYN_WEIGHT = 0.85;
  var FUZZY_WEIGHT = 0.7;

  /*
   * Search. options: { testament: 'OT'|'NT'|null, book: bookIndex|null, limit }
   * Returns { ref, results: [{id, score, tier, matched}], total, terms:[{text, stems}] }
   */
  function search(idx, query, options) {
    options = options || {};
    ensureTokens(idx);
    var q = String(query || '').trim();
    var ref = parseReference(q, idx.books, idx.lookup);
    var words = tokenize(q);
    var out = { ref: ref, results: [], total: 0, queryTerms: [] };
    if (!words.length) return out;
    // "1 cor 13" / "jn 3 16": the numbers and abbreviation are a reference, not verse words.
    if (ref && !ref.bookOnly && /\d/.test(q)) return out;

    // Query term groups: direct stem + synonym stems + fuzzy stems.
    var groups = words.map(function (w) {
      var st = stem(w);
      var g = { word: w, stem: st, stop: isStop(w, st), variants: [] };
      var seen = {};
      function add(term, weight, kind) {
        var tid = idx.termIndex.get(term);
        if (tid === undefined || seen[term]) return;
        seen[term] = 1;
        g.variants.push({ term: term, tid: tid, weight: weight, kind: kind });
      }
      add(st, 1, 'exact');
      if (SYN[st]) Object.keys(SYN[st]).forEach(function (s) { add(s, SYN_WEIGHT, 'syn'); });
      var hasExact = idx.termIndex.has(st);
      if (!hasExact && w.length >= 5) {
        fuzzyTerms(idx, st).forEach(function (tid) {
          var term = idx.terms[tid];
          if (!seen[term]) { seen[term] = 1; g.variants.push({ term: term, tid: tid, weight: FUZZY_WEIGHT, kind: 'fuzzy' }); }
        });
        // also try fuzzy on the raw word (typos can break stemming)
        if (!g.variants.length) fuzzyTerms(idx, w).forEach(function (tid) {
          var term = idx.terms[tid];
          if (!seen[term]) { seen[term] = 1; g.variants.push({ term: term, tid: tid, weight: FUZZY_WEIGHT, kind: 'fuzzy' }); }
        });
      } else if (hasExact && w.length >= 6) {
        // prefix-as-you-type: not needed
      }
      var bestDf = 0;
      g.variants.forEach(function (v) { bestDf = Math.max(bestDf, idx.dfs[v.tid]); });
      g.idf = idf(idx.N, bestDf || 1) * (g.stop ? STOP_WEIGHT : 1);
      return g;
    });
    out.queryTerms = groups.map(function (g) {
      return { word: g.word, stems: g.variants.map(function (v) { return v.term; }) };
    });
    var contentCount = groups.filter(function (g) { return !g.stop; }).length;

    // Candidate collection.
    var cand = new Map(); // id -> array per group of {tf, weight, kind}
    groups.forEach(function (g, gi) {
      g.variants.forEach(function (v) {
        var ps = postings(idx, v.tid);
        for (var k = 0; k < ps.length; k++) {
          var id = ps[k];
          var arr = cand.get(id);
          if (!arr) { arr = new Array(groups.length).fill(null); cand.set(id, arr); }
          var toks = idx.tokens[id];
          var tf = 0;
          for (var j = 0; j < toks.length; j++) if (toks[j] === v.term) tf++;
          if (!tf) tf = 1;
          var cur = arr[gi];
          if (!cur || v.weight > cur.weight || (v.weight === cur.weight && tf > cur.tf)) {
            arr[gi] = { tf: tf, weight: v.weight, kind: v.kind, term: v.term };
          }
        }
      });
    });

    var phrase = groups.map(function (g) { return g.stem; });
    var scored = [];
    var filterBook = options.book === undefined || options.book === null || options.book === '' ? null : Number(options.book);
    var filterT = options.testament || null;

    cand.forEach(function (arr, id) {
      if (filterBook !== null && idx.vBook[id] !== filterBook) return;
      if (filterT && idx.books[idx.vBook[id]].testament !== filterT) return;
      var matched = 0, matchedContent = 0, bm = 0, direct = 0;
      var dl = idx.tokens[id].length;
      for (var gi = 0; gi < groups.length; gi++) {
        var hit = arr[gi];
        if (!hit) continue;
        matched++;
        if (!groups[gi].stop) matchedContent++;
        if (hit.kind === 'exact') direct++;
        var tf = hit.tf;
        bm += groups[gi].idf * hit.weight * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * dl / idx.avgLen));
      }
      if (!matched) return;
      if (contentCount > 0 && matchedContent === 0) return; // only stopwords matched
      var all = matched === groups.length;

      // positions of matched query groups in the verse
      var toks = idx.tokens[id];
      var occ = []; // {pos, gi, direct}
      for (var p = 0; p < toks.length; p++) {
        for (var g2 = 0; g2 < groups.length; g2++) {
          var h = arr[g2];
          if (!h) continue;
          var found = false, isDirect = false;
          for (var vi = 0; vi < groups[g2].variants.length; vi++) {
            if (groups[g2].variants[vi].term === toks[p]) { found = true; isDirect = groups[g2].variants[vi].kind === 'exact'; break; }
          }
          if (found) occ.push({ pos: p, gi: g2, direct: isDirect });
        }
      }
      // exact phrase (consecutive, in order, distinct groups)
      var exactPhrase = false, synPhrase = false;
      if (groups.length > 1) {
        for (var s = 0; s + groups.length <= toks.length && !exactPhrase; s++) {
          var ok = true, allDirect = true;
          for (var q2 = 0; q2 < groups.length; q2++) {
            var gq = groups[q2], hitq = false, dq = false;
            for (var v2 = 0; v2 < gq.variants.length; v2++) {
              if (gq.variants[v2].term === toks[s + q2]) { hitq = true; dq = gq.variants[v2].kind === 'exact'; break; }
            }
            if (!hitq) { ok = false; break; }
            if (!dq) allDirect = false;
          }
          if (ok) { if (allDirect) exactPhrase = true; else synPhrase = true; }
        }
      }
      // smallest window containing all matched groups
      var prox = 0, order = 0;
      if (matched > 1) {
        var need = matched, have = {}, cnt = 0, best = Infinity, left = 0;
        for (var r = 0; r < occ.length; r++) {
          if (!have[occ[r].gi]) { have[occ[r].gi] = 0; cnt++; }
          have[occ[r].gi]++;
          while (cnt === need) {
            best = Math.min(best, occ[r].pos - occ[left].pos + 1);
            have[occ[left].gi]--;
            if (!have[occ[left].gi]) cnt--;
            left++;
          }
        }
        if (best < Infinity) prox = need / best; // 1 = adjacent
        // order: longest increasing subsequence of group indexes in order of appearance
        var seq = occ.map(function (o) { return o.gi; });
        var lis = [];
        for (var a = 0; a < seq.length; a++) {
          var m = 1;
          for (var b2 = 0; b2 < a; b2++) if (seq[b2] < seq[a] && lis[b2] + 1 > m) m = lis[b2] + 1;
          lis.push(m);
        }
        var bestLis = Math.max.apply(null, lis);
        order = (bestLis - 1) / (matched - 1);
      }
      var coverage = matched / groups.length;
      var tier = exactPhrase ? 3 : (synPhrase ? 2.5 : (all ? 2 : 1));
      var score = bm + 3 * prox + 1.5 * order + 4 * coverage + 0.5 * (direct / groups.length);
      // shorter verses that contain the query are more likely "the" verse being remembered
      score += 0.8 * (groups.length / Math.max(dl, groups.length));
      scored.push({ id: id, score: score, tier: tier, matched: matched, exactPhrase: exactPhrase });
    });

    scored.sort(function (x, y) {
      if (y.tier !== x.tier) return y.tier - x.tier;
      if (Math.abs(y.score - x.score) > 1e-9) return y.score - x.score;
      return x.id - y.id;
    });
    out.total = scored.length;
    out.results = scored;
    return out;
  }

  // Highlight: return [{text, mark}] segments for a verse.
  function highlightSegments(idx, id, queryTerms) {
    var text = idx.texts[id];
    var toks = tokenizeWithOffsets(text);
    var stems = {};
    (queryTerms || []).forEach(function (qt) { qt.stems.forEach(function (s) { stems[s] = 1; }); });
    var segs = [];
    var cursor = 0;
    toks.forEach(function (t) {
      if (!stems[stem(t.w)]) return;
      if (t.start > cursor) segs.push({ text: text.slice(cursor, t.start), mark: false });
      segs.push({ text: text.slice(t.start, t.end), mark: true });
      cursor = t.end;
    });
    if (cursor < text.length) segs.push({ text: text.slice(cursor), mark: false });
    return segs;
  }

  function verseRef(idx, id) {
    return { book: idx.books[idx.vBook[id]].name, bookIndex: idx.vBook[id], chapter: idx.vChap[id], verse: idx.vNum[id] };
  }

  var api = {
    MAGIC: MAGIC,
    decodeIndex: decodeIndex,
    ensureTokens: ensureTokens,
    search: search,
    parseReference: parseReference,
    refLabel: refLabel,
    stem: stem,
    tokenize: tokenize,
    highlightSegments: highlightSegments,
    verseRef: verseRef,
    buildBookLookup: buildBookLookup,
    withinEdit1: withinEdit1
  };
  root.BibleSearchCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
