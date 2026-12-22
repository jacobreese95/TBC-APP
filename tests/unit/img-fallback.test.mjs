// Unit tests for the Storage-outage fallback helper (TBC-APP/img-fallback.js).
// Run by "npm test" via scripts/run-tests.mjs (node --test tests/unit/*.test.mjs).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const fb = require("../../TBC-APP/img-fallback.js");

describe("initials()", () => {
  const cases = [
    ["Jane Doe", "JD"],
    ["mary ann smith", "MS"],
    ["Cher", "C"],
    ["  Jacob   Reese  ", "JR"],
    ["Dr. Bob", "DB"],
    ["jdoe@example.com", "J"],
    ["José Álvarez", "JÁ"],
    ["", "?"],
    ["   ", "?"],
    [null, "?"],
    [undefined, "?"],
    ["👤", "?"],
  ];
  for (const [input, want] of cases) {
    it(JSON.stringify(input) + " -> " + want, () => {
      assert.equal(fb.initials(input), want);
    });
  }
});

describe("friendlyUploadError()", () => {
  it("returns the friendly message for Storage/network errors", () => {
    const orig = console.error;
    const logged = [];
    console.error = (...a) => logged.push(a);
    try {
      assert.equal(fb.friendlyUploadError({ code: "storage/unknown", message: "Firebase Storage: ..." }), fb.UPLOAD_UNAVAILABLE_MSG);
      assert.equal(fb.friendlyUploadError(new Error("network error")), fb.UPLOAD_UNAVAILABLE_MSG);
    } finally {
      console.error = orig;
    }
    assert.equal(logged.length, 2, "the real error is logged to the console");
  });
  it("keeps local validation messages the user can fix", () => {
    const orig = console.error;
    console.error = () => {};
    try {
      assert.equal(fb.friendlyUploadError(new Error("Please choose an image file.")), "Please choose an image file.");
      assert.equal(fb.friendlyUploadError(new Error("Image is still too large after resize. Try a smaller photo.")), "Image is still too large after resize. Try a smaller photo.");
    } finally {
      console.error = orig;
    }
  });
  it("uses the exact requested wording", () => {
    assert.equal(fb.UPLOAD_UNAVAILABLE_MSG, "Photo uploads are temporarily unavailable. Please try again later.");
  });
});
