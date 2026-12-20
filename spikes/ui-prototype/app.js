/*
 * UI prototype: Recipe Library, Recipe Editor, change review.
 * Throwaway. No framework, no build, no dependencies, no storage beyond the
 * page's memory (theme and density are remembered in localStorage when it
 * works). Nothing here is production architecture; see README.md.
 *
 * Simulated, and labelled as such in the UI:
 * - Editing applies simplified commands to an in-memory draft. Recipe Core
 *   isn't loaded, so nothing is validated by Core and no statistic is computed.
 * - Saving copies the draft into an in-memory "revision". Nothing persists.
 * - The graph pane is a stand-in: no graph library is chosen (D-017).
 * - The temperature timeline is drawn here with SVG and HTML. It shows and
 *   edits only what the recipe states (UI_DESIGN §3.8).
 *
 * Every user-visible string comes from messages.js (rule U8). Recipe text
 * is user content (U12) and is shown as written, marked with its language.
 */
(function () {
  "use strict";

  // ---------- messages ----------
  const MESSAGES = window.PROTOTYPE_MESSAGES;
  const pluralRules = new Intl.PluralRules("en");
  function t(key, params = {}) {
    let msg = MESSAGES[key];
    if (msg === undefined) {
      console.warn("missing message", key);
      return `[${key}]`;
    }
    if (typeof msg === "object") msg = msg[pluralRules.select(Number(params.count))] ?? msg.other;
    return msg.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? ""));
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tx = (key, params) => esc(t(key, params));
  // User-written text: shown as written, with its language (U12).
  const user = (text, lang) => `<span lang="${esc(lang || "und")}" dir="auto">${esc(text)}</span>`;

  // ---------- units (values are stored as entered; display never changes them, U10) ----------
  // Tokens are Recipe Core's (packages/recipe-core/src/units.ts). Counts are
  // never mass or volume, and nothing converts between dimensions.
  const UNITS = { mass: ["mg", "g", "kg", "oz", "lb"], volume: ["mL", "L", "US fl oz", "qt", "US gal"], count: ["package", "tablet"] };
  // Exact factors to kg and L, copied from Recipe Core's unit table; used here
  // only to show a value in the preferred unit, never to change a stored one.
  const FACTOR = { mg: 0.000001, g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237,
    mL: 0.001, L: 1, "US fl oz": 0.0295735295625, qt: 0.946352946, "US gal": 3.785411784 };
  // Spellings people type, mapped to tokens (an importer-style alias list, not Core's).
  const ALIASES = { gal: "US gal", gallon: "US gal", "fl oz": "US fl oz", packet: "package", pack: "package", pkg: "package",
    pound: "lb", lbs: "lb", ounce: "oz", gram: "g", kilogram: "kg", litre: "L", liter: "L", l: "L", ml: "mL", quart: "qt" };
  const dimensionOf = (u) => Object.keys(UNITS).find((d) => UNITS[d].includes(u)) || null;
  const canonicalUnit = (raw) => {
    const all = Object.values(UNITS).flat();
    const x = raw.trim().replace(/\s+/g, " ");
    const find = (y) => all.find((z) => z.toLowerCase() === y.toLowerCase()) || ALIASES[y.toLowerCase()] || ALIASES[y] || null;
    return find(x) || (/s$/i.test(x) ? find(x.slice(0, -1)) : null); // "packets", "pounds"
  };
  const qty = (q) => (q ? `${q.v} ${t(`unit.${q.u}.short`, { count: q.v })}` : t("value.unknown"));
  const qtyLong = (q) => (q ? `${q.v} ${t(`unit.${q.u}.long`, { count: q.v })}` : t("value.unknown"));

  // Which dimensions an ingredient kind may be measured in. Core accepts mass
  // or volume for any addition and a count only where the ingredient allows
  // it (EDITOR_COMMANDS add_addition); the order only puts the usual one first.
  const KIND_DIMENSIONS = { fermentable: ["mass", "volume"], hop: ["mass", "volume"], culture: ["count", "mass", "volume"],
    water_agent: ["mass", "volume"], other: ["mass", "volume", "count"] };
  const dimsFor = (kind) => KIND_DIMENSIONS[kind] || ["mass", "volume"];

  // ---------- measurement-unit preferences (UQ4a; stored apart from recipes) ----------
  // Categories give the default unit for new entries; measurements give the
  // unit values are shown in. Neither ever changes stored data.
  const CATEGORY_DIMS = { grain: ["mass"], hops: ["mass"], honey: ["mass", "volume"], liquids: ["volume"], salts: ["mass"],
    smallAdditives: ["mass"], liquidCulture: ["volume"], dryYeastPackaged: ["count", "mass"], dryYeastBulk: ["mass"] };
  const MEASURES = { temperature: ["F", "C"], gravity: ["SG", "Plato"], wineSugar: ["Brix", "SG"], color: ["SRM", "EBC", "degL"],
    bitterness: ["IBU"], pressure: ["psi", "bar", "kPa"], carbonation: ["volCO2"], acidity: ["g/L"] };
  const PRESETS = {
    us: { grain: "lb", hops: "oz", honey: "lb", liquids: "US gal", salts: "g", smallAdditives: "mg", liquidCulture: "mL", dryYeastPackaged: "package", dryYeastBulk: "g",
      temperature: "F", gravity: "SG", wineSugar: "Brix", color: "SRM", bitterness: "IBU", pressure: "psi", carbonation: "volCO2", acidity: "g/L" },
    metric: { grain: "kg", hops: "g", honey: "kg", liquids: "L", salts: "g", smallAdditives: "mg", liquidCulture: "mL", dryYeastPackaged: "package", dryYeastBulk: "g",
      temperature: "C", gravity: "SG", wineSugar: "Brix", color: "EBC", bitterness: "IBU", pressure: "bar", carbonation: "volCO2", acidity: "g/L" },
  };
  const PREF_KEYS = Object.keys(PRESETS.us);
  const unitChoices = (key) => (CATEGORY_DIMS[key] ? CATEGORY_DIMS[key].flatMap((d) => UNITS[d]) : MEASURES[key]);
  let unitPrefs = { preset: "us", values: { ...PRESETS.us } };
  const differences = () => PREF_KEYS.filter((k) => unitPrefs.values[k] !== PRESETS[unitPrefs.preset][k]);
  // Ingredient types offered when adding: each is a kind (structure) and a category (default unit).
  const ADD_TYPES = [
    { id: "grain", kind: "fermentable", category: "grain" }, { id: "honey", kind: "fermentable", category: "honey" },
    { id: "hops", kind: "hop", category: "hops" }, { id: "dryYeastPackaged", kind: "culture", category: "dryYeastPackaged" }, { id: "dryYeastBulk", kind: "culture", category: "dryYeastBulk" },
    { id: "liquidCulture", kind: "culture", category: "liquidCulture" }, { id: "waterSalt", kind: "water_agent", category: "salts" },
    { id: "nutrient", kind: "other", category: "salts" }, { id: "smallAdditive", kind: "other", category: "smallAdditives" },
    { id: "liquid", kind: "other", category: "liquids" },
  ];
  const KIND_CATEGORY = { fermentable: "grain", hop: "hops", culture: "dryYeastPackaged", water_agent: "salts", other: "salts" };
  // A value in the preferred unit, for display only: same dimension, exact factor, rounded, marked ≈.
  function shownIn(q, unit) {
    if (!q || !unit || q.u === unit || !FACTOR[q.u] || !FACTOR[unit] || dimensionOf(q.u) !== dimensionOf(unit)) return null;
    const v = (Number(q.v) * FACTOR[q.u]) / FACTOR[unit];
    return t("units.approx", { value: displayRound(v), unit: t(`unit.${unit}.short`, { count: v }) });
  }
  // Display precision (prototype rule): three significant figures, whole
  // numbers from 1000 up. Only for values marked ≈; stored values are shown in full.
  function displayRound(v) {
    if (v >= 1000) return String(Math.round(v));
    return String(Number(v.toPrecision(3)));
  }
  // An existing amount in another unit of the same dimension: the same
  // physical amount. Exact factors (Recipe Core's table); the result keeps nine
  // significant figures, so it is exact whenever the factor allows (1 lb is
  // 0.45359237 kg). Counts and other dimensions never convert.
  function convertAmount(q, unit) {
    if (!FACTOR[q.u] || !FACTOR[unit] || dimensionOf(q.u) !== dimensionOf(unit)) return null;
    const v = (Number(q.v) * FACTOR[q.u]) / FACTOR[unit];
    return { v: String(Number(v.toPrecision(9))), u: unit };
  }

  // ---------- state ----------
  const today = "2026-11-07";
  const store = {
    recipes: [],
    drafts: new Map(),     // recipe id -> { content, undo: [], redo: [] }
    selection: null,       // { type: "addition"|"stage"|"ingredient", id }
    query: "",
    filter: "all",
    layout: "timeline",    // "timeline": the timeline is the main view; "tables": ingredient tables first
    moreChips: {},         // stage id -> all of its ingredients shown on the timeline
    opener: null,          // data-key of the button that opened the add dialog
    graph: false,
    timeline: true,
    timelineTable: false,
    simulateFailure: false,
    saveError: null,
    fieldErrors: {},       // data-key -> { message, text }
    pendingUnit: {},       // quantity data-key -> unit waiting for a new quantity
    newCount: 0,
    lastDiscard: null,
    pendingFocus: null,
  };

  function resetData() {
    store.recipes = window.PROTOTYPE_DATA.build();
    store.drafts.clear();
    store.selection = null;
    store.saveError = null;
    store.fieldErrors = {};
    store.pendingUnit = {};
    store.moreChips = {};
  }
  const timelineFirst = () => store.layout === "timeline";

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const findRecipe = (id) => store.recipes.find((r) => r.id === id) || null;
  const draftOf = (id) => store.drafts.get(id) || null;
  const working = (id) => (draftOf(id) ? draftOf(id).content : findRecipe(id));
  function ensureDraft(id) {
    if (!store.drafts.has(id)) store.drafts.set(id, { content: clone(findRecipe(id)), undo: [], redo: [] });
    return store.drafts.get(id);
  }
  const ing = (r, id) => r.ingredients.find((i) => i.id === id);
  const add = (r, id) => r.additions.find((a) => a.id === id);
  const stg = (r, id) => r.stages.find((s) => s.id === id);

  // ---------- process temperatures and durations (§3.8) ----------
  // A column is a step, or a stage that has no steps. `temp` and `dur` are
  // { lo, hi, u } with hi null for a single value, or absent when not given:
  // a missing value is never filled with a default.
  const TEMP_UNITS = ["C", "F"];
  const DUR_MINUTES = { min: 1, h: 60, day: 1440, week: 10080 };
  const STAGE_GROUP = { fermentation: "fermentation", conditioning: "conditioning", packaging: "packaging" }; // others: brew day
  const stageGroup = (s) => STAGE_GROUP[s.kind] || "brewDay";
  const columnsOf = (r) => r.stages.flatMap((s) => (s.steps.length ? s.steps.map((x) => ({ id: x.id, t: x, stage: s, step: x }))
    : [{ id: s.id, t: s, stage: s, step: null }]));
  const columnOf = (r, id) => columnsOf(r).find((c) => c.id === id) || null;
  const rangeText = (x, f = (v) => v) => (x.hi == null ? `${f(x.lo)}` : `${f(x.lo)}–${f(x.hi)}`);
  const valueText = (x) => (x ? `${rangeText(x)} ${t(`unit.${x.u}.short`, { count: x.hi ?? x.lo })}` : t("timeline.notGiven"));
  const convertScale = (v, from, to) => {
    if (from === to) return Number(v);
    if (from === "C") return (Number(v) * 9) / 5 + 32;
    if (from === "F") return ((Number(v) - 32) * 5) / 9;
    return (Number(v) * DUR_MINUTES[from]) / DUR_MINUTES[to];
  };
  const convertRange = (x, u) => {
    const f = (v) => String(Number(convertScale(v, x.u, u).toPrecision(9)));
    return { lo: f(x.lo), hi: x.hi == null ? null : f(x.hi), u };
  };
  const sameValue = (a, b) => (!a && !b) || (!!a && !!b && a.lo === b.lo && a.hi === b.hi && a.u === b.u);
  // The temperature in the preferred unit, for display only, or null when it's stored in it.
  function shownTemp(x) {
    const u = unitPrefs.values.temperature;
    if (!x || x.u === u) return null;
    return t("units.approx", { value: rangeText(x, (v) => displayRound(convertScale(v, x.u, u))), unit: t(`unit.${u}.short`) });
  }
  // The step as written, with its current temperature and duration in place.
  function stepText(x) {
    let out = x.tpl || "";
    for (const [mark, v, missing] of [["{T}", x.temp, "timeline.tempMissing"], ["{D}", x.dur, "timeline.durMissing"]]) {
      if (out.includes(mark)) out = out.replace(mark, v ? valueText(v) : t(missing));
      else if (v) out += (out ? t("list.comma") : "") + valueText(v);
    }
    return out || t("step.blank");
  }
  const columnName = (c) => {
    if (!c.step) return c.stage.name;
    if (c.step.name) return `${c.stage.name}: ${c.step.name}`;
    return c.stage.steps.length > 1 ? `${c.stage.name}: ${t("step.numbered", { n: c.stage.steps.indexOf(c.step) + 1 })}` : c.stage.name;
  };

  // Minutes before the end of the boil, when the timing says so; otherwise
  // null. The words are kept as written and never guessed at.
  const minutesBefore = (text) => {
    if (/^flameout$/i.test(text || "")) return 0;
    const m = (text || "").match(/^(\d+(?:\.\d+)?) min before end$/i);
    return m ? Number(m[1]) : null;
  };
  // The boil's length in minutes: only for one step with one stated duration.
  const boilMinutes = (s) => {
    const d = s.steps.length > 1 ? null : (s.steps[0] || s).dur;
    return s.kind === "boil" && d && d.hi == null ? convertScale(d.lo, d.u, "min") : null;
  };
  // A stage's additions in the order they happen, as far as the recipe says.
  function additionsIn(r, s) {
    const list = r.additions.filter((a) => a.stage === s.id);
    if (s.kind !== "boil") return list;
    const at = (a) => minutesBefore(a.timing) ?? Infinity; // timings in words first, as written
    return list.map((a, n) => [a, n]).sort((x, y) => (at(y[0]) === at(x[0]) ? x[1] - y[1] : at(y[0]) > at(x[0]) ? 1 : -1)).map((x) => x[0]);
  }

  // ---------- commands (simplified stand-ins for Editor Commands) ----------
  // apply() mutates the draft and returns the inverse command, for undo.
  function apply(r, c) {
    switch (c.op) {
      case "set_addition_amount": {
        const a = add(r, c.addition); const old = a.amount; a.amount = c.amount;
        return { op: c.op, addition: c.addition, amount: old, focus: c.focus };
      }
      case "move_addition": {
        const a = add(r, c.addition); const old = a.stage; a.stage = c.stage;
        return { op: c.op, addition: c.addition, stage: old, focus: c.focus };
      }
      case "remove_addition": {
        const index = r.additions.findIndex((a) => a.id === c.addition);
        const [removed] = r.additions.splice(index, 1);
        return { op: "restore_addition", addition: removed, index, focus: `ing-${removed.id}` };
      }
      case "restore_addition": {
        r.additions.splice(c.index, 0, c.addition);
        return { op: "remove_addition", addition: c.addition.id, focus: c.focus };
      }
      case "set_ingredient_property": {
        const i = ing(r, c.ingredient); const old = i.props[c.property] ?? null;
        if (c.value == null) delete i.props[c.property]; else i.props[c.property] = c.value;
        return { op: c.op, ingredient: c.ingredient, property: c.property, value: old, focus: c.focus };
      }
      case "move_stage": {
        const from = r.stages.findIndex((s) => s.id === c.stage);
        const [s] = r.stages.splice(from, 1); r.stages.splice(c.index, 0, s);
        return { op: c.op, stage: c.stage, index: from, focus: c.focus };
      }
      // Stands for set_step_parameter and set_stage_parameter.
      case "set_process_value": {
        const x = columnOf(r, c.target).t; const old = x[c.field] || null;
        if (c.value) x[c.field] = c.value; else delete x[c.field];
        return { op: c.op, target: c.target, field: c.field, value: old, focus: c.focus };
      }
      case "set_addition_timing": {
        const a = add(r, c.addition); const old = a.timing; a.timing = c.timing;
        return { op: c.op, addition: c.addition, timing: old, focus: c.focus };
      }
      // Stands for adding, removing, moving and renaming steps. A stage's own
      // temperature and duration move into its first step, so they go together.
      case "set_steps": {
        const x = stg(r, c.stage); const old = { steps: x.steps, temp: x.temp, dur: x.dur };
        x.steps = clone(c.value.steps);
        for (const f of ["temp", "dur"]) if (c.value[f]) x[f] = c.value[f]; else delete x[f];
        return { op: c.op, stage: c.stage, value: clone(old), focus: c.backFocus || c.focus, backFocus: c.focus };
      }
      case "set_stages": {
        const old = r.stages; r.stages = clone(c.stages);
        return { op: c.op, stages: clone(old), focus: c.backFocus || c.focus };
      }
      case "set_name": {
        const old = r.name; r.name = c.name;
        return { op: c.op, name: old, focus: c.focus };
      }
      case "add_custom_ingredient": {
        r.ingredients.push(c.ingredient); r.additions.push(c.addition);
        return { op: "remove_custom_ingredient", ingredient: c.ingredient.id, addition: c.addition.id, focus: "add-ingredient" };
      }
      case "remove_custom_ingredient": {
        const i = r.ingredients.findIndex((x) => x.id === c.ingredient);
        const a = r.additions.findIndex((x) => x.id === c.addition);
        const [ingredient] = r.ingredients.splice(i, 1); const [addition] = r.additions.splice(a, 1);
        return { op: "add_custom_ingredient", ingredient, addition, focus: `ing-${addition.id}` };
      }
      case "add_stage": {
        r.stages.splice(c.index ?? r.stages.length, 0, c.stage);
        return { op: "remove_stage", stage: c.stage.id, focus: "add-stage" };
      }
      case "remove_stage": {
        const i = r.stages.findIndex((s) => s.id === c.stage); const [stage] = r.stages.splice(i, 1);
        return { op: "add_stage", stage, index: i, focus: `stage-${stage.id}` };
      }
      default:
        throw new Error(`unknown op ${c.op}`);
    }
  }

  function run(recipeId, command, announcement) {
    const d = ensureDraft(recipeId);
    d.undo.push({ inverse: apply(d.content, command), command, announcement });
    d.redo = [];
    store.saveError = null;
    announce(announcement);
    render();
  }

  // With the timeline first, focus goes back to the timeline rather than to the
  // same item in the lists below, unless the person was working in the lists.
  const onTimeline = () => timelineFirst() && !document.activeElement.closest(".editor-main");
  const timelineKey = (key) => (key || "").replace(/^ing-/, "chip-").replace(/^stage-/, "tstage-").replace(/^add-ingredient$/, "add-stage");

  function undo(recipeId) {
    const d = draftOf(recipeId);
    if (!d || !d.undo.length) return announce(t("status.nothingToUndo"));
    const entry = d.undo.pop(); const near = onTimeline();
    apply(d.content, entry.inverse);
    d.redo.push(entry);
    store.pendingFocus = near ? timelineKey(entry.inverse.focus) : entry.inverse.focus;
    announce(t("status.undid", { what: entry.announcement }));
    render();
  }

  function redo(recipeId) {
    const d = draftOf(recipeId);
    if (!d || !d.redo.length) return announce(t("status.nothingToRedo"));
    const entry = d.redo.pop(); const near = onTimeline();
    entry.inverse = apply(d.content, entry.command);
    d.undo.push(entry);
    store.pendingFocus = near ? timelineKey(entry.command.focus) : entry.command.focus;
    announce(t("status.redid", { what: entry.announcement }));
    render();
  }

  // ---------- diff between the saved revision and the draft ----------
  function diff(id) {
    const base = findRecipe(id); const d = draftOf(id);
    if (!d) return [];
    const r = d.content; const out = [];
    if (base.name !== r.name) out.push({ group: "recipe", label: t("diff.recipeName"), before: base.name, after: r.name, revert: { op: "set_name", name: base.name }, userText: true });
    const stageName = (rec, sid) => (stg(rec, sid) || {}).name || t("value.unknown");
    for (const a of r.additions) {
      const b = add(base, a.id); const name = ing(r, a.ing).name;
      if (!b) { out.push({ group: "ingredients", label: name, change: "added", after: `${qty(a.amount)}, ${stageName(r, a.stage)}` }); continue; }
      if (b.amount.v !== a.amount.v || b.amount.u !== a.amount.u)
        out.push({ group: "ingredients", label: name, field: t("field.amount"), context: [stageName(r, a.stage), a.timing].filter(Boolean).join(t("list.comma")), before: qty(b.amount), after: qty(a.amount), revert: { op: "set_addition_amount", addition: a.id, amount: b.amount } });
      if ((b.timing || null) !== (a.timing || null))
        out.push({ group: "ingredients", label: name, field: t("col.timing"), before: b.timing || t("value.none"), after: a.timing || t("value.none"), userText: true, revert: { op: "set_addition_timing", addition: a.id, timing: b.timing || null } });
      if (b.stage !== a.stage)
        out.push({ group: "ingredients", label: name, field: t("field.stage"), before: stageName(base, b.stage), after: stageName(r, a.stage), revert: { op: "move_addition", addition: a.id, stage: b.stage } });
    }
    for (const b of base.additions) if (!add(r, b.id)) out.push({ group: "ingredients", label: ing(base, b.ing).name, change: "removed", before: `${qty(b.amount)}, ${stageName(base, b.stage)}` });
    for (const i of r.ingredients) {
      const b = ing(base, i.id); if (!b) continue;
      for (const p of ["color", "potential", "alpha"]) {
        const x = b.props[p], y = i.props[p];
        if ((x && x.v) !== (y && y.v)) out.push({ group: "ingredients", label: i.name, field: t(`prop.${p}`), before: qty(x), after: qty(y), revert: { op: "set_ingredient_property", ingredient: i.id, property: p, value: x ?? null } });
      }
    }
    // Positions are compared among stages in both, so adding one doesn't "move" the rest.
    const inBoth = (list, other) => list.filter((s) => stg(other, s.id));
    const kept = inBoth(r.stages, base); const keptBase = inBoth(base.stages, r);
    r.stages.forEach((s) => {
      const index = kept.indexOf(s); const bi = keptBase.findIndex((x) => x.id === s.id);
      if (bi === -1) out.push({ group: "process", label: s.name, change: "added" });
      else if (bi !== index) out.push({ group: "process", label: s.name, field: t("field.position"), before: t("position", { n: base.stages.findIndex((x) => x.id === s.id) + 1, total: base.stages.length }), after: t("position", { n: r.stages.indexOf(s) + 1, total: r.stages.length }), revert: { op: "move_stage", stage: s.id, index: base.stages.findIndex((x) => x.id === s.id) } });
    });
    for (const c of columnsOf(r)) {
      const b = columnOf(base, c.id);
      if (!b) { // an added stage or step: its values are new too
        if (c.step && stg(base, c.stage.id)) out.push({ group: "process", label: columnName(c), change: "added" });
        for (const f of ["temp", "dur"]) if (c.t[f]) out.push({ group: "process", label: columnName(c), field: t(`timeline.${f}`), before: t("timeline.notGiven"), after: valueText(c.t[f]) });
        continue;
      }
      for (const f of ["temp", "dur"]) if (!sameValue(b.t[f], c.t[f]))
        out.push({ group: "process", label: columnName(c), field: t(`timeline.${f}`), before: valueText(b.t[f]), after: valueText(c.t[f]), revert: { op: "set_process_value", target: c.id, field: f, value: b.t[f] || null } });
    }
    for (const s of r.stages) {
      const b = stg(base, s.id); if (!b) continue;
      const ids = s.steps.map((x) => x.id); const was = b.steps.map((x) => x.id);
      for (const x of b.steps) {
        const now = s.steps.find((y) => y.id === x.id);
        if (!now) out.push({ group: "process", label: columnName({ stage: b, step: x }), change: "removed", before: stepText(x) });
        else if ((now.name || "") !== (x.name || "")) out.push({ group: "process", label: columnName({ stage: b, step: x }), field: t("step.name"), before: x.name || t("value.none"), after: now.name || t("value.none"), userText: true });
      }
      if (ids.filter((x) => was.includes(x)).join() !== was.filter((x) => ids.includes(x)).join()) out.push({ group: "process", label: s.name, field: t("step.order"), before: b.steps.map((x) => x.name || t("step.blank")).join(t("list.comma")), after: s.steps.map((x) => x.name || t("step.blank")).join(t("list.comma")) });
    }
    for (const s of base.stages) if (!stg(r, s.id)) out.push({ group: "process", label: s.name, change: "removed" });
    return out;
  }

  // ---------- statistics: states only; nothing is calculated ----------
  const STATS = ["og", "mcu", "fg", "abv", "ibu", "srm"];
  const PRE_FERMENT = ["mash", "steep", "lauter", "boil", "whirlpool"];
  function statState(r, key) {
    if (["fg", "abv", "ibu", "srm"].includes(key)) return { kind: "notEnabled" };
    const property = key === "og" ? "potential" : "color";
    const preIds = new Set(r.stages.filter((s) => PRE_FERMENT.includes(s.kind)).map((s) => s.id));
    const ferm = r.additions.filter((a) => preIds.has(a.stage) && ing(r, a.ing).kind === "fermentable").map((a) => ing(r, a.ing));
    if (!ferm.length) return { kind: "noInput" };
    const missing = [...new Set(ferm.filter((i) => !i.props[property]).map((i) => i.name))];
    if (!r.batch) missing.unshift(t("field.batchVolume"));
    return missing.length ? { kind: "missing", names: missing } : { kind: "notConnected" };
  }

  // Missing information the editor lists (each links to where it's fixed).
  function advisories(r) {
    const out = [];
    if (!r.ingredients.length) out.push({ key: "advice.noIngredients", target: "add-ingredient" });
    if (!r.stages.length) out.push({ key: "advice.noStages", target: "add-stage" });
    if (r.ingredients.length && !r.ingredients.some((i) => i.kind === "culture")) out.push({ key: "advice.noCulture", target: "add-ingredient" });
    for (const s of r.stages) if (s.kind === "mash" && !s.steps.length && !s.temp && !s.dur) out.push({ key: "advice.mashNoSteps", params: { stage: s.name }, select: { type: "stage", id: s.id } });
    for (const i of r.ingredients) {
      const need = i.kind === "fermentable" ? ["color", "potential"] : i.kind === "hop" ? ["alpha"] : [];
      const missing = need.filter((p) => !i.props[p]).map((p) => t(`prop.${p}`));
      const a = r.additions.find((x) => x.ing === i.id);
      if (missing.length && a) out.push({ key: "advice.missingProperty", params: { name: i.name, list: missing.join(t("list.and")) }, select: { type: "addition", id: a.id }, focusProp: need.find((p) => !i.props[p]) });
    }
    if (!r.equipment) out.push({ key: "advice.noEquipment", info: true });
    return out;
  }

  // ---------- validation of typed input ----------
  // A quantity, optionally with a unit typed after it ("1.5 kg"). The unit
  // select supplies the unit otherwise. `dims` are the dimensions the
  // ingredient may be measured in.
  function parseAmount(text, currentUnit, dims) {
    const s = text.trim();
    if (!s) return { error: t("amount.error.empty") };
    const m = s.match(/^([0-9][0-9.,]*)\s*([A-Za-z][A-Za-z .]*)?$/);
    if (!m) return { error: t("amount.error.notNumber", { text: s }) };
    const [, num, rawUnit] = m;
    if (num.includes(",")) return { error: t("amount.error.comma", { text: num }) };
    if (!/^\d+(\.\d+)?$/.test(num)) return { error: t("amount.error.notNumber", { text: s }) };
    const fits = () => dims.flatMap((d) => UNITS[d]).map((u) => t(`unit.${u}.short`, { count: 2 })).join(", ");
    const unit = rawUnit ? canonicalUnit(rawUnit) : currentUnit;
    if (!unit) return { error: t("amount.error.unknownUnit", { unit: rawUnit.trim(), examples: fits() }) };
    if (!dims.includes(dimensionOf(unit))) {
      return { error: t("amount.error.dimension", { unit: t(`unit.${unit}.short`, { count: 2 }), measured: t(`dimension.${dimensionOf(unit)}`),
        expected: dims.map((d) => t(`dimension.${d}`)).join(t("list.or")), examples: fits() }) };
    }
    if (/^0+(\.0+)?$/.test(num)) return { error: t("amount.error.zero") };
    const v = num.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    return { value: { v, u: unit } };
  }

  function parseProperty(text, property) {
    const s = text.trim();
    if (!s) return { clear: true };
    if (s.includes(",")) return { error: t("amount.error.comma", { text: s }) };
    if (!/^\d+(\.\d+)?$/.test(s)) return { error: t("property.error.notNumber", { text: s }) };
    if (property === "alpha" && Number(s) > 100) return { error: t("property.error.percent") };
    return { value: s };
  }

  // A temperature or duration, or a range of them ("18-19"), optionally with a unit typed after.
  function parseProcessValue(text, field, unit) {
    const s = text.trim().replace(/−/g, "-");
    if (!s) return { value: null };
    if (/\d,\d/.test(s)) return { error: t("amount.error.comma", { text: s }) };
    const m = s.match(/^(-?\d+(?:\.\d+)?)(?:\s*(?:–|—|-|to)\s*(-?\d+(?:\.\d+)?))?\s*°?\s*([A-Za-z]+)?$/);
    if (!m) return { error: t(`timeline.error.${field}`, { text: s }) };
    let u = unit;
    if (m[3]) {
      const x = m[3].toLowerCase();
      u = field === "temp" ? { c: "C", f: "F" }[x] : { m: "min", min: "min", mins: "min", minute: "min", minutes: "min", h: "h", hr: "h", hour: "h", hours: "h", d: "day", day: "day", days: "day", w: "week", week: "week", weeks: "week" }[x];
      if (!u) return { error: t(`timeline.error.${field}`, { text: s }) };
    }
    const lo = String(Number(m[1])); const hi = m[2] == null || Number(m[2]) === Number(m[1]) ? null : String(Number(m[2]));
    if (hi != null && Number(hi) < Number(lo)) return { error: t("timeline.error.range") };
    if (field === "dur" && Number(lo) <= 0) return { error: t("timeline.error.zero") };
    return { value: { lo, hi, u } };
  }

  // ---------- announcements ----------
  let announceTimer;
  function announce(message) {
    const el = document.getElementById("status");
    el.textContent = "";
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { el.textContent = message; }, 50);
  }

  // ---------- routing ----------
  function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (parts[0] === "recipe" && parts[1]) return { view: parts[2] === "review" ? "review" : "editor", id: decodeURIComponent(parts[1]) };
    if (parts[0] === "preferences") return { view: "preferences" };
    return { view: "library" };
  }
  const go = (hash) => { location.hash = hash; };
  let lastRouteKey = null;

  // ---------- rendering ----------
  // A commit on blur re-renders the view. If that happened between pointerdown
  // and click, the clicked button would be replaced and the click lost, so
  // rendering waits until the pointer is released.
  let holdRender = false; let needsRender = false; let rendering = false;
  function render() {
    if (holdRender) { needsRender = true; return; }
    const r = route();
    const routeKey = `${r.view}:${r.id || ""}`;
    const changedRoute = routeKey !== lastRouteKey;
    if (changedRoute) {
      store.selection = null; store.saveError = null; store.fieldErrors = {}; store.pendingUnit = {};
      if (lastRouteKey !== null) document.getElementById("status").textContent = ""; // old messages don't follow you
    }
    const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;

    renderNav(r);
    const main = document.getElementById("view");
    let html;
    if (r.view === "library") html = libraryView();
    else if (r.view === "preferences") html = preferencesView();
    else if (!findRecipe(r.id)) html = notFoundView();
    else if (r.view === "editor") html = editorView(r.id);
    else html = reviewView(r.id);
    rendering = true;           // removing a focused field fires focusout; ignore it
    const chart = changedRoute ? null : main.querySelector(".tl-scroll"); const chartLeft = chart ? chart.scrollLeft : 0;
    main.innerHTML = html;
    if (chartLeft && main.querySelector(".tl-scroll")) main.querySelector(".tl-scroll").scrollLeft = chartLeft; // a wide timeline stays where it was
    rendering = false;
    document.title = t(`title.${r.view}`, { name: r.id && findRecipe(r.id) ? working(r.id).name : "" });

    const focusKey = store.pendingFocus || (changedRoute ? null : active);
    store.pendingFocus = null;
    lastRouteKey = routeKey;
    if (changedRoute) {
      const h1 = main.querySelector("h1");
      if (h1) h1.focus();
    } else if (focusKey) {
      const el = main.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
      if (el) {
        el.focus();
        if (el.matches("input[type=text], input[type=search]")) { try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) { /* ignore */ } }
      }
    }
  }

  function renderNav(r) {
    const nav = document.getElementById("rail-links");
    const id = r.id && findRecipe(r.id) ? r.id : null;
    const changes = id ? diff(id).length : 0;
    const link = (href, label, current, extra = "") =>
      `<li><a href="${href}"${current ? ' aria-current="page"' : ""}>${label}${extra}</a></li>`;
    nav.innerHTML = [
      link("#/library", tx("nav.library"), r.view === "library"),
      id ? link(`#/recipe/${encodeURIComponent(id)}`, `${tx("nav.editor")}<span class="rail-sub">${user(working(id).name, working(id).lang)}</span>`, r.view === "editor") : "",
      id ? link(`#/recipe/${encodeURIComponent(id)}/review`, tx("nav.review"), r.view === "review",
        changes ? ` <span class="count">${tx("nav.changeCount", { count: changes })}</span>` : "") : "",
      link("#/preferences", tx("nav.preferences"), r.view === "preferences"),
    ].join("");
  }

  function originBadge(r) {
    const kind = { example: "info", owner: "neutral", synthetic: "warning", new: "neutral" }[r.origin];
    return `<span class="badge badge-${kind}">${tx(`origin.${r.origin}`)}</span>`;
  }

  function savedState(id) {
    const r = findRecipe(id); const n = diff(id).length;
    if (n) return `<p class="save-state is-dirty" data-state="dirty"><span aria-hidden="true">●</span> ${tx("save.unsaved", { count: n })}</p>`;
    if (!r.revision) return `<p class="save-state is-new"><span aria-hidden="true">○</span> ${tx("save.neverSaved")}</p>`;
    return `<p class="save-state is-saved"><span aria-hidden="true">✓</span> ${tx("save.saved", { n: r.revision })}</p>`;
  }

  // ----- Library -----
  function libraryView() {
    const q = store.query.trim().toLowerCase();
    const rows = store.recipes.filter((r) => {
      const w = working(r.id);
      if (store.filter === "drafts" && !diff(r.id).length) return false;
      if (store.filter === "examples" && r.origin !== "example") return false;
      if (store.filter === "mine" && r.origin === "example") return false;
      return !q || `${w.name} ${w.style || ""}`.toLowerCase().includes(q);
    });
    const body = rows.map((r) => {
      const w = working(r.id); const n = diff(r.id).length;
      return `<tr>
        <th scope="row"><a href="#/recipe/${encodeURIComponent(r.id)}" data-key="open-${esc(r.id)}">${user(w.name, w.lang)}</a>
          ${n ? `<span class="badge badge-dirty"><span aria-hidden="true">●</span> ${tx("library.unsaved", { count: n })}</span>` : ""}</th>
        <td>${w.style ? user(w.style, w.lang) : `<span class="muted">${tx("value.none")}</span>`}</td>
        <td>${w.variant ? tx(`variant.${w.variant}`) : `<span class="muted">${tx("value.none")}</span>`}</td>
        <td>${originBadge(r)}</td>
        <td class="num">${r.revision ? esc(r.revision) : `<span class="muted">${tx("value.none")}</span>`}</td>
        <td>${r.updated ? esc(r.updated) : `<span class="muted">${tx("value.none")}</span>`}</td>
      </tr>`;
    }).join("");
    return `
      <div class="view-head">
        <h1 tabindex="-1">${tx("library.title")}</h1>
        <button type="button" class="btn btn-primary" data-action="new-recipe" data-key="new-recipe">${tx("library.new")}</button>
      </div>
      <p class="sim-note"><span class="badge badge-sim">${tx("sim.badge")}</span> ${tx("library.sampleNote")}</p>
      <div class="toolbar" role="search">
        <label class="field-inline"><span>${tx("library.search")}</span>
          <input type="search" value="${esc(store.query)}" data-input="query" data-key="query" autocomplete="off"></label>
        <label class="field-inline"><span>${tx("library.show")}</span>
          <select data-input="filter" data-key="filter">
            ${["all", "mine", "examples", "drafts"].map((f) => `<option value="${f}"${store.filter === f ? " selected" : ""}>${tx(`library.filter.${f}`)}</option>`).join("")}
          </select></label>
        <p class="muted result-count">${tx("library.count", { count: rows.length })}</p>
      </div>
      ${rows.length ? `<div class="table-wrap"><table class="data">
        <caption class="sr-only">${tx("library.caption")}</caption>
        <thead><tr><th scope="col">${tx("col.name")}</th><th scope="col">${tx("col.style")}</th><th scope="col">${tx("col.method")}</th>
          <th scope="col">${tx("col.source")}</th><th scope="col" class="num">${tx("col.revision")}</th><th scope="col">${tx("col.updated")}</th></tr></thead>
        <tbody>${body}</tbody></table></div>`
        : `<div class="empty"><p>${tx("library.noMatch", { query: store.query })}</p>
            <button type="button" class="btn" data-action="clear-search" data-key="clear-search">${tx("library.clearSearch")}</button></div>`}
    `;
  }

  // ----- Editor -----
  function editorView(id) {
    const r = working(id); const base = findRecipe(id); const d = draftOf(id);
    const adv = advisories(r);
    const problems = adv.filter((a) => !a.info);
    return `
      ${breadcrumb(id, false)}
      <div class="doc-head">
        <div class="doc-title">
          <h1 tabindex="-1">${user(r.name, r.lang)}</h1>
          <p class="doc-meta">${r.style ? user(r.style, r.lang) + " · " : ""}${r.variant ? tx(`variant.${r.variant}`) + " · " : ""}${tx("beverage.beer")} ${originBadge(base)}</p>
          ${savedState(id)}
        </div>
        <div class="doc-actions" role="toolbar" aria-label="${tx("editor.actions")}">
          <button type="button" class="btn" data-action="undo" data-key="undo" ${d && d.undo.length ? "" : "aria-disabled=\"true\""} aria-keyshortcuts="Control+Z">${tx("action.undo")}</button>
          <button type="button" class="btn" data-action="redo" data-key="redo" ${d && d.redo.length ? "" : "aria-disabled=\"true\""} aria-keyshortcuts="Control+Shift+Z">${tx("action.redo")}</button>
          <a class="btn" href="#/recipe/${encodeURIComponent(id)}/review" data-key="review">${tx("action.review")}</a>
          <button type="button" class="btn btn-primary" data-action="save" data-key="save" aria-keyshortcuts="Control+S">${tx("action.save")}</button>
        </div>
      </div>
      ${saveErrorBanner()}
      ${base.origin === "synthetic" ? `<p class="sim-note"><span class="badge badge-warning">${tx("origin.synthetic")}</span> ${tx("editor.syntheticNote")}</p>` : ""}
      ${timelineFirst() ? `<div class="stats-slim">${statsSection(r)}</div>` : statsSection(r)}
      ${adv.length ? `<section class="panel advisories" aria-labelledby="adv-h">
          ${timelineFirst() ? `<details data-details="advice"${store.adviceOpen ? " open" : ""}><summary><h2 id="adv-h">` : '<h2 id="adv-h">'}${problems.length ? tx("advice.title", { count: problems.length }) : tx("advice.titleNone")}</h2>${timelineFirst() ? "</summary>" : ""}
          <ul>${adv.map((a, n) => `<li class="${a.info ? "is-info" : "is-warning"}"><span class="icon" aria-hidden="true">${a.info ? "ℹ" : "!"}</span>
            <span>${a.info ? `<span class="sr-only">${tx("advice.noteLabel")}</span>` : `<span class="sr-only">${tx("advice.missingLabel")}</span>`}${tx(a.key, a.params)}</span>
            ${a.select || a.target ? `<button type="button" class="btn btn-small" data-action="advice" data-index="${n}" data-key="adv-${n}">${tx("advice.show")}</button>` : ""}</li>`).join("")}</ul>${timelineFirst() ? "</details>" : ""}
        </section>` : ""}
      <div class="editor-grid${timelineFirst() ? " is-timeline-first" : ""}">
        ${timelineFirst() ? timelineSection(id, r) + inspector(id, r) : ""}
        <div class="editor-main">
          ${ingredientsSection(id, r)}
          ${processSection(id, r)}
          ${notesSection(r)}
        </div>
        ${timelineFirst() ? "" : inspector(id, r)}
      </div>`;
  }

  function breadcrumb(id, review) {
    const r = working(id);
    return `<nav class="breadcrumb" aria-label="${tx("breadcrumb.label")}"><ol>
      <li><a href="#/library">${tx("nav.library")}</a></li>
      <li>${review ? `<a href="#/recipe/${encodeURIComponent(id)}">${user(r.name, r.lang)}</a>` : `<span aria-current="page">${user(r.name, r.lang)}</span>`}</li>
      ${review ? `<li><span aria-current="page">${tx("nav.review")}</span></li>` : ""}
    </ol></nav>`;
  }

  function saveErrorBanner() {
    if (!store.saveError) return "";
    return `<div class="banner banner-danger" role="alert" aria-labelledby="save-error-h">
      <h2 id="save-error-h" tabindex="-1" data-key="save-error">${tx("save.error.title")}</h2>
      <p>${tx("save.error.body")}</p>
      <p><button type="button" class="btn" data-action="save" data-key="save-retry">${tx("save.error.retry")}</button></p>
    </div>`;
  }

  function statsSection(r) {
    const stated = r.stated || {}; const slim = timelineFirst(); // one strip above the timeline; same facts, shorter
    const cards = STATS.map((key) => {
      const s = statState(r, key);
      let state;
      if (s.kind === "notEnabled") state = `<span class="state state-unavailable"><span aria-hidden="true">⊘</span> ${tx(slim ? "stat.slim.notEnabled" : "stat.notEnabled")}</span>`;
      else if (s.kind === "noInput") state = `<span class="state state-unavailable"><span aria-hidden="true">–</span> ${tx("stat.noInput")}</span>`;
      else if (s.kind === "missing") state = `<span class="state state-missing"><span aria-hidden="true">!</span> ${tx("stat.missing", { list: s.names.join(t("list.comma")) })}</span>`;
      else state = `<span class="state state-sim"><span aria-hidden="true">◇</span> ${tx(slim ? "stat.slim.notConnected" : "stat.notConnected")}</span>`;
      const value = stated[key]
        ? `<span class="stat-value">${esc(stated[key])}${key === "abv" ? esc(t("unit.percent")) : ""}</span> <span class="badge badge-neutral">${tx(slim ? "stat.slim.stated" : "stat.statedBadge")}</span>`
        : `<span class="stat-value stat-empty" aria-hidden="true">–</span><span class="sr-only">${tx("stat.noValue")}</span>`;
      return `<li class="stat">
        <h3 class="stat-label">${tx(`stat.${key}`)}</h3>
        <p class="stat-stated">${value}</p>
        <p class="stat-calc">${state}</p>
        <details><summary>${tx("stat.why")}</summary><p>${tx(`stat.why.${s.kind}`)}</p>${stated[key] ? `<p>${tx("stat.why.stated")}</p>` : ""}</details>
      </li>`;
    }).join("");
    return `<section aria-labelledby="stats-h" class="stats-section">
      <h2 id="stats-h" class="sr-only">${tx("stats.title")}</h2>
      <ul class="stats">${cards}</ul></section>`;
  }

  const KINDS = ["fermentable", "hop", "culture", "water_agent", "other"];
  function keyProperty(i) {
    if (i.kind === "fermentable") return ["color", "potential"];
    if (i.kind === "hop") return ["alpha"];
    return [];
  }

  // "pounds (lb)"; a unit whose name is its symbol ("IBU") is named once.
  function unitLabel(u) {
    const long = t(`unit.${u}.long`, { count: 2 }); const short = t(`unit.${u}.short`, { count: 2 });
    return esc(long === short ? long : `${long} (${short})`);
  }

  // Unit options grouped by what they measure (Weight, Volume, Count); only
  // the dimensions this ingredient may use. `current` is always offered.
  // For an existing amount (`from` given), group labels say what choosing a
  // unit does: convert (same dimension) or ask for a new quantity.
  function unitOptions(dims, current, from) {
    return dims.map((d) => {
      const units = UNITS[d].slice(); if (current && dimensionOf(current) === d && !units.includes(current)) units.push(current);
      const group = t(`dimension.group.${d}`);
      const label = !from ? group : t(d !== "count" && dimensionOf(from) === d ? "unit.group.convert" : "unit.group.reenter", { group });
      return `<optgroup label="${esc(label)}">${units.map((u) =>
        `<option value="${esc(u)}"${u === current ? " selected" : ""}>${unitLabel(u)}</option>`).join("")}</optgroup>`;
    }).join("");
  }

  // Quantity and unit: two controls, grouped under the addition's name (§3.9).
  function amountField(id, a, name, stageName, kind, extraClass = "") {
    const pre = extraClass ? "i-" : "";
    const key = `amt-${pre}${a.id}`; const ukey = `unit-${pre}${a.id}`; const gid = `grp-${pre}${a.id}`;
    const err = store.fieldErrors[key]; const pending = store.pendingUnit[key];
    const describe = [err ? `${key}-err` : "", pending ? `${key}-pending` : "", "amount-hint"].filter(Boolean).join(" ");
    return `<div class="amount ${extraClass}" role="group" aria-labelledby="${gid}">
      <span id="${gid}" class="sr-only">${tx("field.amountOf", { name, stage: stageName })}</span>
      <span class="amount-inline"><input type="text" inputmode="decimal" class="input-amount${err ? " is-invalid" : ""}" value="${esc(err ? err.text : pending ? "" : a.amount.v)}"
        data-commit="amount" data-addition="${esc(a.id)}" data-key="${key}" data-recipe="${esc(id)}"
        aria-label="${tx("field.quantity")}" aria-describedby="${describe}"
        ${err ? 'aria-invalid="true"' : ""} spellcheck="false" autocomplete="off">
      <select class="input-unit" data-commit="unit" data-addition="${esc(a.id)}" data-key="${ukey}" data-recipe="${esc(id)}"
        aria-label="${tx("field.unit")}">${unitOptions(dimsFor(kind), pending || a.amount.u, a.amount.u)}</select></span>
      ${pending ? `<p class="field-note" id="${key}-pending"><span aria-hidden="true">→</span> ${tx("amount.pendingUnit", { before: qty(a.amount), unit: t(`unit.${pending}.long`, { count: 2 }) })}</p>` : ""}
      ${err ? `<p class="field-error" id="${key}-err"><span aria-hidden="true">✕</span> ${esc(err.message)}</p>` : ""}
    </div>`;
  }

  function ingredientsSection(id, r) {
    const groups = KINDS.map((kind) => {
      const rows = r.additions.filter((a) => ing(r, a.ing).kind === kind);
      if (!rows.length) return "";
      const body = rows.map((a) => {
        const i = ing(r, a.ing); const s = stg(r, a.stage);
        const selected = Boolean(store.selection && store.selection.type === "addition" && store.selection.id === a.id);
        const props = keyProperty(i).map((p) => i.props[p]
          ? `<span class="prop">${esc(qty(i.props[p]))}</span>`
          : `<span class="badge badge-missing"><span aria-hidden="true">!</span> ${tx("prop.missing", { property: t(`prop.${p}`) })}</span>`).join(" ");
        return `<tr class="${selected ? "is-selected" : ""}">
          <th scope="row"><button type="button" class="link-btn" data-action="select" data-type="addition" data-id="${esc(a.id)}" data-key="ing-${esc(a.id)}"
            aria-pressed="${selected}">${user(i.name, r.lang)}</button></th>
          <td>${amountField(id, a, i.name, s.name, i.kind)}</td>
          <td><select data-commit="stage" data-addition="${esc(a.id)}" data-recipe="${esc(id)}" data-key="stg-${esc(a.id)}"
            aria-label="${esc(t("field.stageOf", { name: i.name }))}">${r.stages.map((x) => `<option value="${esc(x.id)}"${x.id === a.stage ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></td>
          <td>${a.timing ? user(a.timing, r.lang) : `<span class="muted">${tx("value.none")}</span>`}</td>
          <td>${props || `<span class="muted">${tx("value.notApplicable")}</span>`}</td>
          <td><button type="button" class="btn btn-small btn-quiet" data-action="remove" data-addition="${esc(a.id)}" data-key="rm-${esc(a.id)}"
            aria-label="${esc(t("action.removeNamed", { name: i.name, stage: s.name }))}">${tx("action.remove")}</button></td>
        </tr>`;
      }).join("");
      return `<h3 class="group-h" id="g-${kind}">${tx(`kind.${kind}`, { count: 2 })} <span class="muted">(${esc(rows.length)})</span></h3>
        <div class="table-wrap"><table class="data editable" aria-labelledby="g-${kind}">
          <thead><tr><th scope="col">${tx("col.ingredient")}</th><th scope="col">${tx("col.amount")}</th><th scope="col">${tx("col.stage")}</th>
          <th scope="col">${tx("col.timing")}</th><th scope="col">${tx(`col.keyProperty.${kind}`)}</th><th scope="col"><span class="sr-only">${tx("col.actions")}</span></th></tr></thead>
          <tbody>${body}</tbody></table></div>`;
    }).join("");
    return `<section class="panel" aria-labelledby="ing-h">
      <div class="section-head"><h2 id="ing-h">${tx("ingredients.title")}</h2>
        <button type="button" class="btn" data-action="add-ingredient" data-key="add-ingredient">${tx("ingredients.add")}</button></div>
      <p class="hint" id="amount-hint">${tx("amount.hint")}</p>
      ${groups || `<div class="empty"><p>${tx("ingredients.empty")}</p></div>`}
    </section>`;
  }

  // ----- Process temperature timeline (§3.8): another view of the draft. -----
  const isColumnSelected = (c) => !!store.selection && store.selection.type === (c.step ? "step" : "stage") && store.selection.id === c.id;
  const selectedColumn = (r) => columnsOf(r).find(isColumnSelected) || null;
  // `temps` defaults to the columns' own; `floor` is a scale the result must
  // still cover, so the axis only grows while a point is dragged past its end.
  function timelineScale(cols, temps = cols.map((c) => c.t.temp), floor = null) {
    const u = unitPrefs.values.temperature;
    const all = temps.filter(Boolean).flatMap((x) => [x.lo, x.hi].filter((v) => v != null).map((v) => convertScale(v, x.u, u)));
    if (!all.length) return null;
    // Headroom at both ends, so a point can be dragged past the current values.
    let lo = Math.floor((Math.min(...all) - 5) / 10) * 10; let hi = Math.ceil((Math.max(...all) + 5) / 10) * 10;
    if (hi - lo < 40) { const mid = Math.round((hi + lo) / 20) * 10; lo = mid - 20; hi = mid + 20; }
    if (floor) { lo = Math.min(lo, floor.lo); hi = Math.max(hi, floor.hi); }
    const step = [10, 20, 25, 50, 100].find((x) => (hi - lo) / x <= 6) || 200;
    const ticks = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    const y = (v) => ((hi - v) / (hi - lo)) * 100;
    return { u, lo, hi, ticks, y, top: (x) => y(convertScale(x.hi ?? x.lo, x.u, u)), bottom: (x) => y(convertScale(x.lo, x.u, u)) };
  }
  // Each step is held at its temperature for its duration: a flat line across
  // its column, or a band for a range. A dashed line joins one step to the
  // next, because how fast the temperature changes between them isn't given.
  // A missing temperature has neither.
  function timelineLines(temps, scale, edges) {
    const f = (v) => v.toFixed(3);
    const at = temps.map((x, i) => {
      if (!x) return null;
      const { l, r } = edges[i]; const pad = Math.min(1.2, (r - l) * 0.08);
      return { a: l + pad, b: r - pad, y: (scale.top(x) + scale.bottom(x)) / 2, top: scale.top(x), bottom: scale.bottom(x), range: x.hi != null };
    });
    let out = "";
    at.forEach((p, i) => {
      if (!p) return;
      if (p.range) out += `<rect class="tl-band" data-i="${i}" x="${f(p.a)}" width="${f(p.b - p.a)}" y="${f(p.top)}" height="${f(Math.max(0.6, p.bottom - p.top))}"/>`;
      out += `<line class="tl-hold" data-i="${i}" x1="${f(p.a)}" x2="${f(p.b)}" y1="${f(p.y)}" y2="${f(p.y)}"/>`;
      const q = at[i + 1];
      if (q) out += `<line class="tl-join" x1="${f(p.b)}" x2="${f(q.a)}" y1="${f(p.y)}" y2="${f(q.y)}"/>`;
    });
    return out;
  }
  // Column widths. Equal, except with the timeline first: there a stage needs
  // room for its ingredients, and the boil for its time marks.
  function columnWidths(cols) {
    return cols.map((c) => (!timelineFirst() ? 1 : Math.max(1, (c.stage.kind === "boil" ? 2.2 : c.stage.kind === "packaging" ? 1.25 : 1.6) / Math.max(1, c.stage.steps.length))));
  }
  // Each column's start and end, as a percentage of the plot's width.
  function columnEdges(widths) {
    const total = widths.reduce((a, b) => a + b, 0); let x = 0;
    return widths.map((w) => { const l = (x / total) * 100; x += w; return { l, r: (x / total) * 100 }; });
  }
  const gridLines = (scale) => scale.ticks.map((v) => `<line x1="0" x2="100" y1="${scale.y(v)}" y2="${scale.y(v)}"/>`).join("");
  const axisLabels = (scale, unit) => `${scale ? scale.ticks.map((v) => `<span style="inset-block-start:${scale.y(v)}%">${v}</span>`).join("") : ""}<span class="tl-unit">${esc(unit)}</span>`;
  const pointLabel = (x) => shownTemp(x) || valueText(x);

  function timelinePanel(id, r) {
    const cols = columnsOf(r); const n = cols.length; const main = timelineFirst();
    if (!n) return "";
    const widths = columnWidths(cols); const edges = columnEdges(widths);
    const scale = timelineScale(cols); const sel = selectedColumn(r);
    const relStage = store.selection && store.selection.type === "addition" ? (add(r, store.selection.id) || {}).stage
      : store.selection && store.selection.type === "stage" ? store.selection.id : null;
    const unit = t(`unit.${unitPrefs.values.temperature}.short`);
    const runs = [];
    for (const c of cols) { const g = stageGroup(c.stage); const last = runs[runs.length - 1]; if (last && last.g === g) last.n++; else runs.push({ g, n: 1 }); }
    const body = cols.map((c, i) => {
      const x = c.t.temp; const isSel = isColumnSelected(c);
      const name = t("timeline.point", { n: i + 1, total: n, name: columnName(c), temp: x ? [valueText(x), shownTemp(x)].filter(Boolean).join(t("list.comma")) : t("timeline.notGiven"), dur: valueText(c.t.dur) });
      const attrs = `data-action="tl-point" data-type="${c.step ? "step" : "stage"}" data-id="${esc(c.id)}" data-tl="${i}" data-key="tp-${esc(c.id)}"
        tabindex="${(sel ? isSel : i === 0) ? 0 : -1}" aria-pressed="${isSel}" aria-label="${esc(name)}"`;
      return `<div class="tl-col${isSel ? " is-selected" : ""}${!isSel && relStage === c.stage.id ? " is-related" : ""}">${!x
        ? `<button type="button" class="tl-gap" ${attrs}><span aria-hidden="true">?</span> ${tx(main ? "timeline.gapShort" : "timeline.gap")}</button>`
        : `<button type="button" class="tl-point" ${attrs} style="inset-block-start:${(scale.top(x) + scale.bottom(x)) / 2}%"><span class="tl-dot"></span><span class="tl-temp">${esc(pointLabel(x))}</span></button>`}</div>`;
    }).join("");
    const tableButton = `<button type="button" class="btn btn-small" data-action="tl-table" data-key="tl-table" aria-expanded="${store.timelineTable}">${tx("timeline.asTable")}</button>`;
    return `<div class="tl${main ? " is-main" : ""}" role="group" aria-labelledby="tl-h" style="--tl-n:${widths.reduce((a, b) => a + b, 0).toFixed(3)};--tl-cols:${widths.map((w) => `minmax(0,${w.toFixed(3)}fr)`).join(" ")}">
      ${main ? "" : `<div class="section-head"><h3 id="tl-h" class="group-h">${tx("timeline.title")}</h3>
        ${tableButton}</div>`}
      <p class="hint" id="tl-hint">${tx(main ? "timeline.hintMain" : "timeline.hint")}</p>
      <div class="table-wrap tl-scroll"><div class="tl-frame">
        <div class="tl-bands">${runs.map((g) => `<span style="grid-column:span ${g.n}">${tx(`timeline.group.${g.g}`)}</span>`).join("")}</div>
        ${main ? `<div class="tl-stages">${r.stages.map((s, i) => { const on = !!store.selection && store.selection.type === "stage" && store.selection.id === s.id;
          return `<button type="button" class="tl-stage${on ? " is-selected" : ""}" style="grid-column:span ${Math.max(1, s.steps.length)}" data-action="tl-select" data-type="stage" data-id="${esc(s.id)}" data-key="tstage-${esc(s.id)}"
            aria-pressed="${on}" aria-label="${esc(t("stage.label", { n: i + 1, total: r.stages.length, name: s.name, count: additionsIn(r, s).length }))}">${user(s.name, r.lang)}</button>`; }).join("")}</div>` : ""}
        <div class="tl-axis" aria-hidden="true">${axisLabels(scale, unit)}</div>
        <div class="tl-plot">
          ${scale ? `<svg class="tl-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <g class="tl-grid">${gridLines(scale)}</g><g class="tl-line">${timelineLines(cols.map((c) => c.t.temp), scale, edges)}</g></svg>` : ""}
          ${body}</div>
        <div class="tl-names" aria-hidden="true">${cols.map((c) => `<div>${main ? "" : `<strong>${user(c.stage.name, r.lang)}</strong>`}${c.step && c.step.name ? `<span>${user(c.step.name, r.lang)}</span>` : ""}
          <span class="tl-dur">${esc(c.t.dur ? valueText(c.t.dur) : t("timeline.durMissing"))}</span></div>`).join("")}</div>
        ${main ? timelineLane(r) : ""}
      </div></div>
      <p class="hint">${tx(main ? "timeline.captionMain" : "timeline.caption")}</p>
      ${main ? `<p>${tableButton}</p>` : sel ? processEditor(id, r, sel) : `<p class="hint">${tx("timeline.selectHint")}</p>`}
      ${store.timelineTable ? `<div class="table-wrap"><table class="data"><caption>${tx("timeline.tableCaption")}</caption>
        <thead><tr><th scope="col">${tx("timeline.col.step")}</th><th scope="col">${tx("timeline.temp")}</th><th scope="col">${tx("timeline.dur")}</th><th scope="col">${tx("timeline.col.group")}</th></tr></thead>
        <tbody>${cols.map((c) => `<tr><th scope="row">${user(columnName(c), r.lang)}</th><td>${esc(valueText(c.t.temp))}${shownTemp(c.t.temp) ? ` <span class="muted">(${esc(shownTemp(c.t.temp))})</span>` : ""}</td>
          <td>${esc(valueText(c.t.dur))}</td><td>${tx(`timeline.group.${stageGroup(c.stage)}`)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    </div>`;
  }

  // The ingredient lane: each stage's additions as buttons, under its columns.
  const CHIPS = 5;
  const boilMarks = (s) => { const total = boilMinutes(s); return total ? (a) => { const m = minutesBefore(a.timing); return m == null || m > total ? null : ((total - m) / total) * 100; } : null; };
  function timelineLane(r) {
    const picked = store.selection && store.selection.type === "addition" ? store.selection.id : null;
    const firstChip = r.stages.map((s) => additionsIn(r, s)[0]).find(Boolean);
    return `<div class="tl-lane">${r.stages.map((s) => {
      const all = additionsIn(r, s); const open = store.moreChips[s.id] || all.length <= CHIPS + 1 || all.slice(CHIPS).some((a) => a.id === picked);
      const shown = open ? all : all.slice(0, CHIPS);
      const at = boilMarks(s);
      const ruler = at && all.some((a) => at(a) != null) ? `<div class="tl-ruler" aria-hidden="true"><div class="tl-ruler-line">${all.filter((a) => at(a) != null).map((a) =>
          `<span class="tl-mark${a.id === picked ? " is-on" : ""}" data-mark="${esc(a.id)}" data-stage="${esc(s.id)}" style="inset-inline-start:${at(a).toFixed(2)}%"><i></i></span>`).join("")}<span class="tl-mark-tip" hidden></span></div>
          <div class="tl-ruler-ends"><span>${tx("timeline.boilStart", { n: Number(boilMinutes(s).toPrecision(4)) })}</span><span>${tx("timeline.boilEnd")}</span></div></div>` : "";
      return `<div class="tl-cell" role="group" aria-label="${esc(t("timeline.laneOf", { name: s.name }))}" style="grid-column:span ${Math.max(1, s.steps.length)}">${ruler}
        ${shown.length ? `<ul>${shown.map((a) => { const i = ing(r, a.ing); const on = a.id === picked; const near = shownIn(a.amount, unitPrefs.values[KIND_CATEGORY[i.kind]]);
          return `<li><button type="button" class="tl-chip${on ? " is-selected" : ""}" data-action="tl-select" data-type="addition" data-id="${esc(a.id)}" data-chip="1" data-key="chip-${esc(a.id)}"
            tabindex="${(picked ? on : firstChip && firstChip.id === a.id) ? 0 : -1}" aria-pressed="${on}"
            aria-label="${esc(t("timeline.chip", { name: i.name, kind: t(`kind.${i.kind}`, { count: 1 }), amount: [qty(a.amount), near].filter(Boolean).join(t("list.comma")), timing: a.timing || t("timeline.noTiming") }))}">
            <span class="tl-chip-name">${user(i.name, r.lang)}</span><span class="tl-chip-sub"><bdi>${esc(near || qty(a.amount))}</bdi>${a.timing ? ` · ${user(a.timing, r.lang)}` : ""}</span></button></li>`; }).join("")}</ul>` : `<p class="tl-none">${tx("timeline.noIngredients")}</p>`}
        ${all.length > CHIPS + 1 && !all.slice(CHIPS).some((a) => a.id === picked) ? `<button type="button" class="btn btn-small btn-quiet" data-action="tl-more" data-id="${esc(s.id)}" data-key="more-${esc(s.id)}" aria-expanded="${open}">${open ? tx("timeline.fewer") : tx("timeline.more", { count: all.length - CHIPS })}</button>` : ""}
        <div class="tl-add">
          <button type="button" class="btn btn-small" data-action="add-ingredient" data-stage="${esc(s.id)}" data-key="tadd-${esc(s.id)}" aria-label="${esc(t("timeline.addIngredientTo", { name: s.name }))}"><span aria-hidden="true">+</span> ${tx("timeline.addIngredient")}</button>
          <button type="button" class="btn btn-small" data-action="add-step" data-stage="${esc(s.id)}" data-key="tstep-${esc(s.id)}" aria-label="${esc(t("timeline.addStepTo", { name: s.name }))}"><span aria-hidden="true">+</span> ${tx("timeline.addStep")}</button></div></div>`;
    }).join("")}</div>`;
  }

  // The timeline as the main view, or its empty state with a way to start.
  function timelineSection(id, r) {
    return `<section class="panel tl-main" aria-labelledby="tl-h">
      <div class="section-head"><h2 id="tl-h">${tx("timeline.mainTitle")}</h2>
        <button type="button" class="btn" data-action="add-stage" data-key="add-stage">${tx("process.addStage")}</button></div>
      ${r.stages.length ? timelinePanel(id, r) : `<div class="empty"><p>${tx("timeline.empty")}</p>
        <div class="button-row tl-outlines">${Object.keys(OUTLINES).map((k) => `<button type="button" class="btn" data-action="outline" data-outline="${k}" data-key="outline-${k}">${tx(`outline.${k}`)}</button>`).join("")}</div>
        <p class="hint">${tx("timeline.emptyNote")}</p></div>`}
    </section>`;
  }
  // Stage kinds only: no temperature, duration or ingredient is filled in.
  const OUTLINES = { allGrain: ["mash", "boil", "fermentation", "packaging"], extract: ["boil", "fermentation", "packaging"] };

  // Temperature and duration of one column. Shown under the timeline, or in
  // the inspector when the timeline is hidden, so there is one set of fields.
  const defaultProcessUnit = (c, f) => (f === "temp" ? unitPrefs.values.temperature : stageGroup(c.stage) === "fermentation" || stageGroup(c.stage) === "conditioning" ? "day" : "min");
  function processEditor(id, r, c, h = "h4", title = null) {
    const field = (f) => {
      const key = `${f}-${c.id}`; const v = c.t[f]; const err = store.fieldErrors[key];
      const u = v ? v.u : store.pendingUnit[key] || defaultProcessUnit(c, f);
      return `<div class="field" role="group" aria-labelledby="${key}-l"><span class="label" id="${key}-l">${tx(`timeline.${f}`)}</span>
        <span class="amount-inline"><input type="text" class="input-amount${err ? " is-invalid" : ""}" value="${esc(err ? err.text : v ? rangeText(v) : "")}" placeholder="${tx("timeline.notGiven")}"
          data-commit="process" data-field="${f}" data-target="${esc(c.id)}" data-recipe="${esc(id)}" data-key="${key}" aria-label="${tx(`timeline.${f}`)}"
          aria-describedby="${err ? `${key}-err ` : ""}${key}-hint" ${err ? 'aria-invalid="true"' : ""} spellcheck="false" autocomplete="off">
        <select class="input-unit" data-commit="process-unit" data-field="${f}" data-target="${esc(c.id)}" data-recipe="${esc(id)}" data-key="${key}-u" aria-label="${tx(`timeline.${f}Unit`)}">
          ${(f === "temp" ? TEMP_UNITS : Object.keys(DUR_MINUTES)).map((x) => `<option value="${x}"${x === u ? " selected" : ""}>${unitLabel(x)}</option>`).join("")}</select></span>
        ${err ? `<p class="field-error" id="${key}-err"><span aria-hidden="true">✕</span> ${esc(err.message)}</p>` : ""}
        <p class="hint" id="${key}-hint">${f === "temp" && shownTemp(v) ? `${tx("units.inYours", { value: shownTemp(v) })}. ` : ""}${tx(`timeline.${f}Hint`)}</p></div>`;
    };
    return `<div class="tl-editor" role="group" aria-labelledby="tl-e-h"><${h} id="tl-e-h">${title ? esc(title) : user(columnName(c), r.lang)}</${h}>
      <div class="tl-fields">${field("temp")}${field("dur")}</div><p class="hint">${tx("timeline.noEffect")}</p></div>`;
  }
  const stepList = (r, s) => `<ol class="steps">${s.steps.map((x) => {
    const on = !!store.selection && store.selection.type === "step" && store.selection.id === x.id;
    return `<li${on ? ' class="is-selected-step"' : ""}><button type="button" class="link-btn" data-action="select" data-type="step" data-id="${esc(x.id)}" data-key="step-${esc(x.id)}" aria-pressed="${on}">${user(stepText(x), r.lang)}</button></li>`;
  }).join("")}</ol>`;

  function processSection(id, r) {
    const total = r.stages.length;
    const selectedStage = store.selection && store.selection.type === "stage" ? store.selection.id : null;
    const highlight = store.selection && store.selection.type === "addition" ? (add(r, store.selection.id) || {}).stage
      : store.selection && store.selection.type === "step" ? (columnOf(r, store.selection.id) || { stage: {} }).stage.id : null;
    const label = (s, n) => t("stage.label", { n: n + 1, total, name: s.name, count: r.additions.filter((a) => a.stage === s.id).length });
    const graph = store.graph && total ? `<div class="graph" role="group" aria-labelledby="graph-h">
        <h3 id="graph-h" class="group-h">${tx("graph.title")} <span class="badge badge-sim">${tx("sim.badge")}</span></h3>
        <p class="hint">${tx("graph.note")}</p>
        <ol class="graph-flow">${r.stages.map((s, n) => `<li>
          <button type="button" class="node${selectedStage === s.id ? " is-selected" : ""}${highlight === s.id ? " is-related" : ""}"
            data-action="select" data-type="stage" data-id="${esc(s.id)}" data-graph="1" data-key="node-${esc(s.id)}"
            tabindex="${(selectedStage ? selectedStage === s.id : n === 0) ? 0 : -1}" aria-pressed="${selectedStage === s.id}"
            aria-label="${esc(label(s, n))}">
            <span class="node-kind">${tx(`stageKind.${s.kind}`)}</span><span class="node-name">${user(s.name, r.lang)}</span>
            <span class="node-count">${tx("stage.additions", { count: r.additions.filter((a) => a.stage === s.id).length })}</span></button>
          ${n < total - 1 ? '<span class="edge" aria-hidden="true">→</span>' : ""}</li>`).join("")}</ol>
      </div>` : "";
    const list = r.stages.map((s, n) => {
      const adds = r.additions.filter((a) => a.stage === s.id);
      const isSel = selectedStage === s.id;
      return `<li class="stage-item${isSel ? " is-selected" : ""}${highlight === s.id ? " is-related" : ""}">
        <div class="stage-head">
          <h3><button type="button" class="link-btn" data-action="select" data-type="stage" data-id="${esc(s.id)}" data-key="stage-${esc(s.id)}"
            aria-pressed="${isSel}"><span class="stage-n">${esc(n + 1)}.</span> ${user(s.name, r.lang)}</button>
            <span class="muted stage-kind">${tx(`stageKind.${s.kind}`)}</span></h3>
          <div class="stage-actions">
            <button type="button" class="btn btn-small" data-action="move-stage" data-stage="${esc(s.id)}" data-dir="-1" data-key="up-${esc(s.id)}"
              ${n === 0 ? 'aria-disabled="true"' : ""} aria-label="${esc(t("stage.moveEarlierNamed", { name: s.name }))}">${tx("stage.moveEarlier")}</button>
            <button type="button" class="btn btn-small" data-action="move-stage" data-stage="${esc(s.id)}" data-dir="1" data-key="down-${esc(s.id)}"
              ${n === total - 1 ? 'aria-disabled="true"' : ""} aria-label="${esc(t("stage.moveLaterNamed", { name: s.name }))}">${tx("stage.moveLater")}</button>
          </div>
        </div>
        ${s.steps.length ? stepList(r, s)
          : s.temp || s.dur ? `<p class="stage-adds">${user(stepText(s), r.lang)}</p>` : s.kind === "mash" ? `<p class="missing-line"><span aria-hidden="true">!</span> ${tx("stage.noSteps")}</p>` : ""}
        ${adds.length ? `<p class="stage-adds"><span class="muted">${tx("stage.additions", { count: adds.length })}:</span>
          ${adds.map((a) => `${user(ing(r, a.ing).name, r.lang)} ${esc(qty(a.amount))}`).join(t("list.comma"))}</p>` : ""}
      </li>`;
    }).join("");
    return `<section class="panel" aria-labelledby="proc-h">
      <div class="section-head"><h2 id="proc-h">${tx(timelineFirst() ? "process.listTitle" : "process.title")}</h2>
        ${timelineFirst() ? "" : `<label class="switch"><input type="checkbox" data-input="timeline" data-key="timeline-toggle" ${store.timeline ? "checked" : ""}> ${tx("process.showTimeline")}</label>`}
        <label class="switch"><input type="checkbox" data-input="graph" data-key="graph-toggle" ${store.graph ? "checked" : ""}> ${tx("process.showGraph")}</label>
        ${timelineFirst() ? "" : `<button type="button" class="btn" data-action="add-stage" data-key="add-stage">${tx("process.addStage")}</button>`}</div>
      ${store.timeline && !timelineFirst() ? timelinePanel(id, r) : ""}
      ${graph}
      ${total ? `<ol class="stage-list" aria-label="${tx("process.listLabel")}">${list}</ol>` : `<div class="empty"><p>${tx("process.empty")}</p></div>`}
    </section>`;
  }

  function notesSection(r) {
    if (!r.notes.length) return "";
    return `<section class="panel" aria-labelledby="notes-h"><h2 id="notes-h">${tx("notes.title")}</h2>
      ${r.notes.map((n) => `<p class="note">${user(n.text, r.lang)}</p>`).join("")}</section>`;
  }

  // Where an ingredient goes and when: editable beside the timeline.
  function additionPlace(id, r, a, i, s) {
    const key = `time-${a.id}`; const err = store.fieldErrors[key]; const boil = s.kind === "boil";
    const m = boil ? minutesBefore(a.timing) : null;
    return `<div class="field"><label for="stg-i">${tx("field.stage")}</label>
        <select id="stg-i" data-commit="stage" data-addition="${esc(a.id)}" data-recipe="${esc(id)}" data-key="stg-i-${esc(a.id)}">${r.stages.map((x) => `<option value="${esc(x.id)}"${x.id === a.stage ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="${key}">${tx(boil ? "timing.boilLabel" : "col.timing")}</label>
        <input id="${key}" type="text" value="${esc(err ? err.text : m != null ? m : a.timing || "")}" lang="${esc(r.lang)}" dir="auto" data-commit="timing" data-addition="${esc(a.id)}" data-recipe="${esc(id)}" data-key="${key}"
          aria-describedby="${err ? `${key}-err ` : ""}${key}-hint" ${err ? 'aria-invalid="true" class="is-invalid"' : ""} autocomplete="off">
        ${err ? `<p class="field-error" id="${key}-err"><span aria-hidden="true">✕</span> ${esc(err.message)}</p>` : ""}
        <p class="hint" id="${key}-hint">${tx(boil ? "timing.boilHint" : "timing.hint")}</p></div>`;
  }
  function stepFields(id, r, c) {
    const s = c.stage; const n = s.steps.indexOf(c.step); const key = `stepname-${c.id}`;
    return `<div class="field"><label for="${key}">${tx("step.name")} <span class="muted">${tx("field.optional")}</span></label>
        <input id="${key}" type="text" value="${esc(c.step.name || "")}" lang="${esc(r.lang)}" dir="auto" data-commit="step-name" data-target="${esc(c.id)}" data-recipe="${esc(id)}" data-key="${key}" autocomplete="off"></div>
      ${processEditor(id, r, c, "h3", t("inspector.processValues"))}
      <div class="button-row">
        <button type="button" class="btn btn-small" data-action="move-step" data-id="${esc(c.id)}" data-dir="-1" data-key="step-up" ${n === 0 ? 'aria-disabled="true"' : ""}>${tx("stage.moveEarlier")}</button>
        <button type="button" class="btn btn-small" data-action="move-step" data-id="${esc(c.id)}" data-dir="1" data-key="step-down" ${n === s.steps.length - 1 ? 'aria-disabled="true"' : ""}>${tx("stage.moveLater")}</button>
        <button type="button" class="btn btn-small" data-action="add-step" data-stage="${esc(s.id)}" data-after="${esc(c.id)}" data-key="step-after">${tx("step.addAfter")}</button>
        <button type="button" class="btn btn-small" data-action="remove-step" data-id="${esc(c.id)}" data-key="step-rm">${tx("step.remove")}</button></div>`;
  }

  function inspector(id, r) {
    const sel = store.selection;
    let body;
    if (sel && sel.type === "addition" && add(r, sel.id)) {
      const a = add(r, sel.id); const i = ing(r, a.ing); const s = stg(r, a.stage);
      const props = keyProperty(i).map((p) => {
        const key = `prop-${i.id}-${p}`; const err = store.fieldErrors[key]; const v = i.props[p];
        const base = findRecipe(id); const bi = ing(base, i.id); const changed = !bi || (bi.props[p] || {}).v !== (v || {}).v;
        const provenance = !v ? t("provenance.unknown") : changed ? t("provenance.entered") : t(`provenance.${base.origin === "owner" ? "imported" : "stated"}`);
        return `<div class="field">
          <label for="${key}">${tx(`prop.${p}`)} <span class="muted">(${tx(`unit.${{ color: v && v.u === "SRM" ? "SRM" : "degL", potential: "ppg", alpha: "%" }[p]}.short`)})</span></label>
          <input id="${key}" type="text" inputmode="decimal" value="${esc(err ? err.text : v ? v.v : "")}" placeholder="${tx("value.unknown")}"
            data-commit="property" data-ingredient="${esc(i.id)}" data-property="${p}" data-unit="${v ? esc(v.u) : { color: "degL", potential: "ppg", alpha: "%" }[p]}"
            data-recipe="${esc(id)}" data-key="${key}" aria-describedby="${key}-prov${err ? ` ${key}-err` : ""}" ${err ? 'aria-invalid="true" class="is-invalid"' : ""} autocomplete="off">
          ${err ? `<p class="field-error" id="${key}-err"><span aria-hidden="true">✕</span> ${esc(err.message)}</p>` : ""}
          <p class="provenance" id="${key}-prov">${!v ? '<span aria-hidden="true">!</span> ' : ""}${esc(provenance)}</p>
        </div>`;
      }).join("");
      body = `<h2 id="insp-h">${user(i.name, r.lang)}</h2>
        <p class="muted">${tx(`kind.${i.kind}`, { count: 1 })} · ${tx("inspector.catalogNone")}</p>
        <h3>${tx("inspector.thisAddition")}</h3>
        <div class="field"><span class="label">${tx("field.amount")}</span>${amountField(id, a, i.name, s.name, i.kind, "in-inspector")}
          ${shownIn(a.amount, unitPrefs.values[KIND_CATEGORY[i.kind]]) ? `<p class="hint">${tx("units.shownIn", { value: shownIn(a.amount, unitPrefs.values[KIND_CATEGORY[i.kind]]), stored: qty(a.amount) })}</p>` : ""}</div>
        ${timelineFirst() ? additionPlace(id, r, a, i, s) : `<dl class="facts"><dt>${tx("field.stage")}</dt><dd>${user(s.name, r.lang)}</dd><dt>${tx("col.timing")}</dt><dd>${a.timing ? user(a.timing, r.lang) : tx("value.none")}</dd></dl>`}
        ${props ? `<h3>${tx("inspector.properties")}</h3>${props}` : ""}
        <p class="hint">${tx("inspector.unknownNote")}</p>
        ${timelineFirst() ? `<div class="button-row"><button type="button" class="btn btn-small" data-action="remove" data-addition="${esc(a.id)}" data-key="insp-rm">${tx("inspector.removeIngredient")}</button></div>` : ""}`;
    } else if (sel && sel.type === "step" && columnOf(r, sel.id)) {
      const c = columnOf(r, sel.id); const s = c.stage;
      body = `<h2 id="insp-h">${user(columnName(c), r.lang)}</h2>
        <p class="muted">${tx("inspector.stepOf", { n: s.steps.indexOf(c.step) + 1, total: s.steps.length })}</p>
        ${timelineFirst() ? stepFields(id, r, c) : `<p>${user(stepText(c.step), r.lang)}</p>`}
        ${timelineFirst() ? "" : store.timeline ? `<dl class="facts"><dt>${tx("timeline.temp")}</dt><dd>${esc(valueText(c.t.temp))}</dd><dt>${tx("timeline.dur")}</dt><dd>${esc(valueText(c.t.dur))}</dd></dl>
          <p><button type="button" class="btn btn-small" data-action="tl-edit" data-id="${esc(c.id)}" data-key="insp-edit">${tx("timeline.edit")}</button></p>` : processEditor(id, r, c, "h3")}
        <p><button type="button" class="link-btn" data-action="select" data-type="stage" data-id="${esc(s.id)}" data-key="insp-stage">${tx("inspector.showStage", { name: s.name })}</button></p>`;
    } else if (sel && sel.type === "stage" && stg(r, sel.id)) {
      const s = stg(r, sel.id); const n = r.stages.indexOf(s);
      const adds = r.additions.filter((a) => a.stage === s.id);
      body = `<h2 id="insp-h">${user(s.name, r.lang)}</h2>
        <p class="muted">${tx(`stageKind.${s.kind}`)} · ${tx("position", { n: n + 1, total: r.stages.length })}</p>
        <h3>${tx("inspector.steps")}</h3>
        ${s.steps.length ? `<ol class="steps">${s.steps.map((x) => `<li>${timelineFirst() ? `<button type="button" class="link-btn" data-action="tl-select" data-type="step" data-id="${esc(x.id)}" data-key="insp-step-${esc(x.id)}">${user(stepText(x), r.lang)}</button>` : user(stepText(x), r.lang)}</li>`).join("")}</ol>` : timelineFirst() ? "" : `<p class="missing-line"><span aria-hidden="true">!</span> ${tx("stage.noStepsAny")}</p>`}
        ${s.steps.length || (store.timeline && !timelineFirst()) ? "" : processEditor(id, r, columnOf(r, s.id), "h3", timelineFirst() ? t("inspector.processValues") : null)}
        ${timelineFirst() ? `<div class="button-row"><button type="button" class="btn btn-small" data-action="add-step" data-stage="${esc(s.id)}" data-key="insp-add-step">${tx("step.add")}</button></div>` : `<p class="hint">${tx("inspector.stepsNote")}</p>`}
        <h3>${tx("stage.additions", { count: adds.length })}</h3>
        ${adds.length ? `<ul class="plain">${adds.map((a) => `<li><button type="button" class="link-btn" data-action="${timelineFirst() ? "tl-select" : "select"}" data-type="addition" data-id="${esc(a.id)}" data-key="insp-add-${esc(a.id)}">${user(ing(r, a.ing).name, r.lang)}</button> ${esc(qty(a.amount))}</li>`).join("")}</ul>` : `<p class="muted">${tx("value.none")}</p>`}
        <div class="button-row">
          <button type="button" class="btn btn-small" data-action="move-stage" data-stage="${esc(s.id)}" data-dir="-1" data-key="insp-up" ${n === 0 ? 'aria-disabled="true"' : ""}>${tx("stage.moveEarlier")}</button>
          <button type="button" class="btn btn-small" data-action="move-stage" data-stage="${esc(s.id)}" data-dir="1" data-key="insp-down" ${n === r.stages.length - 1 ? 'aria-disabled="true"' : ""}>${tx("stage.moveLater")}</button>
          ${timelineFirst() ? `<button type="button" class="btn btn-small" data-action="remove-stage" data-stage="${esc(s.id)}" data-key="insp-rm-stage" ${adds.length ? 'aria-disabled="true" aria-describedby="rm-stage-note"' : ""}>${tx("stage.remove")}</button>` : ""}
        </div>
        ${timelineFirst() && adds.length ? `<p class="hint" id="rm-stage-note">${tx("stage.removeBlocked")}</p>` : ""}
        <p class="hint">${tx("stage.orderNote")}</p>`;
    } else {
      const err = store.fieldErrors["recipe-name"];
      body = `<h2 id="insp-h">${tx("inspector.recipe")}</h2>
        <div class="field"><label for="recipe-name">${tx("field.name")}</label>
          <input id="recipe-name" type="text" value="${esc(err ? err.text : r.name)}" lang="${esc(r.lang)}" dir="auto" data-commit="name" data-recipe="${esc(id)}" data-key="recipe-name"
            ${err ? 'aria-invalid="true" aria-describedby="recipe-name-err" class="is-invalid"' : ""} autocomplete="off">
          ${err ? `<p class="field-error" id="recipe-name-err"><span aria-hidden="true">✕</span> ${esc(err.message)}</p>` : ""}</div>
        <dl class="facts">
          <dt>${tx("field.beverage")}</dt><dd>${tx("beverage.beer")}</dd>
          <dt>${tx("field.style")}</dt><dd>${r.style ? user(r.style, r.lang) : tx("value.none")}</dd>
          <dt>${tx("field.batchVolume")}</dt><dd>${r.batch ? esc(qty(r.batch)) + (shownIn(r.batch, unitPrefs.values.liquids) ? ` <span class="muted">(${tx("units.inYours", { value: shownIn(r.batch, unitPrefs.values.liquids) })})</span>` : "") : tx("value.unknown")}</dd>
          <dt>${tx("field.equipment")}</dt><dd>${tx("value.noneSelected")}</dd>
          <dt>${tx("field.language")}</dt><dd>${tx("language.en")}</dd>
        </dl>
        <p class="hint">${tx(timelineFirst() ? "inspector.selectHintMain" : "inspector.selectHint")}</p>`;
    }
    return `<aside class="inspector panel" aria-labelledby="insp-h" data-region="inspector">${body}</aside>`;
  }

  // ----- Review -----
  function reviewView(id) {
    const base = findRecipe(id); const changes = diff(id); const r = working(id);
    const groups = ["recipe", "ingredients", "process"].map((g) => {
      const items = changes.filter((c) => c.group === g);
      if (!items.length) return "";
      return `<h3 class="group-h">${tx(`diff.group.${g}`)}</h3><ul class="diff">${items.map((c, n) => {
        const idx = changes.indexOf(c);
        let text;
        if (c.change === "added") text = `<span class="chg chg-added"><span aria-hidden="true">+</span> ${tx("diff.added")}</span> ${c.after ? esc(c.after) : ""}`;
        else if (c.change === "removed") text = `<span class="chg chg-removed"><span aria-hidden="true">−</span> ${tx("diff.removed")}</span> ${c.before ? esc(c.before) : ""}`;
        else text = `${c.field ? `<span class="diff-field">${esc(c.field)}${c.context ? ` (${user(c.context, r.lang)})` : ""}:</span>` : ""}
          <span class="before"><span class="sr-only">${tx("diff.before")} </span>${c.userText ? user(c.before, r.lang) : esc(c.before)}</span>
          <span aria-hidden="true" class="arrow">→</span>
          <span class="after"><span class="sr-only">${tx("diff.after")} </span>${c.userText ? user(c.after, r.lang) : esc(c.after)}</span>`;
        return `<li><span class="diff-label">${user(c.label, r.lang)}</span> ${text}
          ${c.revert ? `<button type="button" class="btn btn-small btn-quiet" data-action="revert" data-index="${idx}" data-key="revert-${idx}"
            aria-label="${esc(t("diff.revertNamed", { name: c.label }))}">${tx("diff.revert")}</button>` : ""}</li>`;
      }).join("")}</ul>`;
    }).join("");
    const proposal = base.proposal;
    return `
      ${breadcrumb(id, true)}
      <div class="view-head"><h1 tabindex="-1">${tx("review.title")}</h1></div>
      ${saveErrorBanner()}
      <section class="panel" aria-labelledby="yours-h">
        <h2 id="yours-h">${tx("review.yours")}</h2>
        ${changes.length ? `<p>${tx(base.revision ? "review.summary" : "review.summaryFirst", { count: changes.length, n: base.revision })}</p>
          ${groups}
          <h3 class="group-h">${tx("review.statsTitle")}</h3>
          <p class="state state-sim"><span aria-hidden="true">◇</span> ${tx("review.statsNote")}</p>
          <div class="field"><label for="rev-note">${tx("review.note")} <span class="muted">${tx("field.optional")}</span></label>
            <textarea id="rev-note" rows="2" data-key="rev-note" lang="${esc(r.lang)}" dir="auto"></textarea></div>
          <div class="button-row">
            <button type="button" class="btn btn-primary" data-action="save" data-key="review-save" aria-keyshortcuts="Control+S">${tx("review.saveAs", { n: base.revision + 1 })}</button>
            <a class="btn" href="#/recipe/${encodeURIComponent(id)}" data-key="keep-editing">${tx("review.keepEditing")}</a>
            <button type="button" class="btn btn-danger" data-action="discard" data-key="discard">${tx("review.discard")}</button>
          </div>`
        : `<div class="empty"><p>${tx(base.revision ? "review.none" : "review.noneNew", { n: base.revision })}</p>
            <a class="btn" href="#/recipe/${encodeURIComponent(id)}" data-key="back-edit">${tx("review.backToEditor")}</a></div>`}
      </section>
      ${proposal ? proposalSection(id, base, proposal, changes.length) : ""}
    `;
  }

  function proposalSection(id, base, p, dirty) {
    return `<section class="panel proposal" aria-labelledby="prop-h">
      <h2 id="prop-h">${tx("proposal.title")} <span class="badge badge-sim">${tx("sim.badge")}</span></h2>
      <p class="muted">${tx("proposal.meta", { date: p.created, n: base.revision })}</p>
      <figure class="rationale"><figcaption>${tx("proposal.rationale")}</figcaption><blockquote>${user(p.rationale, base.lang)}</blockquote></figure>
      <ul class="diff">${p.changes.map((c) => {
        const a = add(base, c.addition); const i = ing(base, a.ing);
        return `<li><span class="diff-label">${user(i.name, base.lang)}</span> <span class="diff-field">${tx("field.amount")}:</span>
          <span class="before"><span class="sr-only">${tx("diff.before")} </span>${esc(qty(c.from))}</span> <span aria-hidden="true" class="arrow">→</span>
          <span class="after"><span class="sr-only">${tx("diff.after")} </span>${esc(qty(c.to))}</span></li>`;
      }).join("")}</ul>
      <p class="state state-sim"><span aria-hidden="true">◇</span> ${tx("review.statsNote")}</p>
      <p class="hint">${tx("proposal.allOrNothing")}</p>
      ${dirty ? `<p class="banner banner-warning" id="prop-blocked"><span aria-hidden="true">!</span> ${tx("proposal.blocked")}</p>` : ""}
      <div class="button-row">
        <button type="button" class="btn btn-primary" data-action="accept-proposal" data-key="accept" ${dirty ? 'aria-disabled="true" aria-describedby="prop-blocked"' : ""}>${tx("proposal.accept")}</button>
        <button type="button" class="btn" data-action="reject-proposal" data-key="reject">${tx("proposal.reject")}</button>
      </div>
    </section>`;
  }

  function notFoundView() {
    return `<h1 tabindex="-1">${tx("notFound.title")}</h1><p>${tx("notFound.body")}</p><p><a class="btn" href="#/library">${tx("notFound.back")}</a></p>`;
  }

  // ---------- actions ----------
  function save(id) {
    const changes = diff(id); const base = findRecipe(id);
    if (!changes.length) { announce(t("status.nothingToSave")); return; }
    if (store.simulateFailure) {
      store.saveError = true;
      store.pendingFocus = "save-error";
      render();
      announce(t("save.error.title"));
      return;
    }
    const d = draftOf(id);
    const saved = clone(d.content);
    saved.revision = base.revision + 1; saved.updated = today; saved.proposal = base.proposal;
    if (saved.origin === "new") saved.origin = "new";
    store.recipes[store.recipes.indexOf(base)] = saved;
    store.drafts.delete(id);
    store.saveError = null;
    announce(t("status.saved", { n: saved.revision, count: changes.length }));
    if (route().view === "review") go(`#/recipe/${encodeURIComponent(id)}`); else render();
  }

  function discard(id) {
    store.lastDiscard = { id, draft: draftOf(id) };
    store.drafts.delete(id);
    store.saveError = null;
    render();
    showUndoDiscard();
  }

  function showUndoDiscard() {
    const bar = document.getElementById("toast");
    bar.hidden = false;
    bar.innerHTML = `<span>${tx("status.discarded")}</span> <button type="button" class="btn btn-small" data-action="undo-discard" data-key="undo-discard">${tx("action.undoDiscard")}</button>
      <button type="button" class="btn btn-small btn-quiet" data-action="dismiss-toast" aria-label="${tx("action.dismissNamed")}">${tx("action.dismiss")}</button>`;
    announce(t("status.discarded"));
    bar.querySelector("button").focus();
  }

  function commitField(el) {
    const id = el.dataset.recipe; const kind = el.dataset.commit; const key = el.dataset.key;
    const r = working(id);
    if (kind === "amount") {
      const a = add(r, el.dataset.addition); const pending = store.pendingUnit[key];
      if (!pending && el.value === a.amount.v) { delete store.fieldErrors[key]; return; }
      // Typing a quantity (with or without a unit) enters a new amount; it never converts.
      const p = parseAmount(el.value, pending || a.amount.u, dimsFor(ing(r, a.ing).kind));
      if (p.error) { store.fieldErrors[key] = { message: p.error, text: el.value }; render(); return; }
      delete store.fieldErrors[key]; delete store.pendingUnit[key];
      if (p.value.v === a.amount.v && p.value.u === a.amount.u) { render(); return; }
      run(id, { op: "set_addition_amount", addition: a.id, amount: p.value, focus: key },
        t("status.amountChanged", { name: ing(r, a.ing).name, before: qty(a.amount), after: qty(p.value) }));
    } else if (kind === "unit") {
      // Existing amount: a unit of the same weight or volume dimension converts,
      // keeping the physical amount. Any other unit asks for a new quantity (§3.9).
      const a = add(r, el.dataset.addition); const qkey = key.replace(/^unit-/, "amt-");
      if (el.value === a.amount.u) { delete store.pendingUnit[qkey]; delete store.fieldErrors[qkey]; store.pendingFocus = key; render(); return; }
      const next = convertAmount(a.amount, el.value);
      if (next) {
        delete store.pendingUnit[qkey];
        run(id, { op: "set_addition_amount", addition: a.id, amount: next, focus: key },
          t("status.converted", { name: ing(r, a.ing).name, before: qty(a.amount), after: qty(next) }));
      } else {
        store.pendingUnit[qkey] = el.value; delete store.fieldErrors[qkey];
        store.pendingFocus = qkey; render();
        announce(t("amount.pendingUnit", { before: qty(a.amount), unit: t(`unit.${el.value}.long`, { count: 2 }) }));
      }
    } else if (kind === "property") {
      const i = ing(r, el.dataset.ingredient); const prop = el.dataset.property; const cur = i.props[prop];
      if (el.value === (cur ? cur.v : "")) { delete store.fieldErrors[key]; return; }
      const p = parseProperty(el.value, prop);
      if (p.error) { store.fieldErrors[key] = { message: p.error, text: el.value }; render(); return; }
      delete store.fieldErrors[key];
      const value = p.clear ? null : { v: p.value, u: el.dataset.unit, origin: "entered" };
      run(id, { op: "set_ingredient_property", ingredient: i.id, property: prop, value, focus: key },
        p.clear ? t("status.propertyCleared", { name: i.name, property: t(`prop.${prop}`) })
          : t("status.propertyChanged", { name: i.name, property: t(`prop.${prop}`), after: qty(value) }));
    } else if (kind === "timing") {
      const a = add(r, el.dataset.addition); const s = stg(r, a.stage); const text = el.value.trim();
      let timing = text || null;
      if (s.kind === "boil" && /^-?[\d.,]+(\s*min(utes)?)?$/i.test(text)) {
        const num = text.replace(/\s*min(utes)?$/i, ""); const total = boilMinutes(s);
        const message = !/^\d+(\.\d+)?$/.test(num) ? t("timing.error.number", { text }) : total && Number(num) > total ? t("timing.error.long", { n: Number(total.toPrecision(4)) }) : null;
        if (message) { store.fieldErrors[key] = { message, text: el.value }; render(); return; }
        timing = t("timing.beforeEnd", { n: Number(num) });
      }
      delete store.fieldErrors[key];
      if (timing === (a.timing || null) || (s.kind === "boil" && minutesBefore(timing) != null && minutesBefore(timing) === minutesBefore(a.timing))) { render(); return; }
      run(id, { op: "set_addition_timing", addition: a.id, timing, focus: key }, t("status.timingChanged", { name: ing(r, a.ing).name, before: a.timing || t("value.none"), after: timing || t("value.none") }));
    } else if (kind === "step-name") {
      const c = columnOf(r, el.dataset.target); const name = el.value.trim();
      if (name === (c.step.name || "")) { render(); return; }
      changeSteps(id, c.stage, (steps) => steps.map((x) => (x.id === c.id ? { ...x, name, tpl: name, text: name } : x)), key, key, t("step.renamed", { before: columnName(c), after: name || t("step.blank") }));
    } else if (kind === "process") {
      const c = columnOf(r, el.dataset.target); const f = el.dataset.field; const cur = c.t[f];
      if (el.value === (cur ? rangeText(cur) : "")) { delete store.fieldErrors[key]; return; }
      const p = parseProcessValue(el.value, f, cur ? cur.u : store.pendingUnit[key] || defaultProcessUnit(c, f));
      if (p.error) { store.fieldErrors[key] = { message: p.error, text: el.value }; render(); return; }
      delete store.fieldErrors[key]; delete store.pendingUnit[key];
      if (sameValue(p.value, cur)) { render(); return; }
      setProcessValue(id, c, f, p.value, key);
    } else if (kind === "process-unit") {
      // As for amounts (§3.9): an existing value converts and stays the same
      // temperature or duration; with no value, this only sets the unit to type in.
      const c = columnOf(r, el.dataset.target); const f = el.dataset.field; const cur = c.t[f]; const vkey = key.replace(/-u$/, "");
      delete store.fieldErrors[vkey];
      if (!cur) { store.pendingUnit[vkey] = el.value; render(); return; }
      const next = convertRange(cur, el.value);
      run(id, { op: "set_process_value", target: c.id, field: f, value: next, focus: key },
        t(`timeline.converted.${f}`, { name: columnName(c), before: valueText(cur), after: valueText(next) }));
    } else if (kind === "name") {
      if (el.value === r.name) { delete store.fieldErrors[key]; return; }
      if (!el.value.trim()) { store.fieldErrors[key] = { message: t("name.error.empty"), text: el.value }; render(); return; }
      delete store.fieldErrors[key];
      run(id, { op: "set_name", name: el.value.trim(), focus: key }, t("status.renamed", { name: el.value.trim() }));
    }
  }

  // Every change to a stage's steps is one command with one undo.
  function changeSteps(id, s, f, focus, backFocus, message) {
    run(id, { op: "set_steps", stage: s.id, value: { steps: f(clone(s.steps)) }, focus, backFocus }, message);
  }
  function addStep(id, stageId, after) {
    const r = working(id); const s = stg(r, stageId);
    store.newCount += 1; const own = s.temp || s.dur;
    const x = { id: `custom-t${store.newCount}`, name: "", tpl: "", text: "" };
    store.selection = { type: "step", id: x.id };
    store.pendingFocus = `stepname-${x.id}`;
    changeSteps(id, s, (steps) => {
      // A stage that had its own temperature or duration keeps it, as its first step.
      if (!steps.length && own) steps.push({ id: `${x.id}-first`, name: "", tpl: "", text: "", ...(s.temp ? { temp: s.temp } : {}), ...(s.dur ? { dur: s.dur } : {}) });
      steps.splice(after ? steps.findIndex((y) => y.id === after) + 1 : steps.length, 0, x); return steps;
    }, `tp-${x.id}`, `tstep-${s.id}`, t("step.added", { name: s.name }));
  }
  function removeStep(id, stepId) {
    const c = columnOf(working(id), stepId); const s = c.stage;
    store.selection = { type: "stage", id: s.id }; store.pendingFocus = `tstage-${s.id}`;
    changeSteps(id, s, (steps) => steps.filter((x) => x.id !== stepId), `tstage-${s.id}`, `tp-${stepId}`, t("step.removed", { name: columnName(c) }));
  }
  function moveStep(id, stepId, dir, key) {
    const c = columnOf(working(id), stepId); const s = c.stage; const from = s.steps.indexOf(c.step);
    changeSteps(id, s, (steps) => { const [x] = steps.splice(from, 1); steps.splice(from + dir, 0, x); return steps; }, key, key, t("step.moved", { name: columnName(c), n: from + dir + 1, total: s.steps.length }));
  }
  function startOutline(id, which) {
    const stages = OUTLINES[which].map((kind) => { store.newCount += 1; return { id: `custom-s${store.newCount}`, kind, name: t(`stageKind.${kind}`), params: null, steps: [] }; });
    store.pendingFocus = `tp-${stages[0].id}`;
    run(id, { op: "set_stages", stages, focus: `tp-${stages[0].id}`, backFocus: `outline-${which}` }, t("outline.added", { count: stages.length }));
  }

  function setProcessValue(id, c, f, value, focus) {
    run(id, { op: "set_process_value", target: c.id, field: f, value, focus },
      t("timeline.changed", { name: columnName(c), field: t(`timeline.${f}`), before: valueText(c.t[f]), after: valueText(value) }));
  }

  // ---------- dragging: optional; the fields do the same (WCAG 2.5.7) ----------
  // A temperature moves in whole degrees of the stored unit, so dragging never
  // changes the unit. Past the top or bottom of the axis, the axis grows. A
  // boil mark moves in whole minutes. One command on release; Escape or a
  // cancelled pointer changes nothing.
  let drag = null; let suppressClick = false;
  function onTimelineDown(e) {
    if (e.button !== 0 || !e.isPrimary || !e.target.closest) return;
    const mark = e.target.closest(".tl-mark");
    if (mark) return onMarkDown(e, mark);
    const el = e.target.closest(".tl-point");
    if (!el) return;
    const id = route().id; const cols = columnsOf(working(id)); const i = Number(el.dataset.tl);
    const scale = timelineScale(cols);
    drag = { kind: "temp", id, el, i, cols, scale, start: scale, from: cols[i].t.temp, to: null, y0: e.clientY, moved: false, cancelled: false, height: el.closest(".tl-plot").clientHeight, pointer: e.pointerId };
    el.setPointerCapture(e.pointerId);
  }
  // Redraws the axis, grid, lines and every point for a scale and a value.
  function showDrag(x) {
    if (drag.kind === "mark") return showMark(x);
    const { el, i, cols } = drag;
    const temps = cols.map((c, n) => (n === i ? x : c.t.temp));
    const scale = timelineScale(cols, temps, drag.start); drag.scale = scale;
    const frame = el.closest(".tl-frame");
    frame.querySelector(".tl-axis").innerHTML = axisLabels(scale, t(`unit.${scale.u}.short`));
    frame.querySelector(".tl-grid").innerHTML = gridLines(scale);
    frame.querySelector(".tl-line").innerHTML = timelineLines(temps, scale, columnEdges(columnWidths(cols)));
    frame.querySelectorAll(".tl-point").forEach((p) => { const v = temps[Number(p.dataset.tl)]; p.style.insetBlockStart = `${(scale.top(v) + scale.bottom(v)) / 2}%`; });
    el.querySelector(".tl-temp").textContent = pointLabel(x);
  }
  function onTimelineMove(e) {
    if (!drag || drag.cancelled || e.pointerId !== drag.pointer) return;
    if (drag.kind === "mark") return onMarkMove(e);
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dy) < 4) return;
    drag.moved = true; drag.el.classList.add("is-dragging");
    const { start, from } = drag;
    const perUnit = from.u === start.u ? 1 : convertScale(1, from.u, start.u) - convertScale(0, from.u, start.u);
    // The same distance always means the same change, at the starting scale.
    const d = Math.round(-((dy / drag.height) * (start.hi - start.lo)) / perUnit);
    const shift = (n) => {
      const snap = (v) => String(Math.round(Number(v) + n));
      // A range moves as a whole and keeps its width.
      const lo = from.hi == null ? snap(from.lo) : String(Number((Number(from.lo) + n).toPrecision(9)));
      return { lo, hi: from.hi == null ? null : String(Number((Number(from.hi) + n).toPrecision(9))), u: from.u };
    };
    drag.to = d ? shift(d) : from;
    showDrag(drag.to);
  }

  // A boil mark: when an addition goes in, in minutes before the end.
  function onMarkDown(e, mark) {
    const id = route().id; const r = working(id); const a = add(r, mark.dataset.mark); const s = stg(r, mark.dataset.stage);
    const line = mark.parentElement;
    drag = { kind: "mark", id, el: mark, line, aid: a.id, total: boilMinutes(s), from: minutesBefore(a.timing), to: null, x0: e.clientX, moved: false, cancelled: false,
      width: line.clientWidth, rtl: getComputedStyle(line).direction === "rtl", pointer: e.pointerId };
    mark.setPointerCapture(e.pointerId);
  }
  function showMark(m) {
    const { el, line, total } = drag; const pos = ((total - m) / total) * 100;
    el.style.insetInlineStart = `${pos.toFixed(2)}%`;
    const tip = line.querySelector(".tl-mark-tip"); tip.hidden = m === drag.from && !drag.moved;
    tip.textContent = t("timeline.markTip", { n: m }); tip.style.insetInlineStart = `${pos.toFixed(2)}%`;
  }
  function onMarkMove(e) {
    const dx = (e.clientX - drag.x0) * (drag.rtl ? -1 : 1);
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true; drag.el.classList.add("is-dragging");
    // Right is later in the boil, so fewer minutes before its end.
    drag.to = Math.min(drag.total, Math.max(0, Math.round(drag.from - (dx / drag.width) * drag.total)));
    showMark(drag.to);
  }
  function endMark(commit) {
    const { id, el, line, aid, from, to, moved, cancelled } = drag;
    drag = null; el.classList.remove("is-dragging"); line.querySelector(".tl-mark-tip").hidden = true;
    const r = working(id); const a = add(r, aid);
    store.selection = { type: "addition", id: aid }; store.pendingFocus = `chip-${aid}`;
    if (!moved || cancelled || !commit || to === from) { needsRender = true; return; }
    const timing = t("timing.beforeEnd", { n: to });
    run(id, { op: "set_addition_timing", addition: aid, timing, focus: `chip-${aid}` },
      t("status.timingChanged", { name: ing(r, a.ing).name, before: a.timing, after: timing }));
  }

  function endDrag(commit) {
    if (!drag) return;
    if (drag.kind === "mark") return endMark(commit);
    const { id, el, i, cols, from, to, moved, cancelled } = drag;
    if (moved && (!commit || cancelled)) showDrag(from);
    drag = null; el.classList.remove("is-dragging");
    if (!moved) return;
    suppressClick = true; setTimeout(() => { suppressClick = false; });
    if (cancelled || !commit || sameValue(from, to)) { needsRender = true; return; }
    store.selection = { type: cols[i].step ? "step" : "stage", id: cols[i].id };
    setProcessValue(id, cols[i], "temp", to, el.dataset.key);
  }

  function moveStage(id, stageId, dir, key) {
    const r = working(id); const from = r.stages.findIndex((s) => s.id === stageId); const to = from + dir;
    if (to < 0 || to >= r.stages.length) { announce(t(dir < 0 ? "status.alreadyFirst" : "status.alreadyLast")); return; }
    run(id, { op: "move_stage", stage: stageId, index: to, focus: key },
      t("status.stageMoved", { name: r.stages[from].name, n: to + 1, total: r.stages.length }));
  }

  function select(type, selId) {
    store.selection = { type, id: selId };
    render();
  }

  // ---------- dialogs ----------
  const STAGE_TYPE = { mash: "grain", steep: "grain", boil: "hops", whirlpool: "hops", fermentation: "dryYeastPackaged" };
  function openAddIngredient(id, stageId = null, opener = "add-ingredient") {
    store.opener = opener;
    const r = working(id);
    const dlg = document.getElementById("dlg-add");
    if (!r.stages.length) { announce(t("addIngredient.needStage")); store.pendingFocus = "add-stage"; render(); return; }
    dlg.innerHTML = `<form method="dialog" novalidate data-form="add-ingredient" data-recipe="${esc(id)}">
      <h2 id="dlg-add-h">${tx("addIngredient.title")}</h2>
      <p class="hint">${tx("addIngredient.catalogNote")}</p>
      <div class="error-summary" role="alert" hidden tabindex="-1"></div>
      <div class="field"><label for="ai-type">${tx("addIngredient.type")}</label>
        <select id="ai-type" name="type">${KINDS.map((k) => `<optgroup label="${tx(`kind.${k}`, { count: 2 })}">${ADD_TYPES.filter((x) => x.kind === k)
          .map((x) => `<option value="${x.id}">${tx(`addType.${x.id}`)}</option>`).join("")}</optgroup>`).join("")}</select></div>
      <div class="field"><label for="ai-name">${tx("field.name")}</label><input id="ai-name" name="name" type="text" autocomplete="off" lang="${esc(r.lang)}" dir="auto"></div>
      <fieldset class="field amount-set"><legend>${tx("field.amount")}</legend>
        <div class="amount-pair">
          <div class="field"><label for="ai-amount">${tx("field.quantity")}</label>
            <input id="ai-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" aria-describedby="ai-amount-hint"></div>
          <div class="field"><label for="ai-unit">${tx("field.unit")}</label><select id="ai-unit" name="unit" aria-describedby="ai-unit-hint"></select></div>
        </div>
        <p class="hint" id="ai-amount-hint"></p>
        <p class="hint" id="ai-unit-hint"></p>
      </fieldset>
      <div class="field"><label for="ai-stage">${tx("field.stage")}</label>
        <select id="ai-stage" name="stage">${r.stages.map((s) => `<option value="${esc(s.id)}"${s.id === stageId ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="ai-timing">${tx("col.timing")} <span class="muted">${tx("field.optional")}</span></label><input id="ai-timing" name="timing" type="text" autocomplete="off" lang="${esc(r.lang)}" dir="auto" aria-describedby="ai-timing-hint">
        <p class="hint" id="ai-timing-hint"></p></div>
      <div class="button-row"><button type="submit" class="btn btn-primary" value="add">${tx("addIngredient.submit")}</button>
        <button type="button" class="btn" data-action="close-dialog">${tx("action.cancel")}</button></div>
    </form>`;
    dlg.setAttribute("aria-labelledby", "dlg-add-h");
    if (stageId && STAGE_TYPE[stg(r, stageId).kind]) dlg.querySelector("#ai-type").value = STAGE_TYPE[stg(r, stageId).kind];
    refreshAddUnits(dlg.querySelector("form"), false);
    const timingHint = () => { dlg.querySelector("#ai-timing-hint").textContent = t(stg(r, dlg.querySelector("#ai-stage").value).kind === "boil" ? "timing.boilHint" : "timing.hint"); };
    timingHint(); dlg.querySelector("#ai-stage").addEventListener("change", timingHint);
    dlg.querySelector("#ai-amount").addEventListener("input", (e) => {
      // Typing a unit after the number ("1.5 kg") sets the unit select.
      const m = e.target.value.trim().match(/^[0-9][0-9.,]*\s*([A-Za-z][A-Za-z .]*)$/);
      const u = m && canonicalUnit(m[1]); const sel = dlg.querySelector("#ai-unit");
      if (u && [...sel.options].some((o) => o.value === u) && sel.value !== u) { sel.value = u; sel.dataset.touched = "1"; refreshAddHint(e.target.form); }
    });
    dlg.showModal();
    dlg.querySelector("#ai-name").focus();
  }

  const addTypeOf = (form) => ADD_TYPES.find((x) => x.id === form.querySelector("#ai-type").value);
  // Unit list for the chosen type, defaulting to the preference for its category.
  function refreshAddUnits(form, announceIt) {
    const type = addTypeOf(form); const sel = form.querySelector("#ai-unit");
    const keep = sel.dataset.touched && sel.value;
    const def = unitPrefs.values[type.category];
    const dims = dimsFor(type.kind);
    const current = keep && dims.includes(dimensionOf(keep)) ? keep : def;
    sel.innerHTML = unitOptions(dims, current);
    if (!keep || current !== keep) delete sel.dataset.touched;
    refreshAddHint(form);
    if (announceIt) announce(t("addIngredient.unitFollows", { unit: t(`unit.${sel.value}.long`, { count: 2 }) }));
  }
  function refreshAddHint(form) {
    const type = addTypeOf(form); const sel = form.querySelector("#ai-unit");
    const def = unitPrefs.values[type.category];
    form.querySelector("#ai-amount-hint").textContent = t("addIngredient.quantityHint", { example: t(`example.${sel.value}`) });
    form.querySelector("#ai-unit-hint").textContent = sel.value === def
      ? t("addIngredient.unitDefault", { category: t(`unitPref.${type.category}`) })
      : t("addIngredient.unitChosen", { unit: t(`unit.${def}.long`, { count: 2 }), category: t(`unitPref.${type.category}`) });
  }

  function submitAddIngredient(form) {
    const id = form.dataset.recipe; const f = new FormData(form);
    const errors = [];
    const name = String(f.get("name")).trim();
    if (!name) errors.push({ field: "ai-name", message: t("name.error.ingredient") });
    const type = addTypeOf(form); const kind = type.kind;
    let amount = null;
    const parsed = parseAmount(String(f.get("amount")), String(f.get("unit")), dimsFor(kind));
    if (parsed.error) errors.push({ field: "ai-amount", message: parsed.error }); else amount = parsed.value;
    let timing = String(f.get("timing")).trim() || null; const into = stg(working(id), String(f.get("stage")));
    if (timing && into.kind === "boil" && /^\d+(\.\d+)?(\s*min(utes)?)?$/i.test(timing)) {
      const n = parseFloat(timing); const total = boilMinutes(into);
      if (total && n > total) errors.push({ field: "ai-timing", message: t("timing.error.long", { n: Number(total.toPrecision(4)) }) });
      timing = t("timing.beforeEnd", { n });
    }
    form.querySelectorAll(".field-error").forEach((e) => e.remove());
    form.querySelectorAll("[aria-invalid]").forEach((e) => { e.removeAttribute("aria-invalid"); e.setAttribute("aria-describedby", (e.getAttribute("aria-describedby") || "").replace(/\S+-err/g, "").trim()); });
    const summary = form.querySelector(".error-summary");
    if (errors.length) {
      summary.hidden = false;
      summary.innerHTML = `<h3>${tx("form.errorSummary", { count: errors.length })}</h3><ul>${errors.map((e) => `<li><a href="#${e.field}" data-focus="${e.field}">${esc(e.message)}</a></li>`).join("")}</ul>`;
      for (const e of errors) {
        const input = form.querySelector(`#${e.field}`);
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", `${input.getAttribute("aria-describedby") || ""} ${e.field}-err`.trim());
        input.insertAdjacentHTML("afterend", `<p class="field-error" id="${e.field}-err"><span aria-hidden="true">✕</span> ${esc(e.message)}</p>`);
      }
      summary.focus();
      return;
    }
    store.newCount += 1;
    const ingredient = { id: `custom-i${store.newCount}`, kind, name, props: {} };
    const addition = { id: `custom-a${store.newCount}`, ing: ingredient.id, stage: String(f.get("stage")), amount, timing };
    document.getElementById("dlg-add").close();
    store.selection = { type: "addition", id: addition.id };
    store.pendingFocus = timelineFirst() && store.opener !== "add-ingredient" ? `chip-${addition.id}` : `ing-${addition.id}`;
    store.opener = null;
    run(id, { op: "add_custom_ingredient", ingredient, addition, focus: `ing-${addition.id}` }, t("status.ingredientAdded", { name }));
  }

  const STAGE_ORDER = ["mash", "steep", "lauter", "boil", "whirlpool", "chilling", "fermentation", "conditioning", "packaging"];
  function openAddStage(id) {
    const dlg = document.getElementById("dlg-add"); const r = working(id);
    store.opener = "add-stage";
    const kinds = STAGE_ORDER;
    // A suggested place, from the usual order of stages; the person can change it.
    const usual = (kind) => { const rank = STAGE_ORDER.indexOf(kind); let after = ""; r.stages.forEach((s) => { if (STAGE_ORDER.indexOf(s.kind) <= rank) after = s.id; }); return after; };
    dlg.innerHTML = `<form method="dialog" data-form="add-stage" data-recipe="${esc(id)}">
      <h2 id="dlg-stage-h">${tx("addStage.title")}</h2>
      <div class="field"><label for="as-kind">${tx("addStage.kind")}</label>
        <select id="as-kind" name="kind">${kinds.map((k) => `<option value="${k}">${tx(`stageKind.${k}`)}</option>`).join("")}</select></div>
      <div class="field"${r.stages.length ? "" : " hidden"}><label for="as-after">${tx("addStage.after")}</label>
        <select id="as-after" name="after"><option value="">${tx("addStage.first")}</option>${r.stages.map((s, n) => `<option value="${esc(s.id)}">${esc(t("addStage.afterStage", { n: n + 1, name: s.name }))}</option>`).join("")}</select></div>
      <p class="hint">${tx("addStage.note")}</p>
      <div class="button-row"><button type="submit" class="btn btn-primary">${tx("addStage.submit")}</button>
        <button type="button" class="btn" data-action="close-dialog">${tx("action.cancel")}</button></div></form>`;
    dlg.setAttribute("aria-labelledby", "dlg-stage-h");
    dlg.showModal();
    const kindSel = dlg.querySelector("#as-kind"); const afterSel = dlg.querySelector("#as-after");
    afterSel.value = usual(kindSel.value);
    kindSel.addEventListener("change", () => { afterSel.value = usual(kindSel.value); });
    kindSel.focus();
  }

  function submitAddStage(form) {
    const id = form.dataset.recipe; const kind = new FormData(form).get("kind"); const after = new FormData(form).get("after");
    const index = after ? working(id).stages.findIndex((s) => s.id === after) + 1 : 0;
    store.newCount += 1;
    const stage = { id: `custom-s${store.newCount}`, kind, name: t(`stageKind.${kind}`), params: null, steps: [] };
    document.getElementById("dlg-add").close();
    store.pendingFocus = timelineFirst() ? `tstage-${stage.id}` : `stage-${stage.id}`;
    store.opener = null;
    run(id, { op: "add_stage", stage, index, focus: `stage-${stage.id}` }, t("status.stageAdded", { name: stage.name }));
  }

  // Command palette: every command by name (U1).
  function commands() {
    const r = route(); const id = r.id && findRecipe(r.id) ? r.id : null;
    const list = [{ key: "palette.library", run: () => go("#/library") }, { key: "library.new", run: newRecipe }];
    if (id) {
      list.push(
        { key: "action.save", shortcut: "Ctrl+S", run: () => save(id) },
        { key: "action.undo", shortcut: "Ctrl+Z", run: () => undo(id) },
        { key: "action.redo", shortcut: "Ctrl+Shift+Z", run: () => redo(id) },
        { key: "palette.editor", run: () => go(`#/recipe/${encodeURIComponent(id)}`) },
        { key: "action.review", run: () => go(`#/recipe/${encodeURIComponent(id)}/review`) },
        { key: "ingredients.add", run: () => { if (route().view !== "editor") go(`#/recipe/${encodeURIComponent(id)}`); setTimeout(() => openAddIngredient(id)); } },
        { key: "process.addStage", run: () => openAddStage(id) },
        ...(timelineFirst() ? [] : [{ key: store.timeline ? "palette.hideTimeline" : "palette.showTimeline", run: () => { store.timeline = !store.timeline; render(); } }]),
        { key: timelineFirst() ? "palette.layoutTables" : "palette.layoutTimeline", run: () => setPref("layout", timelineFirst() ? "tables" : "timeline") },
        { key: store.graph ? "palette.hideGraph" : "palette.showGraph", run: () => { store.graph = !store.graph; render(); } },
      );
    }
    list.push(
      { key: "palette.preferences", run: () => go("#/preferences") },
      { key: "palette.density", run: () => setPref("density", document.documentElement.dataset.density === "compact" ? "comfortable" : "compact") },
      { key: "palette.regions", shortcut: "F6", run: () => cycleRegion(1) },
    );
    return list;
  }

  function openPalette() {
    const dlg = document.getElementById("dlg-palette");
    const all = commands();
    dlg.innerHTML = `<form method="dialog" class="palette">
      <h2 id="pal-h" class="sr-only">${tx("palette.title")}</h2>
      <label for="pal-q" class="sr-only">${tx("palette.search")}</label>
      <input id="pal-q" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" placeholder="${tx("palette.search")}" autocomplete="off">
      <ul id="pal-list" role="listbox" aria-label="${tx("palette.title")}"></ul>
      <p class="hint">${tx("palette.hint")}</p></form>`;
    dlg.setAttribute("aria-labelledby", "pal-h");
    const q = dlg.querySelector("#pal-q"); const ul = dlg.querySelector("#pal-list");
    let shown = all; let active = 0;
    const draw = () => {
      ul.innerHTML = shown.map((c, n) => `<li role="option" id="pal-${n}" aria-selected="${n === active}" data-n="${n}">${tx(c.key)}${c.shortcut ? ` <kbd>${esc(c.shortcut)}</kbd>` : ""}</li>`).join("")
        || `<li class="muted" role="option" aria-disabled="true">${tx("palette.none")}</li>`;
      if (shown.length) q.setAttribute("aria-activedescendant", `pal-${active}`); else q.removeAttribute("aria-activedescendant");
      const el = ul.querySelector(`[aria-selected="true"]`); if (el) el.scrollIntoView({ block: "nearest" });
    };
    const runIt = (c) => { dlg.close(); if (c) c.run(); };
    q.addEventListener("input", () => { const s = q.value.toLowerCase(); shown = all.filter((c) => t(c.key).toLowerCase().includes(s)); active = 0; draw(); });
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { active = Math.min(active + 1, shown.length - 1); draw(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { active = Math.max(active - 1, 0); draw(); e.preventDefault(); }
      else if (e.key === "Enter") { e.preventDefault(); runIt(shown[active]); }
    });
    ul.addEventListener("click", (e) => { const li = e.target.closest("[data-n]"); if (li) runIt(shown[Number(li.dataset.n)]); });
    draw();
    dlg.showModal();
    q.focus();
  }

  function newRecipe() {
    store.newCount += 1;
    const id = `new-${store.newCount}`;
    store.recipes.unshift({ id, name: t("recipe.untitled"), lang: "en", beverage: "beer", style: null, variant: null, origin: "new",
      status: "draft", batch: null, equipment: null, stated: null, revision: 0, updated: null, ingredients: [], stages: [], additions: [], notes: [] });
    ensureDraft(id);
    go(`#/recipe/${encodeURIComponent(id)}`);
  }

  // F6 moves between regions, as in desktop applications.
  function cycleRegion(dir) {
    const regions = [document.querySelector(".rail"), document.querySelector("#view h1"), document.querySelector("[data-region=inspector]")].filter(Boolean);
    const current = regions.findIndex((r) => r.contains(document.activeElement));
    const next = regions[(current + dir + regions.length) % regions.length];
    const target = next.matches("h1") ? next : next.querySelector("a, button, input, select, h2") || next;
    if (target.matches("h2")) target.setAttribute("tabindex", "-1");
    target.focus();
  }

  // ---------- preferences (theme and density belong in Preferences, not here) ----------
  function setPref(name, value) {
    if (name === "theme") { if (value === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = value; }
    if (name === "density") document.documentElement.dataset.density = value;
    if (name === "layout") { setLayout(value); render(); }
    try { localStorage.setItem(`ui-prototype.${name}`, value); } catch (_) { /* storage unavailable: fine */ }
    const sel = document.querySelector(`[data-pref="${name}"]`); if (sel) sel.value = value;
    announce(t("status.prefChanged", { name: t(`pref.${name}`), value: t(`pref.${name}.${value}`) }));
  }
  // Which view of the recipe comes first. Both show and edit the same draft.
  function setLayout(value) { store.layout = value === "tables" ? "tables" : "timeline"; store.graph = store.layout === "tables"; }
  function loadPrefs() {
    for (const name of ["theme", "density", "layout"]) {
      let v = null;
      try { v = localStorage.getItem(`ui-prototype.${name}`); } catch (_) { /* ignore */ }
      if (v) { if (name === "theme" && v !== "system") document.documentElement.dataset.theme = v; if (name === "density") document.documentElement.dataset.density = v; if (name === "layout") setLayout(v); }
      const sel = document.querySelector(`[data-pref="${name}"]`); if (sel && v) sel.value = v;
    }
  }

  // ----- Measurement units (UQ4a). Display and default entry only: nothing
  // here touches a recipe, a revision, or its hash. -----
  function saveUnitPrefs() { try { localStorage.setItem("ui-prototype.units", JSON.stringify(unitPrefs)); } catch (_) { /* storage unavailable: fine */ } }
  function loadUnitPrefs() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("ui-prototype.units") || "null"); } catch (_) { /* ignore */ }
    if (saved && PRESETS[saved.preset] && saved.values) {
      unitPrefs = { preset: saved.preset, values: { ...PRESETS[saved.preset] } };
      for (const k of PREF_KEYS) if (unitChoices(k).includes(saved.values[k])) unitPrefs.values[k] = saved.values[k];
    } else {
      // Regional default (UQ4): US brewing for en-US, Metric elsewhere.
      const us = /^en-US$/i.test(navigator.language || "");
      unitPrefs = { preset: us ? "us" : "metric", values: { ...PRESETS[us ? "us" : "metric"] } };
    }
  }
  function choosePreset(value) {
    if (value === "custom") { announce(t("units.customKept")); return; }
    unitPrefs = { preset: value, values: { ...PRESETS[value] } };
    saveUnitPrefs(); store.pendingFocus = `preset-${value}`; render();
    announce(t("units.presetChosen", { preset: t(`units.preset.${value}`) }));
  }
  function setUnitPref(key, value) {
    unitPrefs.values[key] = value; saveUnitPrefs();
    store.pendingFocus = `up-${key}`; render();
    const n = differences().length;
    announce(t("units.changed", { name: t(`unitPref.${key}`), unit: t(`unit.${value}.long`, { count: 2 }) }) + " "
      + (n ? t("units.nowCustom", { count: n, preset: t(`units.preset.${unitPrefs.preset}`) }) : t("units.matchesPreset", { preset: t(`units.preset.${unitPrefs.preset}`) })));
  }
  function preferencesView() {
    const diffs = differences(); const custom = diffs.length > 0;
    const base = t(`units.preset.${unitPrefs.preset}`);
    const row = (k) => {
      const v = unitPrefs.values[k]; const pv = PRESETS[unitPrefs.preset][k]; const changed = v !== pv;
      const choices = unitChoices(k);
      const opts = CATEGORY_DIMS[k] ? unitOptions(CATEGORY_DIMS[k], v)
        : choices.map((u) => `<option value="${esc(u)}"${u === v ? " selected" : ""}>${unitLabel(u)}</option>`).join("");
      return `<tr${changed ? ' class="is-changed"' : ""}>
        <th scope="row"><label for="up-${k}">${tx(`unitPref.${k}`)}</label></th>
        <td><select id="up-${k}" data-unit-pref="${k}" data-key="up-${k}" aria-describedby="up-${k}-state${MESSAGES[`unitPref.${k}.note`] ? ` up-${k}-note` : ""}"
          ${choices.length < 2 ? 'aria-disabled="true"' : ""}>${opts}</select>
          ${MESSAGES[`unitPref.${k}.note`] ? `<p class="hint" id="up-${k}-note">${tx(`unitPref.${k}.note`)}</p>` : ""}</td>
        <td id="up-${k}-state">${changed ? `<span class="badge badge-neutral"><span aria-hidden="true">≠</span> ${tx("units.differs", { preset: base, unit: t(`unit.${pv}.short`, { count: 2 }) })}</span>`
          : `<span class="muted">${tx("units.asPreset")}</span>`}</td></tr>`;
    };
    const table = (caption, keys) => `<div class="table-wrap"><table class="data prefs">
      <caption>${tx(caption)}</caption>
      <thead><tr><th scope="col">${tx("units.col.what")}</th><th scope="col">${tx("units.col.unit")}</th><th scope="col">${tx("units.col.state")}</th></tr></thead>
      <tbody>${keys.map(row).join("")}</tbody></table></div>`;
    return `
      <div class="view-head"><h1 tabindex="-1">${tx("prefs.title")}</h1></div>
      <section class="panel" aria-labelledby="units-h">
        <h2 id="units-h">${tx("units.title")}</h2>
        <p>${tx("units.intro")}</p>
        <fieldset class="presets"><legend>${tx("units.preset")}</legend>
          ${["us", "metric", "custom"].map((p) => `<label class="check"><input type="radio" name="unit-preset" value="${p}" data-key="preset-${p}"
            ${(custom ? p === "custom" : p === unitPrefs.preset) ? "checked" : ""}> ${tx(`units.preset.${p}`)}</label>`).join("")}
        </fieldset>
        <p id="preset-state" class="preset-state">${custom ? tx("units.customState", { count: diffs.length, preset: base }) : tx("units.presetState", { preset: base })}</p>
        ${custom ? `<p><button type="button" class="btn" data-action="reset-units" data-key="reset-units">${tx("units.reset", { preset: base })}</button></p>` : ""}
        ${table("units.entryCaption", Object.keys(CATEGORY_DIMS))}
        ${table("units.displayCaption", Object.keys(MEASURES))}
        <p class="hint">${tx("units.never")}</p>
      </section>`;
  }

  // ---------- events ----------
  function onClick(e) {
    const el = e.target.closest("[data-action]");
    if (!el) {
      const f = e.target.closest("[data-focus]");
      if (f) { e.preventDefault(); document.getElementById(f.dataset.focus).focus(); }
      return;
    }
    const id = route().id;
    if (suppressClick && el.dataset.action === "tl-point") return; // the end of a drag, not a click
    if (el.getAttribute("aria-disabled") === "true") {
      e.preventDefault();
      if (el.dataset.action === "accept-proposal") announce(t("proposal.blocked"));
      else if (el.dataset.action === "undo") announce(t("status.nothingToUndo"));
      else if (el.dataset.action === "redo") announce(t("status.nothingToRedo"));
      else if (el.dataset.action === "remove-stage") announce(t("stage.removeBlocked"));
      else if (el.dataset.action === "move-step") announce(t(el.dataset.dir === "-1" ? "step.alreadyFirst" : "step.alreadyLast"));
      else if (el.dataset.action === "move-stage") announce(t(el.dataset.dir === "-1" ? "status.alreadyFirst" : "status.alreadyLast"));
      return;
    }
    switch (el.dataset.action) {
      case "new-recipe": return newRecipe();
      case "clear-search": store.query = ""; store.pendingFocus = "query"; return render();
      case "select": store.pendingFocus = el.dataset.key; return select(el.dataset.type, el.dataset.id);
      case "tl-point": store.pendingFocus = `temp-${el.dataset.id}`; return select(el.dataset.type, el.dataset.id);
      // On the timeline, choosing something opens its first field beside it.
      case "tl-select": {
        const r = working(id); const type = el.dataset.type; const x = el.dataset.id;
        store.pendingFocus = type === "addition" ? `amt-i-${x}` : type === "step" ? `temp-${x}` : el.dataset.key;
        if (type === "stage" && !stg(r, x)) return undefined;
        return select(type, x);
      }
      case "tl-more": store.moreChips[el.dataset.id] = !store.moreChips[el.dataset.id]; return render();
      case "add-step": return addStep(id, el.dataset.stage, el.dataset.after);
      case "remove-step": return removeStep(id, el.dataset.id);
      case "move-step": return moveStep(id, el.dataset.id, Number(el.dataset.dir), el.dataset.key);
      case "outline": return startOutline(id, el.dataset.outline);
      case "remove-stage": {
        const s = stg(working(id), el.dataset.stage); store.selection = null; store.pendingFocus = "add-stage";
        return run(id, { op: "remove_stage", stage: s.id, focus: "add-stage" }, t("stage.removed", { name: s.name }));
      }
      case "tl-edit": store.pendingFocus = `temp-${el.dataset.id}`; return render();
      case "tl-table": store.timelineTable = !store.timelineTable; return render();
      case "undo": return undo(id);
      case "redo": return redo(id);
      case "save": return save(id);
      case "discard": return discard(id);
      case "undo-discard": {
        const d = store.lastDiscard; document.getElementById("toast").hidden = true;
        if (d && d.draft) { store.drafts.set(d.id, d.draft); announce(t("status.discardUndone")); store.pendingFocus = "discard"; render(); }
        return;
      }
      case "dismiss-toast": document.getElementById("toast").hidden = true; return;
      case "remove": {
        const r = working(id); const a = add(r, el.dataset.addition); const i = ing(r, a.ing);
        store.pendingFocus = el.dataset.key === "insp-rm" ? `tadd-${a.stage}` : "add-ingredient";
        if (store.selection && store.selection.id === a.id) store.selection = null;
        return run(id, { op: "remove_addition", addition: a.id, focus: "add-ingredient" }, t("status.removed", { name: i.name, stage: stg(r, a.stage).name }));
      }
      case "move-stage": return moveStage(id, el.dataset.stage, Number(el.dataset.dir), el.dataset.key);
      case "add-ingredient": return openAddIngredient(id, el.dataset.stage || null, el.dataset.key);
      case "add-stage": return openAddStage(id);
      case "close-dialog": return el.closest("dialog").close();
      case "advice": {
        const a = advisories(working(id))[Number(el.dataset.index)];
        if (a.select) { store.selection = a.select; store.pendingFocus = a.focusProp ? `prop-${add(working(id), a.select.id).ing}-${a.focusProp}` : `${timelineFirst() ? "tstage" : "stage"}-${a.select.id}`; render(); }
        else if (a.target) { const t2 = document.querySelector(`[data-key="${a.target}"]`); if (t2) t2.focus(); }
        return;
      }
      case "revert": {
        const c = diff(id)[Number(el.dataset.index)];
        store.pendingFocus = "review-save";
        return run(id, { ...c.revert, focus: "review-save" }, t("status.reverted", { name: c.label }));
      }
      case "accept-proposal": {
        const base = findRecipe(id); const p = base.proposal; const next = clone(base);
        for (const c of p.changes) add(next, c.addition).amount = c.to;
        next.revision = base.revision + 1; next.updated = today; next.proposal = null;
        store.recipes[store.recipes.indexOf(base)] = next;
        announce(t("proposal.accepted", { n: next.revision }));
        store.pendingFocus = "back-edit";
        return render();
      }
      case "reject-proposal": {
        findRecipe(id).proposal = null;
        announce(t("proposal.rejected"));
        store.pendingFocus = "back-edit";
        return render();
      }
      case "palette": return openPalette();
      case "reset-units": return choosePreset(unitPrefs.preset);
      case "reset": resetData(); announce(t("status.reset")); go("#/library"); return render();
      default: return undefined;
    }
  }

  function onKeydown(e) {
    if (drag && e.key === "Escape") {
      e.preventDefault(); if (drag.moved) showDrag(drag.from);
      if (drag.kind === "temp") drag.scale = drag.start;
      drag.cancelled = true; announce(t("status.editCancelled")); return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const id = route().id && findRecipe(route().id) ? route().id : null;
    const inDialog = e.target.closest && e.target.closest("dialog");
    if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); if (!inDialog) openPalette(); return; }
    if (e.key === "F6") { e.preventDefault(); cycleRegion(e.shiftKey ? -1 : 1); return; }
    if (inDialog || !id) return;
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (e.target.dataset && e.target.dataset.commit) commitField(e.target);
      save(id);
      return;
    }
    // Inside a text field with uncommitted typing, Ctrl+Z belongs to the field.
    const typing = e.target.matches && e.target.matches("input[type=text], textarea") && e.target.value !== e.target.defaultValue;
    if (mod && !typing && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); redo(id); return; }
    if (mod && !typing && e.key.toLowerCase() === "z") { e.preventDefault(); undo(id); return; }
    if (e.target.dataset && e.target.dataset.commit && e.target.tagName === "INPUT") {
      if (e.key === "Enter") { e.preventDefault(); commitField(e.target); }
      else if (e.key === "Escape") { e.target.value = e.target.defaultValue; delete store.fieldErrors[e.target.dataset.key]; delete store.pendingUnit[e.target.dataset.key]; render(); announce(t("status.editCancelled")); }
    }
    // Timeline points and the graph stand-in: arrow keys move focus (roving tabindex), never a value.
    const roving = e.target.dataset && (e.target.dataset.graph ? "[data-graph]" : e.target.dataset.chip ? "[data-chip]" : e.target.dataset.tl ? "[data-tl]" : null);
    if (roving && ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      const nodes = [...document.querySelectorAll(roving)]; const i = nodes.indexOf(e.target);
      const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: nodes.length - 1 }[e.key];
      if (nodes[next]) { e.preventDefault(); nodes.forEach((n) => n.setAttribute("tabindex", "-1")); nodes[next].setAttribute("tabindex", "0"); nodes[next].focus(); }
    }
  }

  function onChange(e) {
    const el = e.target;
    if (el.dataset.commit === "stage") {
      const id = el.dataset.recipe; const r = working(id); const a = add(r, el.dataset.addition);
      const from = stg(r, a.stage).name; const to = stg(r, el.value).name;
      return run(id, { op: "move_addition", addition: a.id, stage: el.value, focus: el.dataset.key },
        t("status.movedAddition", { name: ing(r, a.ing).name, from, to }));
    }
    if (el.dataset.commit === "unit" || el.dataset.commit === "process-unit") return commitField(el);
    if (el.dataset.unitPref) return setUnitPref(el.dataset.unitPref, el.value);
    if (el.name === "unit-preset") return choosePreset(el.value);
    if (el.id === "ai-type") return refreshAddUnits(el.form, true);
    if (el.id === "ai-unit") { el.dataset.touched = "1"; return refreshAddHint(el.form); }
    if (el.dataset.input === "filter") { store.filter = el.value; return render(); }
    if (el.dataset.input === "timeline") { store.timeline = el.checked; return render(); }
    if (el.dataset.input === "graph") { store.graph = el.checked; return render(); }
    if (el.dataset.pref) return setPref(el.dataset.pref, el.value);
    if (el.id === "sim-failure") { store.simulateFailure = el.checked; announce(t(el.checked ? "status.failureOn" : "status.failureOff")); }
    return undefined;
  }

  let searchTimer;
  function onInput(e) {
    if (e.target.dataset.input === "query") {
      store.query = e.target.value; render();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { const el = document.querySelector(".result-count, .empty p"); if (el) announce(el.textContent); }, 600);
    }
  }

  // Commit on leaving a field (focusout bubbles; blur doesn't).
  function onFocusOut(e) {
    const el = e.target;
    // Commit only what the person typed: a field whose value still equals what
    // was rendered has nothing to commit (and may be stale after undo).
    if (rendering || !el.dataset || !el.dataset.commit || ["stage", "unit", "process-unit"].includes(el.dataset.commit)) return;
    if (el.value !== el.defaultValue && document.body.contains(el)) {
      const next = e.relatedTarget;
      if (next && next.dataset && next.dataset.key) store.pendingFocus = next.dataset.key;
      commitField(el);
    }
  }

  function onSubmit(e) {
    const form = e.target;
    if (form.dataset.form === "add-ingredient") { e.preventDefault(); submitAddIngredient(form); }
    if (form.dataset.form === "add-stage") { e.preventDefault(); submitAddStage(form); }
  }

  // ---------- start ----------
  function fillStatic() {
    document.querySelectorAll("[data-msg]").forEach((el) => { el.textContent = t(el.dataset.msg); });
    document.querySelectorAll("[data-msg-label]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.msgLabel)); });
    document.querySelectorAll("option[data-msg]").forEach((el) => { el.textContent = t(el.dataset.msg); });
  }

  document.addEventListener("DOMContentLoaded", () => {
    resetData();
    fillStatic();
    loadPrefs();
    loadUnitPrefs();
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("change", onChange);
    document.addEventListener("input", onInput);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("submit", onSubmit);
    document.addEventListener("toggle", (e) => { if (e.target.dataset && e.target.dataset.details === "advice") store.adviceOpen = e.target.open; }, true);
    document.addEventListener("pointerdown", () => { holdRender = true; }, true);
    document.addEventListener("pointerdown", onTimelineDown);
    document.addEventListener("pointermove", onTimelineMove);
    document.addEventListener("pointerup", () => endDrag(true));
    document.addEventListener("pointercancel", () => endDrag(false));
    const release = () => setTimeout(() => { holdRender = false; if (needsRender) { needsRender = false; render(); } });
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    document.querySelectorAll("dialog").forEach((d) => d.addEventListener("close", () => {
      const r = route();
      const key = d.id === "dlg-add" ? store.opener : null; // null after a submit, which sets its own focus
      if (key && r.view === "editor" && !store.pendingFocus) { const b = document.querySelector(`[data-key="${key}"]`); if (b) b.focus(); }
    }));
    window.addEventListener("hashchange", render);
    render();
  });
})();
