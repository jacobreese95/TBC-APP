// Unit tests for the admin saveUser payload builder (TBC-APP/admin-user-update.js).
// Run by "npm test" via scripts/run-tests.mjs, or directly:
//   node --test tests/unit/admin-user-update.test.mjs
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildUserUpdate, isPromotion } = require("../../TBC-APP/admin-user-update.js");

const base = {
  ministries: ["Whole Church"],
  leaderOf: [],
  name: "Test Person",
  birthday: "",
  churchJoinedYear: "",
  phone: "",
  address: "",
  songs: [],
  musicGroupNames: [],
};

describe("buildUserUpdate: promotion to leader/admin approves", () => {
  it("member -> leader writes approved: true even if the field says pending", () => {
    const out = buildUserUpdate({ ...base, role: "leader", approved: false }, "member");
    assert.equal(out.role, "leader");
    assert.equal(out.approved, true);
  });
  it("member -> admin writes approved: true", () => {
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: false }, "member").approved, true);
  });
  it("unset previous role -> leader writes approved: true", () => {
    assert.equal(buildUserUpdate({ ...base, role: "leader", approved: false }, undefined).approved, true);
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: false }, "").approved, true);
  });
});

describe("buildUserUpdate: re-saving an existing leader/admin keeps Approval Status", () => {
  it("re-saving an approved leader keeps approved: true", () => {
    assert.equal(buildUserUpdate({ ...base, role: "leader", approved: true }, "leader").approved, true);
  });
  it("re-saving an approved admin keeps approved: true", () => {
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: true }, "admin").approved, true);
  });
  it("suspending a leader (leader -> leader, Approval Status Pending) writes approved: false", () => {
    assert.equal(buildUserUpdate({ ...base, role: "leader", approved: false }, "leader").approved, false);
  });
  it("suspending an admin (admin -> admin, Approval Status Pending) writes approved: false", () => {
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: false }, "admin").approved, false);
  });
  it("a suspended leader stays suspended when re-saved", () => {
    assert.equal(buildUserUpdate({ ...base, role: "leader", approved: false }, "leader").approved, false);
  });
  it("leader -> admin and admin -> leader keep the Approval Status field", () => {
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: false }, "leader").approved, false);
    assert.equal(buildUserUpdate({ ...base, role: "leader", approved: false }, "admin").approved, false);
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: true }, "leader").approved, true);
  });
});

describe("buildUserUpdate: members and demotion keep the Approval Status field", () => {
  it("member keeps approved: false", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: false }, "member").approved, false);
  });
  it("member keeps approved: true", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: true }, "member").approved, true);
  });
  it("demoting an approved leader to member does not change approved", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: true }, "leader").approved, true);
  });
  it("demoting a suspended admin to member keeps approved: false", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: false }, "admin").approved, false);
  });
  it("missing approved value writes false (same as the old form read)", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member" }, "member").approved, false);
  });
});

describe("buildUserUpdate: other fields are passed through unchanged", () => {
  it("keeps every other field and does not mutate the input", () => {
    const input = { ...base, role: "leader", approved: false, leaderOf: ["Nursery"], photoURL: "https://example.com/a.jpg" };
    const copy = structuredClone(input);
    const out = buildUserUpdate(input, "member");
    assert.deepEqual(input, copy);
    const { approved, ...restOut } = out;
    const { approved: _a, ...restIn } = input;
    assert.deepEqual(restOut, restIn);
    assert.equal(approved, true);
  });
  it("isPromotion is true only from member/unset to leader/admin", () => {
    assert.equal(isPromotion("member", "leader"), true);
    assert.equal(isPromotion(undefined, "admin"), true);
    assert.equal(isPromotion("leader", "leader"), false);
    assert.equal(isPromotion("leader", "admin"), false);
    assert.equal(isPromotion("admin", "member"), false);
    assert.equal(isPromotion("member", "member"), false);
  });
});
