# Session lifecycle and persistence contract, for UI authors

- Status: **implemented and tested headless** (Phase 3, D-048 to D-050). No UI
  uses it yet. Neither is the draft backup in §7
- Date: 2026-12-29
- Decision owner: Charles Toepfer
- Code: [`packages/recipe-session/`](../../packages/recipe-session/),
  [`packages/recipe-library/`](../../packages/recipe-library/)

What an interface must do, and may rely on, when it opens, edits, saves and
leaves a recipe. The storage rules behind it are in
[RECIPE_LIBRARY.md](RECIPE_LIBRARY.md).

## 1. Four separate questions

Read each from its own property. None can be worked out from another.

| Question | Property | Values |
|---|---|---|
| What is the session doing? | `phase` | `open`, `saving`, `discarding`, `copying`, `closing`, `closed` |
| What did the content start from? | `base.kind` | `never-saved`, `current`, `stale` |
| Is there work no revision has? | `hasUnsavedWork` | yes or no |
| Is that work stored as a draft? | `saveStatus` | §3 |

`state` (`new`, `clean`, `unsaved`, `stale`) sums up the second and third for a
label. "Draft stored" is not "saved": only `save()` makes a revision, so don't
show the two with the same word.

## 2. Phases

A session starts `open`. One operation runs at a time.

| From | Call | Phase while it runs | Then |
|---|---|---|---|
| `open` | `save()` | `saving` | `open`, whatever the result |
| `open` | `discard()`, `openCurrent()` | `discarding` | `open`, with the work kept if it wasn't agreed to drop it |
| `open` | `undoDiscard()` | | `open`: takes effect at once, like an edit |
| `open` | `keepAsCopy()` | `copying` | `open` |
| `open` | `close()` | `closing` | `closed`; or `open` if work can't be stored |
| any | `close({ abandon: true })` | | `closed` at once |
| `closed` | anything | | Stays `closed`. Open the recipe again |

- Unless the phase is `open`, `edit()` returns `busy` or `closed` and changes
  nothing, and `undo()`, `redo()` and `undoDiscard()` return false. Disable
  editing or keep the
  keystroke; never assume it was applied.
- Starting a second operation rejects with `session-busy`. `close()` is the
  exception: it waits for the running one.
- After `closed`, no timer, running write or later call writes anything.

## 3. `saveStatus`: what to show

| Status | Tell the user | Offer |
|---|---|---|
| `saved` | Nothing, or "Draft stored" | |
| `pending`, `saving` | Nothing, or a quiet indicator | |
| `failed` | Changes aren't stored yet; they are still here | *Try again* → `retry()`. Editing and `save()` try again too |
| `unknown` | It isn't known whether the last change was stored | *Check again* → `retry()`, which reads before it writes |
| `conflict` | The recipe or its draft was changed elsewhere; the changes are still here | *Keep as a copy*, or *Open current* |
| `closed` | | |

`failed` and `conflict` need different words: trying again helps the first and
can't help the second. `saveError` holds the reason.

## 4. Opening

`openRecipe(host, id)` closes this window's earlier session of that recipe
first, storing its pending work. If that work can't be stored, opening is
refused with `session-busy` and the earlier session stays as it was. **Keep a
reference to a session until `close()` returns `closed`**: it may hold the only
copy of the work.

| Result | Do |
|---|---|
| `opened` | Show `session` |
| `draft-found` | Ask. Never choose for the user. Then call one of the functions below, once |
| rejects `session-busy` | Go back to the open session and resolve it there |
| rejects `unreadable-revision` | The saved recipe can't be edited by this version. Offer to view or export it |

| In the offer | Offer the user |
|---|---|
| no `unreadable` | *Continue* → `resume()`; *Discard* → `discard()` |
| `contentOnly` | *Continue without undo history* → `recoverContent()`; *Discard* |
| `newerSchema` | Say which version is needed, and that the draft is kept as it is. *Leave it* (call nothing) comes first; then *Save a copy of the draft…* → `backup()`; *Discard* is permanent and needs a warning (§7) |
| other `unreadable` | *Leave it*, *Save a copy of the draft…*, or *Discard* |
| `stale` as well | Say the recipe was saved elsewhere since; after continuing, see §5 |

A draft is unsaved work, and discarding it here can't be undone, so `discard()`
on an offer returns `unsaved-work` until
the user has agreed (`discardUnsaved: true`); asking doesn't use up the offer. It
gives `discarded` for a recipe never saved: there is nothing left to open. A failed answer can be tried again; a used one rejects with
`offer-answered`.

## 5. Leaving, saving and stale recipes

**On navigation**, `await session.close()`. `unsaved-work` means the session is
still open: say why (`saveStatus`), and offer *Try again*, *Keep as a copy*, or
*Leave and lose the changes* (`abandon`). `flush()` on blur writes pending
typing but ends nothing. When the window closes there may be no time to wait;
whatever was stored is offered at the next start (`recoverable(library)`).

**`save()`**

| Result | Do |
|---|---|
| `saved`, `already-saved`, `unchanged` | Show it |
| `upgrade-required` | Nothing was saved, and the draft is stored. Explain `from`, `to`, `uses`; on agreement, `save({ confirmUpgrade: to })` |
| rejects `stale-head` | The recipe was saved elsewhere: *Keep as a copy* or *Open current* |
| rejects `outcome-unknown` | It may have been saved. *Check again* → `save()`, which finds out first and never saves twice |
| rejects otherwise | The work is still on screen; `saveStatus` says whether it is stored |

**A stale session** can still be edited but never saves over the newer revision.

- `keepAsCopy({ name })` saves a new recipe at once, with a new identity and
  everything but the name kept. Without `name` it uses the host's
  `copyName(name)`, which should come from the message catalog; the fallback is
  "Name (Copy)". Offer the name for editing first. The session, its recipe and
  its draft don't change. On `outcome-unknown`, ask again **with the same name**:
  that never makes a second copy.
- `openCurrent()` goes to the current revision and removes the draft. It
  refuses (`unsaved-work`) until the work on screen is confirmed stored as a
  copy, or the user agrees to lose it (`discardUnsaved`). Editing after the copy
  makes it refuse again. `draft-found` means another writer's draft is there:
  close, then open the recipe to see it.
- `discard()` drops the work and goes to the current revision, not to the one
  the session started from.

**Discarding is immediate and can be undone** (UI_DESIGN §3.2). Don't ask
first: call `discard()`, then offer *Undo discard* in the status message while
`canUndoDiscard` is true.

- `undoDiscard()` brings back the work, its undo and redo steps, and the
  revision it started from, and stores it as a draft again. Like an edit, it
  returns at once, and `saveStatus` says how storing goes. If the recipe was saved
  elsewhere meanwhile the work comes back stale, never over the newer revision;
  if another writer has left a draft, that one stays and this is a `conflict`.
- The offer ends with the next edit, or when the session closes. The dropped
  work is **held in memory only**, so after leaving the recipe or a crash it is
  gone. Take the message away when `canUndoDiscard` turns false.
- It also brings back what `openCurrent({ discardUnsaved: true })` dropped.
- If `discard()` rejects, the work is still on screen. After `outcome-unknown`
  it is stored again as soon as storage answers; discarding again finishes it.

Two cases still ask first: *Open current* with work that isn't in a copy, and
discarding a found draft (§4), which has no session to undo it in.

## 6. What the host supplies

| | |
|---|---|
| `library` | **One object per window.** The one-session rule is per library object; other windows and processes are caught by the draft and head checks |
| `newId`, `now` | A UUIDv7 and the time |
| `copyName` | The localized name for a copy |
| `onChange` | Told after each change is complete. Read the session's properties; it may call the session. What it throws goes to `onObserverError` and never changes what was stored |
| `backupPath` | For `openSqliteStore`: a **function** giving a new path for each attempt, or an interrupted upgrade can't be run again |

Codes and outcomes are for programs; the words come from the message catalog
(U8). Undo and redo last as long as the session. Undoing back to the saved
recipe removes the draft, so closing then drops redo.

## 7. Drafts from a newer version, and draft backups

A draft written at a schema this version doesn't know is never interpreted,
replaced or changed. The library refuses a draft write over it and a save that
would remove it, and deleting and restoring the recipe leaves it byte for byte as
it was. A readable draft *based on* a newer version's revision can't be resumed
here either. Both are offered again each time, until the recipe is opened in a
version that reads them. Only `discardDraft`, or purging the recipe, removes them.

While such a draft is there, this version can't edit the recipe. So that the way
out isn't only a permanent one, offer a backup (owner, 2026-12-29):

1. *Save a copy of the draft…* → `offer.backup()` gives the text of a
   `.recipedraft` file. Say that it isn't encrypted, includes undo
   history, and can only be restored while this recipe is in the library.
2. Confirm the file was written: read it back through `readDraftBackup`.
3. *Discard permanently…* → ask, then `discard({ discardUnsaved: true })`. **The
   backup is offered, not required.** Without one, say plainly that the unsaved
   work will be gone and can't be recovered.
4. Later, in a version that reads it: `restoreBackup(host, text)` returns
   `draft-found`, or refuses and changes nothing.

`backup()` works on every offer, damaged drafts included, and doesn't use it up.
The file format, its guarantees and every restore outcome are in
[DRAFT_BACKUP.md](DRAFT_BACKUP.md).
