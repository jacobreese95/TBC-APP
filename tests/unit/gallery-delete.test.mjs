// Unit tests for gallery delete (TBC-APP/img-fallback.js deleteGalleryPhoto).
// Run by "npm test" via scripts/run-tests.mjs (node --test tests/unit/*.test.mjs).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { deleteGalleryPhoto } = require("../../TBC-APP/img-fallback.js");

function harness({ fileError } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      storagePath: "church-photos/u1/p1.jpg",
      deleteFile: async (p) => {
        calls.push("file:" + p);
        if (fileError) throw fileError;
      },
      deleteRecord: async () => { calls.push("record"); },
    },
  };
}

const quiet = async (fn) => {
  const ow = console.warn, oe = console.error;
  console.warn = () => {}; console.error = () => {};
  try { return await fn(); } finally { console.warn = ow; console.error = oe; }
};

describe("deleteGalleryPhoto()", () => {
  it("deletes the stored file first, then the record", async () => {
    const h = harness();
    const r = await deleteGalleryPhoto(h.deps);
    assert.deepEqual(h.calls, ["file:church-photos/u1/p1.jpg", "record"]);
    assert.equal(r.fileAlreadyGone, false);
  });

  it("Storage failure (e.g. 402): rethrows and keeps the record", async () => {
    const err = Object.assign(new Error("Firebase Storage: unknown"), { code: "storage/unknown", status: 402 });
    const h = harness({ fileError: err });
    await quiet(() => assert.rejects(deleteGalleryPhoto(h.deps), (e) => e === err));
    assert.deepEqual(h.calls, ["file:church-photos/u1/p1.jpg"]);
  });

  it("permission error on the file delete also keeps the record", async () => {
    const h = harness({ fileError: Object.assign(new Error("unauthorized"), { code: "storage/unauthorized" }) });
    await quiet(() => assert.rejects(deleteGalleryPhoto(h.deps)));
    assert.equal(h.calls.includes("record"), false);
  });

  it("storage/object-not-found: the file is already gone, so the record is deleted", async () => {
    const h = harness({ fileError: Object.assign(new Error("not found"), { code: "storage/object-not-found" }) });
    const r = await quiet(() => deleteGalleryPhoto(h.deps));
    assert.deepEqual(h.calls, ["file:church-photos/u1/p1.jpg", "record"]);
    assert.equal(r.fileAlreadyGone, true);
  });

  it("a record without storagePath only deletes the record", async () => {
    const h = harness();
    h.deps.storagePath = "";
    await deleteGalleryPhoto(h.deps);
    assert.deepEqual(h.calls, ["record"]);
  });

  it("a failed record delete is reported", async () => {
    const h = harness();
    h.deps.deleteRecord = async () => { throw new Error("firestore failed"); };
    await assert.rejects(deleteGalleryPhoto(h.deps), /firestore failed/);
  });
});
