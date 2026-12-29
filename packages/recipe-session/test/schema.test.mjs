// Schema versions on save (owner, 2026-12-02): an ordinary save keeps the
// recipe's stored schema; a save that needs a newer one returns
// `upgrade-required` and saves only when that upgrade is confirmed; a recipe
// is never written below its stored schema. The draft is kept at the lowest
// schema that covers everything it holds, so crash recovery keeps newer
// fields without upgrading the saved recipe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRevision } from "@carboy/recipe-core";
import { applyCommands, emptyTemplate } from "@carboy/editor-commands";
import { createLibrary, memoryStore } from "@carboy/recipe-library";
import { newRecipe, openRecipe, recoverable } from "../dist/index.js";
import { host } from "./helpers.mjs";

const YEAST = "0192f3a0-0000-7000-8000-000000000012";
const RECIPE = "0192f3a0-0000-7000-8000-000000000100";
const V03 = "0192f3a0-0000-7000-8000-000000000101";
const attenuation = [{ op: "set_ingredient_property", ingredient: YEAST, property: "attenuation", value: { value: "75", unit: "%", basis: "plato" } }];
const note = (i) => [{ op: "add_note", id: `0192f3a0-0000-7000-8000-${String(900 + i).padStart(12, "0")}`, text: `note ${i}` }];

/** A library holding one recipe saved at schema 0.3, with a yeast and no 0.4 members. */
async function recipeAt03(store = memoryStore()) {
  const library = createLibrary(store);
  const content = applyCommands(emptyTemplate("beer", "Pale ale"), [{ op: "add_ingredient", id: YEAST, kind: "culture", name: "Ale yeast" }], { channel: "editor" }).content;
  await library.save(createRevision({ schema_version: "0.3", recipe_id: RECIPE, revision_id: V03, parents: [], created_at: "2026-11-24T12:00:00.000Z", origin: "user_edit" }, content));
  return library;
}

async function open(library) {
  const r = await openRecipe(host(library), RECIPE);
  assert.equal(r.status, "opened");
  return r.session;
}

const head = async (library) => (await library.open(RECIPE)).revision;
const draft = (library) => library.openDraft(RECIPE);

test("an ordinary save keeps the stored schema: a note in a 0.3 recipe saves at 0.3", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  assert.equal(s.baseSchema, "0.3");
  s.edit(note(1));
  await s.flush();
  assert.equal((await draft(library)).schema_version, "0.1", "the draft is at the lowest schema that holds it");
  const saved = await s.save();
  assert.equal(saved.status, "saved");
  const r = await head(library);
  assert.equal(r.envelope.schema_version, "0.3", "not upgraded to this build's 0.4");
  assert.equal(r.content.notes.length, 1);
  assert.equal(s.baseSchema, "0.3");
});

test("autosave keeps a 0.4-only field in the draft; after a crash it is recovered and the saved recipe is still 0.3", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(attenuation);
  assert.equal(await s.flush(), "saved");
  assert.equal((await draft(library)).schema_version, "0.4", "the draft needs 0.4 to hold attenuation");
  // The process dies here: the session object is gone; only the store remains.
  const before = await head(library);
  assert.deepEqual([before.envelope.revision_id, before.envelope.schema_version], [V03, "0.3"], "the saved revision is untouched");
  assert.equal(before.content.ingredients[0].properties?.attenuation, undefined);
  const offer = await openRecipe(host(library), RECIPE);
  assert.equal(offer.status, "draft-found");
  const resumed = await offer.resume();
  assert.deepEqual(resumed.content.ingredients[0].properties.attenuation, { value: "75", unit: "%", basis: "plato", provenance: { origin: "manually_entered" } });
  assert.equal(resumed.baseSchema, "0.3");
  assert.equal(resumed.state, "unsaved");
});

test("undo before saving: the edit that needed 0.4 is gone, so the save is at 0.3 with no upgrade prompt", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(note(1));
  s.edit(attenuation);
  assert.ok(s.undo());
  await s.flush();
  // One schema field covers the whole draft, so it still covers the redo step that holds attenuation.
  assert.equal((await draft(library)).schema_version, "0.4");
  const saved = await s.save();
  assert.equal(saved.status, "saved");
  assert.equal((await head(library)).envelope.schema_version, "0.3");
  assert.ok(s.canRedo, "the redo step survives the save");
});

test("a save that needs 0.4 returns upgrade-required and changes nothing; cancelling keeps the revision and the recoverable draft", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(attenuation, { field: "attenuation" }); // still within the typing debounce: not yet written
  const r = await s.save();
  assert.deepEqual(r, { status: "upgrade-required", from: "0.3", to: "0.4", uses: [{ path: "/content/ingredients/0/properties/attenuation", version: "0.4" }] });
  assert.equal(s.saveStatus, "saved", "the pending draft was written before answering");
  // The user cancels: nothing else is called.
  assert.deepEqual((await library.revisions(RECIPE)).map((x) => x.revision_id), [V03], "no revision was made");
  assert.equal((await head(library)).envelope.schema_version, "0.3");
  assert.equal(s.state, "unsaved");
  assert.equal(s.baseRevision, V03);
  assert.equal((await recoverable(library)).length, 1, "the draft is still recoverable");
  assert.ok((await draft(library)).content.ingredients[0].properties.attenuation);
});

test("confirming a different version than the one asked for doesn't save", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(attenuation);
  assert.equal((await s.save({ confirmUpgrade: "0.3" })).status, "upgrade-required");
  assert.equal((await head(library)).envelope.revision_id, V03);
});

test("a confirmed upgrade saves that one revision at 0.4; later saves never go back below 0.4", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(attenuation);
  const asked = await s.save();
  assert.equal(asked.status, "upgrade-required");
  const saved = await s.save({ confirmUpgrade: asked.to });
  assert.equal(saved.status, "saved");
  const r = await head(library);
  assert.equal(r.envelope.schema_version, "0.4");
  assert.deepEqual(r.envelope.parents, [V03]);
  assert.equal(s.baseSchema, "0.4");
  assert.deepEqual(await recoverable(library), [], "saving removed the draft");
  // Undo reaches back before the save: the content is valid at 0.3 again, but the recipe isn't downgraded.
  assert.ok(s.undo());
  assert.equal(s.content.ingredients[0].properties?.attenuation, undefined);
  assert.equal((await s.save()).status, "saved", "no prompt: nothing newer than 0.4 is needed");
  assert.equal((await head(library)).envelope.schema_version, "0.4");
});

test("a confirmation applies to that save only; the next save that needs an upgrade asks again", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(note(1));
  assert.equal((await s.save({ confirmUpgrade: "0.4" })).status, "saved", "a confirmation isn't a request to upgrade");
  assert.equal((await head(library)).envelope.schema_version, "0.3");
  s.edit(attenuation);
  assert.equal((await s.save()).status, "upgrade-required");
});

test("a confirmed save that fails keeps the existing revision and the recoverable draft", async () => {
  const real = await recipeAt03();
  let fail = true;
  const library = Object.create(real, {
    save: { value: (rev, opts) => (fail ? Promise.reject(new Error("disk full")) : real.save(rev, opts)) },
  });
  const s = await open(library);
  s.edit(attenuation);
  await assert.rejects(s.save({ confirmUpgrade: "0.4" }), /disk full/);
  const r = await head(real);
  assert.deepEqual([r.envelope.revision_id, r.envelope.schema_version], [V03, "0.3"]);
  assert.equal((await recoverable(real)).length, 1);
  assert.ok((await real.openDraft(RECIPE)).content.ingredients[0].properties.attenuation);
  assert.equal(s.state, "unsaved");
  assert.equal(s.baseSchema, "0.3");
  fail = false;
  assert.equal((await s.save({ confirmUpgrade: "0.4" })).status, "saved", "and it can be saved once the fault clears");
  assert.equal((await head(real)).envelope.schema_version, "0.4");
});

test("a recipe never saved before has no schema to keep: it is saved at this build's schema without a prompt", async () => {
  const library = createLibrary(memoryStore());
  const s = newRecipe(host(library), "beer", "New ale");
  assert.equal(s.baseSchema, null);
  s.edit(note(1));
  assert.equal((await s.save()).status, "saved");
  assert.equal((await library.open(s.recipeId)).revision.envelope.schema_version, "0.4");
  assert.equal(s.baseSchema, "0.4");
});

test("the draft's stamp follows the history: a new edit after undo drops the redo step, and the draft goes back to the lowest schema", async () => {
  const library = await recipeAt03();
  const s = await open(library);
  s.edit(note(0)); // so undoing the next edit leaves unsaved work, and so a draft
  s.edit(attenuation);
  await s.flush();
  assert.equal((await draft(library)).schema_version, "0.4");
  assert.ok(s.undo());
  await s.flush();
  assert.equal((await draft(library)).schema_version, "0.4", "the redo step still holds attenuation");
  s.edit(note(1)); // discards the redo step
  await s.flush();
  assert.equal((await draft(library)).schema_version, "0.1");
  // Typing that coalesces into one step is measured as the step it ends up as.
  s.edit(attenuation, { field: "yeast" });
  assert.equal(s.edit([{ op: "clear_ingredient_property", ingredient: YEAST, property: "attenuation" }], { field: "yeast" }).status, "applied");
  await s.flush();
  assert.equal(s.content.ingredients[0].properties?.attenuation, undefined);
  assert.equal((await draft(library)).history.length, 3, "the attenuation and its removal are one step");
  assert.equal((await draft(library)).schema_version, "0.1", "no reachable state holds attenuation");
  // A resumed draft is measured by one replay and gives the same stamps.
  const resumed = await (await openRecipe(host(library), RECIPE)).resume();
  resumed.edit(note(2));
  await resumed.flush();
  assert.equal((await draft(library)).schema_version, "0.1");
  assert.ok(resumed.undo() && resumed.undo() && resumed.undo());
  resumed.edit(attenuation);
  await resumed.flush();
  assert.equal((await draft(library)).schema_version, "0.4");
});

test("a draft from a newer version is offered with that version, left unchanged when the user backs out, and can't be resumed here", async () => {
  const store = memoryStore();
  const library = await recipeAt03(store);
  const s = await open(library);
  s.edit(attenuation);
  await s.flush();
  // Stamp the stored draft as a newer version would have written it.
  await store.transaction(async (tx) => {
    const row = await tx.getDraft(RECIPE);
    await tx.putDraft({ ...row, schema_version: "0.5", sequence: undefined });
  });
  const rows = async () => JSON.stringify(await store.transaction((tx) => tx.listDrafts()));
  const before = await rows();
  const offer = await openRecipe(host(library), RECIPE);
  assert.equal(offer.status, "draft-found");
  assert.equal(offer.draft.newerSchema, "0.5");
  assert.match(offer.draft.unreadable, /newer than this version reads \(up to 0\.4\); it is kept unchanged/);
  await assert.rejects(offer.resume(), (e) => e.code === "unreadable-draft" && e.details.reason === "newer-schema" && e.details.schema_version === "0.5");
  assert.deepEqual((await recoverable(library)).map((d) => d.recipe_id), [RECIPE], "still listed for recovery");
  // The user backs out: nothing is called. The saved recipe still opens, and the draft is untouched.
  assert.equal((await library.open(RECIPE)).status, "editable");
  const again = await openRecipe(host(library), RECIPE);
  assert.equal(again.draft.newerSchema, "0.5");
  assert.equal(await rows(), before, "the stored draft is byte-for-byte unchanged");
});
