// New names hold no control characters; work stored under an older such name
// is never blocked by it: it opens, resumes, saves, and can be kept as a copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRevision } from "@carboy/recipe-core";
import { emptyTemplate } from "@carboy/editor-commands";
import { createLibrary, memoryStore } from "@carboy/recipe-library";
import { newRecipe, openRecipe } from "../dist/index.js";
import { host } from "./helpers.mjs";

const id = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const OLD = "Old\u0000 ale";
const RECIPE = id(800_000);
const rename = (name) => [{ op: "set_name", name }];
const note = (n) => [{ op: "add_note", id: id(900_000 + n), text: `note ${n}` }];
const code = async (p) => p.then(() => "no error", (e) => e.code ?? e.message);

/** A library with a recipe saved at schema 0.3 under `name`. */
async function withRecipe(name) {
  const store = memoryStore();
  const library = createLibrary(store);
  await library.save(createRevision({ schema_version: "0.3", recipe_id: RECIPE, revision_id: id(800_001), parents: [], created_at: "2026-11-24T12:00:00.000Z", origin: "user_edit" }, emptyTemplate("beer", name)));
  return { store, library };
}
const open = async (library, extra) => (await openRecipe(host(library, extra), RECIPE)).session;
const nameOf = async (library, copy) => (await library.open(copy.recipe_id)).revision.content.name;

test("a new recipe can't start with a control character in its name", () => {
  const h = host(createLibrary(memoryStore()));
  assert.throws(() => newRecipe(h, "beer", "Ale\n"), (e) => e.code === "invalid-name");
  assert.equal(newRecipe(h, "beer", "Ale").content.name, "Ale");
});

test("a saved recipe with an old name opens, is edited, and saves", async () => {
  const { library } = await withRecipe(OLD);
  const s = await open(library);
  assert.equal(s.edit(note(1)).status, "applied");
  assert.equal(s.edit(rename("New\t")).status, "rejected");
  assert.equal((await s.save()).status, "saved");
  assert.equal((await library.open(RECIPE)).revision.content.name, OLD);
});

for (const redo of [false, true]) {
  test(`a draft whose ${redo ? "redo" : "undo"} step holds an old name resumes whole, at its own schema`, async () => {
    const { store, library } = await withRecipe("Ale");
    const s = await open(library);
    s.edit(note(1));
    s.edit(rename("Plain"));
    if (redo) s.undo();
    await s.flush();
    // As an earlier version would have stored it.
    await store.transaction(async (tx) => {
      const { sequence: _, ...row } = await tx.getDraft(RECIPE);
      const swap = (text) => text.replaceAll('"Plain"', JSON.stringify(OLD));
      await tx.putDraft({ ...row, history: swap(row.history), content: swap(row.content), name: redo ? row.name : OLD });
    });
    const offer = await openRecipe(host(library), RECIPE);
    assert.deepEqual([offer.status, offer.draft.unreadable], ["draft-found", undefined]);
    const r = await offer.resume();
    if (redo) assert.ok(r.redo(), "the redo step is kept");
    assert.equal(r.content.name, OLD);
    r.edit(note(2));
    assert.equal(await r.flush(), "saved");
    assert.equal((await library.openDraft(RECIPE)).schema_version, "0.1", "measured by replaying, not guessed");
  });
}

test("a chosen name for a copy follows the rule; nothing is copied when it doesn't", async () => {
  const { library } = await withRecipe("Ale");
  const s = await open(library);
  s.edit(note(1));
  assert.equal(await code(s.keepAsCopy({ name: "Mine\r" })), "invalid-name");
  assert.deepEqual([(await library.list()).length, s.phase, s.state], [1, "open", "unsaved"]);
  assert.equal((await s.keepAsCopy({ name: "Mine" })).status, "copied");
});

test("an old name never stops work being kept: the default name works, unchosen or accepted as offered", async () => {
  for (const extra of [{}, { copyName: (name) => `${name} (Kopie)` }]) {
    const { library } = await withRecipe(OLD);
    const s = await open(library, extra);
    s.edit(note(1));
    const offered = `${OLD} (${extra.copyName ? "Kopie" : "Copy"})`;
    assert.equal(await nameOf(library, await s.keepAsCopy()), offered);
    assert.equal(await nameOf(library, await s.keepAsCopy({ name: offered })), offered);
    assert.equal(await code(s.keepAsCopy({ name: `${OLD}!` })), "invalid-name");
  }
});
