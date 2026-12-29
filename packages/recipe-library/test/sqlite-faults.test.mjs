// SQLite failures at awkward moments: the error reported is the one that
// happened, and one failure never blocks the transactions after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIBRARY_MIGRATIONS, createLibrary, openSqliteStore } from "../dist/index.js";
import { available, nodeDriver } from "./node-driver.mjs";
import { U, content, rev } from "./conformance.mjs";

const skip = available ? false : "needs Node 22 or later";
const R = U(1), A = U(10), B = U(11);
const V1 = LIBRARY_MIGRATIONS.slice(0, 1);

/** Runs `fn` with a new database path and a driver maker; closes and deletes everything after. */
const faults = (name, fn) =>
  test(name, { skip }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "carboy-faults-"));
    const drivers = [];
    /** `hook(sql, go)` runs in place of each statement; `go` runs the real one. */
    const driver = (path, hook = (_sql, go) => go()) => {
      const d = nodeDriver(path);
      drivers.push(d);
      return { run: (sql, p) => hook(sql, () => d.run(sql, p)), all: (sql, p) => hook(sql, () => d.all(sql, p)), raw: d };
    };
    try {
      await fn({ path: join(dir, "library.db"), dir, driver });
    } finally {
      for (const d of drivers) d.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
const caught = (p) => p.then(() => undefined, (e) => e);

faults("SQLite rolled back by itself: the first error is reported, not the failed ROLLBACK", async ({ path, driver }) => {
  let hit = false;
  const d = driver(path, async (sql, go) => {
    if (!hit || !sql.startsWith("INSERT INTO recipe")) return go();
    hit = false;
    await d.raw.run("ROLLBACK"); // what SQLite does on some I/O, full-disk, and memory errors
    throw new Error("disk I/O error");
  });
  const lib = createLibrary(await openSqliteStore(d));
  hit = true;
  assert.equal((await caught(lib.save(rev(R, A, [])))).message, "disk I/O error");
  assert.equal((await lib.save(rev(R, A, []))).status, "saved", "and the next transaction works");
});

faults("a ROLLBACK that never ran is run before the next transaction, and nothing of the failed one is kept", async ({ path, driver }) => {
  let stage = 0;
  const d = driver(path, async (sql, go) => {
    if (stage === 1 && sql.startsWith("INSERT INTO recipe")) { stage = 2; throw new Error("connection lost"); }
    if (stage === 2 && sql === "ROLLBACK") { stage = 0; throw new Error("connection lost"); }
    return go();
  });
  const lib = createLibrary(await openSqliteStore(d));
  stage = 1;
  assert.equal((await caught(lib.save(rev(R, A, [])))).message, "connection lost");
  assert.deepEqual(await lib.list(), []);
  assert.equal((await lib.save(rev(R, B, []))).status, "saved");
  assert.deepEqual((await lib.revisions(R)).map((r) => r.revision_id), [B], "the failed save's revision isn't there");
});

faults("a full disk is reported as full, and saving works once there is space", async ({ path, driver }) => {
  const d = driver(path);
  const lib = createLibrary(await openSqliteStore(d));
  await lib.save(rev(R, A, []));
  const [pages] = await d.all("PRAGMA page_count");
  await d.run(`PRAGMA max_page_count = ${pages.page_count}`);
  const big = rev(R, B, [A], { ...content(), notes: [{ id: U(500), text: "x".repeat(200_000) }] });
  assert.match((await caught(lib.save(big))).message, /full/);
  await d.run("PRAGMA max_page_count = 1000000");
  assert.equal((await lib.save(big)).status, "saved");
});

faults("an upgrade interrupted after its backup runs again with another path; the first backup is kept", async ({ path, dir, driver }) => {
  await createLibrary(await openSqliteStore(driver(path), { migrations: V1 })).save(rev(R, A, []));
  const backupPath = (n) => join(dir, `backup-${n}.db`);
  const dying = driver(path, (sql, go) => (sql === "BEGIN IMMEDIATE" ? Promise.reject(new Error("killed")) : go()));
  assert.ok(await caught(openSqliteStore(dying, { backupPath })));
  assert.ok(existsSync(backupPath(0)));
  const store = await openSqliteStore(driver(path), { backupPath });
  assert.equal(await store.schemaVersion(), LIBRARY_MIGRATIONS.at(-1).version);
  assert.ok(existsSync(backupPath(1)));
  const kept = createLibrary(await openSqliteStore(driver(backupPath(0)), { migrations: V1 }));
  assert.equal((await kept.open(R)).status, "editable", "the first backup is whole");
});

faults("two processes creating one library: both open it", async ({ path, driver }) => {
  const other = driver(path);
  let raced = false;
  const d = driver(path, async (sql, go) => {
    if (sql === "BEGIN IMMEDIATE" && !raced) { raced = true; await openSqliteStore(other); }
    return go();
  });
  const store = await openSqliteStore(d);
  assert.equal(await store.schemaVersion(), LIBRARY_MIGRATIONS.at(-1).version);
  assert.equal((await createLibrary(store).save(rev(R, A, []))).status, "saved");
});

faults("two processes upgrading one library: the second finds it done", async ({ path, dir, driver }) => {
  await createLibrary(await openSqliteStore(driver(path), { migrations: V1 })).save(rev(R, A, []));
  const other = driver(path);
  let raced = false;
  const d = driver(path, async (sql, go) => {
    if (sql === "BEGIN IMMEDIATE" && !raced) { raced = true; await openSqliteStore(other, { backupPath: join(dir, "theirs.db") }); }
    return go();
  });
  const store = await openSqliteStore(d, { backupPath: join(dir, "ours.db") });
  assert.equal((await createLibrary(store).open(R)).status, "editable");
});

for (const fixed of [false, true]) {
  faults(`a commit made between the backup and the upgrade ${fixed ? "stops an upgrade with one fixed backup path" : "is in the backup that is kept last"}`, async ({ path, dir, driver }) => {
    const old = createLibrary(await openSqliteStore(driver(path), { migrations: V1 }));
    await old.save(rev(R, A, []));
    let raced = false;
    const d = driver(path, async (sql, go) => {
      if (sql === "BEGIN IMMEDIATE" && !raced) { raced = true; await old.save(rev(R, B, [A])); }
      return go();
    });
    const backupPath = fixed ? join(dir, "backup.db") : (n) => join(dir, `backup-${n}.db`);
    const e = await caught(openSqliteStore(d, { backupPath }));
    if (fixed) {
      assert.equal(e.code, "backup-failed");
      assert.deepEqual((await d.all("PRAGMA user_version")).map((r) => r.user_version), [1], "nothing was upgraded");
      return;
    }
    assert.equal(e, undefined);
    const backup = createLibrary(await openSqliteStore(driver(backupPath(1)), { migrations: V1 }));
    assert.equal((await backup.list())[0].head, B);
  });
}
