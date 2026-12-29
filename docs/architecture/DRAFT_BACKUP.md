# Draft backup file, format 1

- Status: **implemented and tested headless** (D-050). No UI uses it yet
- Date: 2026-12-29
- Decision owner: Charles Toepfer
- Code: [`packages/recipe-library/src/backup.ts`](../../packages/recipe-library/src/backup.ts);
  samples in [`fixtures/draft-backup/`](../../fixtures/draft-backup/)

One recipe's unsaved work, copied out exactly as it is stored. Its main use: this
version can't read a draft that a newer version wrote, and the user wants to edit
the recipe here without losing that work.

**It needs the original recipe.** The file holds the draft and only the id of the
revision the draft started from, not the recipe or that revision (§5). It isn't a
recipe file. A saved revision is exchanged as a native file
([RECIPE_FORMAT.md](RECIPE_FORMAT.md)).

## 1. Format

| | |
|---|---|
| Extension | `.recipedraft` |
| Media type | `application/vnd.recipe-draft+json` (proposed; not registered with IANA) |
| Encoding | UTF-8, no byte order mark |

```json
{
  "format": "recipe-draft-backup",
  "format_version": 1,
  "draft": {
    "recipe_id": "0192f3a0-0000-7000-8000-000000000502",
    "base_revision": "0192f3a0-0000-7000-8000-000000000503",
    "schema_version": "0.99",
    "name": "From the future",
    "content": "{ \"future\": {\"n\":1.50}, … }",
    "history_start": "{ … }",
    "history": "[ … ]",
    "applied": 1,
    "updated_at": "2026-12-29T10:00:00.000Z"
  },
  "checksum": "sha256:…"
}
```

- **`content`, `history_start` and `history` are strings:** the stored text, not
  JSON objects. That is what makes the copy lossless. Spacing, number spelling,
  member order and unknown members all survive, and nothing has to understand them.
- `name` is a label for the file's list entry. Restoring takes the name from
  `content` instead.
- `base_revision` is null for a recipe never saved. The other members mean what
  they mean in a stored draft ([RECIPE_LIBRARY.md, Drafts](RECIPE_LIBRARY.md#drafts)).
- **`checksum`** is SHA-256 over the RFC 8785 canonical bytes of the document
  without `checksum`, the same rule as a revision's `content_hash`.
- All members are required and no others are allowed.
- The file is written as canonical JSON with a final newline, so one stored draft
  always gives the same bytes. A reader accepts any layout.

The checksum catches damage, not forgery: anyone can recompute it. So a file is
treated as untrusted input, and its draft is validated before it is stored.

**Privacy.** The file is not encrypted. It holds the recipe's text and its undo
history, which can include text the user has deleted. Say so when saving one.

## 2. Compatibility

- Every later version reads format 1. The samples in `fixtures/draft-backup/` are
  never changed, and the tests restore them.
- `format_version` is a whole number. Any change to the members or the checksum
  raises it. A reader refuses a higher number (`newer-format`) before looking at
  anything else; it never guesses.
- `format_version` is about the file; `schema_version` is about the recipe inside.
  A recipe schema change doesn't change this format. A backup of a draft at any
  schema version can be written and checked here, but restored only where that
  schema can be read.

## 3. Writing one

`library.backupDraft(recipeId, sequence)`, or `backup()` on a recovery offer,
returns the file's text and changes nothing. It works for every stored draft:
whole, damaged, or from a newer version. `sequence` makes sure it is the draft
the user was asked about (`stale-draft` otherwise). The text is read back and
compared before it is returned; `backup-failed` means it couldn't be copied exactly.

**The host writes the file.** Before offering to discard the draft, it should
confirm the write, read the file back, and pass it to `readDraftBackup`.

## 4. Restoring one

`restoreBackup(host, text)` in Recipe Session checks the file, closes the recipe's
open session as `openRecipe` does, restores the draft, and returns the usual
recovery offer. `library.restoreDraft(text)` is the storage step alone. The draft
is stored exactly as it was.

| Situation | Result |
|---|---|
| Restored | The user is offered the draft, as after a crash |
| The recipe was saved since | Restored, and offered as `stale`: *Keep as a copy* or *Open current* |
| The same draft is already there (a repeated attempt) | `already-restored`; nothing is written |
| The recipe has other unsaved work | `draft-exists`. Save or discard that first; it is **never replaced** |
| The draft is of a never-saved recipe that has been saved since | `recipe-exists` |
| The recipe, or the revision the draft starts from, isn't in this library | `not-found` |
| The recipe is deleted | `recipe-deleted`. Restore the recipe first |
| The draft is from a newer schema | `unreadable-draft`, reason `newer-schema`. Keep the file for a version that reads it |
| Its undo history is damaged, its content is whole | Restored, and offered without undo |
| Its content is damaged or not valid | `invalid-backup`, reason `invalid-draft` |
| The file was changed, damaged, or cut short | `invalid-backup`, reason `damaged` or `not-a-backup` |
| The file isn't a draft backup | `invalid-backup`, reason `not-a-backup` |
| The file is in a newer format | `invalid-backup`, reason `newer-format` |
| Members are missing, unknown, repeated, or of the wrong kind | `invalid-backup`, reason `malformed` |

A refusal stores nothing. Restoring never changes a saved recipe or its revisions,
and never changes the file: tell the user to keep it.

## 5. What a backup depends on

A backup isn't a copy of the recipe, and isn't enough to rebuild one elsewhere.

| The draft was of | Restoring needs, in this library |
|---|---|
| A saved recipe | The recipe (`recipe_id`), not deleted, and the revision the draft started from (`base_revision`). Either one missing is `not-found` |
| A recipe never saved (`base_revision` null) | That the recipe still isn't saved. The backup is complete by itself |

- The base revision is needed because the draft is compared with it, and a save
  records it as the parent. No other revision takes its place, however similar.
- Later revisions don't matter: the draft comes back as stale.
- **Permanently deleting the recipe makes its draft backups unusable here.** On
  another computer, or in a new library, the recipe has to be there first, with
  its original ids. A copy of the recipe has new ids, so it doesn't count.
- When offering a backup, say that it goes with this recipe and doesn't replace a
  backup of the library. A refused file stays good: with the recipe and revision
  back in place, it restores.

## 6. Limits

- A refused backup (`not-found`, `recipe-exists`, `invalid-draft`) can't yet be
  opened as a separate recipe.
- Not built: the save and open dialogs, file associations, and any UI.
