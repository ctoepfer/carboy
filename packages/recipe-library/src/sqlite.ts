import { LibraryError, type DraftRow, type LibraryStore, type RecipeRow, type RevisionRow, type StoreTransaction } from "./contract.js";

// SQLite store (ADR 0006, still Proposed): revisions as whole documents with a
// few index columns, ordinary tables around them. It takes a driver, so this
// package needs no Node, Tauri, or Rust; a host supplies one connection.
//
// A driver must be ONE connection: `PRAGMA`s and transactions are per
// connection, so a pooled driver would silently lose both.

export interface SqlDriver {
  run(sql: string, params?: readonly (string | number | null)[]): Promise<unknown>;
  all(sql: string, params?: readonly (string | number | null)[]): Promise<{ readonly [column: string]: unknown }[]>;
}

export interface LibraryMigration {
  /** The database version this step produces. Consecutive from 1. */
  readonly version: number;
  /** Runs inside the single migration transaction; a thrown error rolls everything back. */
  readonly up: (run: (sql: string) => Promise<unknown>) => Promise<void>;
}

/** The database's own version (`user_version`), separate from document schema versions. */
export const LIBRARY_MIGRATIONS: readonly LibraryMigration[] = [
  {
    version: 1,
    up: async (run) => {
      await run("CREATE TABLE recipe (recipe_id TEXT PRIMARY KEY, name TEXT NOT NULL, beverage TEXT NOT NULL, head TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT)");
      await run("CREATE TABLE revision (seq INTEGER PRIMARY KEY AUTOINCREMENT, revision_id TEXT NOT NULL UNIQUE, recipe_id TEXT NOT NULL, parents TEXT NOT NULL, created_at TEXT NOT NULL, origin TEXT NOT NULL, content_hash TEXT NOT NULL, document TEXT NOT NULL)");
      await run("CREATE INDEX revision_by_recipe ON revision (recipe_id, seq)");
    },
  },
  {
    // Drafts (UD3): one per recipe, replaced whole on each write. A write is a
    // delete and an insert, so `seq` changes every time, and AUTOINCREMENT
    // never reuses one, even after a draft is discarded.
    version: 2,
    up: async (run) => {
      await run("CREATE TABLE draft (seq INTEGER PRIMARY KEY AUTOINCREMENT, recipe_id TEXT NOT NULL UNIQUE, base_revision TEXT, schema_version TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, history_start TEXT NOT NULL, history TEXT NOT NULL, applied INTEGER NOT NULL, updated_at TEXT NOT NULL)");
    },
  },
];

export interface SqliteOptions {
  /**
   * Where to back up before migrating data. Must not exist yet: a backup is
   * never overwritten. An upgrade can be interrupted after its backup, so a
   * host should pass a function, which is asked for another path (attempt 0,
   * 1, 2, …) when one can't be used. A fixed path is tried once.
   */
  readonly backupPath?: string | ((attempt: number) => string);
  /** macOS and iOS: fsync alone doesn't reach stable storage (ADR 0006). */
  readonly apple?: boolean;
  /** How long to wait for a lock before failing. A stuck database must not hang the app. */
  readonly busyTimeoutMs?: number;
  readonly migrations?: readonly LibraryMigration[];
}

export interface SqliteStore extends LibraryStore {
  schemaVersion(): Promise<number>;
  integrityCheck(): Promise<string>;
}

const first = (rows: { readonly [column: string]: unknown }[]): unknown => (rows[0] ? Object.values(rows[0])[0] : undefined);

export async function openSqliteStore(driver: SqlDriver, options: SqliteOptions = {}): Promise<SqliteStore> {
  const migrations = options.migrations ?? LIBRARY_MIGRATIONS;
  await driver.run(`PRAGMA busy_timeout = ${Math.trunc(options.busyTimeoutMs ?? 5000)}`);
  await applyDurability(driver, options.apple === true);
  await migrate(driver, migrations, options.backupPath);

  let queue: Promise<unknown> = Promise.resolve();
  /** A ROLLBACK failed, so the connection may still be inside that transaction. */
  let unsettled = false;
  return {
    transaction<T>(fn: (tx: StoreTransaction) => Promise<T>): Promise<T> {
      const run = async (): Promise<T> => {
        if (unsettled) await rollback(driver);
        await driver.run("BEGIN IMMEDIATE");
        unsettled = false;
        try {
          const result = await fn(transaction(driver));
          await driver.run("COMMIT");
          return result;
        } catch (e) {
          unsettled = !(await rollback(driver));
          throw e;
        }
      };
      const next = queue.then(run, run);
      queue = next.catch(() => undefined);
      return next;
    },
    schemaVersion: async () => Number(first(await driver.all("PRAGMA user_version"))),
    integrityCheck: async () => String(first(await driver.all("PRAGMA integrity_check"))),
  };
}

/**
 * Rolls back, reporting success instead of throwing, so the error that caused
 * the rollback is the one the caller sees. SQLite rolls back by itself after
 * some errors, and a COMMIT whose reply was lost has ended the transaction; in
 * both, ROLLBACK fails because there's nothing left to roll back.
 */
async function rollback(driver: SqlDriver): Promise<boolean> {
  try {
    await driver.run("ROLLBACK");
    return true;
  } catch {
    return false;
  }
}

/** Sets the durability default, then reads it back: what counts is what the connection actually uses. */
async function applyDurability(driver: SqlDriver, apple: boolean): Promise<void> {
  const mode = String(first(await driver.all("PRAGMA journal_mode = WAL"))).toLowerCase();
  await driver.run("PRAGMA synchronous = FULL");
  if (apple) {
    await driver.run("PRAGMA fullfsync = ON");
    await driver.run("PRAGMA checkpoint_fullfsync = ON");
  }
  const synchronous = Number(first(await driver.all("PRAGMA synchronous")));
  if (mode !== "wal" || synchronous !== 2) throw new LibraryError("durability-not-met", "this storage can't give WAL with synchronous FULL", { journal_mode: mode, synchronous });
}

const BACKUP_ATTEMPTS = 5;

async function migrate(driver: SqlDriver, migrations: readonly LibraryMigration[], backupPath: SqliteOptions["backupPath"]): Promise<void> {
  const latest = migrations.at(-1)?.version ?? 0;
  const pragma = async (name: string) => Number(first(await driver.all(`PRAGMA ${name}`)));
  const pendingSteps = async () => {
    const current = await pragma("user_version");
    if (current > latest) throw new LibraryError("library-newer", "this library was written by a newer version", { version: current, supported: latest });
    return { current, steps: migrations.filter((m) => m.version > current) };
  };
  for (let attempt = 0; ; attempt++) {
    const before = await pendingSteps();
    if (before.steps.length === 0) return;
    // Changes when another connection commits, so a commit the backup lacks is noticed.
    const seen = await pragma("data_version");
    if (before.current > 0) {
      if (backupPath === undefined) throw new LibraryError("backup-required", "a library with data isn't migrated without a backup", { version: before.current });
      try {
        await driver.run("VACUUM INTO ?", [typeof backupPath === "string" ? backupPath : backupPath(attempt)]);
      } catch (e) {
        if (typeof backupPath !== "string" && attempt + 1 < BACKUP_ATTEMPTS) continue;
        throw new LibraryError("backup-failed", "the backup couldn't be made, so nothing was migrated", { cause: String(e) });
      }
    }
    // One transaction for every pending step, so a library is never between versions.
    await driver.run("BEGIN IMMEDIATE");
    let step = before.steps[0]!.version;
    try {
      // With the write lock held: another process may have upgraded or written since.
      const now = await pendingSteps();
      const changed = now.current !== before.current || (before.current > 0 && (await pragma("data_version")) !== seen);
      if (changed && now.steps.length > 0 && now.current > 0) {
        if (typeof backupPath === "string" || attempt + 1 >= BACKUP_ATTEMPTS) throw new LibraryError("backup-failed", "the library changed while it was backed up, so nothing was migrated", {});
        await driver.run("ROLLBACK");
        continue;
      }
      for (const m of now.steps) {
        step = m.version;
        await m.up((sql) => driver.run(sql));
        await driver.run(`PRAGMA user_version = ${Math.trunc(m.version)}`);
      }
      await driver.run("COMMIT");
      return;
    } catch (e) {
      await rollback(driver);
      if (e instanceof LibraryError) throw e;
      throw new LibraryError("migration-failed", "the migration failed and was rolled back", { version: step, cause: String(e) });
    }
  }
}

type Row = { readonly [column: string]: unknown };

const recipeRow = (r: Row): RecipeRow => ({
  recipe_id: String(r["recipe_id"]),
  name: String(r["name"]),
  beverage: String(r["beverage"]),
  head: String(r["head"]),
  updated_at: String(r["updated_at"]),
  deleted_at: r["deleted_at"] === null ? null : String(r["deleted_at"]),
});

const revisionRow = (r: Row): RevisionRow => ({
  revision_id: String(r["revision_id"]),
  recipe_id: String(r["recipe_id"]),
  parents: JSON.parse(String(r["parents"])) as string[],
  created_at: String(r["created_at"]),
  origin: String(r["origin"]),
  content_hash: String(r["content_hash"]),
  document: String(r["document"]),
});

const draftRow = (r: Row): DraftRow => ({
  sequence: Number(r["seq"]),
  recipe_id: String(r["recipe_id"]),
  base_revision: r["base_revision"] === null ? null : String(r["base_revision"]),
  schema_version: String(r["schema_version"]),
  name: String(r["name"]),
  content: String(r["content"]),
  history_start: String(r["history_start"]),
  history: String(r["history"]),
  applied: Number(r["applied"]),
  updated_at: String(r["updated_at"]),
});

function transaction(d: SqlDriver): StoreTransaction {
  return {
    async getRecipe(id) {
      const [row] = await d.all("SELECT * FROM recipe WHERE recipe_id = ?", [id]);
      return row ? recipeRow(row) : undefined;
    },
    async putRecipe(r) {
      await d.run(
        "INSERT INTO recipe (recipe_id, name, beverage, head, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (recipe_id) DO UPDATE SET name = excluded.name, beverage = excluded.beverage, head = excluded.head, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at",
        [r.recipe_id, r.name, r.beverage, r.head, r.updated_at, r.deleted_at],
      );
    },
    async listRecipes() {
      const rows = await d.all("SELECT recipe.*, (SELECT COUNT(*) FROM revision WHERE revision.recipe_id = recipe.recipe_id) AS revisions FROM recipe");
      return rows.map((r) => ({ ...recipeRow(r), revisions: Number(r["revisions"]) }));
    },
    async getRevision(id) {
      const [row] = await d.all("SELECT * FROM revision WHERE revision_id = ?", [id]);
      return row ? revisionRow(row) : undefined;
    },
    async insertRevision(r) {
      await d.run("INSERT INTO revision (revision_id, recipe_id, parents, created_at, origin, content_hash, document) VALUES (?, ?, ?, ?, ?, ?, ?)", [r.revision_id, r.recipe_id, JSON.stringify(r.parents), r.created_at, r.origin, r.content_hash, r.document]);
    },
    async listRevisions(id) {
      return (await d.all("SELECT * FROM revision WHERE recipe_id = ? ORDER BY seq", [id])).map(revisionRow);
    },
    async deleteRecipe(id) {
      await d.run("DELETE FROM revision WHERE recipe_id = ?", [id]);
      await d.run("DELETE FROM draft WHERE recipe_id = ?", [id]);
      await d.run("DELETE FROM recipe WHERE recipe_id = ?", [id]);
    },
    async getDraft(id) {
      const [row] = await d.all("SELECT * FROM draft WHERE recipe_id = ?", [id]);
      return row ? draftRow(row) : undefined;
    },
    async putDraft(r) {
      await d.run("DELETE FROM draft WHERE recipe_id = ?", [r.recipe_id]);
      const [row] = await d.all(
        "INSERT INTO draft (recipe_id, base_revision, schema_version, name, content, history_start, history, applied, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq",
        [r.recipe_id, r.base_revision, r.schema_version, r.name, r.content, r.history_start, r.history, r.applied, r.updated_at],
      );
      return Number(row?.["seq"]);
    },
    async deleteDraft(id) {
      await d.run("DELETE FROM draft WHERE recipe_id = ?", [id]);
    },
    async listDrafts() {
      return (await d.all("SELECT * FROM draft ORDER BY seq")).map(draftRow);
    },
  };
}
