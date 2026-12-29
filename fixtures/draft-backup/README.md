# Draft backup samples

Files in the format of [DRAFT_BACKUP.md](../../docs/architecture/DRAFT_BACKUP.md).
Format 1 must stay readable for ever, so **never change or remove a file here**;
add new ones beside it. The recipes are made up for these tests.

| File | Holds |
|---|---|
| `v1-never-saved.carboydraft` | A never-saved recipe's draft at schema 0.3, with undo and redo steps, stored with unusual spacing and non-ASCII text |
| `v1-newer-schema.carboydraft` | A draft at schema 0.99 with members and a command no version defines |

They were written with Python's `rfc8785` and `hashlib`, independently of the
TypeScript code; `tools/canonical-hash/vectors.py check` recomputes them in CI.
