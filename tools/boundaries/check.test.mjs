// Each rule notices a violation planted in a copy of the packages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "./check.mjs";

const home = join(dirname(fileURLToPath(import.meta.url)), "../..");
const skip = /[\\/](node_modules|dist|test)$/;

function planted(change) {
  const root = mkdtempSync(join(tmpdir(), "boundaries-"));
  try {
    cpSync(join(home, "packages"), join(root, "packages"), { recursive: true, filter: (f) => !skip.test(f) });
    cpSync(join(home, "tsconfig.base.json"), join(root, "tsconfig.base.json"));
    change((f) => join(root, "packages", f));
    return check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const add = (f, line) => (at) => appendFileSync(at(f), `\n${line}\n`);
const json = (f, change) => (at) => { const j = JSON.parse(readFileSync(at(f), "utf8")); change(j); writeFileSync(at(f), JSON.stringify(j)); };

test("the packages as they are hold every boundary", () => assert.deepEqual(planted(() => {}), []));

for (const [what, change, expected] of [
  ["the core importing a higher layer", add("recipe-core/src/index.ts", 'import "@carboy/recipe-library";'), /recipe-core may not import "@carboy\/recipe-library"/],
  ["a type-only import", add("recipe-format/src/index.ts", 'export type { X } from "@carboy/editor-commands";'), /recipe-format may not import/],
  ["an import() type", add("recipe-format/src/index.ts", 'export type Y = import("@carboy/editor-commands").X;'), /recipe-format may not import/],
  ["a deep import", add("recipe-session/src/index.ts", 'import "@carboy/recipe-library/dist/sqlite.js";'), /may not import "@carboy\/recipe-library\/dist\/sqlite.js"/],
  ["a path into another package", add("recipe-session/src/index.ts", 'import "../../recipe-library/src/sqlite.js";'), /reaches outside/],
  ["a run-time import", add("recipe-core/src/index.ts", 'export const m = () => import("./hash.js");'), /loads a module at run time/],
  ["a Node module", add("recipe-library/src/index.ts", 'import "node:fs";'), /may not import "node:fs"/],
  ["the clock", add("recipe-core/src/index.ts", "export const t = () => Date.now();"), /Date\.now/],
  ["the clock, another way", add("recipe-core/src/index.ts", "export const t = () => new Date();"), /reads the clock/],
  ["randomness", add("recipe-core/src/index.ts", "export const r = () => Math.random();"), /Math\.random/],
  ["an undeclared dependency", json("recipe-library/package.json", (j) => delete j.dependencies["@carboy/recipe-format"]), /without declaring it/],
  ["an unused dependency", json("recipe-core/package.json", (j) => { j.dependencies.other = "1.0.0"; }), /doesn't use it/],
  ["browser types", (at) => writeFileSync(at("recipe-core/tsconfig.json"), readFileSync(at("recipe-core/tsconfig.json"), "utf8").replace('["ES2022"]', '["ES2022", "DOM"]')), /browser and Node APIs/],
  ["a package nobody listed", (at) => mkdirSync(at("new-package/src"), { recursive: true }), /not listed/],
]) {
  test(`noticed: ${what}`, () => {
    const problems = planted(change);
    assert.ok(problems.some((p) => expected.test(p)), problems.join("\n") || "nothing noticed");
  });
}
