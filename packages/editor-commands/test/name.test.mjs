// A new recipe name holds no control characters (tab, line break, NUL, ...).
// Names stored before the rule stay readable and their recipes editable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateContent } from "@carboy/recipe-core";
import { applyCommands, createUndoHistory, emptyTemplate } from "../dist/index.js";

const ID = "0192f3a0-0000-7000-8000-000000000001";
const OLD = "Old\u0000 ale";
const rename = (name) => [{ op: "set_name", name }];
const note = [{ op: "add_note", id: ID, text: "line one\nline\ttwo" }];
const apply = (content, commands, channel = "editor") => applyCommands(content, commands, { channel });

test("every control character is refused in a new name, and nothing else is", () => {
  for (let c = 0; c <= 0x2ff; c++) {
    const refused = c <= 0x1f || (c >= 0x7f && c <= 0x9f);
    const r = apply(emptyTemplate("beer", "Pale ale"), rename(`a${String.fromCharCode(c)}b`));
    assert.equal(r.status, refused ? "rejected" : "applied", `U+${c.toString(16)}`);
    if (refused) assert.deepEqual(r.diagnostics.map((d) => [d.code, d.path, d.details]), [["validation-failed", "/name", { issue: "control-character" }]]);
  }
  for (const name of ["K\u00f6lsch", "\u{1f468}\u200d\u{1f469} ale", "\u05d0\u200f", "a\u2028b"]) assert.equal(apply(emptyTemplate("beer", "Pale ale"), rename(name)).status, "applied", name);
});

test("the rule holds for every channel, at the start and end of a name, and for the result of a list", () => {
  const start = emptyTemplate("beer", "Pale ale");
  for (const name of ["\tAle", "Ale\n"]) assert.equal(apply(start, rename(name)).status, "rejected");
  for (const channel of ["editor", "ai_proposal", "ai_created"]) assert.equal(apply(start, rename("a\u0007"), channel).status, "rejected", channel);
  assert.equal(apply(start, [...rename("a\u0007"), ...rename("Fine")]).status, "applied", "only the result counts");
});

test("a recipe that already has such a name is valid, can be edited, and can be given a good name", () => {
  const old = emptyTemplate("beer", OLD);
  assert.deepEqual(validateContent(old, ""), []);
  assert.equal(apply(old, note).content.name, OLD);
  assert.equal(apply(old, rename(OLD)).status, "applied", "the same name is no change");
  assert.equal(apply(old, rename("Old ale")).status, "applied");
  assert.equal(apply(old, rename("Older\u0000 ale")).status, "rejected");
});

test("an undo history made before the rule still replays, undoes and redoes", () => {
  const h = createUndoHistory({ start: emptyTemplate("beer", "Pale ale"), entries: [rename(OLD), note, rename("Good")], applied: 2 });
  assert.equal(h.content.name, OLD);
  assert.ok(h.redo());
  assert.ok(h.undo() && h.undo() && h.undo());
  assert.equal(h.content.name, "Pale ale");
  assert.ok(h.redo());
  assert.equal(h.content.name, OLD);
  assert.equal(h.edit(rename("New\u0000")).status, "rejected", "a new edit follows the rule");
  assert.equal(h.edit(rename("New")).status, "applied");
});

test("steps with such a name fold into the start when the history is full", () => {
  const h = createUndoHistory({ start: emptyTemplate("beer", "Pale ale"), entries: [rename(OLD)], applied: 1 }, { limit: 1 });
  h.edit(note);
  assert.equal(h.state.start.name, OLD);
});
