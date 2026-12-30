import { SCHEMA_VERSION, canonicalize, createRevision, requiredSchemaVersion, type Content, type Json, type Revision, type SchemaUse } from "@carboy/recipe-core";
import { applyCommands, createUndoHistory, emptyTemplate, type Diagnostic, type HistoryState, type UndoHistory } from "@carboy/editor-commands";
import { LibraryError, createAutosave, notifyObserver, readDraftBackup, type AutosaveStatus, type DraftContent, type DraftSummary, type RecipeRepository, type SaveResult, type StoredDraft } from "@carboy/recipe-library";

// One open recipe's editing session (Phase 3: unsaved-draft behaviour and
// crash recovery). Headless: a UI binds to it, whichever framework is chosen.
//
// - Every edit goes through Editor Commands (the undo history) and is
//   autosaved as the recipe's draft, never as a revision (UD3).
// - Saving makes a revision from the current content and removes the draft in
//   one transaction. Undo history survives saving, so undo can reach back
//   before a save; the edits it makes are new unsaved changes.
// - Back to what is saved (by undo, say) means nothing to recover, so the draft
//   is removed; undo and redo stay while the session is open (owner, 2026-12-28).
// - A session whose recipe was saved elsewhere since is stale. It never saves
//   over the newer revision and never looks clean. The ways out are openCurrent()
//   and keepAsCopy(); neither drops unsaved work without being told to.
// - One live session per recipe and library. close() ends a session: nothing it
//   started, and no timer, writes afterwards. Opening a recipe closes its
//   earlier session first.
// - Observers are told after the fact and can't change what happened.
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
  /** The name keepAsCopy() gives a copy when none is chosen, in the user's language. Default: "Name (Copy)". */
  readonly copyName?: (name: string) => string;
  /** Observes every change of the session's visible state. An error it throws goes to onObserverError and changes nothing here. */
  readonly onChange?: (session: RecipeSession) => void;
  /** Default: the host's reportError, or console. */
  readonly onObserverError?: (error: unknown) => void;
}

/**
 * - `new`: never saved, and nothing edited yet.
 * - `clean`: the content is the recipe's current revision.
 * - `unsaved`: the content differs from the base revision (or the recipe was never saved).
 * - `stale`: the recipe was saved elsewhere since; `hasUnsavedWork` says whether there is work here to keep.
 */
export type SessionState = "new" | "clean" | "unsaved" | "stale";

/** What the content started from. */
export type SessionBase =
  | { readonly kind: "never-saved" }
  | { readonly kind: "current"; readonly revision: string; readonly schema: string }
  | { readonly kind: "stale"; readonly revision: string; readonly schema: string; readonly head: string };

/** What the session is doing. Edits, undo, redo, and new operations are refused unless it is `open`. */
export type SessionPhase = "open" | "saving" | "discarding" | "copying" | "closing" | "closed";

export type EditOutcome =
  | { readonly status: "applied" }
  | { readonly status: "rejected"; readonly diagnostics: readonly Diagnostic[] }
  /** A save, discard, copy, or close is running; the edit wasn't applied, so it can't be lost by any of them. */
  | { readonly status: "busy" }
  | { readonly status: "closed" };

export type CloseOutcome =
  | { readonly status: "closed" }
  /** Unsaved work couldn't be stored (`saveStatus` says why), so the session is still open. Keep the work as a copy, or close with `abandon`. */
  | { readonly status: "unsaved-work"; readonly saveStatus: AutosaveStatus };

export type OpenCurrentOutcome =
  | { readonly status: "opened" }
  /** There is work here that isn't kept anywhere else. Nothing changed. */
  | { readonly status: "unsaved-work" }
  /** Another writer left a draft of this recipe. Nothing changed; close this session and open the recipe to see it. */
  | { readonly status: "draft-found" };

export interface DiscardOutcome {
  readonly status: "discarded";
}

export interface CopyResult {
  readonly status: "copied";
  readonly recipe_id: string;
  readonly revision_id: string;
}

export interface RecipeSession {
  readonly recipeId: string;
  readonly content: Content;
  readonly base: SessionBase;
  /** The revision the content started from; null if the recipe was never saved. */
  readonly baseRevision: string | null;
  readonly state: SessionState;
  /** Whether the content holds work that no revision has. */
  readonly hasUnsavedWork: boolean;
  readonly phase: SessionPhase;
  /** Whether the latest draft is durable, and if not, why. */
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
  /** Try a failed draft write again, or find out what became of one whose outcome is unknown. */
  retry(): Promise<AutosaveStatus>;
  /** The base revision's schema version; null if the recipe was never saved. */
  readonly baseSchema: string | null;
  /**
   * Save the current content as a revision. `unchanged` when there's nothing
   * to save. A draft write that failed before is tried again first. If the
   * content needs a newer schema than the base revision's, nothing is saved
   * and `upgrade-required` says which version and why; save again with
   * `confirmUpgrade` set to that version to save at it. The confirmation
   * applies to that call only.
   *
   * Rejects with `stale-head` when the recipe was saved elsewhere since, and
   * with `outcome-unknown` when the save may have happened but storage can't be
   * read to tell; saving again finds out first, and never saves twice.
   */
  save(options?: { readonly confirmUpgrade?: string }): Promise<SaveResult | { readonly status: "unchanged" } | UpgradeRequired>;
  /**
   * Drop the unsaved changes and the draft, at once. Back to the recipe's
   * current revision; a never-saved recipe goes back to where its session
   * began. undoDiscard() brings the work back.
   */
  discard(): Promise<DiscardOutcome>;
  /**
   * Bring back the work the last discard() or openCurrent() dropped, with its
   * undo history and the revision it started from, and store it as a draft
   * again (`saveStatus` says how that goes). False, and nothing changed, when
   * `canUndoDiscard` is false or an operation is running.
   */
  undoDiscard(): boolean;
  /** Whether dropped work can be brought back: until the recipe is changed again or the session closes. It is held in memory only. */
  readonly canUndoDiscard: boolean;
  /**
   * Leave a stale session for the recipe's current revision. Unsaved work that
   * hasn't been kept as a copy stops it (`unsaved-work`) unless
   * `discardUnsaved` says to drop it.
   */
  openCurrent(options?: { readonly discardUnsaved?: boolean }): Promise<OpenCurrentOutcome>;
  /**
   * Save the content at once as the first revision of a new recipe, which
   * records where it came from. Everything but the name is kept; without
   * `name` it is the host's `copyName`. This session, its recipe, and its draft
   * don't change: only openCurrent() or discard() removes the draft, and
   * openCurrent() counts the work as kept only once the copy is known to be stored.
   */
  keepAsCopy(options?: { readonly name?: string }): Promise<CopyResult>;
  /**
   * End the session. Pending work is written first; if it can't be, the
   * session stays open and says so. `abandon` ends it at once and gives up
   * whatever isn't stored. A stored draft is kept either way, for recovery.
   */
  close(options?: { readonly abandon?: boolean }): Promise<CloseOutcome>;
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
  /** Unsaved work was found. Nothing is restored until the caller chooses. An offer is answered once. */
  | {
      readonly status: "draft-found";
      readonly draft: DraftOffer;
      /** Continue the draft, with its undo history. */
      resume(): Promise<RecipeSession>;
      /** Continue the draft's content without its undo history. Only when `draft.contentOnly`. */
      recoverContent(): Promise<RecipeSession>;
      /**
       * Delete the draft and open the saved recipe. `discarded` when the recipe
       * was never saved, so there is nothing to open. Without `discardUnsaved`
       * nothing changes, and the offer can still be answered.
       */
      discard(options?: { readonly discardUnsaved?: boolean }): Promise<OpenResult | DiscardOutcome | { readonly status: "unsaved-work" }>;
      /**
       * The draft as the text of a backup file, exactly as stored, readable or
       * not (DRAFT_BACKUP.md). Changes nothing and doesn't use up the offer.
       */
      backup(): Promise<string>;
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
  /** Set when only the undo history is lost: recoverContent() gives the recipe as it was. */
  readonly contentOnly?: true;
  /**
   * Set when the draft, or the revision it edits, was written by a newer
   * version at this schema version. The draft is kept unchanged until the user
   * discards it, so it can be recovered by opening the recipe in a version
   * that reads this schema.
   */
  readonly newerSchema?: string;
}

/** Unsaved work left by an earlier run, for the recovery offer at startup. */
export async function recoverable(library: RecipeRepository): Promise<DraftSummary[]> {
  return library.drafts();
}

// ---- one live session per recipe and library

interface Slot {
  live?: RecipeSession;
  /** Opening, resuming, and discarding an offer run one at a time per recipe. */
  queue: Promise<unknown>;
}
const slots = new WeakMap<RecipeRepository, Map<string, Slot>>();

function slotOf(library: RecipeRepository, recipeId: string): Slot {
  let recipes = slots.get(library);
  if (!recipes) slots.set(library, (recipes = new Map()));
  let slot = recipes.get(recipeId);
  if (!slot) recipes.set(recipeId, (slot = { queue: Promise.resolve() }));
  return slot;
}

/** Runs `fn` when no other opening of this recipe runs, after closing its live session, whose pending work is written first. */
function exclusive<T>(library: RecipeRepository, recipeId: string, fn: () => Promise<T>): Promise<T> {
  const slot = slotOf(library, recipeId);
  const run = async (): Promise<T> => {
    if (slot.live && (await slot.live.close()).status !== "closed") {
      throw new LibraryError("session-busy", "this recipe is already open with unsaved work that can't be stored; resolve it there first", { recipe_id: recipeId });
    }
    return fn();
  };
  const next = slot.queue.then(run, run);
  slot.queue = next.catch(() => undefined);
  return next;
}

/** Start a recipe that has never been saved. Nothing is stored until the first edit. */
export function newRecipe(host: SessionHost, beverage: string, name: string): RecipeSession {
  const start = emptyTemplate(beverage, name);
  return session(host, { recipeId: host.newId(), base: { kind: "never-saved" }, history: createUndoHistory({ start, entries: [], applied: 0 }), began: start, sequence: null });
}

/** Open a saved recipe, or a never-saved one that has only a draft. An earlier session of this recipe on this library is closed first. */
export function openRecipe(host: SessionHost, recipeId: string): Promise<OpenResult> {
  return exclusive(host.library, recipeId, () => openNow(host, recipeId));
}

async function openNow(host: SessionHost, recipeId: string): Promise<OpenResult> {
  const found = await findDraft(host.library, recipeId);
  if (!found) {
    const base = await currentRevision(host.library, recipeId);
    return { status: "opened", session: session(host, { recipeId, base, history: createUndoHistory({ start: base.content, entries: [], applied: 0 }), began: base.content, sequence: null }) };
  }
  return offerDraft(host, recipeId, found);
}

/**
 * Put a draft backup back and open its recipe, which offers the draft. Like
 * openRecipe, it closes the recipe's earlier session first. The file is checked
 * before that. Never replaces unsaved work: `draft-exists`.
 */
export async function restoreBackup(host: SessionHost, text: string): Promise<OpenResult> {
  const { recipe_id } = readDraftBackup(text).draft;
  return exclusive(host.library, recipe_id, async () => {
    await host.library.restoreDraft(text);
    return openNow(host, recipe_id);
  });
}

/** The recipe's current revision, which must be editable. */
async function currentRevision(library: RecipeRepository, recipeId: string): Promise<SavedBase> {
  const opened = await library.open(recipeId);
  if (opened.status !== "editable") throw new LibraryError("unreadable-revision", "the recipe opens read-only, so it can't be edited", { recipe_id: recipeId, status: opened.status });
  const { revision_id, schema_version } = opened.revision.envelope;
  return { kind: "saved", revision: revision_id, schema: schema_version, content: opened.revision.content, head: revision_id };
}

/** A stored draft, sorted by what can be done with it. */
type Found = { readonly summary: Pick<DraftSummary, "name" | "base_revision" | "head" | "applied" | "updated_at" | "sequence"> } & (
  | { readonly kind: "whole"; readonly stored: StoredDraft; readonly history: UndoHistory; readonly base: Base }
  | { readonly kind: "content-only"; readonly content: Content; readonly base: Base; readonly why: string }
  | { readonly kind: "unreadable"; readonly why: string; readonly newerSchema?: string }
);

async function findDraft(library: RecipeRepository, recipeId: string): Promise<Found | undefined> {
  const summaryOf = (d: DraftContent, applied: number) => ({ name: String((d.content as { name?: unknown }).name ?? ""), base_revision: d.base_revision, head: d.head, applied, updated_at: d.updated_at, sequence: d.sequence });
  let stored: StoredDraft | undefined;
  let content: DraftContent | undefined;
  let why = "";
  try {
    stored = await library.openDraft(recipeId);
    if (!stored) return undefined;
    content = stored;
  } catch (e) {
    if (!isError(e, "unreadable-draft")) throw e;
    why = e.message;
    const details = e.details as { reason?: unknown; schema_version?: unknown } | undefined;
    const newer = details?.reason === "newer-schema" && typeof details.schema_version === "string" ? details.schema_version : undefined;
    if (newer === undefined) {
      content = await library.openDraftContent(recipeId).catch((x: unknown) => {
        if (isError(x, "unreadable-draft")) return undefined;
        throw x;
      });
    }
    if (!content) {
      const summary = (await library.drafts()).find((d) => d.recipe_id === recipeId);
      // Gone since: another writer removed it.
      return summary && { kind: "unreadable", summary, why, ...(newer !== undefined ? { newerSchema: newer } : {}) };
    }
  }
  const base = await draftBase(library, recipeId, content);
  if ("why" in base) return { kind: "unreadable", summary: summaryOf(content, stored?.applied ?? 0), ...base };
  if (stored) {
    try {
      const state = { start: stored.history_start, entries: stored.history, applied: stored.applied };
      const history = createUndoHistory({ ...state, entries: replayable(state) }, { expected: stored.content });
      return { kind: "whole", summary: summaryOf(stored, stored.applied), stored, history, base };
    } catch (e) {
      why = e instanceof Error ? e.message : String(e); // whatever stops the replay, the content itself was checked by the library
    }
  }
  return { kind: "content-only", summary: summaryOf(content, 0), content: content.content, base, why };
}

/** The entries without any redo step that no longer applies; those in effect must all apply. */
function replayable(state: HistoryState): HistoryState["entries"] {
  let content = createUndoHistory({ ...state, entries: state.entries.slice(0, state.applied) }).content;
  for (let i = state.applied; i < state.entries.length; i++) {
    const r = applyCommands(content, state.entries[i]!, { channel: "editor" });
    if (r.status === "rejected") return state.entries.slice(0, i);
    content = r.content;
  }
  return state.entries;
}

/** The revision a draft edits, or why this build can't edit from it. */
async function draftBase(library: RecipeRepository, recipeId: string, d: Pick<DraftContent, "base_revision" | "head">): Promise<Base | { readonly why: string; readonly newerSchema?: string }> {
  if (d.base_revision === null) return { kind: "never-saved" };
  try {
    const r = await library.open(recipeId, d.base_revision);
    if (r.status === "rejected") return { why: "the revision the draft edits can't be read" };
    const schema = r.revision.envelope.schema_version;
    // A save on top of it would be a newer version's revision, which this build can't write.
    if (r.status === "read-only" && r.reason === "newer-minor") return { why: `the recipe was saved at schema ${schema}, newer than this version writes; the draft is kept unchanged and can be continued in a version that reads ${schema}, or discarded here`, newerSchema: schema };
    return { kind: "saved", revision: d.base_revision, schema, content: r.revision.content, head: d.head ?? d.base_revision };
  } catch (e) {
    if (isError(e, "unreadable-revision")) return { why: "the revision the draft edits can't be read" };
    throw e;
  }
}

function offerDraft(host: SessionHost, recipeId: string, found: Found): OpenResult {
  const { library } = host;
  const { summary } = found;
  const newerSchema = found.kind === "unreadable" ? found.newerSchema : undefined;
  const draft: DraftOffer = {
    recipe_id: recipeId,
    name: summary.name,
    base_revision: summary.base_revision,
    head: summary.head,
    stale: summary.base_revision !== summary.head,
    updated_at: summary.updated_at,
    applied: summary.applied,
    ...(found.kind !== "whole" ? { unreadable: found.why } : {}),
    ...(found.kind === "content-only" ? { contentOnly: true as const } : {}),
    ...(newerSchema !== undefined ? { newerSchema } : {}),
  };
  let answered = false;
  /** Runs one answer. A failed one can be tried again; a successful one uses the offer up. */
  const answer = <T>(fn: () => Promise<T>): Promise<T> =>
    exclusive(library, recipeId, async () => {
      if (answered) throw new LibraryError("offer-answered", "this offer was already answered; open the recipe again", { recipe_id: recipeId });
      const result = await fn();
      answered = true;
      return result;
    });
  const unchanged = async () => {
    const now = (await library.drafts()).find((d) => d.recipe_id === recipeId);
    if (now?.sequence !== summary.sequence) throw new LibraryError("stale-draft", "the draft changed since it was offered; open the recipe again", { recipe_id: recipeId, sequence: now?.sequence ?? null, expected: summary.sequence });
    return now.head;
  };
  const start = async (base: Base, history: UndoHistory, first: Content) => {
    const head = await unchanged();
    // What a never-saved recipe goes back to: older steps may be folded into the stored start, so it's rebuilt, not read.
    const t = first as unknown as { name: string; beverage: { type: string } };
    const began = base.kind === "saved" ? base.content : emptyTemplate(t.beverage.type, t.name);
    return session(host, { recipeId, base: base.kind === "saved" && head !== null ? { ...base, head } : base, history, began, sequence: summary.sequence });
  };
  const refuse = () => new LibraryError("unreadable-draft", draft.unreadable ?? "the draft can't be resumed", { recipe_id: recipeId, ...(newerSchema !== undefined ? { reason: "newer-schema", schema_version: newerSchema } : {}) });
  return {
    status: "draft-found",
    draft,
    backup: () => library.backupDraft(recipeId, summary.sequence),
    resume: () =>
      answer(async () => {
        if (found.kind !== "whole") throw refuse();
        return start(found.base, found.history, found.stored.history_start);
      }),
    recoverContent: () =>
      answer(async () => {
        if (found.kind !== "content-only") throw found.kind === "whole" ? new LibraryError("invalid-draft", "this draft's undo history is intact; resume it", { recipe_id: recipeId }) : refuse();
        return start(found.base, createUndoHistory({ start: found.content, entries: [], applied: 0 }), found.content);
      }),
    discard: async (options = {}) => {
      if (options.discardUnsaved !== true) return { status: "unsaved-work" };
      return answer(async () => {
        try {
          await library.discardDraft(recipeId, summary.sequence);
        } catch (e) {
          if (!isError(e, "not-found")) throw e; // already gone is what was asked for
        }
        // Nothing was ever saved, here or elsewhere since: there is no recipe left to open.
        if (summary.head === null && !(await library.list({ deleted: "include" })).some((r) => r.recipe_id === recipeId)) return { status: "discarded" as const };
        return openNow(host, recipeId);
      });
    },
  };
}

const isError = (e: unknown, code: LibraryError["code"]): e is LibraryError => e instanceof LibraryError && e.code === code;

// ---- the session

interface SavedBase {
  readonly kind: "saved";
  readonly revision: string;
  readonly schema: string;
  readonly content: Content;
  /** The recipe's current revision as last seen. The session is stale when it isn't `revision`. */
  readonly head: string;
}
type Base = { readonly kind: "never-saved" } | SavedBase;

interface Start {
  readonly recipeId: string;
  readonly base: Base;
  readonly history: UndoHistory;
  /** What a never-saved recipe goes back to when its changes are dropped. */
  readonly began: Content;
  readonly sequence: number | null;
}

/** Compared as saved: a revision's text is NFC, what was typed may not be. */
const same = (a: Content, b: Content) => a === b || canonicalize(a as Json).normalize("NFC") === canonicalize(b as Json).normalize("NFC");

function session(host: SessionHost, init: Start): RecipeSession {
  const { library, now } = host;
  const { recipeId } = init;
  const iso = () => new Date(now()).toISOString();
  let base = init.base;
  let history = init.history;
  let phase: SessionPhase = "open";
  /** The operation that holds `phase`, for close() to wait on. */
  let running: Promise<unknown> = Promise.resolve();
  /** Only matters for a never-saved recipe; a resumed draft counts as edited. */
  let edited = init.sequence !== null;
  /** The last copy made or attempted, so asking again never makes two. */
  let copy: { readonly revision: Revision; readonly of: Content; readonly name: string; readonly done: boolean } | undefined;

  /** Work that was dropped and can still be brought back. */
  let dropped: { readonly base: Base; readonly history: UndoHistory } | undefined;

  const notify = () => notifyObserver(host.onChange && (() => host.onChange!(self)), host.onObserverError);
  const autosave = createAutosave(library, {
    sequence: init.sequence,
    ...(host.debounceMs !== undefined ? { debounceMs: host.debounceMs } : {}),
    ...(host.setTimer ? { setTimer: host.setTimer } : {}),
    ...(host.clearTimer ? { clearTimer: host.clearTimer } : {}),
    ...(host.onObserverError ? { onObserverError: host.onObserverError } : {}),
    onStatus: notify,
    onHead: (head) => {
      if (base.kind === "saved" && head !== null) base = { ...base, head };
    },
    onCommitted: (r, head) => {
      base = { kind: "saved", revision: r.envelope.revision_id, schema: r.envelope.schema_version, content: r.content, head };
      // Found only now, after more work: what must be stored for that work depends on the new base.
      // Without this, an undo back to the old base would count as nothing to store.
      if (autosave.state.kind === "checking" && autosave.state.next) {
        if (atBase()) autosave.cleared(recipeId, "discrete");
        else autosave.changed(draftNow(), "discrete");
      }
    },
  });
  const known = new WeakMap<readonly Json[], string>();
  // A resumed draft's steps are measured now, while the recipe opens, not on the first keystroke.
  if (init.history.state.entries.length > 0) historySchema(init.history.state, known);

  const atBase = () => base.kind === "saved" && same(history.content, base.content);
  const hasUnsavedWork = () => (base.kind === "saved" ? !atBase() : edited);
  /** Whether there is unsaved work that isn't in a copy that is still there: it may have been deleted since. */
  const wouldLose = async (): Promise<boolean> => {
    if (!hasUnsavedWork()) return false;
    if (copy?.done !== true || !same(copy.of, history.content)) return true;
    const { recipe_id, revision_id } = copy.revision.envelope;
    return library.open(recipe_id, revision_id).then(() => false, () => true);
  };
  const isStale = () => base.kind === "saved" && base.head !== base.revision;
  const baseRevision = () => (base.kind === "saved" ? base.revision : null);
  const draftNow = () => {
    const s = history.state;
    return { recipe_id: recipeId, base_revision: baseRevision(), schema_version: historySchema(s, known), content: history.content, history_start: s.start, history: s.entries, applied: s.applied, updated_at: iso() };
  };
  const changed = (kind: "typing" | "discrete") => {
    edited = true;
    dropped = undefined; // bringing it back now would drop this change
    if (atBase()) autosave.cleared(recipeId, kind); // nothing to recover; undo and redo stay in this session
    else autosave.changed(draftNow(), kind);
    notify();
  };

  /** Runs `fn` while the session is in `as`. Refused unless the session is open, so operations never overlap. */
  const during = <T>(as: Exclude<SessionPhase, "open" | "closed">, fn: () => Promise<T>): Promise<T> => {
    if (phase === "closed") return Promise.reject(new LibraryError("session-closed", "this session is closed; open the recipe again", { recipe_id: recipeId }));
    if (phase !== "open") return Promise.reject(new LibraryError("session-busy", `can't start: the session is ${phase}`, { recipe_id: recipeId, phase }));
    phase = as;
    notify();
    const work = (async () => {
      try {
        return await fn();
      } finally {
        if ((phase as SessionPhase) !== "closed") phase = "open";
        notify();
      }
    })();
    running = work.catch(() => undefined);
    return work;
  };
  /** Writes what is pending, and tries once more what failed or whose outcome is unknown. */
  const settle = async () => {
    await autosave.flush();
    if (autosave.status === "failed" || autosave.status === "unknown") await autosave.retry();
  };
  /** An earlier write may be a save that happened, which changes what this session is based on, so that is settled before anything relies on the base. */
  const settleUnknown = async () => {
    await autosave.flush(); // waits for a check already running, whose answer may be "unknown"
    if (autosave.status === "unknown") await autosave.retry();
    if (autosave.status === "unknown") throw new LibraryError("outcome-unknown", "an earlier write may or may not have happened, and storage can't be read to find out", { recipe_id: recipeId, cause: String(autosave.error) });
  };
  const reset = (to: Base) => {
    if (hasUnsavedWork()) dropped = { base, history };
    base = to;
    history = createUndoHistory({ start: to.kind === "saved" ? to.content : init.began, entries: [], applied: 0 });
    edited = false;
  };
  /** Removes this session's draft. False, and nothing removed, when the stored draft is another writer's. */
  const release = async (): Promise<boolean> => {
    if (autosave.status === "conflict") {
      let sequence: unknown;
      try {
        sequence = (await library.openDraft(recipeId))?.sequence;
      } catch (e) {
        if (!isError(e, "unreadable-draft")) throw e;
        sequence = e.details?.["sequence"];
      }
      if (sequence !== undefined && sequence !== autosave.sequence) return false;
    }
    try {
      await autosave.discard(recipeId, hasUnsavedWork() ? draftNow() : null);
      return true;
    } catch (e) {
      if (isError(e, "stale-draft")) return false;
      throw e;
    }
  };
  const markClosed = () => {
    phase = "closed";
    dropped = undefined;
    autosave.close();
    const slot = slotOf(library, recipeId);
    if (slot.live === self) delete slot.live;
    notify();
  };

  const self: RecipeSession = {
    recipeId,
    get content() {
      return history.content;
    },
    get base(): SessionBase {
      if (base.kind === "never-saved") return base;
      const { revision, schema, head } = base;
      return isStale() ? { kind: "stale", revision, schema, head } : { kind: "current", revision, schema };
    },
    get baseRevision() {
      return baseRevision();
    },
    get baseSchema() {
      return base.kind === "saved" ? base.schema : null;
    },
    get state(): SessionState {
      if (isStale()) return "stale";
      if (hasUnsavedWork()) return "unsaved";
      return base.kind === "saved" ? "clean" : "new";
    },
    get hasUnsavedWork() {
      return hasUnsavedWork();
    },
    get phase() {
      return phase;
    },
    get saveStatus() {
      return autosave.status;
    },
    get saveError() {
      return autosave.error;
    },
    get saving() {
      return phase === "saving";
    },
    get discarding() {
      return phase === "discarding";
    },
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    edit(commands, options = {}) {
      if (phase === "closed") return { status: "closed" };
      if (phase !== "open") return { status: "busy" };
      const r = options.field === undefined ? history.edit(commands) : history.edit(commands, { coalesce: options.field, at: now() });
      if (r.status === "rejected") return { status: "rejected", diagnostics: r.diagnostics };
      // The step just made or joined is the last one, and its state is the content now.
      const entries = history.state.entries;
      known.set(entries[entries.length - 1]!, requiredSchemaVersion(history.content).version);
      changed(options.field === undefined ? "discrete" : "typing");
      return { status: "applied" };
    },
    undo() {
      if (phase !== "open" || !history.undo()) return false;
      changed("discrete");
      return true;
    },
    redo() {
      if (phase !== "open" || !history.redo()) return false;
      changed("discrete");
      return true;
    },
    get canUndoDiscard() {
      return dropped !== undefined;
    },
    undoDiscard() {
      if (phase !== "open" || !dropped) return false;
      const was = dropped;
      // The recipe may have been found saved elsewhere since: then the work is stale, as it would have been.
      base = was.base.kind === "saved" && base.kind === "saved" ? { ...was.base, head: base.head } : was.base;
      history = was.history;
      history.seal(); // typing now is a new undo step
      changed("discrete");
      return true;
    },
    flush: () => autosave.flush(),
    retry: () => autosave.retry(),
    save: (options = {}) =>
      during("saving", async () => {
        const before = baseRevision();
        await settleUnknown();
        await settle();
        // An earlier save whose reply was lost turned out to have happened, with this very content.
        if (base.kind === "saved" && base.revision !== before && atBase()) return { status: "saved", head: base.head };
        if (base.kind === "saved" && isStale()) throw new LibraryError("stale-head", "the recipe was saved elsewhere since; open the current version or keep this as a copy", { recipe_id: recipeId, head: base.head, parents: [base.revision] });
        if (!hasUnsavedWork()) return { status: "unchanged" };
        const content = history.content;
        // A recipe never saved has no schema to keep: it is written at this build's.
        const needed = requiredSchemaVersion(content);
        const from = base.kind === "saved" ? base.schema : null;
        const target = from === null ? SCHEMA : higher(from, needed.version);
        // Nothing is saved. The draft (which can hold the newer members) was written above, so it survives a cancel or a crash.
        if (from !== null && target !== from && options.confirmUpgrade !== target) {
          return { status: "upgrade-required", from, to: target, uses: needed.uses.filter((u) => minorOf(u.version) > minorOf(from)) };
        }
        const parent = baseRevision();
        const revision = createRevision({ schema_version: target, recipe_id: recipeId, revision_id: host.newId(), parents: parent === null ? [] : [parent], created_at: iso(), origin: "user_edit" }, content);
        history.seal(); // undo can return to exactly what is saved
        try {
          return await autosave.commit(revision);
        } catch (e) {
          const head = isError(e, "stale-head") ? e.details?.["head"] : undefined;
          if (typeof head === "string" && base.kind === "saved") base = { ...base, head };
          throw e;
        }
      }),
    discard: () =>
      during("discarding", async () => {
        await settleUnknown();
        const to = isStale() ? await currentRevision(library, recipeId) : base;
        if (!(await release())) throw new LibraryError("stale-draft", "another writer has a draft of this recipe, so it wasn't removed; the unsaved work here is kept", { recipe_id: recipeId });
        reset(to);
        return { status: "discarded" };
      }),
    openCurrent: (options = {}) =>
      during("discarding", async () => {
        await settleUnknown();
        if ((await wouldLose()) && options.discardUnsaved !== true) return { status: "unsaved-work" };
        const to = await currentRevision(library, recipeId);
        if (!(await release())) return { status: "draft-found" };
        reset(to);
        return { status: "opened" };
      }),
    keepAsCopy: (options = {}) =>
      during("copying", async () => {
        const of = history.content;
        const original = (of as unknown as { name: string }).name;
        const name = options.name ?? host.copyName?.(original) ?? `${original} (Copy)`;
        if (!copy || copy.name !== name || !same(copy.of, of)) {
          const parent = baseRevision();
          const content = {
            ...of,
            name,
            ...(parent !== null ? { lineage: { copied_from: { recipe_id: recipeId, revision_id: parent } } } : {}),
          };
          // A new recipe, so this build's schema, like any recipe saved for the first time.
          copy = { revision: createRevision({ schema_version: SCHEMA, recipe_id: host.newId(), revision_id: host.newId(), parents: [], created_at: iso(), origin: "user_edit" }, content), of, name, done: false };
        }
        const { recipe_id, revision_id } = copy.revision.envelope;
        try {
          await library.save(copy.revision); // the same revision again is harmless
        } catch (e) {
          if (e instanceof LibraryError) throw e;
          const stored = await library.open(recipe_id, revision_id).then(
            () => true,
            (x: unknown) => (isError(x, "not-found") ? false : undefined),
          );
          if (stored === undefined) throw new LibraryError("outcome-unknown", "the copy may or may not have been saved, and storage can't be read to find out; asking again never makes a second copy", { recipe_id, cause: String(e) });
          if (!stored) throw e;
        }
        copy = { ...copy, done: true };
        return { status: "copied", recipe_id, revision_id };
      }),
    async close(options = {}) {
      if (options.abandon === true && phase !== "closed") markClosed();
      // Another operation (or another close) runs first; then this one looks again.
      while ((phase as SessionPhase) !== "open" && (phase as SessionPhase) !== "closed") await running;
      if (phase === "closed") return { status: "closed" };
      return during("closing", async () => {
        await settle();
        const lost = autosave.status !== "saved" && (await wouldLose());
        if ((phase as SessionPhase) !== "closed" && lost) return { status: "unsaved-work", saveStatus: autosave.status };
        if ((phase as SessionPhase) !== "closed") markClosed();
        return { status: "closed" };
      });
    },
  };
  slotOf(library, recipeId).live = self;
  // A draft that holds exactly what is saved is nothing to recover.
  if (init.sequence !== null && atBase()) autosave.cleared(recipeId, "discrete");
  return self;
}
