import type { Revision } from "@carboy/recipe-core";
import type { Draft } from "./contract.js";

// Autosave's states and transitions, with no storage, timers, or promises:
// transition() is a pure function, and autosave.ts carries out its effects.
//
// The rule behind the states: a write ends in one of three ways, and only two
// of them are known. `done` was committed. `refused` was not. When the reply is
// lost, nobody knows (`uncertain`), so storage is read (`checking`) before
// anything else is written; writing blindly would be refused as stale for ever,
// or repeat a write that had happened.

/** What storage should hold for the recipe: this draft, or none. */
export interface Target {
  readonly recipe_id: string;
  readonly draft: Draft | null;
}

export type Operation =
  | { readonly kind: "write"; readonly target: Target }
  /** The user drops the unsaved work. `held` is that work, which stays if the removal fails; `stored` says whether it is on disk. */
  | { readonly kind: "discard"; readonly recipe_id: string; readonly held: Draft | null; readonly stored: boolean }
  | { readonly kind: "commit"; readonly revision: Revision };

/** Work that arrived while an operation runs. `ready` is false while its debounce runs. */
export interface Next {
  readonly target: Target;
  readonly ready: boolean;
}

/** `sequence` is always the stored draft's, as last known; null when there is none. */
export type AutosaveState =
  /** Storage holds the latest work. */
  | { readonly kind: "settled"; readonly sequence: number | null }
  /** Typing waits for its debounce. */
  | { readonly kind: "waiting"; readonly sequence: number | null; readonly target: Target }
  | { readonly kind: "writing"; readonly sequence: number | null; readonly operation: Operation; readonly next?: Next }
  /** The reply was lost; storage is being read to learn what happened. */
  | { readonly kind: "checking"; readonly sequence: number | null; readonly operation: Operation; readonly next?: Next; readonly error: unknown }
  /** Storage couldn't be read either. Nothing is written until it has been. */
  | { readonly kind: "unknown"; readonly sequence: number | null; readonly operation: Operation; readonly next?: Next; readonly error: unknown }
  /** Certainly not written. Trying again can work. */
  | { readonly kind: "failed"; readonly sequence: number | null; readonly target: Target; readonly error: unknown }
  /** Certainly not written, because the recipe or its draft changed elsewhere. Trying again won't help by itself. */
  | { readonly kind: "conflict"; readonly sequence: number | null; readonly target: Target; readonly error: unknown }
  | { readonly kind: "closed"; readonly sequence: number | null };

export type AutosaveEvent =
  | { readonly kind: "changed"; readonly target: Target; readonly typing: boolean }
  /** The debounce ended, or someone asked for pending work to be written now. */
  | { readonly kind: "due" }
  | { readonly kind: "retry" }
  /** Only from `settled`. */
  | { readonly kind: "commit"; readonly revision: Revision }
  /** Only when nothing runs and the outcome of the last operation is known. */
  | { readonly kind: "discard"; readonly recipe_id: string; readonly draft: Draft | null }
  | { readonly kind: "done"; readonly sequence: number | null }
  | { readonly kind: "refused"; readonly error: unknown; readonly conflict: boolean }
  | { readonly kind: "uncertain"; readonly error: unknown }
  | { readonly kind: "unchecked"; readonly error: unknown }
  | { readonly kind: "close" };

export type Effect = { readonly kind: "run" | "check"; readonly operation: Operation; readonly sequence: number | null };

export interface Transition {
  readonly state: AutosaveState;
  readonly effect?: Effect;
}

/** An operation or a check is running, so its result must arrive before another starts. */
export const isRunning = (s: AutosaveState): s is Extract<AutosaveState, { kind: "writing" | "checking" }> => s.kind === "writing" || s.kind === "checking";

/** Whether a debounce timer belongs to this state. */
export const needsTimer = (s: AutosaveState): boolean => s.kind === "waiting" || ("next" in s && s.next?.ready === false);

/** Work held only in memory: it isn't known to be stored. Undefined when there is none. */
export function heldTarget(s: AutosaveState): Target | undefined {
  switch (s.kind) {
    case "settled":
    case "closed":
      return undefined;
    case "waiting":
    case "failed":
    case "conflict":
      return s.target;
    default:
      return s.next?.target ?? operationTarget(s.operation);
  }
}

function operationTarget(o: Operation): Target | undefined {
  if (o.kind === "write") return o.target;
  if (o.kind === "discard" && !o.stored) return { recipe_id: o.recipe_id, draft: o.held };
  return undefined;
}

function start(sequence: number | null, target: Target): Transition {
  if (target.draft === null && sequence === null) return { state: { kind: "settled", sequence } };
  return run(sequence, { kind: "write", target });
}

function run(sequence: number | null, operation: Operation): Transition {
  return { state: { kind: "writing", sequence, operation }, effect: { kind: "run", operation, sequence } };
}

function check(s: { readonly sequence: number | null; readonly operation: Operation; readonly error: unknown }, next: Next | undefined): Transition {
  return {
    state: { kind: "checking", sequence: s.sequence, operation: s.operation, error: s.error, ...(next ? { next } : {}) },
    effect: { kind: "check", operation: s.operation, sequence: s.sequence },
  };
}

/** What comes after an operation: the work that arrived meanwhile, or `otherwise`. */
function advance(sequence: number | null, next: Next | undefined, otherwise: AutosaveState): Transition {
  if (!next) return { state: otherwise };
  return next.ready ? start(sequence, next.target) : { state: { kind: "waiting", sequence, target: next.target } };
}

export function transition(s: AutosaveState, e: AutosaveEvent): Transition {
  const same: Transition = { state: s };
  if (s.kind === "closed") return same;
  if (e.kind === "close") return { state: { kind: "closed", sequence: s.sequence } };

  switch (e.kind) {
    case "changed": {
      const next: Next = { target: e.target, ready: !e.typing };
      switch (s.kind) {
        case "writing":
        case "checking":
          return { state: { ...s, next } };
        case "unknown":
          return next.ready ? check(s, next) : { state: { ...s, next } };
        case "conflict":
          return { state: { ...s, target: e.target } }; // kept here; writing it can't succeed
        default:
          return advance(s.sequence, next, s);
      }
    }
    case "due":
      if (s.kind === "waiting") return start(s.sequence, s.target);
      if (s.kind === "unknown") return check(s, s.next && { ...s.next, ready: true });
      if (isRunning(s) && s.next) return { state: { ...s, next: { ...s.next, ready: true } } };
      return same;
    case "retry":
      if (s.kind === "failed" || s.kind === "conflict") return start(s.sequence, s.target);
      if (s.kind === "unknown") {
        const target = s.next?.target ?? operationTarget(s.operation);
        return check(s, target && { target, ready: true });
      }
      return transition(s, { kind: "due" });
    case "commit":
      return s.kind === "settled" ? run(s.sequence, { kind: "commit", revision: e.revision }) : same;
    case "discard": {
      if (isRunning(s) || s.kind === "unknown") return same;
      if (s.sequence === null) return { state: { kind: "settled", sequence: null } };
      return run(s.sequence, { kind: "discard", recipe_id: e.recipe_id, held: e.draft, stored: s.kind === "settled" });
    }
    case "done":
      return isRunning(s) ? advance(e.sequence, afterCommit(s), { kind: "settled", sequence: e.sequence }) : same;
    case "refused": {
      if (!isRunning(s)) return same;
      const target = heldTarget(s);
      if (!target) return { state: { kind: "settled", sequence: s.sequence } }; // a save or discard that didn't happen: the stored draft is still there
      const kept: AutosaveState = { kind: e.conflict ? "conflict" : "failed", sequence: s.sequence, target, error: e.error };
      return e.conflict ? { state: kept } : advance(s.sequence, s.next, kept);
    }
    case "uncertain":
      return s.kind === "writing" ? check({ ...s, error: e.error }, s.next) : same;
    case "unchecked": {
      if (s.kind !== "checking") return same;
      const next = s.next ?? keptBy(s.operation);
      return { state: { kind: "unknown", sequence: s.sequence, operation: s.operation, error: s.error, ...(next ? { next } : {}) } };
    }
  }
}

/** The caller of a discard is told its outcome is unknown and keeps the work, so if the draft turns out to be gone, it is written again. */
function keptBy(o: Operation): Next | undefined {
  return o.kind === "discard" && o.held ? { target: { recipe_id: o.recipe_id, draft: o.held }, ready: true } : undefined;
}

/** Work done while a save's outcome was unknown started from that revision, so its draft says so. */
function afterCommit(s: { readonly operation: Operation; readonly next?: Next }): Next | undefined {
  if (!s.next || s.operation.kind !== "commit" || !s.next.target.draft) return s.next;
  const draft = { ...s.next.target.draft, base_revision: s.operation.revision.envelope.revision_id };
  return { ...s.next, target: { ...s.next.target, draft } };
}
