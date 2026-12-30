// Every sequence of enabled actions up to a depth, on real sessions over a
// real library, with every write held until the sequence says how it ends:
// ok, failed (nothing written), or lost (committed, but reported as an error).
//
//   node interleavings.mjs <depth> <none|failed|lost|elsewhere|unreadable|unreadable-discard> [shard] [shards]
//
// `elsewhere` adds another writer that saves the recipe and one that replaces
// its draft. `unreadable` starts with a save under way and storage that can't be
// read, so an outcome can stay unknown while the user goes on; reads can come
// back and fail again; `unreadable-discard` starts with a discard instead. The
// test runs a shallow depth; run it by hand to go deeper.
import { createRevision } from "@carboy/recipe-core";
import { createLibrary, memoryStore } from "@carboy/recipe-library";
import { pathToFileURL } from "node:url";
import { newRecipe, openRecipe } from "../dist/index.js";
import { host } from "./helpers.mjs";

const rename = (name) => [{ op: "set_name", name }];
const turn = () => new Promise((r) => setImmediate(r));

async function world(fault) {
  const store = memoryStore();
  const real = createLibrary(store);
  const gates = [];
  let open = true;
  const held = (name) => async (...a) => {
    if (open) return real[name](...a);
    const how = await new Promise((resolve) => gates.push(resolve));
    if (how === "failed") throw new Error("not written");
    const r = await real[name](...a);
    if (how === "lost") throw new Error("reply lost");
    return r;
  };
  const w = { down: false };
  const read = (name) => async (...a) => {
    if (w.down) throw new Error("can't read");
    return real[name](...a);
  };
  const reads = Object.fromEntries(["open", "openDraft", "openDraftContent", "drafts", "list"].map((n) => [n, read(n)]));
  const h = host({ ...real, ...reads, saveDraft: held("saveDraft"), save: held("save"), discardDraft: held("discardDraft") });
  const first = newRecipe(h, "beer", "0");
  first.edit(rename("base"));
  await first.save();
  const { session } = await openRecipe(h, first.recipeId);
  Object.assign(w, { h, real, gates, session, sessions: [session], id: first.recipeId, n: 0, typed: false, asked: 0, foreign: false, left: [], errors: [] });
  w.release = () => { open = true; w.down = false; };
  if (fault.startsWith("unreadable")) {
    session.edit(rename("mine"));
    await session.flush();
    open = false;
    w.down = true;
    if (fault === "unreadable") start(w, session.save());
    else drop(w, session.discard());
    await turn();
  }
  open = false;
  return w;
}
const ready = (w) => w.session.phase === "open";
const start = (w, p) => void p.catch((e) => { if (e.name !== "LibraryError" && !/not written|reply lost|can't read/.test(e.message)) w.errors.push(e); });
/** Runs what drops the work on screen, and remembers that work. */
const drop = (w, p) => {
  const work = w.session.hasUnsavedWork ? w.session.content.name : undefined;
  start(w, p.then((r) => { if (r.status !== "unsaved-work" && r.status !== "draft-found" && work !== undefined) w.dropped = work; return r; }));
};
const saveElsewhere = async (w) => {
  const r = (await w.real.open(w.id)).revision;
  await w.real.save(createRevision({ schema_version: r.envelope.schema_version, recipe_id: w.id, revision_id: `0192f3a0-0000-7000-8000-${String(800_000 + ++w.n)}`.replace(/(\d+)$/, (d) => d.padStart(12, "0")), parents: [r.envelope.revision_id], created_at: "2026-12-28T13:00:00.000Z", origin: "user_edit" }, { ...r.content, name: `x${w.n}` }));
};
const actions = (fault) => ({
  edit: [ready, (w) => w.session.edit(rename(`e${++w.n}`))],
  type: [ready, (w) => { w.session.edit(rename(`t${++w.n}`), { field: "name" }); w.typed = true; }],
  undo: [(w) => ready(w) && w.session.canUndo, (w) => w.session.undo()],
  timer: [(w) => w.typed, (w) => { w.typed = false; w.h.advance(750); }],
  save: [(w) => ready(w) && w.session.state === "unsaved", (w) => start(w, w.session.save())],
  discard: [ready, (w) => drop(w, w.session.discard())],
  "undo discard": [(w) => ready(w) && w.session.canUndoDiscard, (w) => {
    if (!w.session.undoDiscard() || w.session.content.name !== w.dropped) w.errors.push(new Error(`undoing the discard shows ${w.session.content.name}, not ${w.dropped}`));
    if (w.session.canUndoDiscard) w.errors.push(new Error("a discard can be undone twice"));
  }],
  copy: [(w) => ready(w) && w.session.hasUnsavedWork, (w) => start(w, w.session.keepAsCopy())],
  // Without permission to drop anything: what was on screen must be saved somewhere.
  current: [ready, (w) => {
    const s = w.session;
    const work = s.hasUnsavedWork ? s.content.name : undefined;
    drop(w, s.openCurrent().then((r) => { if (r.status === "opened" && work !== undefined) w.left.push(work); return r; }));
  }],
  // Leave and come back without waiting: the new session replaces the old one.
  reopen: [(w) => w.asked === 0, (w) => {
    w.asked++;
    start(w, openRecipe(w.h, w.id).then(async (o) => { w.session = o.status === "opened" ? o.session : await o.resume(); w.sessions.push(w.session); w.typed = false; }));
  }],
  ok: [(w) => w.gates.length > 0, (w) => w.gates.shift()("ok")],
  ...(fault === "failed" || fault === "lost" ? { [fault]: [(w) => w.gates.length > 0, (w) => w.gates.shift()(fault)] } : {}),
  ...(fault.startsWith("unreadable") ? {
    lost: [(w) => w.gates.length > 0, (w) => w.gates.shift()("lost")],
    failed: [(w) => w.gates.length > 0, (w) => w.gates.shift()("failed")],
    "reads work": [(w) => w.down, (w) => { w.down = false; }],
    "reads fail": [(w) => !w.down, (w) => { w.down = true; }],
    retry: [(w) => w.session.saveStatus === "unknown", (w) => start(w, w.session.retry())],
  } : {}),
  ...(fault === "elsewhere" ? {
    "saved elsewhere": [(w) => !w.foreign, async (w) => { w.foreign = true; await saveElsewhere(w); }],
    "draft elsewhere": [(w) => !w.foreign, async (w) => { w.foreign = true; const d = await w.real.openDraft(w.id); if (d) await w.real.saveDraft({ ...d, updated_at: "2026-12-28T14:00:00.000Z" }, d.sequence); }],
  } : {}),
});

async function check(A, sequence, fault) {
  const w = await world(fault);
  const problems = [];
  for (const a of sequence) {
    await A[a][1](w);
    await turn();
  }
  const next = Object.keys(A).filter((a) => A[a][0](w));
  const s = w.session;
  const disk = async () => {
    const d = await w.real.openDraft(w.id);
    const r = (await w.real.open(w.id)).revision;
    return { draft: d?.content.name, head: r.content.name, revision: r.envelope.revision_id };
  };
  if (w.gates.length === 0 && s.phase === "open") {
    const d = await disk();
    if (s.saveStatus === "saved") {
      // Without another writer, "saved" means what is on screen is what is stored.
      if (fault !== "elsewhere" && s.content.name !== (d.draft ?? d.head)) problems.push(`shows ${s.content.name} as saved; stored ${d.draft ?? d.head}`);
      if (fault !== "elsewhere" && s.state === "clean" && d.draft !== undefined) problems.push("clean, with a draft stored");
    }
    // While an outcome is unknown the session says so, and can't claim to match storage.
    if (s.state === "clean" && s.saveStatus !== "unknown" && fault !== "elsewhere" && d.head !== s.content.name) problems.push("clean, but not the current revision");
    if (s.state === "stale" && fault !== "elsewhere") problems.push("stale with no other writer");
  }
  // Storage is healthy from here on: every write ends well.
  w.release();
  const drain = async () => { for (let i = 0; i < 200 && (w.gates.length || w.sessions.some((x) => !["open", "closed"].includes(x.phase))); i++) { w.gates.shift()?.("ok"); await turn(); } await turn(); };
  await drain();
  const last = w.session;
  const live = w.sessions.filter((x) => x.phase !== "closed");
  if (live.length > 1) problems.push("two live sessions");
  if (last.phase === "open") {
    const probe = `probe${sequence.length}`;
    last.edit(rename(probe));
    const status = await last.retry();
    if (fault !== "elsewhere") {
      if (status !== "saved") problems.push(`can't write a draft again: ${last.saveError?.code}`);
      const saved = await last.save().catch((e) => e);
      if (saved.status !== "saved") problems.push(`can't save again: ${saved.code}`);
    } else if (status === "conflict" || last.state === "stale") {
      // The two ways out: the work survives as a copy, and the session can be left.
      const copy = await last.keepAsCopy();
      if ((await w.real.open(copy.recipe_id)).revision.content.name !== `${probe} (Copy)`) problems.push("the copy isn't the work");
      if ((await last.close()).status !== "closed") problems.push("can't be closed once copied");
      const again = await openRecipe(w.h, w.id).catch((e) => e);
      if (!["opened", "draft-found"].includes(again.status)) problems.push(`can't be opened again: ${again.code}`);
    } else if ((await last.save().catch((e) => e)).status !== "saved") problems.push("neither savable nor in conflict");
  }
  const names = new Set((await w.real.list()).map((r) => r.name));
  // Or an uncertain save turned out to have happened.
  const saved = new Set(await Promise.all((await w.real.revisions(w.id)).map(async (r) => (await w.real.open(w.id, r.revision_id)).revision.content.name)));
  for (const name of w.left) if (!names.has(`${name} (Copy)`) && !saved.has(name)) problems.push("unsaved work was left without a stored copy");
  // No session that was replaced writes again.
  const before = JSON.stringify(await disk());
  for (const x of w.sessions) if (x.phase === "closed") x.edit(rename("ghost"));
  w.h.advance(100_000);
  await turn();
  if (JSON.stringify(await disk()) !== before) problems.push("a closed session or a timer wrote");
  for (const e of w.errors) problems.push(`unexpected ${e}`);
  return { next, problems };
}

export async function explore(depth, fault, shard = 0, shards = 1) {
  const A = actions(fault);
  const found = new Map();
  let sequences = 0;
  let layer = [[]];
  for (let d = 0; d <= depth; d++) {
    if (d === 2) layer = layer.filter((_, i) => i % shards === shard);
    const out = [];
    for (const sequence of layer) {
      const { next, problems } = await check(A, sequence, fault);
      if (d >= 2 || shard === 0) {
        sequences++;
        for (const p of problems) if (!found.has(p)) found.set(p, sequence.join(" → "));
      }
      if (d < depth) for (const a of next) out.push([...sequence, a]);
    }
    layer = out;
  }
  return { sequences, found: [...found].map(([what, how]) => `${what}: ${how}`) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [depth, fault, shard = "0", shards = "1"] = process.argv.slice(2);
  const t = Date.now();
  const r = await explore(Number(depth), fault, Number(shard), Number(shards));
  console.log(`${fault} depth ${depth} shard ${Number(shard) + 1}/${shards}: ${r.sequences} sequences, ${r.found.length} problems, ${Date.now() - t} ms`);
  for (const f of r.found) console.log(`  ${f}`);
  if (r.found.length) process.exitCode = 1;
}
