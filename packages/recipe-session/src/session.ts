import { SCHEMA_VERSION, canonicalize, createRevision, requiredSchemaVersion, type Content, type Json, type SchemaUse } from "@carboy/recipe-core";
import { HistoryError, applyCommands, createUndoHistory, emptyTemplate, type Diagnostic, type HistoryState, type UndoHistory } from "@carboy/editor-commands";
import { LibraryError, createAutosave, type Autosave, type AutosaveStatus, type DraftSummary, type RecipeRepository, type SaveResult, type StoredDraft } from "@carboy/recipe-library";

// One open recipe's editing session (Phase 3: unsaved-draft behaviour and
// crash recovery). Headless: a UI binds to it, whichever framework is chosen.
//
// - Every edit goes through Editor Commands (the undo history) and is
//   autosaved as the recipe's draft, never as a revision (UD3).
// - Saving makes a revision from the current content and removes the draft in
//   one transaction. Undo history survives saving, so undo can reach back
//   before a save; the edits it makes are new unsaved changes.
// - Opening a recipe that has a draft never restores it silently (UD3,
//   USABILITY §3): the caller gets the offer and chooses to resume or discard.
// - Nothing here makes ids or reads the clock: the host passes newId and now.
// - Schema versions (owner, 2026-12-02): a save keeps the base revision's
//   schema while the content is still valid under it. Content that needs a
//   newer schema is saved only after the caller confirms that upgrade, and a
//   recipe is never written below its base revision's schema. The draft is
//   written at the lowest schema that covers everything it holds (its content,
//   its history start, and every state its undo and redo steps reach), so
//   crash recovery keeps newer fields without upgrading the saved recipe.

const SCHEMA = `${SCHEMA_VERSION.major}.${SCHEMA_VERSION.minor}`;

const minorOf = (version: string) => Number(version.split(".")[1]);
const higher = (a: string, b: string) => (minorOf(a) >= minorOf(b) ? a : b);

/**
 * The lowest schema covering every state a history can reach: its start, then
 * each step in turn, redo steps included.
 *
 * `known` holds, per step, the schema of the state after it. A step's state
 * never changes while the step is in the history (the history only appends,
 * drops redo steps, replaces its last step with a new one, or folds old steps
 * into its start), so a step is measured once: when it is made, or by one
 * replay when a stored draft is resumed. Replaying on every edit cost about
 * 100 ms per keystroke at 100 steps.
 */
function historySchema(state: HistoryState, known: WeakMap<readonly Json[], string>): string {
  let version = requiredSchemaVersion(state.start).version;
  if (!state.entries.every((e) => known.has(e))) {
    let content = state.start;
    for (const entry of state.entries) {
      const r = applyCommands(content, entry, { channel: "editor" });
      if (r.status === "rejected") return SCHEMA; // can't happen for a replayable history; fall back to the widest stamp
      content = r.content;
      known.set(entry, requiredSchemaVersion(content).version);
    }
  }
  for (const entry of state.entries) version = higher(version, known.get(entry)!);
  return version;
}

export interface SessionHost {
  readonly library: RecipeRepository;
  /** A new UUID (the host's UUIDv7), for revision ids and new recipes. */
  readonly newId: () => string;
  /** The time in milliseconds since the epoch. */
  readonly now: () => number;
  /** Autosave timing and timers; the defaults are the owner's (750 ms). */
  readonly debounceMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  /** Called whenever the session's visible state changes. */
  readonly onChange?: (session: RecipeSession) => void;
}

/**
 * - `new`: never saved, and nothing edited yet.
 * - `clean`: the content is the base revision's.
 * - `unsaved`: the content differs from the base revision (or the recipe was never saved).
 */
export type SessionState = "new" | "clean" | "unsaved";

export type EditOutcome =
  | { readonly status: "applied" }
  | { readonly status: "rejected"; readonly diagnostics: readonly Diagnostic[] }
  /** A save or a discard is running; the edit wasn't applied, so it can't be lost by either. */
  | { readonly status: "busy" };

export interface RecipeSession {
  readonly recipeId: string;
  readonly content: Content;
  /** The revision the content started from; null if the recipe was never saved. */
  readonly baseRevision: string | null;
  readonly state: SessionState;
  /** Whether the latest draft is durable: saved, pending, saving, or failed. */
  readonly saveStatus: AutosaveStatus;
  readonly saveError: unknown;
  readonly saving: boolean;
  /** A discard is running: edits, undo, redo, and save are refused until it ends. */
  readonly discarding: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Apply one user action. `field` marks typing in one field: written after the debounce, and coalesced into one undo step. */
  edit(commands: readonly Json[], options?: { readonly field?: string }): EditOutcome;
  undo(): boolean;
  redo(): boolean;
  /** Write the pending draft now (blur, navigation). */
  flush(): Promise<AutosaveStatus>;
  /** Try a failed draft write again. */
  retry(): Promise<AutosaveStatus>;
  /** The base revision's schema version; null if the recipe was never saved. */
  readonly baseSchema: string | null;
  /**
   * Save the current content as a revision. `unchanged` when there's nothing
   * to save. If the content needs a newer schema than the base revision's,
   * nothing is saved and `upgrade-required` says which version and why; save
   * again with `confirmUpgrade` set to that version to save at it. The
   * confirmation applies to that call only.
   */
  save(options?: { readonly confirmUpgrade?: string }): Promise<SaveResult | { readonly status: "unchanged" } | UpgradeRequired>;
  /** Drop the unsaved changes: back to the base revision (a never-saved recipe goes back to where its session began), draft removed. Undo history is cleared. */
  discard(): Promise<void>;
}

/** The save would move the recipe to a newer schema; nothing was saved, and the draft is kept. */
export interface UpgradeRequired {
  readonly status: "upgrade-required";
  /** The base revision's schema. */
  readonly from: string;
  /** The schema the save would write. */
  readonly to: string;
  /** The members that need it. */
  readonly uses: readonly SchemaUse[];
}

export type OpenResult =
  | { readonly status: "opened"; readonly session: RecipeSession }
  /** Unsaved work was found. Nothing is restored until the caller chooses. */
  | {
      readonly status: "draft-found";
      readonly draft: DraftOffer;
      /** Continue the draft, with its undo history. */
      resume(): Promise<RecipeSession>;
      /** Delete the draft and open the saved recipe. */
      discard(): Promise<OpenResult>;
    };

export interface DraftOffer {
  readonly recipe_id: string;
  readonly name: string;
  readonly base_revision: string | null;
  /** The recipe's head now; differs from base_revision when the recipe was saved elsewhere since. */
  readonly head: string | null;
  readonly stale: boolean;
  readonly updated_at: string;
  /** Undo steps in effect in the draft. */
  readonly applied: number;
  /** Set when the draft can't be resumed (damaged, written by a newer version, or its history no longer replays). It can still be discarded. */
  readonly unreadable?: string;
  /**
   * Set when the draft was written by a newer version at this schema version.
   * The draft is kept unchanged until the user discards it, so it can be
   * recovered by opening the recipe in a version that reads this schema.
   */
  readonly newerSchema?: string;
}

/** Unsaved work left by an earlier run, for the recovery offer at startup. */
export async function recoverable(library: RecipeRepository): Promise<DraftSummary[]> {
  return library.drafts();
}

/** Start a recipe that has never been saved. Nothing is stored until the first edit. */
export function newRecipe(host: SessionHost, beverage: string, name: string): RecipeSession {
  const start = emptyTemplate(beverage, name);
  return session(host, { recipeId: host.newId(), base: null, baseContent: null, baseSchema: null, history: createUndoHistory({ start, entries: [], applied: 0 }), sequence: null });
}

/** Open a saved recipe, or a never-saved one that has only a draft. */
export async function openRecipe(host: SessionHost, recipeId: string): Promise<OpenResult> {
  const { library } = host;
  let stored: StoredDraft | undefined;
  let unreadable: string | undefined;
  let newerSchema: string | undefined;
  try {
    stored = await library.openDraft(recipeId);
  } catch (e) {
    if (!(e instanceof LibraryError) || e.code !== "unreadable-draft") throw e;
    unreadable = e.message;
    const details = e.details as { reason?: unknown; schema_version?: unknown } | undefined;
    if (details?.reason === "newer-schema" && typeof details.schema_version === "string") newerSchema = details.schema_version;
  }
  const summary = (await library.drafts()).find((d) => d.recipe_id === recipeId);
  if (stored || summary) {
    const d = stored ?? summary!;
    let history: UndoHistory | undefined;
    if (stored) {
      try {
        history = createUndoHistory({ start: stored.history_start, entries: stored.history, applied: stored.applied }, { expected: stored.content });
      } catch (e) {
        if (!(e instanceof HistoryError)) throw e;
        unreadable = e.message;
      }
    }
    const offer: DraftOffer = {
      recipe_id: recipeId,
      name: stored ? String((stored.content as { name?: unknown }).name ?? "") : summary!.name,
      base_revision: d.base_revision,
      head: d.head,
      stale: d.base_revision !== d.head,
      updated_at: d.updated_at,
      applied: d.applied,
      ...(unreadable !== undefined ? { unreadable } : {}),
      ...(newerSchema !== undefined ? { newerSchema } : {}),
    };
    return {
      status: "draft-found",
      draft: offer,
      async resume() {
        if (!stored || !history) throw new LibraryError("unreadable-draft", offer.unreadable ?? "the draft can't be resumed", { recipe_id: recipeId, ...(newerSchema !== undefined ? { reason: "newer-schema", schema_version: newerSchema } : {}) });
        const baseRev = stored.base_revision === null ? null : await baseRevision(library, recipeId, stored.base_revision);
        return session(host, { recipeId, base: stored.base_revision, baseContent: baseRev?.content ?? null, baseSchema: baseRev?.schema ?? null, history, sequence: stored.sequence });
      },
      async discard() {
        await library.discardDraft(recipeId, d.sequence);
        return openRecipe(host, recipeId);
      },
    };
  }
  const opened = await library.open(recipeId);
  if (opened.status !== "editable") throw new LibraryError("unreadable-revision", "the recipe opens read-only, so it can't be edited", { recipe_id: recipeId, status: opened.status });
  const base = opened.revision.envelope.revision_id;
  const content = opened.revision.content;
  return { status: "opened", session: session(host, { recipeId, base, baseContent: content, baseSchema: opened.revision.envelope.schema_version, history: createUndoHistory({ start: content, entries: [], applied: 0 }), sequence: null }) };
}

async function baseRevision(library: RecipeRepository, recipeId: string, revisionId: string): Promise<{ content: Content; schema: string }> {
  const r = await library.open(recipeId, revisionId);
  if (r.status === "rejected") throw new LibraryError("unreadable-revision", "the draft's base revision can't be read", { revision_id: revisionId });
  return { content: r.revision.content, schema: r.revision.envelope.schema_version };
}

interface Start {
  readonly recipeId: string;
  readonly base: string | null;
  readonly baseContent: Content | null;
  /** The base revision's schema version; null if the recipe was never saved. */
  readonly baseSchema: string | null;
  readonly history: UndoHistory;
  readonly sequence: number | null;
}

function session(host: SessionHost, init: Start): RecipeSession {
  const { library, now } = host;
  const iso = () => new Date(now()).toISOString();
  let base = init.base;
  let baseContent = init.baseContent;
  let baseSchema = init.baseSchema;
  let history = init.history;
  let saving = false;
  let discarding = false;
  const busy = () => saving || discarding;
  let edited = init.sequence !== null; // a resumed draft counts as edited
  let self: RecipeSession;
  const notify = () => host.onChange?.(self);
  const makeAutosave = (sequence: number | null): Autosave =>
    createAutosave(library, {
      sequence,
      ...(host.debounceMs !== undefined ? { debounceMs: host.debounceMs } : {}),
      ...(host.setTimer ? { setTimer: host.setTimer } : {}),
      ...(host.clearTimer ? { clearTimer: host.clearTimer } : {}),
      onStatus: () => notify(),
    });
  let autosave = makeAutosave(init.sequence);
  const known = new WeakMap<readonly Json[], string>();
  // A resumed draft's steps are measured now, while the recipe opens, not on the first keystroke.
  if (init.history.state.entries.length > 0) historySchema(init.history.state, known);

  const same = (a: Content, b: Content) => canonicalize(a as Json) === canonicalize(b as Json);
  const draftNow = () => {
    const s = history.state;
    return { recipe_id: init.recipeId, base_revision: base, schema_version: historySchema(s, known), content: history.content, history_start: s.start, history: s.entries, applied: s.applied, updated_at: iso() };
  };
  const changed = (kind: "typing" | "discrete") => {
    edited = true;
    autosave.changed(draftNow(), kind);
    notify();
  };

  self = {
    recipeId: init.recipeId,
    get content() {
      return history.content;
    },
    get baseRevision() {
      return base;
    },
    get baseSchema() {
      return baseSchema;
    },
    get state(): SessionState {
      if (baseContent === null) return edited ? "unsaved" : "new";
      return same(history.content, baseContent) ? "clean" : "unsaved";
    },
    get saveStatus() {
      return autosave.status;
    },
    get saveError() {
      return autosave.error;
    },
    get saving() {
      return saving;
    },
    get discarding() {
      return discarding;
    },
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    edit(commands, options = {}) {
      if (busy()) return { status: "busy" };
      const r = options.field === undefined ? history.edit(commands) : history.edit(commands, { coalesce: options.field, at: now() });
      if (r.status === "rejected") return { status: "rejected", diagnostics: r.diagnostics };
      // The step just made or joined is the last one, and its state is the content now.
      const entries = history.state.entries;
      known.set(entries[entries.length - 1]!, requiredSchemaVersion(history.content).version);
      changed(options.field === undefined ? "discrete" : "typing");
      return { status: "applied" };
    },
    undo() {
      if (busy() || !history.undo()) return false;
      changed("discrete");
      return true;
    },
    redo() {
      if (busy() || !history.redo()) return false;
      changed("discrete");
      return true;
    },
    flush: () => autosave.flush(),
    retry: () => autosave.retry(),
    async save(options = {}) {
      if (busy()) throw new LibraryError("stale-draft", saving ? "a save is already running" : "a discard is running", { recipe_id: init.recipeId });
      if (self.state !== "unsaved") return { status: "unchanged" };
      const content = history.content;
      // A recipe never saved has no schema to keep: it is written at this build's.
      const needed = requiredSchemaVersion(content);
      const target = baseSchema === null ? SCHEMA : higher(baseSchema, needed.version);
      if (baseSchema !== null && target !== baseSchema && options.confirmUpgrade !== target) {
        // Nothing is saved. The draft (which can hold the newer members) is made durable, so it survives a cancel or a crash.
        await autosave.flush();
        return { status: "upgrade-required", from: baseSchema, to: target, uses: needed.uses.filter((u) => minorOf(u.version) > minorOf(baseSchema!)) };
      }
      saving = true;
      notify();
      try {
        const revision = createRevision({ schema_version: target, recipe_id: init.recipeId, revision_id: host.newId(), parents: base === null ? [] : [base], created_at: iso(), origin: "user_edit" }, content);
        const result = await autosave.commit(revision);
        base = result.head;
        baseContent = content;
        baseSchema = target;
        return result;
      } finally {
        saving = false;
        notify();
      }
    },
    async discard() {
      if (busy()) throw new LibraryError("stale-draft", saving ? "a save is running" : "a discard is already running", { recipe_id: init.recipeId });
      // Edits are refused until the discard ends: one made while the draft is
      // flushed and deleted would otherwise be reported applied, then dropped.
      discarding = true;
      notify();
      try {
        await autosave.flush(); // nothing may land after the delete
        const sequence = autosave.sequence;
        if (sequence !== null) await library.discardDraft(init.recipeId, sequence);
        history = createUndoHistory({ start: baseContent ?? init.history.state.start, entries: [], applied: 0 });
        autosave = makeAutosave(null);
        edited = false;
      } finally {
        discarding = false;
        notify();
      }
    },
  };
  return self;
}
