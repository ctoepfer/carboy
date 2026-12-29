// The autosave transition function on its own: every state reachable in a
// bounded number of events, with every outcome an operation can have. A small
// model of storage runs beside it, so "saved" can be checked against what is
// really stored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { heldTarget, isRunning, needsTimer, transition } from "../dist/index.js";

const RECIPE = "r";
const draft = (n) => ({ recipe_id: RECIPE, base_revision: "base", n });
const target = (n) => ({ recipe_id: RECIPE, draft: n === null ? null : draft(n) });

/** Applies an effect to the model's storage: what really happens if it commits. */
function apply(world, { operation: op, sequence }) {
  if (world.seq !== sequence) return false; // the library's stale check
  if (op.kind === "commit") return { ...world, head: op.revision.n, stored: null, seq: null };
  const wanted = op.kind === "write" ? op.target.draft : null;
  return wanted ? { ...world, stored: wanted.n, seq: world.last + 1, last: world.last + 1 } : { ...world, stored: null, seq: null };
}

/** Every event possible now, with the world it leads to. */
function* moves(w) {
  const { s, effect } = w;
  const n = w.n + 1;
  const committing = "operation" in s && s.operation.kind !== "write";
  if (!committing || s.kind === "unknown") {
    yield ["type", { kind: "changed", target: target(n), typing: true }, { ...w, n, want: n }];
    yield ["edit", { kind: "changed", target: target(n), typing: false }, { ...w, n, want: n }];
    yield ["clear", { kind: "changed", target: target(null), typing: false }, { ...w, want: null }];
  }
  yield ["due", { kind: "due" }, w];
  yield ["retry", { kind: "retry" }, w];
  if (s.kind === "settled" && w.want !== null) yield ["commit", { kind: "commit", revision: { n: w.want, envelope: { revision_id: "new" } } }, w];
  if (!isRunning(s) && s.kind !== "unknown") yield ["discard", { kind: "discard", recipe_id: RECIPE, draft: w.want === null ? null : draft(w.want) }, w];
  if (effect?.kind === "run") {
    const after = apply(w, effect);
    if (after) {
      yield ["ok", { kind: "done", sequence: after.seq }, after];
      yield ["lost-after", { kind: "uncertain", error: "lost" }, after];
    } else yield ["stale", { kind: "refused", error: "stale", conflict: true }, w];
    yield ["refused", { kind: "refused", error: "no", conflict: false }, w];
    yield ["lost-before", { kind: "uncertain", error: "lost" }, w];
  }
  if (effect?.kind === "check") {
    const op = effect.operation;
    const happened = op.kind === "commit" ? w.head === op.revision.n : (w.stored ?? null) === (op.kind === "write" ? (op.target.draft?.n ?? null) : null) && w.seq !== effect.sequence;
    if (happened) yield ["found", { kind: "done", sequence: w.seq }, w];
    else yield ["not-found", { kind: "refused", error: "lost", conflict: false }, w];
    yield ["unreadable", { kind: "unchecked", error: "offline" }, w];
  }
}

const key = (w) => JSON.stringify([w.s, w.effect, w.stored, w.seq, w.head, w.want]);

test("every reachable state: nothing held is lost, `saved` is true, and one operation runs at a time", () => {
  let layer = [{ s: { kind: "settled", sequence: null }, effect: undefined, stored: null, seq: null, last: 0, head: "base", want: null, n: 0, path: [] }];
  const seen = new Set(layer.map(key));
  const kinds = new Set();
  let checked = 0;
  for (let depth = 0; depth < 9 && layer.length; depth++) {
    const out = [];
    for (const w of layer) {
      for (const [name, event, world] of moves(w)) {
        const { state: s, effect } = transition(w.s, event);
        const path = [...w.path, name];
        const say = (what) => `${what}: ${path.join(" → ")}`;
        // An event that leaves the operation running leaves its effect running.
        const running = isRunning(s) ? (effect ?? w.effect) : undefined;
        if (effect && isRunning(w.s)) assert.ok(["ok", "stale", "refused", "found", "not-found", "lost-before", "lost-after"].includes(name), say("a second operation started while one ran"));
        assert.equal(Boolean(running), isRunning(s), say("running without an operation"));
        let next = { ...world, s, effect: running, path };
        if (name === "discard" && !effect) next = { ...next, want: null };
        if (w.effect?.operation.kind === "discard" && s.kind === "settled" && next.stored === null) next = { ...next, want: null };
        if (w.effect?.operation.kind === "commit" && s.kind === "settled" && next.stored === null && w.want === w.effect.operation.revision.n) next = { ...next, want: null };
        // What the user last did is stored, held here, or being worked on.
        if (s.kind === "settled") {
          assert.equal(next.stored, next.want, say(`shown as saved, but stored ${next.stored}, wanted ${next.want}`));
          assert.equal(next.seq, s.sequence, say("wrong sequence"));
        } else if (!("operation" in s) || s.next || s.operation.kind === "write") {
          assert.equal(heldTarget(s)?.draft?.n ?? null, next.want, say("held work isn't the latest"));
        }
        assert.ok(!(needsTimer(s) && s.kind === "settled"), say("a timer with nothing to write"));
        assert.notEqual(s.kind, "conflict", say("a conflict with no other writer"));
        checked++;
        kinds.add(s.kind);
        const k = key(next);
        if (!seen.has(k)) { seen.add(k); out.push(next); }
      }
    }
    layer = out;
  }
  assert.deepEqual([...kinds].sort(), ["checking", "failed", "settled", "unknown", "waiting", "writing"]);
  assert.ok(checked > 5_000, `${checked} transitions`);
});

test("closed is final: no event starts anything", () => {
  const { state } = transition({ kind: "waiting", sequence: 3, target: target(1) }, { kind: "close" });
  for (const event of [{ kind: "changed", target: target(2), typing: false }, { kind: "due" }, { kind: "retry" }, { kind: "commit", revision: {} }, { kind: "discard", recipe_id: RECIPE, draft: null }, { kind: "done", sequence: 4 }, { kind: "uncertain", error: 1 }]) {
    assert.deepEqual(transition(state, event), { state });
  }
});

test("a conflict keeps the latest work, and writes only when asked", () => {
  const c = { kind: "conflict", sequence: 1, target: target(1), error: "stale" };
  const edited = transition(c, { kind: "changed", target: target(2), typing: false });
  assert.equal(edited.effect, undefined);
  assert.equal(heldTarget(edited.state).draft.n, 2);
  assert.equal(transition(edited.state, { kind: "due" }).effect, undefined);
  assert.equal(transition(edited.state, { kind: "retry" }).effect.operation.target.draft.n, 2);
});
