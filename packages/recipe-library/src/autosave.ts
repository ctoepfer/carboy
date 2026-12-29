import type { Revision } from "@carboy/recipe-core";
import { isRunning, needsTimer, transition, type AutosaveEvent, type AutosaveState, type Effect, type Operation } from "./autosave-state.js";
import { LibraryError, type Draft, type LibraryErrorCode, type RecipeRepository, type SaveResult, type StoredDraft } from "./contract.js";
import { notifyObserver } from "./observer.js";

// Autosave for one open recipe (owner, 2026-11-24): typing is written about
// 750 ms after it stops; a discrete edit is written at once; flush() writes
// whatever is pending now, for blur and navigation. Writes never overlap and
// always name the draft they replace, so the library's stale-draft check still
// guards every one. A failed write is reported and its draft kept, never
// retried silently: a new edit, retry(), or an explicit save tries again.
//
// A write whose reply is lost may have happened (owner, 2026-12-28): storage is
// read to find out before anything else is written. The states and transitions
// are in autosave-state.ts; this file runs their effects.

/**
 * - `saved`: the latest work is durable (or there was nothing to save).
 * - `pending`: changes are waiting for the debounce.
 * - `saving`: a write, or the check of one, is in progress.
 * - `failed`: the last write certainly failed; the changes are still held here, and retry() can succeed.
 * - `unknown`: the last write may or may not have happened, and storage can't be read; retry() reads it first.
 * - `conflict`: the recipe or its draft was changed elsewhere; the changes are held here, and need a decision, not a retry.
 * - `closed`: closed; nothing more is written.
 */
export type AutosaveStatus = "saved" | "pending" | "saving" | "failed" | "unknown" | "conflict" | "closed";

export const AUTOSAVE_DEBOUNCE_MS = 750;

export interface AutosaveOptions {
  /** The sequence of the recipe's stored draft, or null if it has none. */
  readonly sequence: number | null;
  readonly debounceMs?: number;
  /** Observes every status change. An error it throws goes to onObserverError and never affects what is stored or reported. */
  readonly onStatus?: (status: AutosaveStatus, error?: unknown) => void;
  readonly onObserverError?: (error: unknown) => void;
  /** A revision was committed, perhaps found so after its reply was lost. Called before the status changes, so the owner's state is right when observers are told. */
  readonly onCommitted?: (revision: Revision, head: string) => void;
  /** The recipe's head as seen by the latest draft write. Called before the status changes. */
  readonly onHead?: (head: string | null) => void;
  /** Timers, replaceable in tests. Default: the global setTimeout and clearTimeout. */
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export interface Autosave {
  /** Record the latest draft. `typing` waits for the debounce; `discrete` is written at once. */
  changed(draft: Draft, kind: "typing" | "discrete"): void;
  /** The work is back to what is saved: the recipe should have no draft. */
  cleared(recipeId: string, kind: "typing" | "discrete"): void;
  /** Write anything pending now and wait for it. Resolves to the status afterwards. A failed draft isn't retried here. */
  flush(): Promise<AutosaveStatus>;
  /** Try the failed write again ("Try saving again"), or find out what happened to one whose outcome is unknown. */
  retry(): Promise<AutosaveStatus>;
  /**
   * An explicit save: write the draft (again, if that failed before), then
   * save the revision and remove the draft in one transaction. Throws if the
   * draft can't be written or the save is refused; the work stays either way.
   * `revision` must hold the latest content: if the draft changes after
   * commit() and before the save is made, the save is refused
   * (`changed-during-save`), because removing the draft would lose that edit.
   * `outcome-unknown` means the save may have happened: retry() finds out.
   */
  commit(revision: Revision): Promise<SaveResult>;
  /** Remove the stored draft and forget what is held. `draft` is the unsaved work, kept if this fails. Already gone counts as removed. */
  discard(recipeId: string, draft: Draft | null): Promise<void>;
  /** Stop: the timer is cancelled, and nothing more is written, whatever is called later. Work not yet durable is the caller's. */
  close(): void;
  readonly state: AutosaveState;
  readonly status: AutosaveStatus;
  /** The stored draft's sequence; null when there is none. */
  readonly sequence: number | null;
  readonly error: unknown;
}

const STATUS = { settled: "saved", waiting: "pending", writing: "saving", checking: "saving", failed: "failed", unknown: "unknown", conflict: "conflict", closed: "closed" } as const;

/** Refusals that mean the recipe or its draft changed elsewhere. */
const CONFLICTS: ReadonlySet<LibraryErrorCode> = new Set(["stale-draft", "recipe-exists", "recipe-deleted", "not-found"]);

type Outcome = Extract<AutosaveEvent, { kind: "done" | "refused" | "uncertain" | "unchecked" }>;
/** An outcome, and the head storage showed with it, if it did. */
type Result = { readonly outcome: Outcome; readonly head?: string | null };

const errorOf = (s: AutosaveState): unknown => ("error" in s && s.kind !== "checking" ? s.error : undefined);

/** Whether a stored draft is the one written, whole. Both sides go through JSON, as stored drafts do. */
const FIELDS = ["recipe_id", "base_revision", "schema_version", "content", "history_start", "history", "applied", "updated_at"] as const;
const sameDraft = (stored: StoredDraft, written: Draft): boolean =>
  FIELDS.every((f) => JSON.stringify(stored[f]) === JSON.stringify(JSON.parse(JSON.stringify(written[f]))));

export function createAutosave(library: RecipeRepository, options: AutosaveOptions): Autosave {
  const debounce = options.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
  // Every JavaScript host the app runs on has these; typed here so the package
  // needs neither DOM nor Node type definitions.
  const host = globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
  const setTimer = options.setTimer ?? ((fn, ms) => host.setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => host.clearTimeout(h));

  let state: AutosaveState = { kind: "settled", sequence: options.sequence };
  /** Counts changes, so commit() can tell whether one arrived after it was called. */
  let changes = 0;
  let timer: { readonly handle: unknown } | undefined;
  let waiters: (() => void)[] = [];
  /** How the last commit or discard ended, for the caller waiting on it. */
  let ended: Result | undefined;
  let told: AutosaveStatus = "saved";

  const dispatch = (event: AutosaveEvent): void => {
    const before = state;
    const next = transition(state, event);
    const restart = event.kind === "changed" && event.typing;
    state = next.state;
    if (timer && (restart || !needsTimer(state))) {
      clearTimer(timer.handle);
      timer = undefined;
    }
    if (!timer && needsTimer(state)) {
      timer = {
        handle: setTimer(() => {
          timer = undefined;
          dispatch({ kind: "due" });
        }, debounce),
      };
    }
    if (next.effect) void perform(next.effect).then(dispatch);
    if (!isRunning(state)) {
      const waiting = waiters;
      waiters = [];
      for (const w of waiting) w();
    }
    // Last: whatever an observer does or throws, the change is already made.
    const status = STATUS[state.kind];
    if (status !== told || (status === "failed" && state !== before)) {
      told = status;
      const error = errorOf(state);
      notifyObserver(options.onStatus && (() => options.onStatus!(status, error)), options.onObserverError);
    }
  };

  /** Runs one effect. Never throws: the outcome is an event. */
  const perform = async (effect: Effect): Promise<Outcome> => {
    const { operation: op, sequence } = effect;
    const result = effect.kind === "run" ? await write(op, sequence) : await inspect(op, sequence);
    if (op.kind !== "write") ended = result;
    const head = result.head;
    if (result.outcome.kind === "done" && head !== undefined) {
      if (op.kind !== "commit") notifyObserver(options.onHead && (() => options.onHead!(head)), options.onObserverError);
      else if (head !== null) notifyObserver(options.onCommitted && (() => options.onCommitted!(op.revision, head)), options.onObserverError);
    }
    return result.outcome;
  };

  const write = async (op: Operation, sequence: number | null): Promise<Result> => {
    try {
      if (op.kind === "commit") {
        const result = await library.save(op.revision, sequence === null ? {} : { draft: sequence });
        return { outcome: { kind: "done", sequence: null }, head: result.head };
      }
      if (op.kind === "write" && op.target.draft) {
        const stored = await library.saveDraft(op.target.draft, sequence);
        return { outcome: { kind: "done", sequence: stored.sequence }, head: stored.head };
      }
      if (sequence !== null) await library.discardDraft(op.kind === "write" ? op.target.recipe_id : op.recipe_id, sequence);
      return { outcome: { kind: "done", sequence: null } };
    } catch (e) {
      // The library's own refusals happen inside its transaction, which is rolled back. Anything else may have come after the commit.
      if (!(e instanceof LibraryError)) return { outcome: { kind: "uncertain", error: e } };
      const removing = op.kind === "discard" || (op.kind === "write" && !op.target.draft);
      if (removing && e.code === "not-found") return { outcome: { kind: "done", sequence: null } }; // already gone
      return { outcome: { kind: "refused", error: e, conflict: CONFLICTS.has(e.code) } };
    }
  };

  /** Reads storage to learn whether `op` happened. */
  const inspect = async (op: Operation, sequence: number | null): Promise<Result> => {
    const error = "error" in state ? state.error : undefined;
    const refused: Result = { outcome: { kind: "refused", error, conflict: false } };
    try {
      if (op.kind === "commit") {
        const { recipe_id, revision_id } = op.revision.envelope;
        const head = await headOf(recipe_id);
        if (head === undefined) return refused;
        if (head !== revision_id && !(await hasRevision(recipe_id, revision_id))) return refused;
        return { outcome: { kind: "done", sequence: null }, head };
      }
      const recipeId = op.kind === "write" ? op.target.recipe_id : op.recipe_id;
      const wanted = op.kind === "write" ? op.target.draft : null;
      const found = await library.openDraft(recipeId);
      if (wanted ? found && sameDraft(found, wanted) : !found) {
        return { outcome: { kind: "done", sequence: found?.sequence ?? null }, ...(found ? { head: found.head } : {}) };
      }
      if ((found?.sequence ?? null) === sequence) return refused;
      return { outcome: { kind: "refused", conflict: true, error: new LibraryError("stale-draft", "the draft was changed elsewhere", { recipe_id: recipeId, sequence: found?.sequence ?? null, replaces: sequence }) } };
    } catch (e) {
      if (e instanceof LibraryError && (e.code === "unreadable-draft" || e.code === "recipe-deleted")) return { outcome: { kind: "refused", conflict: true, error: e } };
      return { outcome: { kind: "unchecked", error: e } };
    }
  };
  const headOf = async (recipeId: string): Promise<string | undefined> => {
    try {
      const head = await library.open(recipeId);
      return head.status === "rejected" ? undefined : head.revision.envelope.revision_id;
    } catch (e) {
      if (e instanceof LibraryError && e.code === "not-found") return undefined;
      throw e;
    }
  };
  const hasRevision = async (recipeId: string, revisionId: string): Promise<boolean> => {
    try {
      await library.open(recipeId, revisionId);
      return true;
    } catch (e) {
      if (e instanceof LibraryError && e.code === "not-found") return false;
      throw e;
    }
  };

  /** Waits until nothing runs. The state may have moved on again by the time the caller resumes, so callers check it. */
  const idle = async (): Promise<void> => {
    while (isRunning(state)) await new Promise<void>((resolve) => waiters.push(resolve));
  };
  const closed = () => new LibraryError("session-closed", "this recipe was closed before the write finished", {});
  const unknown = (cause: unknown) => new LibraryError("outcome-unknown", "the write may or may not have happened, and storage can't be read to find out; nothing more is written until it can", { cause: String(cause) });

  /** Runs one commit or discard from a state with nothing running, and reports how it ended. */
  const finish = async (event: AutosaveEvent): Promise<Result | undefined> => {
    ended = undefined;
    dispatch(event);
    await idle();
    const result = ended as Result | undefined;
    ended = undefined;
    const how = result?.outcome;
    if (how?.kind === "refused") throw how.error;
    if (how?.kind === "unchecked") throw unknown(errorOf(state) ?? how.error);
    if (!how && state.kind === "closed") throw closed();
    return result;
  };

  return {
    changed(draft, kind) {
      changes++;
      dispatch({ kind: "changed", target: { recipe_id: draft.recipe_id, draft }, typing: kind === "typing" });
    },
    cleared(recipeId, kind) {
      changes++;
      dispatch({ kind: "changed", target: { recipe_id: recipeId, draft: null }, typing: kind === "typing" });
    },
    async flush() {
      dispatch({ kind: "due" });
      await idle();
      return STATUS[state.kind];
    },
    async retry() {
      dispatch({ kind: "retry" });
      await idle();
      return STATUS[state.kind];
    },
    async commit(revision) {
      const asked = changes;
      dispatch({ kind: "retry" });
      await idle();
      if (state.kind === "closed") throw closed();
      if (state.kind === "unknown") throw unknown(state.error);
      if (state.kind === "failed" || state.kind === "conflict") throw state.error;
      if (state.kind !== "settled" || changes !== asked) throw new LibraryError("changed-during-save", "the recipe changed after Save was chosen; save again", {});
      const result = await finish({ kind: "commit", revision });
      return { status: "saved", head: result?.head ?? revision.envelope.revision_id };
    },
    async discard(recipeId, draft) {
      if (state.kind === "unknown") dispatch({ kind: "due" });
      do await idle();
      while (isRunning(state));
      if (state.kind === "closed") throw closed();
      if (state.kind === "unknown") throw unknown(state.error);
      await finish({ kind: "discard", recipe_id: recipeId, draft });
    },
    close() {
      dispatch({ kind: "close" });
    },
    get state() {
      return state;
    },
    get status() {
      return STATUS[state.kind];
    },
    get sequence() {
      return state.sequence;
    },
    get error() {
      return errorOf(state);
    },
  };
}
