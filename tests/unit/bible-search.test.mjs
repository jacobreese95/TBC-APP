// Unit tests for Bible reference + full-text search (feat/bible-search).
// Uses the committed index TBC-APP/bible/search/kjv-search.bin.gz.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const require = createRequire(import.meta.url);
const core = require("../../TBC-APP/bible/search/bible-search-core.js");

let idx;
before(() => {
  const gz = readFileSync(new URL("../../TBC-APP/bible/search/kjv-search.bin.gz", import.meta.url));
  const buf = gunzipSync(gz);
  idx = core.decodeIndex(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  core.ensureTokens(idx);
});

function refs(query, options, n = 3) {
  const r = core.search(idx, query, options || {});
  return r.results.slice(0, n).map((x) => {
    const v = core.verseRef(idx, x.id);
    return v.book + " " + v.chapter + ":" + v.verse;
  });
}
function total(query, options) {
  return core.search(idx, query, options || {}).total;
}
function ref(q) {
  const r = core.parseReference(q, idx.books, idx.lookup);
  return r ? { label: core.refLabel(idx.books, r), book: r.book.name, chapter: r.chapter, verse: r.verse, bookOnly: !!r.bookOnly, verseEnd: r.verseEnd || null } : null;
}

describe("index", () => {
  it("holds all 66 books and 31,102 verses", () => {
    assert.equal(idx.books.length, 66);
    assert.equal(idx.N, 31102);
    assert.equal(idx.texts.length, 31102);
  });
});

describe("ranking", () => {
  it('"Jesus wept" ranks John 11:35 first', () => {
    assert.equal(refs("Jesus wept")[0], "John 11:35");
  });
  it('"for God so loved" ranks John 3:16 first', () => {
    assert.equal(refs("for God so loved")[0], "John 3:16");
  });
  it("is case and punctuation insensitive", () => {
    assert.equal(refs("JESUS WEPT!")[0], "John 11:35");
    assert.equal(refs("for god, so loved...")[0], "John 3:16");
  });
  it("matches words in any order", () => {
    assert.equal(refs("wept Jesus")[0], "John 11:35");
  });
});

describe("half-remembered / modern wording", () => {
  it('"god loved the world so much he gave his son" puts John 3:16 in the top 3', () => {
    assert.ok(refs("god loved the world so much he gave his son").includes("John 3:16"));
  });
  it('"i can do all things through christ" puts Philippians 4:13 first', () => {
    assert.equal(refs("i can do all things through christ")[0], "Philippians 4:13");
  });
  it('"the lord is my shepherd i will not want" puts Psalms 23:1 first (will/shall synonym)', () => {
    assert.equal(refs("the lord is my shepherd i will not want")[0], "Psalms 23:1");
  });
  it("modern pronouns find KJV thee/thou wording", () => {
    const top = refs("your word is a lamp to my feet and a light to my path", {}, 3);
    assert.ok(top.includes("Psalms 119:105"), top.join(", "));
  });
});

describe("stemming", () => {
  it("weep finds John 11:35 (wept)", () => {
    assert.ok(refs("weep", {}, 10).includes("John 11:35"));
  });
  it("KJV -eth/-est forms share a stem with modern forms", () => {
    assert.equal(core.stem("weepeth"), core.stem("wept"));
    assert.equal(core.stem("loveth"), core.stem("loved"));
    assert.equal(core.stem("loveth"), core.stem("love"));
    assert.equal(core.stem("believeth"), core.stem("believed"));
    assert.equal(core.stem("crieth"), core.stem("cried"));
  });
});

describe("typo tolerance", () => {
  it('"beleive" finds verses with believe/believed', () => {
    assert.ok(total("beleive") > 0);
  });
  it('"rightousness" finds righteousness verses', () => {
    const r = core.search(idx, "rightousness", {});
    assert.ok(r.total > 0);
    assert.match(idx.texts[r.results[0].id], /righteousness/i);
  });
  it('"sheperd" finds shepherd verses', () => {
    const r = core.search(idx, "sheperd", {});
    assert.ok(r.results.slice(0, 10).some((x) => /shepherd/i.test(idx.texts[x.id])));
  });
});

describe("reference parsing", () => {
  const cases = [
    ["John 3:16", "John", 3, 16],
    ["jn 3 16", "John", 3, 16],
    ["1 cor 13", "1 Corinthians", 13, null],
    ["Ps 23", "Psalms", 23, null],
    ["first corinthians 13", "1 Corinthians", 13, null],
    ["1st cor 13:4", "1 Corinthians", 13, 4],
    ["II Timothy 3:16", "2 Timothy", 3, 16],
    ["song of songs 2", "Song of Solomon", 2, null],
    ["psalm 23:1", "Psalms", 23, 1],
    ["rev 22.21", "Revelation", 22, 21],
  ];
  for (const [q, book, chapter, verse] of cases) {
    it(JSON.stringify(q) + " -> " + book + " " + chapter + (verse ? ":" + verse : ""), () => {
      const r = ref(q);
      assert.ok(r, "not parsed");
      assert.equal(r.book, book);
      assert.equal(r.chapter, chapter);
      assert.equal(r.verse, verse);
    });
  }
  it("parses ranges", () => {
    const r = ref("1 cor 13:4-7");
    assert.equal(r.verse, 4);
    assert.equal(r.verseEnd, 7);
  });
  it("book-only queries", () => {
    const r = ref("Ruth");
    assert.equal(r.book, "Ruth");
    assert.equal(r.bookOnly, true);
  });
  it("single-chapter books: Jude 3 = Jude 1:3", () => {
    assert.equal(ref("Jude 3").label, "Jude 1:3");
  });
  it("plain word queries are not references", () => {
    assert.equal(ref("Jesus wept"), null);
    assert.equal(ref("love"), null);
  });
  it("search reports the reference alongside text results", () => {
    const r = core.search(idx, "jn 3 16", {});
    assert.equal(core.refLabel(idx.books, r.ref), "John 3:16");
  });
});

describe("filters", () => {
  it("Old Testament filter keeps only OT verses", () => {
    const r = core.search(idx, "shepherd", { testament: "OT" });
    assert.ok(r.total > 0);
    assert.ok(r.results.every((x) => idx.books[idx.vBook[x.id]].testament === "OT"));
  });
  it("New Testament filter keeps only NT verses", () => {
    const r = core.search(idx, "shepherd", { testament: "NT" });
    assert.ok(r.total > 0);
    assert.ok(r.results.every((x) => idx.books[idx.vBook[x.id]].testament === "NT"));
  });
  it("book filter keeps only that book", () => {
    const john = idx.books.findIndex((b) => b.name === "John");
    const r = core.search(idx, "love", { book: john });
    assert.ok(r.total > 0);
    assert.ok(r.results.every((x) => idx.vBook[x.id] === john));
    const all = total("love");
    const ot = total("love", { testament: "OT" });
    const nt = total("love", { testament: "NT" });
    assert.equal(ot + nt, all);
  });
});

describe("highlighting", () => {
  it("marks matched words, including stemmed forms", () => {
    const r = core.search(idx, "weep", {});
    const hit = r.results.find((x) => { const v = core.verseRef(idx, x.id); return v.book === "John" && v.chapter === 11 && v.verse === 35; });
    const segs = core.highlightSegments(idx, hit.id, r.queryTerms);
    assert.deepEqual(segs.filter((s) => s.mark).map((s) => s.text), ["wept"]);
  });
});
