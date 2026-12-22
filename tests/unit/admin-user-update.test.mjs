// Unit tests for the admin saveUser payload builder (TBC-APP/admin-user-update.js).
// Run by "npm test" via scripts/run-tests.mjs, or directly:
//   node --test tests/unit/admin-user-update.test.mjs
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildUserUpdate, roleImpliesApproved } = require("../../TBC-APP/admin-user-update.js");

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

describe("buildUserUpdate: leader/admin roles are approved", () => {
  it("role 'admin' with approved false writes approved: true", () => {
    const out = buildUserUpdate({ ...base, role: "admin", approved: false });
    assert.equal(out.role, "admin");
    assert.equal(out.approved, true);
  });
  it("role 'leader' with approved false writes approved: true", () => {
    const out = buildUserUpdate({ ...base, role: "leader", approved: false });
    assert.equal(out.role, "leader");
    assert.equal(out.approved, true);
  });
  it("role 'admin' that is already approved stays approved", () => {
    assert.equal(buildUserUpdate({ ...base, role: "admin", approved: true }).approved, true);
  });
});

describe("buildUserUpdate: members and demotion keep the Approval Status field", () => {
  it("member keeps approved: false", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: false }).approved, false);
  });
  it("member keeps approved: true", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: true }).approved, true);
  });
  it("demoting an approved leader to member does not change approved", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member", approved: true }).approved, true);
  });
  it("member with a missing approved value writes false (same as the old form read)", () => {
    assert.equal(buildUserUpdate({ ...base, role: "member" }).approved, false);
  });
});

describe("buildUserUpdate: other fields are passed through unchanged", () => {
  it("keeps every other field and does not mutate the input", () => {
    const input = { ...base, role: "leader", approved: false, leaderOf: ["Nursery"], photoURL: "https://example.com/a.jpg" };
    const copy = structuredClone(input);
    const out = buildUserUpdate(input);
    assert.deepEqual(input, copy);
    const { approved, ...restOut } = out;
    const { approved: _a, ...restIn } = input;
    assert.deepEqual(restOut, restIn);
    assert.equal(approved, true);
  });
  it("roleImpliesApproved is true only for 'leader' and 'admin'", () => {
    assert.equal(roleImpliesApproved("leader"), true);
    assert.equal(roleImpliesApproved("admin"), true);
    assert.equal(roleImpliesApproved("member"), false);
    assert.equal(roleImpliesApproved(undefined), false);
  });
});
