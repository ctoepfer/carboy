// An edit that is applied can always be saved: whatever createRevision would
// refuse is refused at the edit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalize, createRevision, unsavableContentIssues } from "@carboy/recipe-core";
import { applyCommands, emptyTemplate } from "../dist/index.js";

const id = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const start = () => applyCommands(emptyTemplate("beer", "Pale ale"), [{ op: "add_note", id: id(1), text: "" }, { op: "add_ingredient", id: id(2), kind: "hop", name: "Hop" }], { channel: "editor" }).content;
const edit = (commands) => applyCommands(start(), commands, { channel: "editor" });
const save = (content) => createRevision({ schema_version: "0.4", recipe_id: id(100), revision_id: id(101), parents: [], created_at: "2026-12-28T12:00:00.000Z", origin: "user_edit" }, content);

test("text cut in the middle of a surrogate pair is refused, wherever it is typed", () => {
  for (const half of ["\ud83c", "\udf7a"]) {
    for (const commands of [
      [{ op: "set_name", name: `Ale ${half}` }],
      [{ op: "add_note", id: id(3), text: `note ${half}` }],
      [{ op: "set_note", note: id(1), text: half }],
      [{ op: "set_style_text", text: `${half} style` }],
      [{ op: "add_ingredient", id: id(4), kind: "hop", name: `Hop${half}` }],
    ]) {
      const r = edit(commands);
      assert.equal(r.status, "rejected", JSON.stringify(commands));
      assert.ok(r.diagnostics.some((d) => d.details?.issue === "lone-surrogate"), JSON.stringify(r.diagnostics));
    }
  }
});

test("whole emoji, combining marks, and text that isn't NFC are accepted and save", () => {
  for (const text of ["\u{1f37a}", "Ko\u0308lsch", "e\u0301\u0323", "\u{1f468}\u200d\u{1f469}"]) {
    const r = edit([{ op: "set_note", note: id(1), text }]);
    assert.equal(r.status, "applied");
    assert.equal(save(r.content).content.notes[0].text, text.normalize("NFC"));
  }
});

test("property: for generated text, an applied edit always saves and compares", () => {
  let seed = 20261228;
  const random = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
  const units = [0x41, 0x20, 0x0a, 0x300, 0xe9, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xfffd, 0xffff, 0x200d];
  let applied = 0, rejected = 0;
  for (let i = 0; i < 1500; i++) {
    const text = String.fromCharCode(...Array.from({ length: 1 + random(5) }, () => units[random(units.length)]));
    const r = edit(random(2) ? [{ op: "set_note", note: id(1), text }] : [{ op: "set_name", name: `n${text}` }]);
    if (r.status === "rejected") { rejected++; continue; }
    applied++;
    save(r.content);
    canonicalize(r.content);
  }
  assert.ok(applied > 200 && rejected > 200, `${applied} applied, ${rejected} rejected`);
});

test("unsavableContentIssues reports exactly what createRevision refuses", () => {
  const cases = [{ unmapped: null }, { n: 1.5 }, { n: Number.NaN }, { "e\u0301": "1", "\u00e9": "2" }, { s: "\ud800" }, { q: { value: "01", unit: "kg" } }, { ok: "e\u0301" }];
  for (const content of cases) {
    const issues = unsavableContentIssues(content).map((i) => i.code);
    let refused = [];
    try { save(content); } catch (e) { refused = e.issues.map((i) => i.code); }
    assert.deepEqual(issues, refused, JSON.stringify(content));
  }
});
