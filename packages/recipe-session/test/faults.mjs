// A library whose writes can fail, or commit and lose the reply, and whose reads can fail.
export function faulty(lib) {
  const w = { plan: [], offline: false, calls: [] };
  const write = (name) => async (...a) => {
    w.calls.push(name);
    const how = w.plan.shift();
    if (how === "before") throw new Error("not written");
    const r = await lib[name](...a);
    if (how === "after") throw new Error("reply lost");
    return r;
  };
  const read = (name) => async (...a) => {
    if (w.offline) throw new Error("offline");
    return lib[name](...a);
  };
  w.library = { ...lib, ...Object.fromEntries(["saveDraft", "save", "discardDraft", "restoreDraft"].map((n) => [n, write(n)])), ...Object.fromEntries(["openDraft", "openDraftContent", "open", "drafts", "list"].map((n) => [n, read(n)])) };
  return w;
}
