// See interleavings.mjs. Shallow enough for every run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { explore } from "./interleavings.mjs";

for (const [fault, what] of [
  ["none", "slow writes"],
  ["failed", "writes that fail"],
  ["lost", "writes that commit but lose their reply"],
  ["unreadable", "storage that can't be read, so an outcome stays unknown"],
  ["unreadable-discard", "a discard whose outcome stays unknown"],
  ["elsewhere", "the recipe or its draft changed elsewhere"],
]) {
  test(`every sequence of up to 4 actions, with ${what}: what is shown is true, one session is live, and work can always be saved or kept`, async () => {
    const { sequences, found } = await explore(4, fault);
    assert.deepEqual(found, []);
    assert.ok(sequences > 300, `${sequences} sequences`);
  });
}
