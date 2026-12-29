import { SCHEMA_VERSION, canonicalSha256, canonicalize, type Json } from "@carboy/recipe-core";
import { duplicateMembers } from "@carboy/recipe-format";
import { LibraryError, type DraftBackup, type DraftRow } from "./contract.js";

// The draft backup file (DRAFT_BACKUP.md): one stored draft, exactly as stored.
// Content and history stay the text they are, so a draft this version can't
// read is copied without being interpreted. Nothing here touches storage.

export const DRAFT_BACKUP_FORMAT = "recipe-draft-backup";
/** The newest format this build reads, and the one it writes. */
export const DRAFT_BACKUP_VERSION = 1;
export const DRAFT_BACKUP_EXTENSION = ".carboydraft";
export const DRAFT_BACKUP_MEDIA_TYPE = "application/vnd.carboy.draft+json";

type Row = Omit<DraftRow, "sequence">;
const TEXT = ["recipe_id", "schema_version", "name", "content", "history_start", "history", "updated_at"] as const;
const DRAFT_MEMBERS = [...TEXT, "applied", "base_revision"].sort().join();
const FILE_MEMBERS = "checksum,draft,format,format_version";

/** The backup file's text. The same stored draft always gives the same text. */
export function writeDraftBackup(row: Row): string {
  const { recipe_id, base_revision, schema_version, name, content, history_start, history, applied, updated_at } = row;
  const draft = { recipe_id, base_revision, schema_version, name, content, history_start, history, applied, updated_at };
  try {
    const body = { format: DRAFT_BACKUP_FORMAT, format_version: DRAFT_BACKUP_VERSION, draft };
    const text = `${canonicalize({ ...body, checksum: canonicalSha256(body) })}\n`;
    if (!sameDraft(readDraftBackup(text).draft, draft)) throw new Error("it didn't read back the same");
    return text;
  } catch (e) {
    throw new LibraryError("backup-failed", "this draft can't be written to a backup without changing it", { recipe_id, cause: String(e) });
  }
}

/**
 * Checks a backup file and reads what it is, without interpreting the recipe in
 * it. Rejects with `invalid-backup`; `details.reason` is `not-a-backup`,
 * `newer-format`, `malformed`, or `damaged` (the checksum doesn't match).
 */
export function readDraftBackup(text: string): DraftBackup {
  const bad = (reason: string, message: string, more: { readonly [key: string]: Json } = {}) => new LibraryError("invalid-backup", message, { reason, ...more });
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw bad("not-a-backup", "the file isn't a draft backup, or it was cut short");
  }
  if (!isObject(doc) || doc["format"] !== DRAFT_BACKUP_FORMAT) throw bad("not-a-backup", "the file isn't a draft backup");
  const version = doc["format_version"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw bad("malformed", "the backup has no usable format version");
  // Before anything else: a later format may have other members and another checksum.
  if (version > DRAFT_BACKUP_VERSION) throw bad("newer-format", `the backup is in format ${version}, newer than this version reads (up to ${DRAFT_BACKUP_VERSION}); keep the file and open it in a newer version`, { format_version: version, supported: DRAFT_BACKUP_VERSION });
  if (duplicateMembers(text).length > 0) throw bad("malformed", "a member name appears twice in the backup");
  const { checksum, ...body } = doc;
  let actual: string;
  try {
    actual = canonicalSha256(body as Json);
  } catch {
    throw bad("malformed", "the backup holds text that isn't valid");
  }
  if (checksum !== actual) throw bad("damaged", "the backup was changed or damaged after it was written; its checksum doesn't match");
  const d = doc["draft"];
  // Every member is known, so nothing in a file is dropped without a word.
  if (Object.keys(doc).sort().join() !== FILE_MEMBERS || !isObject(d) || Object.keys(d).sort().join() !== DRAFT_MEMBERS || !TEXT.every((k) => typeof d[k] === "string") || typeof d["applied"] !== "number" || (d["base_revision"] !== null && typeof d["base_revision"] !== "string")) {
    throw bad("malformed", "the backup doesn't have the members of its format");
  }
  const draft = d as unknown as Row;
  const newer = newerSchema(draft.schema_version);
  return { draft, ...(newer !== null ? { newerSchema: newer } : {}) };
}

/** Whether two stored drafts are the same, apart from their sequence. */
export function sameDraft(a: Row, b: Row): boolean {
  return a.base_revision === b.base_revision && a.applied === b.applied && TEXT.every((k) => a[k] === b[k]);
}

/** A schema version newer than this build reads, or null. */
export function newerSchema(version: string): string | null {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > SCHEMA_VERSION.major || (major === SCHEMA_VERSION.major && minor > SCHEMA_VERSION.minor) ? version : null;
}

const isObject = (v: unknown): v is { readonly [key: string]: unknown } => typeof v === "object" && v !== null && !Array.isArray(v);
