// Autosave when writes fail, or succeed without saying so, and when an
// observer throws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAutosave, createLibrary, memoryStore } from "../dist/index.js";
import { AT, U, content, rev } from "./conformance.mjs";

const R = U(1), A = U(10), B = U(11);
const draft = (name, more = {}) => ({ recipe_id: R, base_revision: A, schema_version: "0.3", content: content(name), history_start: content(), history: [], applied: 0, updated_at: AT, ...more });
const settle = () => new Promise((r) => setTimeout(r, 0));

/** A library whose next calls go wrong: `before` fails first, `after` commits and then loses the reply. `offline` fails reads. */
async function setup(options = {}) {
  const lib = createLibrary(memoryStore());
  await lib.save(rev(R, A, []));
  const plan = [];
  const w = { offline: false, calls: [] };
  const wrap = (name) => async (...a) => {
    w.calls.push(name);
    const how = plan.shift();
    if (how === "before") throw new Error("not written");
    const r = await lib[name](...a);
    if (how === "after") throw new Error("reply lost");
    return r;
  };
  const read = (name) => async (...a) => { if (w.offline) throw new Error("offline"); return lib[name](...a); };
  const faulty = { ...lib, saveDraft: wrap("saveDraft"), save: wrap("save"), discardDraft: wrap("discardDraft"), openDraft: read("openDraft"), open: read("open") };
  const auto = createAutosave(faulty, { sequence: null, ...options });
  return { lib, auto, plan, w };
}

test("a draft write that committed but lost its reply is found, not repeated, and later writes work", async () => {
  const { lib, auto, plan, w } = await setup();
  plan.push("after");
  auto.changed(draft("one"), "discrete");
  assert.equal(await auto.flush(), "saved");
  assert.deepEqual(w.calls, ["saveDraft"], "written once");
  assert.equal(auto.sequence, (await lib.openDraft(R)).sequence);
  auto.changed(draft("two"), "discrete");
  assert.equal(await auto.flush(), "saved");
  assert.equal((await lib.openDraft(R)).content.name, "two");
});

test("while storage can't be read the outcome is unknown, and nothing is written until it can", async () => {
  const { lib, auto, plan, w } = await setup();
  plan.push("after");
  w.offline = true;
  auto.changed(draft("one"), "discrete");
  assert.equal(await auto.flush(), "unknown");
  assert.match(auto.error.message, /reply lost/);
  auto.changed(draft("two"), "discrete");
  await settle();
  assert.equal(auto.status, "unknown");
  await assert.rejects(auto.commit(rev(R, B, [A], content("two"))), (e) => e.code === "outcome-unknown");
  await assert.rejects(auto.discard(R, draft("two")), (e) => e.code === "outcome-unknown");
  assert.deepEqual(w.calls, ["saveDraft"], "no blind write");
  w.offline = false;
  assert.equal(await auto.retry(), "saved");
  assert.equal((await lib.openDraft(R)).content.name, "two");
});

test("a save that committed but lost its reply is reported as saved, once", async () => {
  const committed = [];
  const { lib, auto, plan } = await setup({ onCommitted: (r, head) => committed.push([r.envelope.revision_id, head]) });
  auto.changed(draft("one"), "discrete");
  await auto.flush();
  plan.push("after");
  assert.deepEqual(await auto.commit(rev(R, B, [A], content("one"))), { status: "saved", head: B });
  assert.deepEqual(committed, [[B, B]]);
  assert.equal((await lib.revisions(R)).length, 2);
  auto.changed(draft("two", { base_revision: B }), "discrete");
  assert.equal(await auto.flush(), "saved");
});

test("a save found later to have committed: work done meanwhile is a draft of that revision", async () => {
  const committed = [];
  const { lib, auto, plan, w } = await setup({ onCommitted: (r) => committed.push(r.envelope.revision_id) });
  auto.changed(draft("one"), "discrete");
  await auto.flush();
  plan.push("after");
  w.offline = true;
  await assert.rejects(auto.commit(rev(R, B, [A], content("one"))), (e) => e.code === "outcome-unknown");
  auto.changed(draft("two"), "discrete"); // still names the old base
  await settle();
  w.offline = false;
  assert.equal(await auto.retry(), "saved");
  assert.deepEqual(committed, [B]);
  const stored = await lib.openDraft(R);
  assert.deepEqual([stored.content.name, stored.base_revision, stored.head], ["two", B, B], "not stale");
});

test("a save that certainly failed keeps the draft and can be made again", async () => {
  const { lib, auto, plan } = await setup();
  auto.changed(draft("one"), "discrete");
  await auto.flush();
  plan.push("before");
  await assert.rejects(auto.commit(rev(R, B, [A], content("one"))), /not written/);
  assert.equal((await lib.openDraft(R)).content.name, "one");
  assert.equal((await auto.commit(rev(R, B, [A], content("one")))).status, "saved");
});

test("discard: a lost reply, a failure, a draft already gone, and another writer's draft", async () => {
  const { lib, auto, plan } = await setup();
  auto.changed(draft("one"), "discrete");
  await auto.flush();
  plan.push("before");
  await assert.rejects(auto.discard(R, draft("one")), /not written/);
  assert.equal(auto.status, "saved", "the draft is still stored");
  plan.push("after");
  await auto.discard(R, draft("one"));
  assert.equal(await lib.openDraft(R), undefined);
  auto.changed(draft("two"), "discrete");
  await auto.flush();
  await lib.discardDraft(R, auto.sequence);
  await auto.discard(R, draft("two"));
  assert.deepEqual([auto.status, auto.sequence], ["saved", null], "already gone is discarded");
  auto.changed(draft("three"), "discrete");
  await auto.flush();
  await lib.saveDraft(draft("theirs"), auto.sequence);
  await assert.rejects(auto.discard(R, draft("three")), (e) => e.code === "stale-draft");
  assert.equal((await lib.openDraft(R)).content.name, "theirs", "another writer's draft is never removed");
});

test("an edit made while a failing write runs is itself written", async () => {
  let fail;
  const lib = createLibrary(memoryStore());
  await lib.save(rev(R, A, []));
  let calls = 0;
  const auto = createAutosave({ ...lib, saveDraft: async (...a) => { if (++calls === 1) { await new Promise((r) => (fail = r)); throw new Error("transient"); } return lib.saveDraft(...a); } }, { sequence: null });
  auto.changed(draft("one"), "discrete");
  auto.changed(draft("two"), "discrete");
  fail();
  assert.equal(await auto.flush(), "saved");
  assert.equal((await lib.openDraft(R)).content.name, "two");
});

test("clearing removes the stored draft, and a failed removal is tried again", async () => {
  const { lib, auto, plan } = await setup();
  auto.changed(draft("one"), "discrete");
  await auto.flush();
  plan.push("before");
  auto.cleared(R, "discrete");
  assert.equal(await auto.flush(), "failed");
  assert.equal(await auto.retry(), "saved");
  assert.equal(await lib.openDraft(R), undefined);
});

test("an observer that throws on every status changes nothing, and its error is reported", async () => {
  const errors = [];
  const { lib, auto } = await setup({ onStatus: (s) => { throw new Error(`observer: ${s}`); }, onObserverError: (e) => errors.push(e.message) });
  auto.changed(draft("one"), "discrete");
  assert.equal(await auto.flush(), "saved");
  assert.equal((await lib.openDraft(R)).content.name, "one");
  assert.deepEqual(await auto.commit(rev(R, B, [A], content("one"))), { status: "saved", head: B });
  assert.deepEqual([...new Set(errors)].sort(), ["observer: saved", "observer: saving"]);
});

test("closed: a waiting debounce is cancelled, a write in flight changes nothing more, and later calls write nothing", async () => {
  let due, release;
  const lib = createLibrary(memoryStore());
  await lib.save(rev(R, A, []));
  let calls = 0;
  const auto = createAutosave({ ...lib, saveDraft: async (...a) => { calls++; await new Promise((r) => (release = r)); return lib.saveDraft(...a); } }, { sequence: null, setTimer: (fn) => ((due = fn), 1), clearTimer: () => {} });
  auto.changed(draft("one"), "discrete");
  auto.changed(draft("two"), "typing");
  auto.close();
  due(); // a timer that fires anyway
  release();
  await settle();
  auto.changed(draft("three"), "discrete");
  assert.equal(await auto.flush(), "closed");
  await assert.rejects(auto.commit(rev(R, B, [A])), (e) => e.code === "session-closed");
  assert.equal(calls, 1);
});
