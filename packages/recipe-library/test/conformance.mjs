// The repository contract, written once. Every store must pass this unchanged:
// that is what "the same contract" means here. makeStore() gives a new empty
// store; makeStore.faulty(op) gives one whose transaction fails at that step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalSha256, createRevision, validateContent } from "@carboy/recipe-core";
import { writeNative } from "@carboy/recipe-format";
import { readFileSync } from "node:fs";
import { DRAFT_BACKUP_EXTENSION, DRAFT_BACKUP_FORMAT, DRAFT_BACKUP_MEDIA_TYPE, DRAFT_BACKUP_VERSION, LibraryError, createLibrary, readDraftBackup } from "../dist/index.js";

export const U = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
export const AT = "2026-11-06T00:00:00.000Z";
export const content = (name = "Pale ale", beverage = "beer") => ({
  name, beverage: { type: beverage }, targets: {}, ingredients: [], process: { stages: [], flows: [] }, additions: [], statistics: {}, calculation_settings: {}, notes: [],
});
export const rev = (recipe, id, parents, c = content(), origin = "user_edit") =>
  createRevision({ schema_version: "0.3", recipe_id: recipe, revision_id: id, parents, created_at: AT, origin }, c);

const code = async (promise) => {
  try {
    await promise;
  } catch (e) {
    assert.ok(e instanceof LibraryError, `expected a LibraryError, got ${e}`);
    return e.code;
  }
  return "no error";
};

const sample = (file) => readFileSync(new URL(`../../../fixtures/draft-backup/${file}.recipedraft`, import.meta.url), "utf8");
/** A backup changed by `change` and given a matching checksum, as a tool or an attacker could. */
const forged = (text, change) => {
  const { checksum, ...body } = JSON.parse(text);
  change(body);
  return JSON.stringify({ ...body, checksum: canonicalSha256(body) });
};

export function conformance(name, makeStore) {
  const library = async () => createLibrary(await makeStore());
  const R1 = U(1), R2 = U(2);
  const A = U(10), B = U(11), C = U(12);

  test(`${name}: a new recipe saves and reopens with its identity, bytes, and numbers intact`, async () => {
    const lib = await library();
    const r = rev(R1, A, []);
    assert.deepEqual(await lib.save(r), { status: "saved", head: A });
    const opened = await lib.open(R1);
    assert.equal(opened.status, "editable");
    assert.equal(writeNative(opened.revision), writeNative(r));
    assert.equal(opened.revision.envelope.recipe_id, R1);
  });

  test(`${name}: a child revision moves the head and leaves its parent readable and unchanged`, async () => {
    const lib = await library();
    const first = rev(R1, A, []);
    await lib.save(first);
    await lib.save(rev(R1, B, [A], content("Pale ale, more hops")));
    assert.equal((await lib.open(R1)).revision.content.name, "Pale ale, more hops");
    assert.equal(writeNative((await lib.open(R1, A)).revision), writeNative(first));
    assert.deepEqual((await lib.revisions(R1)).map((v) => [v.revision_id, v.parents]), [[A, []], [B, [A]]]);
  });

  test(`${name}: saving the same revision twice is harmless`, async () => {
    const lib = await library();
    const r = rev(R1, A, []);
    await lib.save(r);
    assert.deepEqual(await lib.save(r), { status: "already-saved", head: A });
    assert.equal((await lib.revisions(R1)).length, 1);
  });

  test(`${name}: revisions are immutable: the same id with other content is refused`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.save(rev(R1, A, [], content("Changed")))), "revision-conflict");
    assert.equal((await lib.open(R1)).revision.content.name, "Pale ale");
  });

  test(`${name}: a revision id belongs to one recipe`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.save(rev(R2, A, []))), "revision-conflict");
    assert.equal(await code(lib.open(R2)), "not-found");
  });

  test(`${name}: explicit failures for a broken history`, async () => {
    const lib = await library();
    assert.equal(await code(lib.save(rev(R1, B, [A]))), "parent-not-found");
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.save(rev(R1, B, []))), "recipe-exists");
    assert.equal(await code(lib.save(rev(R1, B, [C]))), "parent-not-found");
    await lib.save(rev(R2, C, []));
    assert.equal(await code(lib.save(rev(R1, B, [A, C]))), "parent-not-found"); // a parent from another recipe
  });

  test(`${name}: a stale edit is refused, not silently forked or overwritten`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    await lib.save(rev(R1, B, [A]));
    assert.equal(await code(lib.save(rev(R1, C, [A], content("From the old head")))), "stale-head");
    assert.equal((await lib.open(R1)).revision.envelope.revision_id, B);
    assert.equal((await lib.revisions(R1)).length, 2);
  });

  test(`${name}: nothing invalid gets in`, async () => {
    const lib = await library();
    const tampered = rev(R1, A, []);
    assert.equal(await code(lib.save({ ...tampered, content: content("Tampered") })), "invalid-revision");
    const bad = { ...content(), name: "x", surprise: 1 };
    assert.ok(validateContent(bad).length > 0);
    assert.equal(await code(lib.save(rev(R1, A, [], bad))), "invalid-revision");
    assert.deepEqual(await lib.list(), []);
  });

  test(`${name}: an unfinished recipe saves: incomplete isn't invalid`, async () => {
    const lib = await library();
    assert.equal((await lib.save(rev(R1, A, [], content("Just a name")))).status, "saved");
  });

  test(`${name}: list shows each recipe once, deterministically, without loading history`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, [], content("Zwickel")));
    await lib.save(rev(R1, B, [A], content("Zwickel, revised")));
    await lib.save(rev(R2, C, [], content("Amber", "mead")));
    assert.deepEqual((await lib.list()).map((s) => [s.name, s.beverage, s.head, s.revisions]), [
      ["Amber", "mead", C, 1],
      ["Zwickel, revised", "beer", B, 2],
    ]);
  });

  test(`${name}: a missing recipe or revision is an explicit failure`, async () => {
    const lib = await library();
    assert.equal(await code(lib.open(R1)), "not-found");
    assert.equal(await code(lib.revisions(R1)), "not-found");
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.open(R1, B)), "not-found");
  });

  test(`${name}: deletion is recoverable: hidden, refused while deleted, and fully restored`, async () => {
    const lib = await library();
    const r = rev(R1, A, []);
    await lib.save(r);
    await lib.remove(R1, AT);
    assert.deepEqual(await lib.list(), []);
    assert.deepEqual((await lib.list({ deleted: "only" })).map((s) => [s.recipe_id, s.deleted_at]), [[R1, AT]]);
    assert.equal(await code(lib.open(R1)), "recipe-deleted");
    assert.equal(await code(lib.save(rev(R1, B, [A]))), "recipe-deleted");
    await lib.restore(R1);
    assert.equal(writeNative((await lib.open(R1)).revision), writeNative(r));
    assert.equal((await lib.list())[0].deleted_at, undefined);
  });

  test(`${name}: deletion errors are explicit`, async () => {
    const lib = await library();
    assert.equal(await code(lib.remove(R1, AT)), "not-found");
    assert.equal(await code(lib.restore(R1)), "not-found");
    assert.equal(await code(lib.purge(R1)), "not-found");
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.restore(R1)), "not-deleted");
    await lib.remove(R1, AT);
    assert.equal(await code(lib.remove(R1, AT)), "recipe-deleted");
  });

  test(`${name}: permanent deletion is a separate step and needs a recoverable delete first`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.purge(R1)), "not-deleted");
    await lib.remove(R1, AT);
    await lib.purge(R1);
    assert.equal(await code(lib.open(R1)), "not-found");
    assert.deepEqual(await lib.list({ deleted: "include" }), []);
    assert.equal((await lib.save(rev(R1, A, []))).status, "saved"); // the id is free again
  });

  test(`${name}: a failed save leaves nothing behind`, async () => {
    const lib = createLibrary(await makeStore.faulty("putRecipe"));
    await assert.rejects(lib.save(rev(R1, A, [])), /injected/);
    assert.deepEqual(await lib.list(), []);
    assert.equal(await code(lib.open(R1)), "not-found");
  });

  test(`${name}: a failed child save leaves the head and history as they were`, async () => {
    const store = await makeStore.faulty("putRecipe", 1);
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    await assert.rejects(lib.save(rev(R1, B, [A])), /injected/);
    assert.equal((await lib.open(R1)).revision.envelope.revision_id, A);
    assert.deepEqual((await lib.revisions(R1)).map((v) => v.revision_id), [A]);
    assert.equal(await code(lib.open(R1, B)), "not-found");
  });

  test(`${name}: concurrent saves can't both win: one is stale, and history stays linear`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const results = await Promise.allSettled([lib.save(rev(R1, B, [A])), lib.save(rev(R1, C, [A], content("Other")))]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(results.find((r) => r.status === "rejected").reason.code, "stale-head");
    assert.equal((await lib.revisions(R1)).length, 2);
  });

  test(`${name}: a damaged stored document opens read-only or fails; it is never repaired`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    const r = rev(R1, A, []);
    await lib.save(r);
    // Damage goes in through the store's own interface, so any store can be tested.
    const damage = (document) =>
      store.transaction(async (tx) => {
        const recipe = await tx.getRecipe(R1);
        const row = await tx.getRevision(A);
        await tx.deleteRecipe(R1);
        await tx.insertRevision({ ...row, document });
        await tx.putRecipe(recipe);
      });
    await damage(writeNative(r).replace("Pale ale", "Pale lager"));
    const opened = await lib.open(R1);
    assert.deepEqual([opened.status, opened.reason], ["read-only", "hash-mismatch"]);
    await damage("not json");
    assert.equal(await code(lib.open(R1)), "unreadable-revision");
  });

  // Drafts (UD3): unsaved work, kept apart from revisions.
  const step = (name) => [{ op: "set_name", name }];
  const draftOf = (recipe, base, c = content("Pale ale, draft"), history = [step("Pale ale, draft")], applied = history.length) =>
    ({ recipe_id: recipe, base_revision: base, schema_version: "0.3", content: c, history_start: content(), history, applied, updated_at: AT });

  test(`${name}: a draft saves and reopens whole, with its undo history, and is not a revision`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const history = [step("One"), step("Two"), step("Three")];
    const d = draftOf(R1, A, content("Two"), history, 2);
    const { sequence } = await lib.saveDraft(d, null);
    const opened = await lib.openDraft(R1);
    assert.deepEqual(opened, { ...d, sequence, head: A });
    assert.deepEqual((await lib.revisions(R1)).map((v) => v.revision_id), [A]);
    assert.equal((await lib.open(R1)).revision.content.name, "Pale ale");
    assert.equal(await lib.openDraft(R2), undefined);
  });

  test(`${name}: a recipe never saved can have a draft; a saved one's draft starts from its own revision`, async () => {
    const lib = await library();
    const { sequence } = await lib.saveDraft(draftOf(R2, null), null);
    assert.equal((await lib.openDraft(R2)).head, null);
    await lib.save(rev(R1, A, []));
    assert.equal(await code(lib.saveDraft(draftOf(R1, null), null)), "recipe-exists");
    assert.equal(await code(lib.saveDraft(draftOf(R1, B), null)), "not-found");
    await lib.save(rev(R2, C, []), { draft: sequence });
    assert.equal(await code(lib.saveDraft(draftOf(R1, C), null)), "not-found", "a revision of another recipe");
    assert.equal(await code(lib.saveDraft(draftOf(U(3), A), null)), "not-found", "no such recipe");
  });

  test(`${name}: each write names the draft it replaces, so a stale writer can't overwrite newer work`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const first = await lib.saveDraft(draftOf(R1, A), null);
    assert.equal(await code(lib.saveDraft(draftOf(R1, A), null)), "stale-draft");
    const second = await lib.saveDraft(draftOf(R1, A, content("Newer")), first.sequence);
    assert.ok(second.sequence > first.sequence);
    assert.equal(await code(lib.saveDraft(draftOf(R1, A, content("Older")), first.sequence)), "stale-draft");
    assert.equal((await lib.openDraft(R1)).content.name, "Newer");
    const results = await Promise.allSettled([lib.saveDraft(draftOf(R1, A, content("X")), second.sequence), lib.saveDraft(draftOf(R1, A, content("Y")), second.sequence)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(results.find((r) => r.status === "rejected").reason.code, "stale-draft");
  });

  test(`${name}: a discarded draft's sequence is never reused`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const first = await lib.saveDraft(draftOf(R1, A), null);
    assert.equal(await code(lib.discardDraft(R1, first.sequence + 1)), "stale-draft");
    await lib.discardDraft(R1, first.sequence);
    assert.equal(await lib.openDraft(R1), undefined);
    assert.equal(await code(lib.discardDraft(R1, first.sequence)), "not-found");
    const again = await lib.saveDraft(draftOf(R1, A), null);
    assert.ok(again.sequence > first.sequence, "a writer still holding the old sequence is refused");
    assert.equal(await code(lib.discardDraft(R1, first.sequence)), "stale-draft");
  });

  test(`${name}: nothing invalid becomes a draft`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const bad = [
      draftOf(R1, A, { ...content(), name: "" }),
      draftOf(R1, A, { ...content(), unknown_member: 1 }),
      { ...draftOf(R1, A), schema_version: "9.0" },
      { ...draftOf(R1, A), recipe_id: "not-a-uuid" },
      draftOf(R1, A, content(), [step("x")], 2),
      draftOf(R1, A, content(), [step("x")], -1),
      draftOf(R1, A, content(), [step("x")], 0.5),
      draftOf(R1, A, content(), ["not a command list"], 1),
      draftOf(R1, A, content(), [["not a command"]], 1),
      { ...draftOf(R1, A), updated_at: "" },
      { ...draftOf(R1, A), history_start: { ...content(), name: "" } },
    ];
    for (const d of bad) assert.equal(await code(lib.saveDraft(d, null)), "invalid-draft", JSON.stringify(d).slice(0, 120));
    assert.equal(await lib.openDraft(R1), undefined);
    await lib.saveDraft(draftOf(R1, A, content(), [], 0), null); // an empty history is fine
  });

  test(`${name}: saving with the draft removes it in the same transaction; a stale one stops the save`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const { sequence } = await lib.saveDraft(draftOf(R1, A), null);
    assert.equal(await code(lib.save(rev(R1, B, [A]), { draft: sequence + 1 })), "stale-draft");
    assert.equal((await lib.list())[0].head, A, "the stale save changed nothing");
    assert.deepEqual(await lib.save(rev(R1, B, [A]), { draft: sequence }), { status: "saved", head: B });
    assert.equal(await lib.openDraft(R1), undefined);
    assert.deepEqual(await lib.save(rev(R1, B, [A]), { draft: sequence }), { status: "already-saved", head: B }, "a retried save is still harmless");
    const next = await lib.saveDraft(draftOf(R1, B), null);
    await lib.save(rev(R1, C, [B]));
    assert.equal((await lib.openDraft(R1)).sequence, next.sequence, "a save without the draft leaves it alone");
  });

  test(`${name}: a save tried again with a draft written since removes that draft, and only that one`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    await lib.save(rev(R1, B, [A]));
    const { sequence } = await lib.saveDraft(draftOf(R1, A), null);
    assert.equal((await lib.save(rev(R1, B, [A]), { draft: sequence + 1 })).status, "already-saved");
    assert.equal((await lib.openDraft(R1)).sequence, sequence);
    assert.equal((await lib.save(rev(R1, B, [A]), { draft: sequence })).status, "already-saved");
    assert.equal(await lib.openDraft(R1), undefined);
  });

  test(`${name}: a revision opens only through its own recipe`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    await lib.save(rev(R2, B, []));
    assert.equal(await code(lib.open(R1, B)), "not-found");
    assert.equal(await code(lib.open(R1, C)), "not-found");
  });

  test(`${name}: a failed save keeps its draft`, async () => {
    const store = await makeStore.faulty("putRecipe", 1);
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    const { sequence } = await lib.saveDraft(draftOf(R1, A), null);
    await assert.rejects(lib.save(rev(R1, B, [A]), { draft: sequence }));
    assert.equal((await lib.openDraft(R1)).sequence, sequence);
  });

  test(`${name}: a draft whose base is no longer the head says so`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    await lib.saveDraft(draftOf(R1, A), null);
    await lib.save(rev(R1, B, [A]));
    const opened = await lib.openDraft(R1);
    assert.deepEqual([opened.base_revision, opened.head], [A, B]);
  });

  test(`${name}: nothing but an explicit discard changes a draft from a newer version`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    await lib.saveDraft(draftOf(R1, A), null);
    // As a newer version would have written it, with members and bytes this one doesn't know.
    const sequence = await store.transaction(async (tx) => {
      const { sequence: _, ...row } = await tx.getDraft(R1);
      return tx.putDraft({ ...row, schema_version: "0.99", content: `{ "future": 1, ${row.content.slice(1)}`, history: '[[{"op":"future_op"}]]' });
    });
    const row = async () => JSON.stringify(await store.transaction((tx) => tx.getDraft(R1)));
    const before = await row();
    const refused = async (p) => assert.rejects(p, (e) => e.code === "unreadable-draft" && e.details.reason === "newer-schema" && e.details.schema_version === "0.99");
    await refused(lib.openDraft(R1));
    await refused(lib.openDraftContent(R1));
    await refused(lib.saveDraft(draftOf(R1, A), sequence));
    await refused(lib.save(rev(R1, B, [A]), { draft: sequence }));
    assert.equal((await lib.revisions(R1)).length, 1, "and the save that would have removed it didn't happen");
    await lib.save(rev(R1, B, [A])); // a save that leaves the draft alone is fine
    assert.equal((await lib.save(rev(R1, B, [A]), { draft: sequence })).status, "already-saved");
    await lib.remove(R1, AT);
    await lib.restore(R1);
    assert.equal(await row(), before, "byte for byte");
    await lib.discardDraft(R1, sequence);
    assert.equal(await row(), undefined);
  });

  // Draft backups (DRAFT_BACKUP.md).
  const row = (store, id = R1) => store.transaction((tx) => tx.getDraft(id));
  const same = (a, b) => assert.deepEqual({ ...a, sequence: 0 }, { ...b, sequence: 0 });
  const put = (store, change) => store.transaction(async (tx) => { const { sequence: _, ...r } = await tx.getDraft(R1); return tx.putDraft({ ...r, ...change }); });
  const reason = async (p) => { try { await p; } catch (e) { return `${e.code} ${e.details?.reason}`; } return "no error"; };

  test(`${name}: a newer version's draft is backed up unread, and refused by restore until a version that reads it`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    const plain = (await lib.saveDraft(draftOf(R1, A), null)).sequence;
    const readable = await row(store);
    const sequence = await put(store, { schema_version: "0.99", content: '{  "future": 1.50, "麦": "\\ud83c\\udf7a" }', history: "[[{\"op\":\"future_op\"}]]\n" });
    const stored = await row(store);
    assert.equal(await code(lib.backupDraft(R1, plain)), "stale-draft", "never of another draft than the one asked about");
    const text = await lib.backupDraft(R1, sequence);
    assert.deepEqual(await row(store), stored, "a backup changes nothing");
    same(readDraftBackup(text).draft, stored);
    assert.equal(readDraftBackup(text).newerSchema, "0.99");
    await lib.discardDraft(R1, sequence);
    assert.equal(await reason(lib.restoreDraft(text)), "unreadable-draft newer-schema");
    assert.equal(await row(store), undefined);
    // The version that reads it: the same file with a schema this one knows.
    const known = forged(text, (b) => Object.assign(b.draft, { schema_version: "0.3", name: readable.name, content: readable.content, history: readable.history }));
    assert.equal((await lib.restoreDraft(known)).status, "restored");
    same(await row(store), readable);
  });

  test(`${name}: restoring never replaces unsaved work or a saved recipe, and doing it twice is harmless`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    const text = await lib.backupDraft(R1, (await lib.saveDraft(draftOf(R1, A), null)).sequence);
    const first = await lib.restoreDraft(text);
    assert.equal(first.status, "already-restored", "the same draft is still there");
    const edited = await lib.saveDraft(draftOf(R1, A, content("Later work")), first.sequence);
    const later = await row(store);
    assert.equal(await code(lib.restoreDraft(text)), "draft-exists");
    assert.deepEqual(await row(store), later);
    await lib.discardDraft(R1, edited.sequence);
    await lib.save(rev(R1, B, [A], content("Saved since")));
    const back = await lib.restoreDraft(text);
    assert.deepEqual([back.status, back.head], ["restored", B], "stale, like any draft of an older revision");
    assert.deepEqual(await lib.restoreDraft(text), { status: "already-restored", sequence: back.sequence, head: B });
    assert.equal((await lib.open(R1)).revision.content.name, "Saved since");
    assert.equal((await lib.revisions(R1)).length, 2);
    await lib.remove(R1, AT);
    assert.equal(await code(lib.restoreDraft(text)), "recipe-deleted");
    assert.equal(await code(lib.backupDraft(R1, back.sequence)), "recipe-deleted");

    const other = createLibrary(await makeStore());
    assert.equal(await code(other.restoreDraft(text)), "not-found", "no such recipe there");
    await other.save(rev(R1, C, []));
    assert.equal(await code(other.restoreDraft(text)), "not-found", "nor the revision it starts from");
    assert.deepEqual(await other.drafts(), []);

    // The refused file stays good: it restores once its recipe is there again, and not after a purge.
    const third = createLibrary(await makeStore());
    assert.equal(await code(third.restoreDraft(text)), "not-found");
    await third.save(rev(R1, A, []));
    assert.equal((await third.restoreDraft(text)).status, "restored");
    await third.remove(R1, AT);
    await third.purge(R1);
    assert.equal(await code(third.restoreDraft(text)), "not-found");
  });

  test(`${name}: any change to a backup is noticed, and nothing is stored`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    const good = await lib.backupDraft(R1, (await lib.saveDraft(draftOf(R1, null), null)).sequence);
    await lib.discardDraft(R1, (await row(store)).sequence);
    const cases = [
      ["invalid-backup not-a-backup", ["", "hello", good.slice(0, -40), "[]", "null", "{}", writeNative(rev(R1, A, []))]],
      ["invalid-backup newer-format", [forged(good, (b) => { b.format_version = DRAFT_BACKUP_VERSION + 1; b.anything = 1; })]],
      ["invalid-backup damaged", [good.replace("Pale ale, draft", "Pale ale, Draft"), good.replace(/sha256:./, "sha256:g"), good.replace(/"checksum":"[^"]*",/, "")]],
      ["invalid-backup malformed", [
        forged(good, (b) => { b.format_version = "1"; }), forged(good, (b) => { b.format_version = 0; }), forged(good, (b) => { b.extra = 1; }),
        forged(good, (b) => { delete b.draft; }), forged(good, (b) => { b.draft.extra = 1; }), forged(good, (b) => { delete b.draft.history; }),
        forged(good, (b) => { b.draft.content = {}; }), forged(good, (b) => { b.draft.applied = "1"; }), forged(good, (b) => { b.draft.base_revision = 1; }),
        good.replace('"format":', '"format":"recipe-draft-backup","format":'),
      ]],
      ["invalid-backup invalid-draft", [
        forged(good, (b) => { b.draft.content = "{}"; }), forged(good, (b) => { b.draft.content = "not json"; }), forged(good, (b) => { b.draft.recipe_id = "x"; }),
        forged(good, (b) => { b.draft.base_revision = "x"; }), forged(good, (b) => { b.draft.schema_version = "?"; }), forged(good, (b) => { b.draft.updated_at = ""; }),
        forged(good, (b) => { b.draft.content = b.draft.content.replace("{", '{"name":"Twice",'); }),
      ]],
    ];
    for (const [expected, texts] of cases) for (const text of texts) assert.equal(await reason(lib.restoreDraft(text)), expected, text.slice(0, 300));
    assert.deepEqual(await lib.drafts(), []);
    await lib.restoreDraft(forged(good, (b) => { b.draft.name = "Shown, but not what is inside"; }));
    assert.deepEqual((await lib.drafts()).map((d) => d.name), ["Pale ale, draft"], "the list shows the recipe's own name");
    await lib.discardDraft(R1, (await row(store)).sequence);
    assert.equal((await lib.restoreDraft(JSON.stringify(JSON.parse(good), null, 2))).status, "restored", "only the layout changed");
  });

  test(`${name}: a damaged draft is backed up as it is; restored, it gives back what was still readable`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    await lib.saveDraft(draftOf(R1, A, content("Precious")), null);
    let sequence = await put(store, { history: "[[{", applied: 7 });
    const stored = await row(store);
    const text = await lib.backupDraft(R1, sequence);
    await lib.discardDraft(R1, sequence);
    sequence = (await lib.restoreDraft(text)).sequence;
    same(await row(store), stored);
    assert.equal(await code(lib.openDraft(R1)), "unreadable-draft");
    assert.equal((await lib.openDraftContent(R1)).content.name, "Precious");
    sequence = await put(store, { content: "{ cut sho" });
    const cut = await lib.backupDraft(R1, sequence);
    assert.equal(readDraftBackup(cut).draft.content, "{ cut sho");
    await lib.discardDraft(R1, sequence);
    assert.equal(await reason(lib.restoreDraft(cut)), "invalid-backup invalid-draft");
  });

  test(`${name}: whatever text a draft holds, its backup restores the same work, and trying again is harmless`, async () => {
    // Node's SQLite cuts stored text at a NUL, which a recipe's name may hold.
    for (const text of ["a\u0000b", "\u0001", "\ufeffa", "a\u2028b", '"\\', "e\u0301", "\ud83c\udf7a", "__proto__", "x".repeat(20_000)]) {
      const lib = createLibrary(await makeStore());
      const { sequence } = await lib.saveDraft(draftOf(R1, null, content(text), [step(text)]), null);
      const before = await lib.openDraft(R1);
      const file = await lib.backupDraft(R1, sequence);
      assert.equal((await lib.restoreDraft(file)).status, "already-restored", JSON.stringify(text.slice(0, 20)));
      await lib.discardDraft(R1, sequence);
      const back = await lib.restoreDraft(file);
      assert.deepEqual({ ...(await lib.openDraft(R1)), sequence: 0 }, { ...before, sequence: 0 });
      assert.equal((await lib.restoreDraft(file)).sequence, back.sequence);
    }
  });

  test(`${name}: a failed restore leaves nothing behind`, async () => {
    const good = sample("v1-never-saved");
    const lib = createLibrary(await makeStore.faulty("putDraft"));
    await assert.rejects(lib.restoreDraft(good), /injected/);
    assert.deepEqual(await lib.drafts(), []);
  });

  test(`${name}: a backup's permanent names say what it holds, never the codename (NAMING rules 2 and 3)`, async () => {
    const names = [DRAFT_BACKUP_EXTENSION, DRAFT_BACKUP_MEDIA_TYPE, DRAFT_BACKUP_FORMAT];
    assert.deepEqual(names, [".recipedraft", "application/vnd.recipe-draft+json", "recipe-draft-backup"]);
    for (const text of [...names, sample("v1-never-saved")]) assert.doesNotMatch(text, /carboy/i);
  });

  test(`${name}: format 1 files stay readable, and are written byte for byte the same`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    const text = sample("v1-never-saved");
    const { sequence } = await lib.restoreDraft(text);
    const d = await lib.openDraft(U(501));
    assert.deepEqual([d.content.name, d.history.length, d.applied, d.head], ["Bière de garde 麦", 2, 1, null]);
    assert.equal(await lib.backupDraft(U(501), sequence), text);
    assert.equal(await reason(lib.restoreDraft(sample("v1-newer-schema"))), "unreadable-draft newer-schema");
  });

  test(`${name}: drafts lists unsaved work for recovery, without content, deterministically`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const one = await lib.saveDraft(draftOf(R1, A, content("Zwickel"), [step("a"), step("b")], 1), null);
    const two = await lib.saveDraft(draftOf(R2, null, content("Amber")), null);
    assert.deepEqual(await lib.drafts(), [
      { recipe_id: R2, name: "Amber", base_revision: null, head: null, applied: 1, updated_at: AT, sequence: two.sequence },
      { recipe_id: R1, name: "Zwickel", base_revision: A, head: A, applied: 1, updated_at: AT, sequence: one.sequence },
    ]);
  });

  test(`${name}: a deleted recipe keeps its draft hidden; restore brings it back and purge removes it`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const { sequence } = await lib.saveDraft(draftOf(R1, A), null);
    await lib.remove(R1, AT);
    assert.equal(await code(lib.openDraft(R1)), "recipe-deleted");
    assert.equal(await code(lib.saveDraft(draftOf(R1, A), sequence)), "recipe-deleted");
    assert.deepEqual(await lib.drafts(), []);
    await lib.restore(R1);
    assert.equal((await lib.openDraft(R1)).sequence, sequence);
    await lib.remove(R1, AT);
    await lib.purge(R1);
    assert.equal(await lib.openDraft(R1), undefined);
  });

  test(`${name}: a draft write reports the head, so a stale draft is noticed when it's written`, async () => {
    const lib = await library();
    await lib.save(rev(R1, A, []));
    const first = await lib.saveDraft(draftOf(R1, A), null);
    assert.equal(first.head, A);
    await lib.save(rev(R1, B, [A], content("elsewhere")));
    assert.equal((await lib.saveDraft(draftOf(R1, A), first.sequence)).head, B);
    assert.equal((await lib.saveDraft(draftOf(R2, null), null)).head, null, "never saved");
  });

  test(`${name}: when only the undo history is damaged, the content can still be read`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    await lib.saveDraft(draftOf(R1, A, content("precious")), null);
    const damage = (change) => store.transaction(async (tx) => { const { sequence, ...row } = await tx.getDraft(R1); await tx.putDraft({ ...row, ...change }); });
    for (const change of [{ history: "not json" }, { history: "{}" }, { applied: 99 }, { history_start: "{}" }]) {
      await damage({ history: "[]", applied: 0, history_start: JSON.stringify(content()), ...change });
      assert.equal(await code(lib.openDraft(R1)), "unreadable-draft", JSON.stringify(change));
      const found = await lib.openDraftContent(R1);
      assert.deepEqual([found.content.name, found.base_revision, found.head], ["precious", A, A]);
    }
    await damage({ content: "{}" });
    assert.equal(await code(lib.openDraftContent(R1)), "unreadable-draft", "damaged content is never offered");
    await damage({ content: JSON.stringify(content()), schema_version: "0.99" });
    assert.equal(await code(lib.openDraftContent(R1)), "unreadable-draft", "nor a newer version's");
    assert.equal(await lib.openDraftContent(R2), undefined);
  });

  test(`${name}: a damaged stored draft fails to open; it is never repaired or dropped`, async () => {
    const store = await makeStore();
    const lib = createLibrary(store);
    await lib.save(rev(R1, A, []));
    await lib.saveDraft(draftOf(R1, A), null);
    const damage = (change) => store.transaction(async (tx) => {
      const { sequence, ...row } = await tx.getDraft(R1);
      await tx.putDraft({ ...row, ...change });
    });
    await damage({ content: "not json" });
    assert.equal(await code(lib.openDraft(R1)), "unreadable-draft");
    await damage({ content: JSON.stringify({ ...content(), name: "" }) });
    assert.equal(await code(lib.openDraft(R1)), "unreadable-draft");
    assert.equal((await lib.drafts()).length, 1, "still listed, for the person to decide");
  });
}
