import type { Content, Json, Revision } from "@carboy/recipe-core";
import type { ReadResult } from "@carboy/recipe-format";

// The Recipe Library contract (RECIPE_LIBRARY.md). Everyone else reaches saved
// recipes through RecipeRepository; a store only keeps rows, inside a
// transaction, and every rule lives in library.ts, so all stores behave alike.

export type LibraryErrorCode =
  | "invalid-revision"
  /** A name chosen for a recipe holds control characters. */
  | "invalid-name"
  | "unreadable-revision"
  | "not-found"
  | "revision-conflict"
  | "parent-not-found"
  | "recipe-exists"
  | "stale-head"
  | "recipe-deleted"
  | "not-deleted"
  | "library-newer"
  | "backup-required"
  | "backup-failed"
  | "migration-failed"
  | "durability-not-met"
  | "invalid-draft"
  | "unreadable-draft"
  /** Not a draft backup this version can restore; `details.reason` says why. */
  | "invalid-backup"
  /** The recipe has other unsaved work, which restoring a backup never replaces. */
  | "draft-exists"
  /** The draft was replaced or removed by another writer. */
  | "stale-draft"
  /** The recipe changed between choosing Save and saving; save again. */
  | "changed-during-save"
  /** A save, discard, or close is running, so this can't start. */
  | "session-busy"
  | "session-closed"
  /** A recovery offer was already resumed or discarded. */
  | "offer-answered"
  /** A write may or may not have happened, and storage can't be read to find out. */
  | "outcome-unknown";

export class LibraryError extends Error {
  constructor(
    readonly code: LibraryErrorCode,
    message: string,
    readonly details?: { readonly [key: string]: Json | undefined },
  ) {
    super(message);
    this.name = "LibraryError";
  }
}

export interface RecipeSummary {
  readonly recipe_id: string;
  readonly name: string;
  readonly beverage: string;
  readonly head: string;
  readonly revisions: number;
  readonly updated_at: string;
  readonly deleted_at?: string;
}

export interface RevisionSummary {
  readonly revision_id: string;
  readonly parents: readonly string[];
  readonly created_at: string;
  readonly origin: string;
  readonly content_hash: string;
}

export interface SaveResult {
  readonly status: "saved" | "already-saved";
  readonly head: string;
}

/**
 * A recipe's working draft: unsaved edits, kept apart from its revisions (UD3,
 * owner 2026-11-24). It never becomes a revision by itself; only a save does.
 * The library checks its shape and content but doesn't interpret its commands:
 * replaying or undoing them is the editor's job.
 */
export interface Draft {
  readonly recipe_id: string;
  /** The revision the draft started from; null for a recipe never saved. */
  readonly base_revision: string | null;
  /** The content schema version of `content` and of the commands in `history`. */
  readonly schema_version: string;
  /** The working recipe as the editor last showed it. */
  readonly content: Content;
  /** The recipe before the first `history` entry. Older entries may have been pruned, so this isn't always the base revision's content. */
  readonly history_start: Content;
  /** Undo history, oldest first: each entry is one command list (one undo step). */
  readonly history: readonly (readonly Json[])[];
  /** How many history entries are in effect; the entries after them are redo. */
  readonly applied: number;
  /** UTC timestamp of this write. */
  readonly updated_at: string;
}

export interface StoredDraft extends Draft {
  /** Changes on every write and is never reused in this library. Pass it back to replace or discard the draft. */
  readonly sequence: number;
  /** The recipe's head now; null if the recipe was never saved. Differs from `base_revision` when the draft is stale. */
  readonly head: string | null;
}

/** A draft's content without its undo history, for when only the history is damaged. */
export type DraftContent = Pick<StoredDraft, "recipe_id" | "base_revision" | "schema_version" | "content" | "updated_at" | "sequence" | "head">;

export interface DraftSummary {
  readonly recipe_id: string;
  readonly name: string;
  readonly base_revision: string | null;
  readonly head: string | null;
  readonly applied: number;
  readonly updated_at: string;
  readonly sequence: number;
}

export interface RecipeRepository {
  /**
   * Store an immutable revision and move the recipe's head to it. With
   * `draft`, the recipe's draft must be at that sequence and is removed in
   * the same transaction, so a save never leaves its own draft behind. A
   * draft from a newer version isn't removed: `unreadable-draft`.
   */
  save(revision: Revision, options?: { readonly draft?: number }): Promise<SaveResult>;
  /**
   * Write the recipe's draft whole. `replaces` is the sequence of the draft
   * being replaced, or null when there is none; anything else is
   * `stale-draft`, so two writers can't overwrite each other's work. A draft
   * from a newer version is never replaced (`unreadable-draft`). Returns
   * the recipe's head too: when it isn't the draft's base, the draft is stale.
   */
  saveDraft(draft: Draft, replaces: number | null): Promise<{ readonly sequence: number; readonly head: string | null }>;
  /** The recipe's draft, or undefined if it has none. Damage is reported, never repaired. */
  openDraft(recipeId: string): Promise<StoredDraft | undefined>;
  /**
   * The draft's content alone, when its undo history is damaged but its
   * content is whole and valid. Undefined if the recipe has no draft; the same
   * errors as openDraft when the content can't be used either.
   */
  openDraftContent(recipeId: string): Promise<DraftContent | undefined>;
  /** Every draft, for recovery after a crash, without loading content or history. */
  drafts(): Promise<DraftSummary[]>;
  /**
   * The draft at that sequence as the text of a backup file (DRAFT_BACKUP.md),
   * exactly as stored, readable by this version or not. Changes nothing.
   */
  backupDraft(recipeId: string, sequence: number): Promise<string>;
  /**
   * Put a backup's draft back, exactly as it was stored. Never replaces
   * anything: `draft-exists` if the recipe has other unsaved work. The revision
   * it starts from must be in the library. A draft from a newer version isn't
   * restored here (`unreadable-draft`), nor is anything invalid (`invalid-backup`).
   */
  restoreDraft(text: string): Promise<{ readonly status: "restored" | "already-restored"; readonly sequence: number; readonly head: string | null }>;
  /** Removes the draft at that sequence, readable or not. The user's explicit choice only. */
  discardDraft(recipeId: string, sequence: number): Promise<void>;
  /** The head, or a named revision. Damage is reported, never repaired. */
  open(recipeId: string, revisionId?: string): Promise<ReadResult>;
  list(options?: { readonly deleted?: "exclude" | "only" | "include" }): Promise<RecipeSummary[]>;
  /** Oldest saved first. */
  revisions(recipeId: string): Promise<RevisionSummary[]>;
  /** Recoverable: hides the recipe and refuses edits. `at` is a UTC timestamp. */
  remove(recipeId: string, at: string): Promise<void>;
  restore(recipeId: string): Promise<void>;
  /** Permanent, and only after remove. */
  purge(recipeId: string): Promise<void>;
}

export interface RecipeRow {
  readonly recipe_id: string;
  readonly name: string;
  readonly beverage: string;
  readonly head: string;
  readonly updated_at: string;
  readonly deleted_at: string | null;
}

export interface RevisionRow extends RevisionSummary {
  readonly recipe_id: string;
  /** The native document, byte for byte (RECIPE_FORMAT.md). */
  readonly document: string;
}

/** What a store must do. Everything in one `transaction` commits or none of it does, and transactions don't overlap. */
export interface StoreTransaction {
  getRecipe(recipeId: string): Promise<RecipeRow | undefined>;
  putRecipe(row: RecipeRow): Promise<void>;
  listRecipes(): Promise<(RecipeRow & { readonly revisions: number })[]>;
  getRevision(revisionId: string): Promise<RevisionRow | undefined>;
  insertRevision(row: RevisionRow): Promise<void>;
  /** Oldest saved first. */
  listRevisions(recipeId: string): Promise<RevisionRow[]>;
  /** Removes the recipe, all its revisions, and its draft. */
  deleteRecipe(recipeId: string): Promise<void>;
  getDraft(recipeId: string): Promise<DraftRow | undefined>;
  /** Replaces the recipe's draft and returns its new sequence: larger than any this store has given. */
  putDraft(row: Omit<DraftRow, "sequence">): Promise<number>;
  deleteDraft(recipeId: string): Promise<void>;
  listDrafts(): Promise<DraftRow[]>;
}

/** A draft as stored: content and history as JSON text, read back without repair. */
export interface DraftRow {
  readonly sequence: number;
  readonly recipe_id: string;
  readonly base_revision: string | null;
  readonly schema_version: string;
  readonly name: string;
  readonly content: string;
  readonly history_start: string;
  readonly history: string;
  readonly applied: number;
  readonly updated_at: string;
}

/** A draft backup file, checked but not interpreted. */
export interface DraftBackup {
  readonly draft: Omit<DraftRow, "sequence">;
  /** The draft's schema version, when it is newer than this version reads: it can't be restored here. */
  readonly newerSchema?: string;
}

export interface LibraryStore {
  transaction<T>(fn: (tx: StoreTransaction) => Promise<T>): Promise<T>;
}
