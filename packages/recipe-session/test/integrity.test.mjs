// What a session does when writes fail or lose their reply, when the recipe
// changes elsewhere, when an observer throws, and when it is closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalize, contentHash, createRevision } from "@carboy/recipe-core";
import { createLibrary, memoryStore } from "@carboy/recipe-library";
import { newRecipe, openRecipe, recoverable, restoreBackup } from "../dist/index.js";
import { faulty } from "./faults.mjs";
import { host } from "./helpers.mjs";

const settle = () => new Promise((r) => setTimeout(r, 0));
const rename = (name) => [{ op: "set_name", name }];
const id = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const note = (n) => [{ op: "add_note", id: id(900_000 + n), text: `note ${n}` }];
const notes = (content) => content.notes.map((n) => n.text);
const code = async (p) => p.then(() => "no error", (e) => e.code ?? e.message);

/** A saved recipe, open and clean. `other` is the same storage as another window or process sees it. */
async function saved(extra = {}) {
  const store = memoryStore();
  const other = createLibrary(store);
  const w = faulty(createLibrary(store));
  const h = host(w.library, extra);
  const first = newRecipe(h, "beer", "Start");
  first.edit(rename("Saved"));
  await first.save();
  w.calls.length = 0;
  const { session } = await openRecipe(h, first.recipeId);
  return { store, other, w, h, s: session, recipeId: first.recipeId };
}
let external = 0;
async function saveElsewhere(library, recipeId, name) {
  const { envelope, content } = (await library.open(recipeId)).revision;
  const r = createRevision({ schema_version: envelope.schema_version, recipe_id: recipeId, revision_id: id(700_000 + ++external), parents: [envelope.revision_id], created_at: "2026-12-28T13:00:00.000Z", origin: "user_edit" }, { ...content, name });
  await library.save(r);
  return r.envelope.revision_id;
}

// ---- writes whose outcome is lost

test("a save that committed but lost its reply is a save: one revision, a clean session, and editing goes on", async () => {
  const { s, w, other, recipeId } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  w.plan.push("after");
  const r = await s.save();
  assert.equal(r.status, "saved");
  assert.deepEqual([s.state, s.baseRevision, s.saveStatus], ["clean", r.head, "saved"]);
  s.edit(note(1));
  assert.equal(await s.flush(), "saved");
  assert.equal((await s.save()).status, "saved");
  assert.equal((await other.revisions(recipeId)).length, 3);
});

test("if storage can't be read to find out, the save says so; saving again finds it and never saves twice", async () => {
  const { s, w, other, recipeId } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  w.plan.push("after");
  w.offline = true;
  assert.equal(await code(s.save()), "outcome-unknown");
  assert.deepEqual([s.saveStatus, s.state, s.content.name], ["unknown", "unsaved", "Mine"]);
  assert.equal(await code(s.save()), "outcome-unknown", "still no blind write");
  w.offline = false;
  assert.equal((await s.save()).status, "saved");
  assert.equal(s.state, "clean");
  assert.equal((await other.revisions(recipeId)).length, 2);
});

test("work done while a save's outcome was unknown is saved on top of it", async () => {
  const { s, w, other, recipeId } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  w.plan.push("after");
  w.offline = true;
  await code(s.save());
  s.edit(note(1));
  w.offline = false;
  assert.equal((await s.save()).status, "saved");
  assert.deepEqual((await other.revisions(recipeId)).map((r) => r.parents.length), [0, 1, 1]);
  assert.deepEqual(notes((await other.open(recipeId)).revision.content), ["note 1"]);
});

test("discarding after a save whose outcome was unknown goes back to that save, not before it", async () => {
  const { s, w } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  w.plan.push("after");
  w.offline = true;
  await code(s.save());
  s.edit(note(1));
  w.offline = false;
  await s.discard({ discardUnsaved: true });
  assert.deepEqual([s.content.name, notes(s.content), s.state], ["Mine", [], "clean"]);
});

test("discard whose draft write or removal lost its reply leaves no draft behind", async () => {
  for (const plan of [["after"], [undefined, "after"], ["after", "after"]]) {
    const { s, w, other } = await saved();
    w.plan.push(...plan);
    s.edit(note(1));
    await s.discard({ discardUnsaved: true });
    assert.deepEqual([s.state, s.saveStatus, (await recoverable(other)).length], ["clean", "saved", 0], JSON.stringify(plan));
    s.edit(note(2));
    assert.equal(await s.flush(), "saved");
  }
});

test("a discard that fails keeps the work, on screen and on disk", async () => {
  const { s, w, other } = await saved();
  s.edit(note(1));
  await s.flush();
  w.plan.push("before");
  await assert.rejects(s.discard({ discardUnsaved: true }), /not written/);
  assert.deepEqual([notes(s.content), s.state, (await recoverable(other)).length], [["note 1"], "unsaved", 1]);
});

test("an explicit save tries a failed draft write again", async () => {
  const { s, w } = await saved();
  w.plan.push("before");
  s.edit(note(1));
  assert.equal(await s.flush(), "failed");
  assert.equal((await s.save()).status, "saved");
});

// ---- back to what is saved

test("the status isn't `saved` from the moment an edit is applied until it is stored", async () => {
  const { s } = await saved();
  s.edit(note(1));
  assert.notEqual(s.saveStatus, "saved");
  await s.flush();
  assert.equal(s.saveStatus, "saved");
  s.edit(rename("Typed"), { field: "name" });
  assert.equal(s.saveStatus, "pending");
});

test("discarding unsaved work needs a yes; without one nothing changes, and a clean session isn't asked", async () => {
  const { s, h, other, recipeId } = await saved();
  assert.deepEqual(await s.discard(), { status: "discarded" }, "nothing to lose, nothing to confirm");
  s.edit(note(1));
  await s.flush();
  const before = JSON.stringify(await other.openDraft(recipeId));
  for (const options of [undefined, {}, { discardUnsaved: false }]) assert.deepEqual(await s.discard(options), { status: "unsaved-work" });
  assert.deepEqual([notes(s.content), s.canUndo, s.phase, JSON.stringify(await other.openDraft(recipeId))], [["note 1"], true, "open", before]);
  s.undo();
  assert.deepEqual(await s.discard(), { status: "discarded" }, "undone back to the saved recipe");
  s.edit(note(2));
  await s.keepAsCopy();
  assert.deepEqual(await s.discard(), { status: "discarded" }, "kept as a copy, so not lost");
  s.edit(note(3));
  assert.deepEqual(await s.discard({ discardUnsaved: true }), { status: "discarded" });
  assert.deepEqual([notes(s.content), await recoverable(other)], [[], []]);

  const n = newRecipe(h, "beer", "New");
  assert.deepEqual(await n.discard(), { status: "discarded" });
  n.edit(note(1));
  assert.deepEqual(await n.discard(), { status: "unsaved-work" });
});

test("declining a found draft needs a yes too, and asking first doesn't use up the offer", async () => {
  const { s, h, other, recipeId } = await saved();
  s.edit(note(1));
  await s.close();
  const offer = await openRecipe(h, recipeId);
  assert.deepEqual(await offer.discard(), { status: "unsaved-work" });
  assert.equal((await recoverable(other)).length, 1);
  assert.equal((await offer.discard({ discardUnsaved: true })).status, "opened");
  assert.deepEqual(await recoverable(other), []);
});

test("asking for a retry or a flush while a discard runs can't bring the draft back", async () => {
  const { s, h, other } = await saved();
  s.edit(note(1));
  await s.flush();
  let release;
  const real = h.library.discardDraft;
  h.library.discardDraft = async (...a) => { await new Promise((r) => (release = r)); return real(...a); };
  const discarding = s.discard({ discardUnsaved: true });
  while (!release) await settle();
  const asked = [s.retry(), s.flush()];
  release();
  await Promise.all([discarding, ...asked]);
  assert.deepEqual([s.state, s.saveStatus, await recoverable(other)], ["clean", "saved", []]);
  s.edit(note(2));
  assert.equal((await s.save()).status, "saved");
});

test("undoing back to the saved recipe removes the draft and keeps redo; redoing brings the draft back", async () => {
  const { s, h, other, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  s.undo();
  assert.equal(await s.flush(), "saved");
  assert.deepEqual([s.state, s.canRedo, (await recoverable(other)).length], ["clean", true, 0]);
  s.redo();
  await s.flush();
  assert.equal((await recoverable(other)).length, 1);
  s.undo();
  assert.deepEqual(await s.close(), { status: "closed" });
  assert.equal((await openRecipe(h, recipeId)).status, "opened", "nothing to recover");
});

test("undo to the saved recipe after a save, and typing it back, count too", async () => {
  const { s, other } = await saved();
  s.edit(rename("Two"));
  await s.save();
  s.undo();
  await s.flush();
  assert.equal((await recoverable(other)).length, 1, "before the save is a change");
  s.edit(rename("Two"));
  await s.flush();
  assert.deepEqual([s.state, (await recoverable(other)).length], ["clean", 0]);
});

test("typing on after a save is a new undo step", async () => {
  const { s } = await saved();
  s.edit(rename("AB"), { field: "name" });
  await s.save();
  s.edit(rename("ABC"), { field: "name" });
  s.undo();
  assert.deepEqual([s.content.name, s.state], ["AB", "clean"]);
});

test("text that isn't NFC is clean after saving, as it is after reopening", async () => {
  const { s, h, recipeId } = await saved();
  s.edit(rename("Ko\u0308lsch"));
  await s.save();
  assert.equal(s.state, "clean");
  assert.equal((await openRecipe(h, recipeId)).session.state, "clean");
});

test("discarding a never-saved recipe after more than 100 edits goes back to where it began", async () => {
  const library = createLibrary(memoryStore());
  const s = newRecipe(host(library), "cider", "Template");
  for (let i = 0; i < 105; i++) s.edit(note(i));
  await s.flush();
  const resumed = await (await openRecipe(host(library), s.recipeId)).resume();
  await resumed.discard({ discardUnsaved: true });
  assert.deepEqual([resumed.state, resumed.content.notes.length, resumed.content.beverage.type, resumed.content.name], ["new", 0, "cider", "Template"]);
  const t = newRecipe(host(library), "beer", "Template");
  t.edit(rename("Renamed"));
  for (let i = 0; i < 105; i++) t.edit(note(i));
  await t.discard({ discardUnsaved: true });
  assert.deepEqual([t.state, t.content.notes.length, t.content.name], ["new", 0, "Template"]);
});

test("undoing while a save's outcome is unknown is itself unsaved work, and is stored, if the save turns out to have happened", async () => {
  const { s, h, w, other, recipeId } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  w.plan.push("after");
  w.offline = true;
  assert.equal(await code(s.save()), "outcome-unknown");
  w.offline = false;
  assert.equal(s.undo(), true); // back to what this session believes is saved, and storage can answer again
  assert.equal(await s.flush(), "saved");
  assert.deepEqual([s.content.name, s.state, (await other.open(recipeId)).revision.content.name], ["Saved", "unsaved", "Mine"]);
  assert.equal((await other.openDraft(recipeId))?.content.name, "Saved", "`saved` means it survives a crash");
  assert.equal((await openRecipe(h, recipeId)).status, "draft-found");
});

test("returning to exactly what an uncertain save wrote leaves no draft once the save is found", async () => {
  const { s, w, other } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  w.plan.push("after");
  w.offline = true;
  await code(s.save());
  s.edit(note(1), { field: "f" });
  s.undo();
  assert.equal(await s.flush(), "unknown");
  w.offline = false;
  assert.equal(await s.retry(), "saved");
  assert.equal(s.state, "clean");
  assert.deepEqual(await recoverable(other), []);
});

test("a discard whose outcome was unknown keeps the work, stored, when it turns out to have happened; asking again finishes it", async () => {
  for (const again of [false, true]) {
    const { s, w, other } = await saved();
    s.edit(rename("Mine"));
    await s.flush();
    w.plan.push("after");
    w.offline = true;
    assert.equal(await code(s.discard({ discardUnsaved: true })), "outcome-unknown");
    assert.equal(s.content.name, "Mine");
    w.offline = false;
    if (again) {
      assert.deepEqual(await s.discard({ discardUnsaved: true }), { status: "discarded" });
      assert.deepEqual([s.content.name, s.state, await recoverable(other)], ["Saved", "clean", []]);
    } else {
      assert.equal(await s.retry(), "saved");
      assert.deepEqual([s.content.name, s.state], ["Mine", "unsaved"]);
      assert.deepEqual((await recoverable(other)).map((d) => d.name), ["Mine"], "`saved` means it survives a crash");
    }
  }
});

test("a copy counts as kept only while it is there", async () => {
  for (const permanently of [false, true]) {
    const { s, other } = await saved();
    s.edit(rename("Mine"));
    const { recipe_id } = await s.keepAsCopy();
    await other.remove(recipe_id, "2026-12-29T12:00:00.000Z");
    if (permanently) await other.purge(recipe_id);
    assert.deepEqual(await s.discard(), { status: "unsaved-work" });
    assert.deepEqual(await s.openCurrent(), { status: "unsaved-work" });
    assert.equal(s.content.name, "Mine");
  }
  // Not known to be there: storage can't be read.
  const { s, w } = await saved();
  s.edit(rename("Mine"));
  await s.flush();
  await s.keepAsCopy();
  w.offline = true;
  assert.deepEqual(await s.discard(), { status: "unsaved-work" });
});

// ---- the recipe changed elsewhere

test("a stale session never looks clean; openCurrent won't drop unsaved work, and says what is in the way", async () => {
  const { s, other, recipeId } = await saved();
  const head = await saveElsewhere(other, recipeId, "Newer");
  s.edit(note(1));
  await s.flush();
  assert.equal(s.state, "stale", "noticed when the draft is written, not only at Save");
  assert.deepEqual(s.base, { kind: "stale", revision: s.baseRevision, schema: "0.4", head });
  assert.equal(await code(s.save()), "stale-head");
  assert.deepEqual(await s.openCurrent(), { status: "unsaved-work" });
  assert.deepEqual([notes(s.content), (await recoverable(other)).length], [["note 1"], 1], "nothing changed");
});

test("keep as a copy, then open the current version: both survive", async () => {
  const { s, other, recipeId } = await saved();
  const base = s.baseRevision;
  await saveElsewhere(other, recipeId, "Newer");
  s.edit(note(1));
  const copy = await s.keepAsCopy({ name: "My version" });
  const kept = (await other.open(copy.recipe_id)).revision;
  assert.deepEqual([kept.content.name, notes(kept.content), kept.content.lineage, kept.envelope.parents], ["My version", ["note 1"], { copied_from: { recipe_id: recipeId, revision_id: base } }, []]);
  assert.deepEqual([s.recipeId, notes(s.content)], [recipeId, ["note 1"]], "this session didn't change");
  assert.deepEqual(await s.openCurrent(), { status: "opened" });
  assert.deepEqual([s.content.name, s.state, s.canUndo, (await recoverable(other)).length], ["Newer", "clean", false, 0]);
  s.edit(note(2));
  assert.equal((await s.save()).status, "saved");
});

test("a copy is a new recipe, named as one in the host's words, with everything else kept", async () => {
  const { s, other, recipeId } = await saved({ copyName: (name) => `${name} (Kopie)` });
  s.edit(note(1));
  s.edit([{ op: "add_ingredient", id: id(910_000), kind: "hop", name: "Saaz" }]);
  const copy = await s.keepAsCopy();
  const kept = (await other.open(copy.recipe_id)).revision;
  const { name, lineage, ...rest } = kept.content;
  const { name: original, ...work } = s.content;
  assert.deepEqual([name, original], ["Saved (Kopie)", "Saved"]);
  assert.deepEqual(rest, work, "nothing else changed");
  assert.equal(lineage.copied_from.recipe_id, recipeId);
  assert.notEqual(copy.recipe_id, recipeId);
  assert.notEqual(copy.revision_id, s.baseRevision);
});

test("a copy without a host's name for it is still distinguishable; a given name is used as it is", async () => {
  const { s, other } = await saved();
  s.edit(note(1));
  const nameOf = async (c) => (await other.open(c.recipe_id)).revision.content.name;
  assert.equal(await nameOf(await s.keepAsCopy()), "Saved (Copy)");
  assert.equal(await nameOf(await s.keepAsCopy({ name: "Winter version" })), "Winter version");
});

test("the source draft stays until the copy is confirmed, and after it", async () => {
  const { s, w, other, recipeId } = await saved();
  const head = await saveElsewhere(other, recipeId, "Newer");
  s.edit(note(1));
  await s.flush();
  const draft = async () => JSON.stringify(await other.openDraft(recipeId));
  const before = await draft();
  // Certainly not saved, then saved without a reply while storage can't be read.
  w.plan.push("before");
  await assert.rejects(s.keepAsCopy(), /not written/);
  assert.deepEqual([await draft(), await s.openCurrent()], [before, { status: "unsaved-work" }]);
  w.plan.push("after");
  w.offline = true;
  assert.equal(await code(s.keepAsCopy()), "outcome-unknown");
  w.offline = false;
  assert.deepEqual([await draft(), await s.openCurrent()], [before, { status: "unsaved-work" }], "not confirmed, so not relied on");
  // A name the library refuses.
  assert.notEqual(await code(s.keepAsCopy({ name: " " })), "no error");
  assert.equal(await draft(), before);
  await s.keepAsCopy();
  assert.equal(await draft(), before, "copying never removes it");
  assert.deepEqual(await s.openCurrent(), { status: "opened" });
  assert.deepEqual([s.baseRevision, await other.openDraft(recipeId)], [head, undefined]);
});

test("work done after the copy is not covered by it", async () => {
  const { s, other, recipeId } = await saved();
  await saveElsewhere(other, recipeId, "Newer");
  s.edit(note(1));
  await s.keepAsCopy();
  s.edit(note(2));
  assert.deepEqual(await s.openCurrent(), { status: "unsaved-work" });
  assert.deepEqual(await s.openCurrent({ discardUnsaved: true }), { status: "opened" });
});

test("a copy whose reply was lost is made once", async () => {
  const { s, w, other } = await saved();
  s.edit(note(1));
  await s.flush();
  w.plan.push("after");
  w.offline = true;
  assert.equal(await code(s.keepAsCopy()), "outcome-unknown");
  w.offline = false;
  await s.keepAsCopy();
  assert.equal((await other.list()).length, 2);
});

test("discarding a stale draft goes to the current version, which can be edited and saved", async () => {
  const { s, h, other, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  const head = await saveElsewhere(other, recipeId, "Newer");
  const offer = await openRecipe(h, recipeId);
  assert.ok(offer.draft.stale);
  const r = await offer.resume();
  assert.equal(r.state, "stale");
  await r.discard({ discardUnsaved: true });
  assert.deepEqual([r.state, r.baseRevision, r.content.name], ["clean", head, "Newer"]);
  r.edit(note(2));
  assert.equal((await r.save()).status, "saved");
});

test("another writer's draft is a conflict: never overwritten or removed, and this work can still be kept", async () => {
  const { s, h, other, recipeId } = await saved();
  const theirs = (await openRecipe(host(other), recipeId)).session;
  theirs.edit(rename("Theirs"));
  await theirs.flush();
  s.edit(rename("Mine"));
  assert.equal(await s.flush(), "conflict");
  assert.equal(await s.retry(), "conflict");
  assert.equal(await code(s.save()), "stale-draft");
  assert.equal(await code(s.discard({ discardUnsaved: true })), "stale-draft");
  assert.deepEqual(await s.openCurrent({ discardUnsaved: true }), { status: "draft-found" });
  assert.deepEqual(await s.close(), { status: "unsaved-work", saveStatus: "conflict" });
  assert.equal(await code(openRecipe(h, recipeId)), "session-busy");
  assert.equal(s.content.name, "Mine");
  const copy = await s.keepAsCopy();
  assert.equal((await other.open(copy.recipe_id)).revision.content.name, "Mine (Copy)");
  const offer = await openRecipe(h, recipeId); // the copy is safe, so this session can be closed
  assert.equal(offer.draft.name, "Theirs");
});

test("a conflict ends by itself when the other draft is gone", async () => {
  const { s, other, recipeId } = await saved();
  const theirs = (await openRecipe(host(other), recipeId)).session;
  theirs.edit(note(1));
  await theirs.flush();
  s.edit(note(2));
  assert.equal(await s.flush(), "conflict");
  await theirs.discard({ discardUnsaved: true });
  assert.equal(await s.retry(), "saved");
  assert.equal((await s.save()).status, "saved");
});

test("discarding a draft another process already removed succeeds", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  await (await openRecipe(host(other), recipeId)).discard({ discardUnsaved: true });
  await s.discard({ discardUnsaved: true });
  assert.deepEqual([s.state, s.saveStatus], ["clean", "saved"]);
});

test("a copy made after more editing holds the new work, and the first copy stays", async () => {
  const { s, other } = await saved();
  s.edit(rename("One"));
  const first = await s.keepAsCopy({ name: "Kept" });
  s.edit(note(1));
  assert.deepEqual(await s.discard(), { status: "unsaved-work" }, "the later edit isn't in that copy");
  const second = await s.keepAsCopy({ name: "Kept" });
  assert.notEqual(second.recipe_id, first.recipe_id);
  assert.deepEqual([notes((await other.open(first.recipe_id)).revision.content), notes((await other.open(second.recipe_id)).revision.content)], [[], ["note 1"]]);
  assert.equal((await s.keepAsCopy({ name: "Kept" })).recipe_id, second.recipe_id, "asking again makes no third");
});

test("a save refused because the recipe was saved elsewhere leaves the session stale, and the way out works", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  await s.flush(); // the draft is stored before the other save, so only Save itself can notice
  const head = await saveElsewhere(other, recipeId, "Newer");
  assert.equal(s.state, "unsaved");
  assert.equal(await code(s.save()), "stale-head");
  assert.deepEqual([s.state, s.base.kind, s.base.head, notes(s.content)], ["stale", "stale", head, ["note 1"]]);
  assert.deepEqual(await s.openCurrent({ discardUnsaved: true }), { status: "opened" });
  assert.deepEqual([s.state, s.content.name], ["clean", "Newer"]);
});

test("a conflict doesn't stop a discard once the other draft is gone", async () => {
  const { s, other, recipeId } = await saved();
  const theirs = (await openRecipe(host(other), recipeId)).session;
  theirs.edit(note(1));
  await theirs.flush();
  s.edit(note(2));
  assert.equal(await s.flush(), "conflict");
  await theirs.discard({ discardUnsaved: true });
  assert.deepEqual(await s.discard({ discardUnsaved: true }), { status: "discarded" });
  assert.deepEqual([s.state, s.saveStatus], ["clean", "saved"]);
});

// ---- observers

test("an observer that throws on every change alters nothing: the same work is stored and saved", async () => {
  const errors = [];
  const { s, other, recipeId } = await saved({ onChange: () => { throw new Error("render"); }, onObserverError: (e) => errors.push(e) });
  assert.equal(s.edit(note(1), { field: "f" }).status, "applied");
  assert.equal(await s.flush(), "saved");
  assert.equal((await recoverable(other)).length, 1);
  assert.equal((await s.save()).status, "saved");
  assert.equal(s.edit(note(2)).status, "applied", "not left busy");
  assert.equal((await s.save()).status, "saved");
  await s.discard({ discardUnsaved: true });
  assert.equal((await other.revisions(recipeId)).length, 3);
  assert.ok(errors.length > 0 && errors.every((e) => e.message === "render"));
});

test("an observer sees a consistent session: never saved-and-clean before it is, never an old base after a save", async () => {
  const seen = [];
  const { s } = await saved({ onChange: (x) => seen.push([x.phase, x.saveStatus, x.state, x.baseRevision]) });
  const before = s.baseRevision;
  seen.length = 0;
  s.edit(note(1));
  assert.ok(seen.every(([, status]) => status !== "saved"), "a discrete edit is `saving` at once");
  await s.flush();
  seen.length = 0;
  await s.save();
  for (const [, status, state, base] of seen) if (base !== before) assert.deepEqual([status, state], ["saved", "clean"]);
  assert.equal(seen.at(-1)[3], s.baseRevision);
});

test("an observer that edits the session from its callback is safe", async () => {
  let again = false;
  const { s, other, recipeId } = await saved({ onChange: (x) => { if (again && x.saveStatus === "saving" && x.phase === "open") { again = false; x.edit(note(2)); } } });
  again = true;
  s.edit(note(1));
  assert.equal(await s.flush(), "saved");
  assert.deepEqual(notes((await other.openDraft(recipeId)).content), ["note 1", "note 2"]);
});

// ---- closing

test("a closed session writes nothing: not from its timer, not from any call", async () => {
  const { s, h, w, other } = await saved();
  s.edit(note(1), { field: "f" });
  assert.deepEqual(await s.close(), { status: "closed" });
  assert.equal((await recoverable(other)).length, 1, "pending typing was written first");
  w.calls.length = 0;
  h.advance(10_000);
  await settle();
  assert.deepEqual([s.edit(note(2)).status, s.undo(), s.redo(), await s.flush(), await s.retry(), s.phase], ["closed", false, false, "closed", "closed", "closed"]);
  for (const call of [s.save(), s.discard({ discardUnsaved: true }), s.openCurrent(), s.keepAsCopy()]) assert.equal(await code(call), "session-closed");
  assert.deepEqual(await s.close(), { status: "closed" });
  assert.deepEqual(w.calls, []);
});

test("opening a recipe again closes the earlier session first, with its pending typing", async () => {
  const { s, h, recipeId, other } = await saved();
  s.edit(note(1), { field: "f" }); // leave and come back within the debounce, closing nothing
  const offer = await openRecipe(h, recipeId);
  assert.equal(offer.status, "draft-found");
  assert.equal(s.phase, "closed");
  h.advance(750);
  await settle();
  const again = await offer.resume();
  assert.deepEqual(notes(again.content), ["note 1"]);
  again.edit(note(2));
  assert.equal(await again.flush(), "saved");
  assert.deepEqual(notes((await other.openDraft(recipeId)).content), ["note 1", "note 2"]);
});

test("a session whose work can't be stored isn't closed by accident; abandoning is explicit", async () => {
  const { s, w, h, recipeId } = await saved();
  s.edit(note(1), { field: "f" });
  w.plan.push(...Array(6).fill("before"));
  assert.deepEqual(await s.close(), { status: "unsaved-work", saveStatus: "failed" });
  assert.equal(await code(openRecipe(h, recipeId)), "session-busy");
  assert.equal(s.edit(note(2)).status, "applied", "still usable");
  await s.flush();
  w.plan.length = 0;
  assert.deepEqual(await s.close({ abandon: true }), { status: "closed" });
});

test("closing waits for a running save, and edits are refused meanwhile", async () => {
  const { s, other } = await saved();
  s.edit(note(1));
  const saving = s.save();
  const closing = s.close();
  assert.equal(s.edit(note(2)).status, "busy");
  assert.equal((await saving).status, "saved");
  assert.deepEqual(await closing, { status: "closed" });
  assert.deepEqual(await recoverable(other), []);
});

test("an offer is answered once, and two openings at once leave one live session", async () => {
  const { s, h, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  const offer = await openRecipe(h, recipeId);
  const a = await offer.resume();
  assert.equal(await code(offer.resume()), "offer-answered");
  assert.equal(await code(offer.discard({ discardUnsaved: true })), "offer-answered");
  await a.close();
  const [x, y] = await Promise.all([openRecipe(h, recipeId), openRecipe(h, recipeId)]);
  const first = await x.resume();
  first.edit(note(2));
  await first.flush();
  assert.equal(await code(y.resume()), "stale-draft", "the draft moved on since that offer");
  await (await openRecipe(h, recipeId)).discard({ discardUnsaved: true });
  const [p, q] = await Promise.all([openRecipe(h, recipeId), openRecipe(h, recipeId)]);
  assert.deepEqual([p.session.phase, q.session.phase], ["closed", "open"]);
});

// ---- recovery

test("a draft whose undo history is lost still gives its content", async () => {
  for (const damage of [{ history: JSON.stringify([[{ op: "an_op_from_another_build" }]]), applied: 1 }, { history: "not json" }, { history_start: "{}" }]) {
    const { s, h, store, recipeId } = await saved();
    s.edit(rename("Hours of work"));
    await s.flush();
    await store.transaction(async (tx) => {
      const { sequence, ...row } = await tx.getDraft(recipeId);
      await tx.putDraft({ ...row, ...damage });
    });
    const offer = await openRecipe(h, recipeId);
    assert.ok(offer.draft.unreadable && offer.draft.contentOnly, JSON.stringify(damage));
    assert.equal(offer.draft.name, "Hours of work");
    assert.equal(await code(offer.resume()), "unreadable-draft");
    const r = await offer.recoverContent();
    assert.deepEqual([r.content.name, r.state, r.canUndo, r.canRedo], ["Hours of work", "unsaved", false, false]);
    assert.equal((await s.close()).status, "closed");
    assert.equal((await r.save()).status, "saved");
  }
});

test("a redo step that no longer applies is dropped; the work and its undo aren't", async () => {
  const { s, h, store, recipeId } = await saved();
  s.edit(note(1));
  s.edit(note(2));
  s.undo();
  await s.flush();
  await store.transaction(async (tx) => {
    const { sequence, ...row } = await tx.getDraft(recipeId);
    const history = JSON.parse(row.history);
    await tx.putDraft({ ...row, history: JSON.stringify([history[0], [{ op: "gone" }]]) });
  });
  const r = await (await openRecipe(h, recipeId)).resume();
  assert.deepEqual([notes(r.content), r.canUndo, r.canRedo, r.redo()], [["note 1"], true, false, false]);
});

test("declining the draft of a never-saved recipe is `discarded`, not an error, and can be repeated after a failure", async () => {
  const w = faulty(createLibrary(memoryStore()));
  const h = host(w.library);
  const s = newRecipe(h, "beer", "X");
  s.edit(note(1));
  await s.flush();
  const offer = await openRecipe(h, s.recipeId);
  w.plan.push("after");
  await assert.rejects(offer.discard({ discardUnsaved: true }), /reply lost/);
  assert.deepEqual(await offer.discard({ discardUnsaved: true }), { status: "discarded" });
  assert.deepEqual(await recoverable(w.library), []);
});

test("a draft of a revision saved by a newer version is kept for that version, not opened to a save that can't work", async () => {
  const { s, h, store, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  await store.transaction(async (tx) => {
    const row = await tx.getRevision(s.baseRevision);
    const doc = JSON.parse(row.document);
    doc.envelope.schema_version = "0.99";
    const { content_hash: _, ...envelope } = doc.envelope;
    doc.envelope.content_hash = contentHash(envelope, doc.content);
    await tx.insertRevision({ ...row, content_hash: doc.envelope.content_hash, document: canonicalize(doc) });
  });
  const offer = await openRecipe(h, recipeId);
  assert.deepEqual([offer.draft.newerSchema, offer.draft.contentOnly], ["0.99", undefined]);
  assert.equal(await code(offer.resume()), "unreadable-draft");
  assert.equal((await recoverable(h.library)).length, 1);
});

test("a draft that appears while a recipe is being opened is never offered as something it isn't", async () => {
  const { h, other, recipeId } = await saved();
  const theirs = (await openRecipe(host(other), recipeId)).session;
  const real = h.library.openDraft;
  h.library.openDraft = async (r) => { const v = await real(r); theirs.edit(note(1)); await theirs.flush(); return v; };
  const o = await openRecipe(h, recipeId);
  assert.equal(o.status, "opened");
  o.session.edit(note(2));
  assert.equal(await o.session.flush(), "conflict", "and the other work isn't overwritten");
});

// ---- draft backups

test("a newer version's draft can be backed up from the offer, declined, and restored in the version that reads it", async () => {
  const { s, h, store, other, recipeId } = await saved();
  s.edit(rename("Unsaved idea"));
  s.edit(note(1));
  await s.close();
  const change = (c) => store.transaction(async (tx) => { const { sequence: _, ...row } = await tx.getDraft(recipeId); await tx.putDraft({ ...row, ...c }); });
  const readable = await (await openRecipe(h, recipeId)).backup();
  await change({ schema_version: "0.99" });
  const offer = await openRecipe(h, recipeId);
  assert.equal(offer.draft.newerSchema, "0.99");
  const text = await offer.backup();
  assert.equal(await offer.backup(), text, "as often as asked");
  assert.equal((await recoverable(other)).length, 1);
  const { session } = await offer.discard({ discardUnsaved: true });
  session.edit(rename("Edited meanwhile"));
  assert.equal((await session.save()).status, "saved", "this version can edit the recipe again");
  assert.equal(await code(restoreBackup(h, text)), "unreadable-draft", "not in this version");

  // The same draft at a schema this version reads: stale by now, with its undo, and the newer save untouched.
  const back = await restoreBackup(h, readable);
  assert.deepEqual([back.status, back.draft.stale, back.draft.name], ["draft-found", true, "Unsaved idea"]);
  assert.equal(session.phase, "closed");
  const r = await back.resume();
  assert.deepEqual([notes(r.content), r.state, r.undo(), r.undo(), r.content.name], [["note 1"], "stale", true, true, "Saved"]);
  assert.equal((await other.open(recipeId)).revision.content.name, "Edited meanwhile");
});

test("restoring a backup never costs the unsaved work of an open session, here or in another window", async () => {
  const { s, h, other, recipeId } = await saved();
  s.edit(note(1));
  await s.close();
  const offer = await openRecipe(h, recipeId);
  const text = await offer.backup();
  const { session } = await offer.discard({ discardUnsaved: true });
  session.edit(note(2), { field: "f" }); // typed, not stored yet
  assert.equal(await code(restoreBackup(h, "{}")), "invalid-backup");
  assert.equal(session.phase, "open", "a bad file closes nothing");
  assert.equal(await code(restoreBackup(h, text)), "draft-exists");
  const again = await openRecipe(h, recipeId);
  const mine = await again.resume();
  assert.deepEqual(notes(mine.content), ["note 2"]);
  await mine.discard({ discardUnsaved: true });
  // Another window restores while this one is open and clean: this one's next edit is a conflict, not an overwrite.
  assert.equal((await restoreBackup(host(other), text)).status, "draft-found");
  mine.edit(note(3));
  assert.equal(await mine.flush(), "conflict");
  assert.deepEqual(notes((await other.openDraft(recipeId)).content), ["note 1"]);
});

test("a restore whose reply was lost can be tried again", async () => {
  const { s, h, w, other, recipeId } = await saved();
  s.edit(note(1));
  await s.close();
  const offer = await openRecipe(h, recipeId);
  const text = await offer.backup();
  await offer.discard({ discardUnsaved: true });
  w.plan.push("after");
  await assert.rejects(restoreBackup(h, text), /reply lost/);
  assert.equal((await restoreBackup(h, text)).status, "draft-found");
  assert.equal((await recoverable(other)).length, 1);
});
