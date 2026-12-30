// Plants known defects in a copy of the built packages, one at a time, and
// checks that the tests notice. A defect nobody catches means a hole in the
// tests; a defect whose code is gone means this list needs updating. Either
// fails the run. The working tree is never changed.
//
//   npm run build && node tools/session-checks/defects.mjs [part of a name]
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const STATE = "recipe-library/dist/autosave-state.js";
const AUTOSAVE = "recipe-library/dist/autosave.js";
const LIBRARY = "recipe-library/dist/library.js";
const BACKUP = "recipe-library/dist/backup.js";
const SQLITE = "recipe-library/dist/sqlite.js";
const SESSION = "recipe-session/dist/session.js";
const APPLY = "editor-commands/dist/apply.js";
const HISTORY = "editor-commands/dist/history.js";

const T = {
  state: "recipe-library/test/autosave-state.test.mjs",
  faults: "recipe-library/test/autosave-faults.test.mjs",
  library: "recipe-library/test/memory.test.mjs",
  sqlite: "recipe-library/test/sqlite-faults.test.mjs",
  integrity: "recipe-session/test/integrity.test.mjs",
  interleavings: "recipe-session/test/interleavings.test.mjs",
  undoDiscard: "recipe-session/test/undo-discard.test.mjs",
  onDisk: "recipe-session/test/sqlite.test.mjs",
  savable: "editor-commands/test/savable.test.mjs",
};

/** What goes wrong, where, the code replaced, its replacement, and the suites of which at least one must fail. */
const defects = [
  // The autosave transition function.
  ["work arriving during a write is dropped", STATE, "return { state: { ...s, next } };\n                case \"unknown\"", "return same;\n                case \"unknown\"", [T.state]],
  ["work arriving during a write that fails isn't written", STATE, "advance(s.sequence, s.next, kept)", "{ state: kept }", [T.faults]],
  ["a lost reply counts as written", STATE, "check({ ...s, error: e.error }, s.next) : same", "advance(s.sequence, s.next, { kind: \"settled\", sequence: s.sequence }) : same", [T.state]],
  ["the old sequence is kept after a write", STATE, "advance(e.sequence, afterCommit(s), { kind: \"settled\", sequence: e.sequence })", "advance(s.sequence, afterCommit(s), { kind: \"settled\", sequence: s.sequence })", [T.state]],
  ["an edit while the outcome is unknown writes without reading", STATE, "next.ready ? check(s, next)", "next.ready ? start(s.sequence, next.target)", [T.state]],
  ["closed isn't final", STATE, "if (s.kind === \"closed\")\n        return same;", "", [T.state]],
  ["a conflict is reported as an ordinary failure", STATE, "e.conflict ? \"conflict\" : \"failed\"", "\"failed\"", [T.faults, T.integrity]],
  ["work done after an uncertain save keeps the old base", STATE, "base_revision: s.operation.revision.envelope.revision_id", "base_revision: s.next.target.draft.base_revision", [T.faults, T.integrity]],
  // Autosave's effects.
  ["the timer survives close", AUTOSAVE, "dispatch({ kind: \"close\" });", "state = { ...state };", [T.interleavings, T.integrity]],
  ["a lost reply is taken as a failure", AUTOSAVE, "return { outcome: { kind: \"uncertain\", error: e } };", "return { outcome: { kind: \"refused\", error: e, conflict: false } };", [T.interleavings, T.integrity]],
  ["a save found by reading storage doesn't move the base", AUTOSAVE, "else if (head !== null)", "else if (head !== null && effect.kind === \"run\")", [T.interleavings, T.integrity]],
  // The session.
  ["an undo during an uncertain save isn't stored once the save is found", SESSION, "if (autosave.state.kind === \"checking\" && autosave.state.next)", "if (false)", [T.interleavings, T.integrity]],
  ["reopening leaves the old session live", SESSION, "if (slot.live && (await slot.live.close()).status !== \"closed\")", "if (false)", [T.interleavings, T.integrity]],
  ["undo to the saved recipe keeps the draft", SESSION, "if (atBase())\n            autosave.cleared(recipeId, kind);", "if (false)\n            autosave.cleared(recipeId, kind);", [T.interleavings, T.integrity]],
  ["discard in a stale session goes to the old revision", SESSION, "const to = isStale() ? await currentRevision(library, recipeId) : base;", "const to = base;", [T.integrity]],
  ["a copy counts as kept before it is confirmed", SESSION, "of, name, done: false }", "of, name, done: true }", [T.interleavings, T.integrity]],
  ["keeping a copy removes the source draft", SESSION, "copy = { ...copy, done: true };", "copy = { ...copy, done: true };\n            await autosave.discard(recipeId, null);", [T.integrity]],
  ["a copy has its source's name", SESSION, "`${original} (Copy)`", "original", [T.integrity]],
  ["opening the current revision drops unsaved work unasked", SESSION, "if ((await wouldLose()) && options.discardUnsaved !== true)\n                return { status: \"unsaved-work\" };\n            const to = await currentRevision(library, recipeId);", "const to = await currentRevision(library, recipeId);", [T.interleavings, T.integrity]],
  ["a deleted copy still counts as kept", SESSION, "library.open(recipe_id, revision_id).then(() => false, () => true)", "false", [T.integrity]],
  ["work kept after an uncertain discard isn't stored", STATE, "s.next ?? keptBy(s.operation)", "s.next", [T.interleavings, T.integrity]],
  ["a discard keeps nothing to undo", SESSION, "if (hasUnsavedWork())\n            dropped = { base, history };", "", [T.undoDiscard]],
  ["discarding nothing replaces the work that can be brought back", SESSION, "if (hasUnsavedWork())\n            dropped = { base, history };", "dropped = { base, history };", [T.undoDiscard]],
  ["undoing a discard after a new edit drops that edit", SESSION, "dropped = undefined; // bringing it back now would drop this change", "", [T.undoDiscard, T.interleavings]],
  ["work brought back isn't stored", SESSION, "history.seal(); // typing now is a new undo step\n            changed(\"discrete\");", "history.seal();\n            edited = true;\n            dropped = undefined;", [T.undoDiscard, T.interleavings]],
  ["work brought back forgets which revision it started from", SESSION, "{ ...was.base, head: base.head } : was.base", "base : was.base", [T.undoDiscard]],
  ["work brought back to a stale recipe looks current", SESSION, "{ ...was.base, head: base.head }", "was.base", [T.undoDiscard]],
  ["typing after an undone discard joins the step before it", SESSION, "history.seal(); // typing now is a new undo step", "", [T.undoDiscard]],
  ["dropped work can be brought back while an operation runs", SESSION, "if (phase !== \"open\" || !dropped)", "if (!dropped)", [T.undoDiscard]],
  ["declining a found draft doesn't ask", SESSION, "if (options.discardUnsaved !== true)\n                return { status: \"unsaved-work\" };\n            return answer(", "return answer(", [T.integrity]],
  ["a copy asked for after more editing is the old one", SESSION, "!copy || copy.name !== name || !same(copy.of, of)", "!copy || copy.name !== name", [T.integrity]],
  ["a save refused as stale leaves the session looking current", SESSION, "if (typeof head === \"string\" && base.kind === \"saved\")", "if (false)", [T.integrity]],
  // The library, SQLite, and Editor Commands.
  ["a save tried again leaves its own draft behind", LIBRARY, "if (own && own.sequence === options.draft && !newerSchema(own.schema_version))", "if (false)", [T.library]],
  ["a newer version's draft can be replaced", LIBRARY, "refuseNewer(prior);", "", [T.library]],
  ["a save can remove a newer version's draft", LIBRARY, "refuseNewer(await current(tx, envelope.recipe_id, options.draft))", "await current(tx, envelope.recipe_id, options.draft)", [T.library]],
  // Draft backups.
  ["restoring a backup replaces other unsaved work", LIBRARY, "if (prior && !sameDraft({ ...prior, name: row.name }, row))", "if (false)", [T.library]],
  ["restoring a backup ignores a missing base revision", LIBRARY, "const row = restorable(text);\n            return store.transaction(async (tx) => {\n                const head = await headUnder(tx, row);", "const row = restorable(text);\n            return store.transaction(async (tx) => {\n                const head = null;", [T.library]],
  ["a changed backup is accepted", BACKUP, "if (checksum !== actual)", "if (false)", [T.library]],
  ["a newer backup format is read as this one", BACKUP, "if (version > DRAFT_BACKUP_VERSION)", "if (false)", [T.library]],
  ["a backup drops members it doesn't know", BACKUP, "Object.keys(d).sort().join() !== DRAFT_MEMBERS", "false", [T.library]],
  ["a restored draft keeps whatever name the file claims", LIBRARY, "return { ...draft, name: nameOf(read.content) };", "return draft;", [T.library]],
  ["a newer version's draft is restored where it can't be read", LIBRARY, "if (newer !== undefined)", "if (false)", [T.library]],
  ["a bad backup file closes the open session", SESSION, "const { recipe_id } = readDraftBackup(text).draft;", "const { recipe_id } = JSON.parse(text).draft ?? { recipe_id: [...slots.get(host.library).keys()].at(-1) };", [T.integrity]],
  ["a failed ROLLBACK hides the real error", SQLITE, "unsettled = !(await rollback(driver));", "await driver.run(\"ROLLBACK\");", [T.sqlite, T.onDisk]],
  ["a failed ROLLBACK is never run again", SQLITE, "if (unsettled)", "if (false)", [T.sqlite]],
  ["a commit made after the backup is missing from it", SQLITE, "(await pragma(\"data_version\")) !== seen", "false", [T.sqlite]],
  ["an edit that can't be saved is accepted", APPLY, "...unsavableContentIssues(work, \"\"),", "", [T.savable]],
  ["typing after a save joins the step before it", SESSION, "history.seal(); // undo can", "// undo can", [T.integrity]],
];

const only = process.argv[2] ?? "";
const chosen = defects.filter(([name]) => name.includes(only));
const work = mkdtempSync(join(realpathSync(tmpdir()), "session-defects-"));
const running = new Set();
const stop = () => { for (const p of running) p.kill("SIGKILL"); rmSync(work, { recursive: true, force: true, maxRetries: 5 }); };
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(1));

/** A copy of the packages, whose links between each other point into the copy. Undefined when the code to replace isn't there exactly once. */
function plant(dir, file, from, to) {
  mkdirSync(join(dir, "node_modules/@carboy"), { recursive: true });
  for (const p of readdirSync(join(root, "packages"))) {
    for (const part of ["dist", "test", "package.json"]) cpSync(join(root, "packages", p, part), join(dir, "packages", p, part), { recursive: true });
    symlinkSync(join(dir, "packages", p), join(dir, "node_modules/@carboy", p), "junction");
  }
  cpSync(join(root, "fixtures/draft-backup"), join(dir, "fixtures/draft-backup"), { recursive: true });
  cpSync(join(root, "node_modules/@noble"), join(dir, "node_modules/@noble"), { recursive: true });
  if (!file) return true;
  const path = join(dir, "packages", file);
  const parts = readFileSync(path, "utf8").split(from);
  if (parts.length !== 2) return undefined;
  writeFileSync(path, parts.join(to));
  return true;
}
/** "pass", "fail" (a test noticed), or "error" (it didn't run as a test at all). */
const run = (dir, suite) => new Promise((resolve) => {
  const p = spawn(process.execPath, ["--test", "--test-reporter=tap", join(dir, "packages", suite)], { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, NODE_NO_WARNINGS: "1", NODE_TEST_CONTEXT: undefined } });
  running.add(p);
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  // A defect may make a test wait for ever; that is noticed too.
  let late = false;
  const timer = setTimeout(() => { late = true; p.kill("SIGKILL"); }, 60_000);
  p.on("close", (code) => {
    clearTimeout(timer);
    running.delete(p);
    const ran = /^# Subtest: (?!.*\.mjs)/m.test(out);
    const skipped = /^ok .*# SKIP/m.test(out);
    resolve(late ? "timed out" : !ran || skipped ? "error" : code === 0 ? "pass" : "fail");
  });
});

let failures = 0;
const say = (bad, what) => { if (bad) failures++; console.log(`${bad ? "FAIL  " : "ok    "}${what}`); };
const jobs = [];
// First the packages as they are: a suite that fails here would "catch" anything.
const control = join(work, "control");
plant(control);
for (const suite of new Set(chosen.flatMap((d) => d[4]))) jobs.push(async () => {
  const r = await run(control, suite);
  if (r !== "pass") say(true, `without any defect, ${suite} is: ${r}`);
});
chosen.forEach(([name, file, from, to, suites], i) => jobs.push(async () => {
  const dir = join(work, String(i));
  if (!plant(dir, file, from, to)) return say(true, `${name}: the code to break isn't in ${file} exactly once; update this list`);
  const by = [];
  for (const suite of suites) {
    const r = await run(dir, suite);
    if (r === "error") return say(true, `${name}: ${suite} didn't run`);
    if (r !== "pass") by.push(suite.split("/").at(-1).replace(".test.mjs", "") + (r === "timed out" ? " (timed out)" : ""));
  }
  say(by.length === 0, by.length ? `${name}: caught by ${by.join(", ")}` : `${name}: NOT CAUGHT by ${suites.join(", ")}`);
}));
const queue = jobs.values();
await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 2) }, async () => { for (const job of queue) await job(); }));
console.log(`${chosen.length} defects, ${failures} problems`);
if (failures || chosen.length === 0) process.exitCode = 1;
