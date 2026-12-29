// See interleavings.mjs. Shallow enough for every run; the ones that start with
// an operation under way are a step shallower. CI also runs depth 5.
import { test } from "node:test";
import assert from "node:assert/strict";
import { explore } from "./interleavings.mjs";

for (const [fault, what, depth = 4] of [
  ["none", "slow writes"],
  ["failed", "writes that fail"],
  ["lost", "writes that commit but lose their reply"],
  ["unreadable", "storage that can't be read, so an outcome stays unknown", 3],
  ["unreadable-discard", "a discard whose outcome stays unknown", 3],
  ["elsewhere", "the recipe or its draft changed elsewhere"],
]) {
  test(`every sequence of up to ${depth} actions, with ${what}: what is shown is true, one session is live, and work can always be saved or kept`, async () => {
    const { sequences, found } = await explore(depth, fault);
    assert.deepEqual(found, []);
    assert.ok(sequences > 300, `${sequences} sequences`);
  });
}
