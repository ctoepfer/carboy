// Runs in a separate process, which the parent kills with SIGKILL. A session
// edits a recipe in a real SQLite library; each edit's number is printed only
// after its draft write has completed (flush resolved "saved").
//
// Mode "attenuation": a recipe saved at schema 0.3 is opened, a 0.4-only
// attenuation is added and its draft written, then the process waits to be
// killed without saving.
import { createRevision } from "@carboy/recipe-core";
import { applyCommands, emptyTemplate } from "@carboy/editor-commands";
import { createLibrary, openSqliteStore } from "@carboy/recipe-library";
import { nodeDriver } from "../../recipe-library/test/node-driver.mjs";
import { newRecipe, openRecipe } from "../dist/index.js";

const [path, mode] = process.argv.slice(2);
const library = createLibrary(await openSqliteStore(nodeDriver(path)));
if (mode === "attenuation") {
  const yeast = "0192f3a0-0000-7000-8000-000000000012";
  const recipeId = "0192f3a0-0000-7000-8000-000000000100";
  const content = applyCommands(emptyTemplate("beer", "Crash test ale"), [{ op: "add_ingredient", id: yeast, kind: "culture", name: "Ale yeast" }], { channel: "editor" }).content;
  await library.save(createRevision({ schema_version: "0.3", recipe_id: recipeId, revision_id: "0192f3a0-0000-7000-8000-000000000101", parents: [], created_at: "2026-11-24T12:00:00.000Z", origin: "user_edit" }, content));
  const opened = await openRecipe({ library, newId: () => { throw new Error("no ids needed"); }, now: () => Date.now() }, recipeId);
  const s = opened.session;
  s.edit([{ op: "set_ingredient_property", ingredient: yeast, property: "attenuation", value: { value: "75", unit: "%", basis: "plato" } }]);
  if ((await s.flush()) !== "saved") throw new Error("draft write failed");
  process.stdout.write(`recipe ${recipeId}\nflushed attenuation\n`);
  setInterval(() => {}, 1000); // wait for the kill
} else {
  let n = 0;
  const s = newRecipe({ library, newId: () => `0192f3a1-${String(process.pid % 10000).padStart(4, "0")}-7000-8000-${String(++n).padStart(12, "0")}`, now: () => Date.now() }, "beer", "Crash test ale");
  s.edit([{ op: "set_name", name: "Crash test ale, saved" }]);
  await s.save();
  process.stdout.write(`recipe ${s.recipeId}\n`);
  for (let i = 1; ; i++) {
    s.edit([{ op: "add_note", id: `0192f3a2-${String(process.pid % 10000).padStart(4, "0")}-7000-8000-${String(i).padStart(12, "0")}`, text: `note ${i}` }]);
    if ((await s.flush()) !== "saved") throw new Error(`draft write failed at ${i}`);
    process.stdout.write(`flushed ${i}\n`);
  }
}
