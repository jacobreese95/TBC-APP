// Firestore security-rules policy tests for TBC-APP.
// Run through `npm run test:rules` (scripts/test-rules.mjs), which starts the emulator.
//
// Collection and field names come from the app source:
//   users/{uid}: approved (bool), role ('member' | 'leader' | 'admin'), ministries, leaderOf, ...
//     (TBC-APP/auth.js signUpUser/ensureUserProfile, TBC-APP/admin-app.js)
//   users/{uid}/savedMusicGroups/{id}  (calendar-app-part1a2.js)
//   events, photos, chats/{room}/messages, musicGroups, scheduleRequests, settings,
//   soulWinningAssignments, soulWinningLeads, soulWinningTerritories
//
// Expected policy under test:
//   1. unauthenticated users cannot read member data;
//   2. a user cannot set or change their own `approved` flag or `role`;
//   3. only admins approve users or change roles;
//   4. pending (signed-in, not approved) users cannot read protected collections.
import { after, before, beforeEach, describe, it } from "node:test";
import fs from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc } from "firebase/firestore";
import emulatorTarget from "./emulator-target.cjs";

const rulesPath = process.env.FIRESTORE_RULES_PATH || "firestore.rules";
// Same resolution as content.test.cjs: FIRESTORE_EMULATOR_HOST, RULES_EMULATOR_PORT,
// FIRESTORE_EMULATOR_PORT, then firebase.json (see emulator-target.cjs).
const { host: emuHost, port } = emulatorTarget.firestoreEmulatorTarget();

const ADMIN = "qa-admin";
const MEMBER = "qa-member";
const MEMBER2 = "qa-member-2";
const PENDING = "qa-pending";
const NEWUSER = "qa-new-user";

const PROTECTED = ["events", "photos", "musicGroups", "scheduleRequests", "soulWinningLeads", "soulWinningAssignments", "soulWinningTerritories"];

let env;
const asAnon = () => env.unauthenticatedContext().firestore();
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-tbc-qa",
    firestore: { rules: fs.readFileSync(rulesPath, "utf8"), host: emuHost, port },
  });
});
after(async () => { if (env) await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users", ADMIN), { name: "QA Admin", approved: true, role: "admin", ministries: [] });
    await setDoc(doc(db, "users", MEMBER), { name: "QA Member", approved: true, role: "member", ministries: ["Music Ministry"] });
    await setDoc(doc(db, "users", MEMBER2), { name: "QA Member 2", approved: true, role: "member", ministries: [] });
    await setDoc(doc(db, "users", PENDING), { name: "QA Pending", approved: false, role: "member", ministries: [] });
    await setDoc(doc(db, "users", MEMBER, "savedMusicGroups", "g1"), { name: "Group" });
    for (const c of PROTECTED) await setDoc(doc(db, c, "seed"), { title: "seed", ministry: "Whole Church" });
    await setDoc(doc(db, "settings", "seed"), { value: 1 });
    await setDoc(doc(db, "chats", "Whole Church", "messages", "seed"), { text: "hello", uid: MEMBER });
  });
});

describe("1. unauthenticated users cannot read member data", () => {
  it("cannot read a user profile", async () => {
    await assertFails(getDoc(doc(asAnon(), "users", MEMBER)));
  });
  it("cannot list users", async () => {
    await assertFails(getDocs(collection(asAnon(), "users")));
  });
  for (const c of PROTECTED) {
    it(`cannot read ${c}`, async () => {
      await assertFails(getDoc(doc(asAnon(), c, "seed")));
    });
  }
  it("cannot read ministry chat messages", async () => {
    await assertFails(getDoc(doc(asAnon(), "chats", "Whole Church", "messages", "seed")));
  });
  it("cannot write a user profile", async () => {
    await assertFails(setDoc(doc(asAnon(), "users", "anon-created"), { approved: true, role: "admin" }));
  });
});

describe("2. a user cannot set their own approved flag or role", () => {
  it("pending user cannot approve themself (update)", async () => {
    await assertFails(updateDoc(doc(as(PENDING), "users", PENDING), { approved: true }));
  });
  it("pending user cannot approve themself (merge set)", async () => {
    await assertFails(setDoc(doc(as(PENDING), "users", PENDING), { approved: true }, { merge: true }));
  });
  it("member cannot promote themself to admin", async () => {
    await assertFails(updateDoc(doc(as(MEMBER), "users", MEMBER), { role: "admin" }));
  });
  it("member cannot promote themself to leader", async () => {
    await assertFails(setDoc(doc(as(MEMBER), "users", MEMBER), { role: "leader" }, { merge: true }));
  });
  it("pending user cannot promote themself to admin", async () => {
    await assertFails(updateDoc(doc(as(PENDING), "users", PENDING), { role: "admin" }));
  });
  it("new user cannot create their own profile already approved", async () => {
    await assertFails(setDoc(doc(as(NEWUSER), "users", NEWUSER), { name: "New", approved: true, role: "member", ministries: [] }));
  });
  it("new user cannot create their own profile as admin", async () => {
    await assertFails(setDoc(doc(as(NEWUSER), "users", NEWUSER), { name: "New", approved: false, role: "admin", ministries: [] }));
  });
  it("new user cannot create a profile under someone else's uid", async () => {
    await assertFails(setDoc(doc(as(NEWUSER), "users", "someone-else"), { name: "X", approved: false, role: "member" }));
  });
  it("member cannot change another member's role", async () => {
    await assertFails(updateDoc(doc(as(MEMBER), "users", MEMBER2), { role: "admin" }));
  });
  it("allowed: new user creates their own pending member profile (as signup does)", async () => {
    await assertSucceeds(setDoc(doc(as(NEWUSER), "users", NEWUSER), {
      name: "New", email: "new@example.com", phone: "", address: "", birthday: "",
      approved: false, role: "member", ministries: [],
    }, { merge: true }));
  });
  it("allowed: member updates their own non-privilege profile fields (as profile.html does)", async () => {
    await assertSucceeds(updateDoc(doc(as(MEMBER), "users", MEMBER), {
      name: "QA Member Renamed", phone: "555-0100", address: "1 Main St", birthday: "1990-01-01", theme: "dark",
    }));
  });
  it("allowed: user reads their own profile", async () => {
    await assertSucceeds(getDoc(doc(as(PENDING), "users", PENDING)));
  });
});

describe("3. only admins approve users or change roles", () => {
  it("allowed: admin approves a pending user", async () => {
    await assertSucceeds(updateDoc(doc(as(ADMIN), "users", PENDING), { approved: true }));
  });
  it("allowed: admin changes a user's role", async () => {
    await assertSucceeds(updateDoc(doc(as(ADMIN), "users", MEMBER), { role: "leader" }));
  });
  it("allowed: admin lists all users", async () => {
    await assertSucceeds(getDocs(collection(as(ADMIN), "users")));
  });
  it("non-admin member cannot approve a pending user", async () => {
    await assertFails(updateDoc(doc(as(MEMBER), "users", PENDING), { approved: true }));
  });
  it("pending user cannot approve another user", async () => {
    await assertFails(updateDoc(doc(as(PENDING), "users", MEMBER2), { approved: false }));
  });
  it("member cannot delete another user's profile", async () => {
    await assertFails(deleteDoc(doc(as(MEMBER), "users", MEMBER2)));
  });
});

describe("4. pending users cannot read protected collections", () => {
  for (const c of PROTECTED) {
    it(`pending user cannot read ${c}`, async () => {
      await assertFails(getDoc(doc(as(PENDING), c, "seed")));
    });
  }
  it("pending user cannot list users (directory)", async () => {
    await assertFails(getDocs(collection(as(PENDING), "users")));
  });
  it("pending user cannot read another member's profile", async () => {
    await assertFails(getDoc(doc(as(PENDING), "users", MEMBER)));
  });
  it("pending user cannot read ministry chat messages", async () => {
    await assertFails(getDocs(collection(as(PENDING), "chats", "Whole Church", "messages")));
  });
  it("pending user cannot read another user's saved music groups", async () => {
    await assertFails(getDoc(doc(as(PENDING), "users", MEMBER, "savedMusicGroups", "g1")));
  });
  it("allowed: approved member can read events", async () => {
    await assertSucceeds(getDoc(doc(as(MEMBER), "events", "seed")));
  });
});
