// Sessions over real SQLite when a statement takes effect but its reply is
// lost, as when a shell's IPC call fails after the database has committed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLibrary, openSqliteStore } from "@carboy/recipe-library";
import { available, nodeDriver } from "../../recipe-library/test/node-driver.mjs";
import { newRecipe, openRecipe } from "../dist/index.js";
import { host } from "./helpers.mjs";

const skip = available ? false : "needs Node 22 or later";
const rename = (name) => [{ op: "set_name", name }];

for (const when of ["committed", "not committed"]) {
  test(`COMMIT's reply is lost and it was ${when}: draft, save, and discard all end right, on disk too`, { skip }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "carboy-session-"));
    const path = join(dir, "library.db");
    const real = nodeDriver(path);
    let lose = false;
    const run = async (sql, p) => {
      if (!lose || sql !== "COMMIT") return real.run(sql, p);
      lose = false;
      if (when === "committed") await real.run(sql, p);
      throw new Error("reply lost");
    };
    try {
      const library = createLibrary(await openSqliteStore({ run, all: real.all }));
      const s = newRecipe(host(library), "beer", "X");
      s.edit(rename("One"));
      await s.save();

      lose = true;
      s.edit(rename("Two"));
      assert.equal(await s.flush(), when === "committed" ? "saved" : "failed");
      assert.equal(await s.retry(), "saved");

      lose = true;
      const first = await s.save().catch((e) => e);
      if (when === "committed") assert.equal(first.status, "saved");
      else assert.equal((await s.save()).status, "saved");
      assert.equal((await library.revisions(s.recipeId)).length, 2, "saved once");

      s.edit(rename("Three"));
      await s.flush();
      lose = true;
      await s.discard({ discardUnsaved: true }).catch(() => s.discard({ discardUnsaved: true }));
      assert.deepEqual([s.content.name, s.state, (await library.drafts()).length], ["Two", "clean", 0]);
      await s.close();

      // As a new process sees it.
      const second = nodeDriver(path);
      const again = createLibrary(await openSqliteStore(second));
      const opened = await openRecipe(host(again), s.recipeId);
      assert.deepEqual([opened.status, opened.session.content.name], ["opened", "Two"]);
      second.close();
    } finally {
      real.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
