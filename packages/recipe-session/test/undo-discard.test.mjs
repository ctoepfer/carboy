// Discarding is immediate; undoDiscard() brings the work back, with its undo
// history and the revision it started from, until something else is changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalize, createRevision } from "@carboy/recipe-core";
import { createLibrary, memoryStore } from "@carboy/recipe-library";
import { newRecipe, openRecipe, recoverable } from "../dist/index.js";
import { faulty } from "./faults.mjs";
import { host } from "./helpers.mjs";

const id = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const rename = (name) => [{ op: "set_name", name }];
const note = (n) => [{ op: "add_note", id: id(900_000 + n), text: `note ${n}` }];
const notes = (content) => content.notes.map((n) => n.text);

async function saved(extra = {}) {
  const store = memoryStore();
  const other = createLibrary(store);
  const w = faulty(createLibrary(store));
  const h = host(w.library, extra);
  const first = newRecipe(h, "beer", "Start");
  first.edit(rename("Saved"));
  await first.save();
  const { session } = await openRecipe(h, first.recipeId);
  return { other, w, h, s: session, recipeId: first.recipeId };
}
async function saveElsewhere(library, recipeId, name, n = 1) {
  const { envelope, content } = (await library.open(recipeId)).revision;
  await library.save(createRevision({ ...envelope, content_hash: undefined, revision_id: id(700_000 + n), parents: [envelope.revision_id] }, { ...content, name }));
  return id(700_000 + n);
}
const stored = async (library, recipeId) => (await library.openDraft(recipeId))?.content;

test("a discard is immediate, and undoing it brings back the work, its undo and redo steps, and the draft", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  s.edit(note(2));
  s.edit(note(3));
  s.undo();
  const work = canonicalize(s.content);
  assert.equal(s.canUndoDiscard, false);
  assert.deepEqual(await s.discard(), { status: "discarded" });
  assert.deepEqual([s.state, s.canUndo, s.canUndoDiscard, await stored(other, recipeId)], ["clean", false, true, undefined]);
  assert.equal(s.undoDiscard(), true);
  assert.deepEqual([canonicalize(s.content), s.state, s.canUndoDiscard], [work, "unsaved", false]);
  assert.equal(await s.flush(), "saved");
  assert.equal(canonicalize(await stored(other, recipeId)), work);
  assert.ok(s.redo());
  assert.deepEqual(notes(s.content), ["note 1", "note 2", "note 3"]);
  assert.ok(s.undo() && s.undo() && s.undo());
  assert.deepEqual([notes(s.content), s.state], [[], "clean"]);
  assert.equal(s.undoDiscard(), false, "only once");
});

test("a never-saved recipe's work comes back too, and saves", async () => {
  const library = createLibrary(memoryStore());
  const s = newRecipe(host(library), "beer", "New");
  s.edit(note(1));
  await s.discard();
  assert.deepEqual([s.state, s.hasUnsavedWork, notes(s.content)], ["new", false, []]);
  assert.ok(s.undoDiscard());
  assert.deepEqual([s.state, notes(s.content)], ["unsaved", ["note 1"]]);
  assert.equal((await s.save()).status, "saved");
});

test("the offer ends with the next change or when the session closes, and not before", async () => {
  const { s } = await saved();
  s.edit(note(1));
  await s.discard();
  // None of these changes the recipe.
  assert.equal(s.edit([{ op: "gone" }]).status, "rejected");
  assert.equal(s.undo(), false);
  await s.flush();
  assert.equal((await s.save()).status, "unchanged");
  assert.deepEqual(await s.discard(), { status: "discarded" }, "nothing to discard");
  assert.deepEqual(await s.openCurrent(), { status: "opened" });
  assert.equal(s.canUndoDiscard, true);
  s.edit(note(2));
  assert.deepEqual([s.canUndoDiscard, s.undoDiscard(), notes(s.content)], [false, false, ["note 2"]], "the new edit isn't replaced");
  await s.discard();
  assert.ok(s.undoDiscard());
  assert.deepEqual(notes(s.content), ["note 2"], "the last discard's work");
  await s.discard();
  await s.close();
  assert.deepEqual([s.canUndoDiscard, s.undoDiscard()], [false, false]);
});

test("in a stale session the discard goes to the current revision, and undoing it is stale again, never saved over the newer one", async () => {
  const { s, w, other, recipeId } = await saved();
  const base = s.baseRevision;
  await saveElsewhere(other, recipeId, "Newer");
  s.edit(note(1));
  await s.flush();
  await s.discard();
  assert.deepEqual([s.state, s.content.name], ["clean", "Newer"]);
  const head = await saveElsewhere(other, recipeId, "Newest", 2);
  w.calls.length = 0;
  assert.ok(s.undoDiscard());
  assert.equal(s.state, "stale", "known at once, before the write");
  await s.flush();
  assert.deepEqual([s.base.revision, s.base.head, notes(s.content)], [base, head, ["note 1"]]);
  await assert.rejects(s.save(), (e) => e.code === "stale-head");
  assert.equal((await s.keepAsCopy()).status, "copied");
});

test("the recipe was saved elsewhere after the discard: undoing it finds out, and keeps the work", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  await s.discard();
  await saveElsewhere(other, recipeId, "Newer");
  assert.ok(s.undoDiscard());
  await s.flush();
  assert.deepEqual([s.state, notes(s.content)], ["stale", ["note 1"]]);
});

test("another writer's draft made after the discard isn't replaced; the work is still on screen", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  await s.discard();
  const theirs = (await openRecipe(host(other), recipeId)).session;
  theirs.edit(note(2));
  await theirs.flush();
  assert.ok(s.undoDiscard());
  assert.equal(await s.flush(), "conflict");
  assert.deepEqual([notes(s.content), notes(await stored(other, recipeId))], [["note 1"], ["note 2"]]);
});

test("openCurrent with permission to drop the work can be undone the same way", async () => {
  const { s, other, recipeId } = await saved();
  await saveElsewhere(other, recipeId, "Newer");
  s.edit(note(1));
  assert.deepEqual(await s.openCurrent(), { status: "unsaved-work" });
  assert.equal(s.canUndoDiscard, false, "nothing was dropped");
  await s.openCurrent({ discardUnsaved: true });
  assert.ok(s.undoDiscard());
  assert.deepEqual([s.state, notes(s.content)], ["stale", ["note 1"]]);
});

test("discarding again with nothing to discard still leaves the work to bring back", async () => {
  const { s } = await saved();
  s.edit(note(1));
  await s.discard();
  await s.discard();
  await s.openCurrent();
  assert.ok(s.undoDiscard());
  assert.deepEqual(notes(s.content), ["note 1"]);
});

test("work brought back is stale at once when openCurrent is what found the newer revision", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  const head = await saveElsewhere(other, recipeId, "Newer");
  assert.equal(s.state, "unsaved", "not noticed yet");
  await s.openCurrent({ discardUnsaved: true });
  assert.ok(s.undoDiscard());
  assert.deepEqual([s.state, s.base.head], ["stale", head]);
});

test("a discard that didn't happen has nothing to undo, and a failed write after undoing one can be tried again", async () => {
  const { s, w, other, recipeId } = await saved();
  s.edit(note(1));
  await s.flush();
  w.plan.push("before");
  await assert.rejects(s.discard(), /not written/);
  assert.deepEqual([s.canUndoDiscard, notes(s.content)], [false, ["note 1"]]);
  await s.discard();
  w.plan.push("before");
  assert.ok(s.undoDiscard());
  assert.equal(await s.flush(), "failed");
  assert.deepEqual(notes(s.content), ["note 1"]);
  assert.equal(await s.retry(), "saved");
  assert.deepEqual(notes(await stored(other, recipeId)), ["note 1"]);
});

test("undoing a discard is refused while an operation runs", async () => {
  const { s } = await saved();
  s.edit(note(1));
  await s.discard();
  const running = s.keepAsCopy();
  assert.deepEqual([s.undoDiscard(), s.canUndoDiscard], [false, true]);
  await running;
  assert.ok(s.undoDiscard());
});

test("typing after an undone discard is a new undo step", async () => {
  const { s } = await saved();
  s.edit(rename("Typed"), { field: "name" });
  await s.discard();
  s.undoDiscard();
  s.edit(rename("Typed more"), { field: "name" });
  s.undo();
  assert.equal(s.content.name, "Typed");
});

test("work brought back is recoverable after a crash", async () => {
  const { s, other, recipeId } = await saved();
  s.edit(note(1));
  await s.discard();
  assert.equal((await recoverable(other)).length, 0);
  s.undoDiscard();
  await s.flush();
  const offer = await openRecipe(host(other), recipeId); // as the next start would
  assert.equal(offer.status, "draft-found");
  const again = await offer.resume();
  assert.deepEqual([notes(again.content), again.canUndo], [["note 1"], true]);
});
