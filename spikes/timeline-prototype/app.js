/*
 * Timeline prototype (throwaway). Tests editing a fermentation temperature
 * timeline: select a hold, drag it to propose a setpoint, drag a setpoint's
 * handle, the same through the inspector and keyboard, a dry-hop addition
 * with its timing anchor, a pending change with Apply and Cancel, and one
 * undo step per applied change.
 *
 * Not production code. Not wired to Recipe Core, the Recipe Library, or the
 * shell. Commands shown in the pending panel are the editor commands the
 * change would become (EDITOR_COMMANDS §5.4–5.5); they aren't run here.
 * Uses only tokens (../ui-prototype/tokens.css, graph-tokens.css) and the
 * message catalog (messages.js).
 */
(() => {
  "use strict";
  const SOURCE_MESSAGES = window.PROTOTYPE_MESSAGES;
  const DATA = window.PROTOTYPE_RECIPE;
  const DRAG_THRESHOLD = 6; // px before a press on a hold becomes a drag
  const STORE = "timeline-prototype.";

  // ---------- messages, pseudo-locales, formatting ----------
  let MESSAGES = SOURCE_MESSAGES;
  let locale = "en";
  let rtl = false;
  let pluralRules = new Intl.PluralRules("en");
  let numberFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

  const ACCENTS = { a: "á", e: "é", i: "í", o: "ö", u: "ü", c: "ç", n: "ñ", s: "š", y: "ý", z: "ž",
    A: "Å", E: "É", I: "Î", O: "Ö", U: "Û", C: "Ç", N: "Ñ", S: "Š", Y: "Ý", Z: "Ž" };
  // Accent letters outside {placeholders} and add about 40 % length in
  // wrappable words, the expansion a long translation can need.
  function pseudoString(s) {
    let out = "";
    let depth = 0;
    let letters = 0;
    for (const ch of s) {
      if (ch === "{") depth++;
      out += depth === 0 && ACCENTS[ch] ? ACCENTS[ch] : ch;
      if (depth === 0 && /[A-Za-z]/.test(ch)) letters++;
      if (ch === "}") depth--;
    }
    const words = [];
    for (let n = Math.ceil(letters * 0.4); n > 0; n -= 6) words.push("ẋẋẋẋẋ".slice(0, Math.min(5, n)));
    return `⟦${out}${words.length ? " " + words.join(" ") : ""}⟧`;
  }
  function buildCatalog(loc) {
    if (loc === "en") return SOURCE_MESSAGES;
    const out = {};
    for (const [k, v] of Object.entries(SOURCE_MESSAGES)) {
      out[k] = typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([c, s]) => [c, pseudoString(s)])) : pseudoString(v);
    }
    return out;
  }
  function t(key, params = {}) {
    let msg = MESSAGES[key];
    if (msg === undefined) { console.warn("missing message", key); return `[${key}]`; }
    if (typeof msg === "object") msg = msg[pluralRules.select(Number(params.count))] ?? msg.other;
    // Isolate inserted values (FSI ... PDI) in right-to-left, so numbers and
    // units keep their order inside a sentence.
    return msg.replace(/\{(\w+)\}/g, (_, k) => (params[k] === undefined ? "" : rtl ? `\u2068${params[k]}\u2069` : params[k]));
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tx = (key, params) => esc(t(key, params));
  // Prototype only: Number() is fine for these small sample values. The real
  // formatter works on decimal strings (USABILITY §2.4).
  const num = (v) => numberFormat.format(Number(v));
  const fmtTemp = (q) => (q ? t("unit.F", { value: num(q.value) }) : t("table.unknown"));
  const fmtDur = (value, unit) => t(`unit.${unit}`, { count: Number(value), value: num(value) });
  const fmtDay = (d) => t("day.at", { day: num(d) });

  // ---------- state ----------
  const clone = (o) => JSON.parse(JSON.stringify(o));
  let recipe = clone(DATA);
  let history = []; // { before, after, change }
  let pos = 0;      // number of applied entries
  let pending = null; // { text, change, effects, commands, next, select }
  let selection = null; // { kind: "step" | "point" | "addition", id }
  let gesture = null;
  let idCounter = 0;
  const newId = () => `sp-new-${++idCounter}`;

  const fermStage = (r) => r.stages.find((s) => s.editable);
  function segments(stage) {
    let start = 0;
    return stage.steps.map((step, i) => {
      const d = Number(step.duration.value);
      const seg = { step, i, n: i + 1, start, end: start + d, temp: step.temperature ? Number(step.temperature.value) : null };
      start += d;
      return seg;
    });
  }
  const stageTotal = (stage) => Number(stage.duration.value);
  function additionDay(a, total) {
    const off = a.timing.offset ? Number(a.timing.offset.value) : 0;
    if (a.timing.basis === "before_end") return total - off;
    if (a.timing.basis === "after_start") return off;
    return a.timing.basis === "at_end" ? total : 0;
  }
  function timingText(a) {
    const off = a.timing.offset;
    return t(`timing.${a.timing.basis}`, { offset: off ? fmtDur(off.value, off.unit) : "" });
  }

  // ---------- proposals (each becomes one pending change, then one undo step) ----------
  function proposeAdd(day, temp) {
    const st = fermStage(recipe);
    const seg = segments(st).find((s) => day > s.start && day < s.end);
    if (!seg) return { error: "chart.cantSplit" };
    const next = clone(recipe);
    const nst = fermStage(next);
    const id = newId();
    nst.steps[seg.i].duration.value = String(day - seg.start);
    nst.steps.splice(seg.i + 1, 0, { id, temperature: { value: String(temp), unit: "F" }, duration: { value: String(seg.end - day), unit: "day" }, source: "entered" });
    const temperature = fmtTemp({ value: temp });
    return {
      text: t("pending.add", { day: num(day), temperature, end: num(seg.end) }),
      change: t("change.add", { day: num(day), temperature }),
      effects: ["pending.effect.fg"],
      commands: [
        `set_step_parameter { step: "${seg.step.id}", parameter: "duration", value: "${day - seg.start} day" }`,
        `add_step { id: "${id}", stage: "${st.id}", parameters: { temperature: "${temp} F", duration: "${seg.end - day} day" }, position: { after: "${seg.step.id}" } }`,
      ],
      next, select: { kind: "point", id }, focusStep: id,
    };
  }
  function proposeRemove(stepId) {
    const st = fermStage(recipe);
    const segs = segments(st);
    const seg = segs.find((s) => s.step.id === stepId);
    if (!seg || seg.i === 0) return { error: "insp.remove.first" };
    const prev = segs[seg.i - 1];
    const next = clone(recipe);
    const nst = fermStage(next);
    nst.steps[prev.i].duration.value = String(seg.end - prev.start);
    nst.steps.splice(seg.i, 1);
    return {
      text: t("pending.remove", { day: num(seg.start), temperature: fmtTemp(prev.step.temperature), end: num(seg.end), total: fmtDur(st.duration.value, st.duration.unit) }),
      change: t("change.remove", { day: num(seg.start) }),
      effects: ["pending.effect.fg"],
      commands: [
        `set_step_parameter { step: "${prev.step.id}", parameter: "duration", value: "${seg.end - prev.start} day" }`,
        `remove_step { step: "${seg.step.id}" }`,
      ],
      next, select: { kind: "step", id: prev.step.id }, focusStep: seg.step.id, removing: seg.step.id,
    };
  }
  function proposeEdit(stepId, temp, day) {
    const st = fermStage(recipe);
    const segs = segments(st);
    const seg = segs.find((s) => s.step.id === stepId);
    if (!seg) return { error: "err.same" };
    const dayChanged = seg.i > 0 && day !== seg.start;
    const tempChanged = seg.temp === null || temp !== seg.temp;
    if (!dayChanged && !tempChanged) return { error: "err.same" };
    if (dayChanged) {
      const prev = segs[seg.i - 1];
      if (!(day > prev.start && day < seg.end)) return { error: "err.inside", params: { from: num(prev.start + 1), to: num(seg.end - 1) } };
    }
    const next = clone(recipe);
    const nst = fermStage(next);
    const commands = [];
    if (dayChanged) {
      const prev = segs[seg.i - 1];
      nst.steps[prev.i].duration.value = String(day - prev.start);
      nst.steps[seg.i].duration.value = String(seg.end - day);
      commands.push(`set_step_parameter { step: "${prev.step.id}", parameter: "duration", value: "${day - prev.start} day" }`);
      commands.push(`set_step_parameter { step: "${seg.step.id}", parameter: "duration", value: "${seg.end - day} day" }`);
    }
    if (tempChanged) {
      nst.steps[seg.i].temperature = { value: String(temp), unit: "F" };
      nst.steps[seg.i].source = "entered";
      commands.push(`set_step_parameter { step: "${seg.step.id}", parameter: "temperature", value: "${temp} F" }`);
    }
    const total = fmtDur(st.duration.value, st.duration.unit);
    const toTemp = fmtTemp({ value: temp });
    let text;
    if (dayChanged && tempChanged) text = t("pending.editBoth", { fromDay: num(seg.start), toDay: num(day), fromTemp: fmtTemp(seg.step.temperature), toTemp, total });
    else if (dayChanged) text = t("pending.editDay", { from: num(seg.start), to: num(day), temperature: fmtTemp(seg.step.temperature), total });
    else text = t("pending.editTemp", { day: fmtDay(seg.start), from: fmtTemp(seg.step.temperature), to: toTemp });
    return {
      text, change: t("change.edit", { day: num(dayChanged ? day : seg.start), temperature: toTemp }),
      effects: ["pending.effect.fg"], commands, next, select: { kind: "point", id: stepId }, focusStep: stepId,
    };
  }
  function proposeMove(addId, day) {
    const st = fermStage(recipe);
    const total = stageTotal(st);
    const a = recipe.additions.find((x) => x.id === addId);
    const from = additionDay(a, total);
    if (day === from) return { error: "err.same" };
    if (day < 0 || day > total) return { error: "err.dayRange", params: { from: num(0), to: num(total) } };
    const next = clone(recipe);
    const na = next.additions.find((x) => x.id === addId);
    // Keep the stored anchor: only the offset from it changes.
    const offset = na.timing.basis === "before_end" ? total - day : day;
    na.timing.offset = { value: String(offset), unit: "day" };
    na.source = "entered";
    const timing = timingText(na);
    return {
      text: t(na.timing.basis === "before_end" ? "pending.move" : "pending.moveStart", { ingredient: a.ingredient, from: num(from), to: num(day), timing }),
      change: t("change.move", { day: num(day) }),
      effects: ["pending.effect.fg", "pending.effect.ibu"],
      commands: [`set_addition_timing { addition: "${a.id}", timing: { basis: "${na.timing.basis}", offset: "${offset} day", point: "${na.timing.point}" } }`],
      next, select: { kind: "addition", id: addId }, movingAddition: addId,
    };
  }

  function setPending(p, { focusApply = false } = {}) {
    pending = p;
    renderAll();
    announce(t("ann.pending", { change: p.text }));
    if (focusApply) document.querySelector('[data-key="pending-apply"]')?.focus();
  }
  function applyPending() {
    if (!pending) return;
    history.splice(pos);
    history.push({ before: recipe, after: pending.next, change: pending.change });
    pos = history.length;
    recipe = pending.next;
    selection = pending.select;
    const change = pending.change;
    pending = null;
    renderAll();
    announce(t("ann.applied", { change }));
    focusKey(selection ? keyFor(selection) : "stage-h");
  }
  function cancelPending({ silent = false } = {}) {
    if (!pending) return;
    const key = pending.select ? keyFor(pending.select) : null;
    pending = null;
    if (selection && !exists(selection)) selection = null;
    renderAll();
    if (!silent) announce(t("ann.cancelled"));
    if (key && document.querySelector(`[data-key="${key}"]`)) focusKey(key);
  }
  function undo() {
    if (pending) cancelPending({ silent: true });
    if (pos === 0) { announce(t("undo.none")); return; }
    const e = history[--pos];
    recipe = e.before;
    if (selection && !exists(selection)) selection = null;
    renderAll();
    announce(t("ann.undid", { change: e.change }));
  }
  function redo() {
    if (pending) cancelPending({ silent: true });
    if (pos >= history.length) { announce(t("redo.none")); return; }
    const e = history[pos++];
    recipe = e.after;
    if (selection && !exists(selection)) selection = null;
    renderAll();
    announce(t("ann.redid", { change: e.change }));
  }
  function exists(sel) {
    if (sel.kind === "addition") return recipe.additions.some((a) => a.id === sel.id);
    return fermStage(recipe).steps.some((s) => s.id === sel.id);
  }
  const keyFor = (sel) => (sel.kind === "addition" ? `add-${sel.id}` : sel.kind === "point" ? `pt-${sel.id}` : `hold-${sel.id}`);
  function select(sel, { announceIt = true } = {}) {
    selection = sel;
    renderAll();
    if (announceIt) announce(t("ann.selected", { item: describe(sel) }));
  }
  function describe(sel) {
    const st = fermStage(recipe);
    if (sel.kind === "addition") {
      const a = recipe.additions.find((x) => x.id === sel.id);
      return t("chart.addition", { ingredient: a.ingredient, amount: fmtAmount(a), timing: timingText(a), day: fmtDay(additionDay(a, stageTotal(st))) });
    }
    const segs = segments(st);
    const seg = segs.find((s) => s.step.id === sel.id);
    return holdLabel(seg, segs.length);
  }
  const fmtAmount = (a) => t(`unit.${a.amount.unit}`, { value: num(a.amount.value) });
  function holdLabel(seg, count) {
    const p = { n: seg.n, count, temperature: fmtTemp(seg.step.temperature), range: t("day.range", { from: num(seg.start), to: num(seg.end) }), duration: fmtDur(seg.end - seg.start, "day") };
    return t(seg.temp === null ? "chart.hold.unknown" : "chart.hold", p);
  }
  function pointLabel(seg, count) {
    const p = { n: seg.n, count, day: fmtDay(seg.start), temperature: fmtTemp(seg.step.temperature) };
    return t(seg.i === 0 ? "chart.point.first" : "chart.point", p);
  }

  // ---------- announcements and focus ----------
  let announceTimer;
  function announce(message) {
    const el = document.getElementById("status");
    el.textContent = "";
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { el.textContent = message; }, 30);
  }
  function focusKey(key) {
    const el = document.querySelector(`[data-key="${key}"]`) || document.getElementById(key);
    if (el) el.focus();
  }

  // ---------- rendering ----------
  function renderAll() {
    const active = document.activeElement?.dataset?.key;
    document.title = t("doc.title", { name: recipe.name });
    document.querySelectorAll("[data-msg]").forEach((el) => { el.textContent = t(el.dataset.msg); });
    const title = document.getElementById("recipe-title");
    title.textContent = recipe.name;
    title.lang = recipe.lang;
    title.dir = "auto";
    document.getElementById("recipe-sub").textContent = t("recipe.sub", { count: recipe.stages.length });
    const undoBtn = document.getElementById("btn-undo");
    const redoBtn = document.getElementById("btn-redo");
    undoBtn.textContent = t("undo");
    redoBtn.textContent = t("redo");
    undoBtn.setAttribute("aria-disabled", String(pos === 0));
    redoBtn.setAttribute("aria-disabled", String(pos >= history.length));
    undoBtn.title = pos > 0 ? t("undo.label", { change: history[pos - 1].change }) : t("undo.none");
    redoBtn.title = pos < history.length ? t("redo.label", { change: history[pos].change }) : t("redo.none");
    renderOverview();
    renderStageHeader();
    renderChart();
    renderTables();
    renderPending();
    renderInspector();
    renderStats();
    if (active) {
      const el = document.querySelector(`[data-key="${active}"]`);
      if (el && el !== document.activeElement) el.focus({ preventScroll: true });
    }
  }

  function renderOverview() {
    const known = recipe.stages.flatMap((s) => s.steps).filter((s) => s.temperature).map((s) => Number(s.temperature.value));
    const lo = Math.min(...known) - 20;
    const hi = Math.max(...known) + 20;
    const y = (v) => 5 + ((hi - v) / (hi - lo)) * 50;
    const items = recipe.stages.map((st, i) => {
      const total = stageTotal(st);
      const segs = segments(st);
      const lines = segs.map((s) => {
        const x1 = (s.start / total) * 100;
        const x2 = (s.end / total) * 100;
        if (s.temp === null) return `<rect class="mini-gap" x="${x1 + 1}" y="8" width="${Math.max(x2 - x1 - 2, 2)}" height="44" />`;
        return `<line class="mini-hold" x1="${x1}" y1="${y(s.temp)}" x2="${x2}" y2="${y(s.temp)}" />`;
      }).join("");
      const gaps = segs.filter((s) => s.temp === null).length;
      const temps = segs.filter((s) => s.temp !== null).map((s) => fmtTemp(s.step.temperature)).join(", ");
      return `<li class="ov-stage${st.editable ? " ov-editable" : ""}">
        ${i > 0 ? `<p class="ov-break"><span aria-hidden="true">⫽</span> ${tx("overview.break")}<span class="sr-only"> ${tx("overview.break.sr")}</span></p>` : ""}
        <h3 lang="${esc(recipe.lang)}">${esc(st.name)}</h3>
        <svg class="mini" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true" focusable="false">${lines}</svg>
        <p class="ov-scale">${tx("overview.scale", { duration: fmtDur(st.duration.value, st.duration.unit) })}</p>
        <p>${tx("overview.steps", { count: segs.length })}${temps ? `: ${esc(temps)}` : ""}</p>
        ${gaps ? `<p class="gap-text"><span aria-hidden="true">!</span> ${tx("overview.gap")}</p>` : ""}
        ${st.editable ? `<button type="button" class="btn" data-key="ov-edit" data-action="edit-stage">${tx("overview.edit", { stage: st.name })}</button>` : `<p class="hint">${tx("overview.notEditable")}</p>`}
      </li>`;
    }).join("");
    document.getElementById("overview").innerHTML = items;
    const note = document.getElementById("overview").nextElementSibling;
    if (!note || !note.classList.contains("ov-note")) document.getElementById("overview").insertAdjacentHTML("afterend", `<p class="hint ov-note">${tx("overview.noRamp")}</p>`);
    else note.textContent = t("overview.noRamp");
  }

  function renderStageHeader() {
    const st = fermStage(recipe);
    document.getElementById("stage-h").textContent = t("stage.title", { stage: st.name });
    document.getElementById("stage-hint").textContent = t("stage.hint", { duration: fmtDur(st.duration.value, st.duration.unit) });
    document.getElementById("chart-help").textContent = t("chart.help");
  }

  let geom = null;
  function renderChart() {
    const wrap = document.getElementById("chart-wrap");
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const W = Math.max(wrap.clientWidth, 280);
    const st = fermStage(recipe);
    const total = stageTotal(st);
    const segs = segments(st);
    const pst = pending ? fermStage(pending.next) : null;
    const psegs = pst ? segments(pst) : null;
    const temps = [...segs, ...(psegs || [])].filter((s) => s.temp !== null).map((s) => s.temp);
    const domain = gesture?.domain || [Math.min(40, Math.floor((Math.min(...temps) - 10) / 10) * 10), Math.max(90, Math.ceil((Math.max(...temps) + 10) / 10) * 10)];
    const [lo, hi] = domain;
    const mStart = 3.75 * rem;
    const mEnd = 1.75 * rem;
    const plotTop = 1.75 * rem;
    const plotH = 12 * rem;
    const plotW = W - mStart - mEnd;
    const axisY = plotTop + plotH;
    const laneTop = axisY + 2.75 * rem;
    const laneH = 3.25 * rem;
    const H = laneTop + laneH + 0.5 * rem;
    const x = (d) => (rtl ? W - mStart - (d / total) * plotW : mStart + (d / total) * plotW);
    const y = (v) => plotTop + ((hi - v) / (hi - lo)) * plotH;
    geom = { W, H, mStart, mEnd, plotW, plotTop, plotH, lo, hi, total, rtl, domain };
    const hit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--graph-hit-size")) || 28;
    const pr = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--graph-point-radius")) || 7;
    const plotX1 = Math.min(x(0), x(total));
    const parts = [];
    parts.push(`<rect class="plot-bg" x="${plotX1}" y="${plotTop}" width="${plotW}" height="${plotH}" />`);
    // horizontal grid and temperature labels at the start side
    for (let v = lo; v <= hi; v += 10) {
      const yy = y(v);
      parts.push(`<line class="grid" x1="${plotX1}" y1="${yy}" x2="${plotX1 + plotW}" y2="${yy}" />`);
      const lx = rtl ? W - mStart + 0.4 * rem : mStart - 0.4 * rem;
      parts.push(`<text class="tick" x="${lx}" y="${yy + 0.3 * rem}" text-anchor="${rtl ? "start" : "end"}">${esc(t("unit.F", { value: num(v) }))}</text>`);
    }
    // vertical day grid
    const every = plotW / total >= 2.4 * rem ? 1 : 2;
    for (let d = 0; d <= total; d++) {
      parts.push(`<line class="grid${d % 7 === 0 ? " grid-strong" : ""}" x1="${x(d)}" y1="${plotTop}" x2="${x(d)}" y2="${axisY}" />`);
      if (d % every === 0 || d === total) parts.push(`<text class="tick" x="${x(d)}" y="${axisY + 1.1 * rem}" text-anchor="middle">${esc(num(d))}</text>`);
    }
    parts.push(`<text class="axis-title" x="${rtl ? W - mStart : mStart}" y="${plotTop - 0.55 * rem}" text-anchor="${rtl ? "end" : "start"}">${tx("chart.axis.temp")}</text>`);
    parts.push(`<text class="axis-title" x="${rtl ? mEnd : W - mEnd}" y="${axisY + 2.2 * rem}" text-anchor="${rtl ? "start" : "end"}">${tx("chart.axis.time")}</text>`);
    parts.push(`<line class="axis" x1="${plotX1}" y1="${axisY}" x2="${plotX1 + plotW}" y2="${axisY}" />`);

    const changedIds = new Set();
    if (psegs) {
      segs.forEach((c) => { const n = psegs.find((s) => s.step.id === c.step.id); if (!n || n.start !== c.start || n.end !== c.end || n.temp !== c.temp) changedIds.add(c.step.id); });
    }
    const items = []; // keyboard order: point, hold, point, hold, ..., additions
    segs.forEach((s) => {
      const selStep = selection && selection.kind !== "addition" && selection.id === s.step.id;
      const removing = pending?.removing === s.step.id;
      const xa = Math.min(x(s.start), x(s.end));
      const xb = Math.max(x(s.start), x(s.end));
      if (s.temp === null) {
        items.push({ key: `hold-${s.step.id}`, svg: `<g role="button" class="hold gap" data-key="hold-${s.step.id}" data-kind="step" data-id="${s.step.id}" aria-pressed="${selStep}" aria-label="${esc(holdLabel(s, segs.length))}">
          <rect class="gap-box" x="${xa + 2}" y="${plotTop + 4}" width="${xb - xa - 4}" height="${plotH - 8}" />
          <text class="gap-label" x="${(xa + xb) / 2}" y="${plotTop + plotH / 2}" text-anchor="middle">! ${tx("overview.gap")}</text>
          <rect class="focus-ring" x="${xa}" y="${plotTop}" width="${xb - xa}" height="${plotH}" /></g>` });
        return;
      }
      const yy = y(s.temp);
      if (selStep) parts.push(`<rect class="sel-band" x="${xa}" y="${plotTop}" width="${xb - xa}" height="${plotH}" />`);
      const point = `<g role="button" class="point${selection?.kind === "point" && selStep ? " is-selected" : ""}${removing ? " is-removing" : ""}" data-key="pt-${s.step.id}" data-kind="point" data-id="${s.step.id}" aria-pressed="${selection?.kind === "point" && selStep}" aria-label="${esc(pointLabel(s, segs.length))}">
          <circle class="hit" cx="${x(s.start)}" cy="${yy}" r="${hit / 2}" />
          ${selection?.kind === "point" && selStep ? `<circle class="sel-ring" cx="${x(s.start)}" cy="${yy}" r="${pr + 5}" />` : ""}
          <circle class="dot" cx="${x(s.start)}" cy="${yy}" r="${pr}" />
          <circle class="focus-ring" cx="${x(s.start)}" cy="${yy}" r="${hit / 2 + 1}" /></g>`;
      const hold = `<g role="button" class="hold${selStep ? " is-selected" : ""}" data-key="hold-${s.step.id}" data-kind="step" data-id="${s.step.id}" aria-pressed="${!!selStep && selection.kind === "step"}" aria-label="${esc(holdLabel(s, segs.length))}">
          <rect class="hit" x="${xa}" y="${yy - hit / 2}" width="${xb - xa}" height="${hit}" />
          <line class="hold-line" x1="${xa}" y1="${yy}" x2="${xb}" y2="${yy}" />
          ${changedIds.has(s.step.id) ? "" : `<text class="hold-label" x="${(xa + xb) / 2}" y="${yy - 0.7 * rem}" text-anchor="middle">${esc(fmtTemp(s.step.temperature))}</text>`}
          <rect class="focus-ring" x="${xa}" y="${yy - hit / 2}" width="${xb - xa}" height="${hit}" /></g>`;
      items.push({ key: `pt-${s.step.id}`, svg: point, z: 2 });
      items.push({ key: `hold-${s.step.id}`, svg: hold, z: 1 });
    });

    // pending overlay: the proposed holds, dashed and labelled
    if (psegs) {
      const changed = pending.focusStep;
      psegs.forEach((s) => {
        if (s.temp === null) return;
        const same = segs.find((c) => c.step.id === s.step.id && c.start === s.start && c.end === s.end && c.temp === s.temp);
        if (same) return;
        const yy = y(s.temp);
        parts.push(`<line class="pending-line" x1="${x(s.start)}" y1="${yy}" x2="${x(s.end)}" y2="${yy}" />`);
        parts.push(`<circle class="pending-dot" cx="${x(s.start)}" cy="${yy}" r="${pr}" />`);
        parts.push(`<text class="hold-label pending-label" x="${(x(s.start) + x(s.end)) / 2}" y="${yy - 0.7 * rem}" text-anchor="middle">${esc(fmtTemp(s.step.temperature))}</text>`);
        if (s.step.id === changed || !changed) parts.push(pendingTag(x(s.start), yy, rem));
      });
      if (pending.removing) {
        const r = segs.find((s) => s.step.id === pending.removing);
        if (r) parts.push(pendingTag(x(r.start), y(r.temp), rem));
      }
    }

    // additions lane
    const laneParts = [];
    laneParts.push(`<rect class="lane-bg" x="${plotX1}" y="${laneTop}" width="${plotW}" height="${laneH}" />`);
    laneParts.push(`<text class="axis-title" x="${rtl ? W - mStart : mStart}" y="${laneTop - 0.45 * rem}" text-anchor="${rtl ? "end" : "start"}">${tx("chart.lane")}</text>`);
    recipe.additions.filter((a) => a.stage === st.id).forEach((a) => {
      const d = additionDay(a, total);
      const sel = selection?.kind === "addition" && selection.id === a.id;
      const ax = x(d);
      const ay = laneTop + laneH / 2;
      const label = t("chart.addition.short", { ingredient: a.ingredient, day: num(d) });
      items.push({ key: `add-${a.id}`, z: 3, svg: `<g role="button" class="addition${sel ? " is-selected" : ""}" data-key="add-${a.id}" data-kind="addition" data-id="${a.id}" aria-pressed="${sel}" aria-label="${esc(describe({ kind: "addition", id: a.id }))}">
        <line class="anchor-line" x1="${ax}" y1="${plotTop}" x2="${ax}" y2="${laneTop}" />
        <rect class="hit" x="${ax - hit / 2}" y="${ay - hit / 2}" width="${hit}" height="${hit}" />
        <rect class="chip${sel ? " chip-selected" : ""}" x="${ax - 0.6 * rem}" y="${ay - 0.6 * rem}" width="${1.2 * rem}" height="${1.2 * rem}" rx="3" transform="rotate(45 ${ax} ${ay})" />
        <text class="chip-label" x="${ax}" y="${laneTop + laneH + 0.1 * rem}" text-anchor="middle" lang="${esc(a.lang)}">${esc(label)}</text>
        <rect class="focus-ring" x="${ax - hit / 2 - 1}" y="${ay - hit / 2 - 1}" width="${hit + 2}" height="${hit + 2}" /></g>` });
      if (pending?.movingAddition === a.id) {
        const na = pending.next.additions.find((z) => z.id === a.id);
        const px = x(additionDay(na, total));
        laneParts.push(`<line class="pending-line" x1="${px}" y1="${plotTop}" x2="${px}" y2="${laneTop}" />`);
        laneParts.push(`<rect class="pending-chip" x="${px - 0.6 * rem}" y="${ay - 0.6 * rem}" width="${1.2 * rem}" height="${1.2 * rem}" rx="3" transform="rotate(45 ${px} ${ay})" />`);
        laneParts.push(pendingTag(px, ay - 0.9 * rem, rem));
      }
    });

    // roving tabindex: one tab stop in the chart
    const order = items.map((i) => i.key);
    let current = gesture?.key || (selection && order.includes(keyFor(selection)) ? keyFor(selection) : order[0]);
    if (!order.includes(current)) current = order[0];
    const svgItems = items
      .slice().sort((a, b) => (a.z || 0) - (b.z || 0))
      .map((i) => i.svg.replace(`data-key="${i.key}"`, `data-key="${i.key}" tabindex="${i.key === current ? 0 : -1}"`))
      .join("");
    wrap.dataset.order = order.join(" ");
    wrap.innerHTML = `<svg class="timeline" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(t("chart.label", { stage: st.name, count: segs.length }))}" direction="ltr">
      ${parts.join("")}${laneParts.join("")}${svgItems}</svg>`;
  }
  function pendingTag(px, py, rem) {
    const label = t("chart.pending");
    const w = Math.max(4.5 * rem, label.length * 0.55 * rem + 1.2 * rem);
    const tx0 = Math.min(Math.max(px - w / 2, 2), (geom?.W || 600) - w - 2);
    return `<g class="pending-tag"><rect x="${tx0}" y="${py - 2.6 * rem}" width="${w}" height="${1.5 * rem}" rx="4" />
      <text x="${tx0 + w / 2}" y="${py - 1.5 * rem}" text-anchor="middle">◇ ${esc(label)}</text></g>`;
  }

  function renderTables() {
    const st = fermStage(recipe);
    const shown = pending ? fermStage(pending.next) : st;
    const cur = segments(st);
    const segs = segments(shown);
    const rows = segs.map((s) => {
      const before = cur.find((c) => c.step.id === s.step.id);
      const changed = pending && (!before || before.start !== s.start || before.end !== s.end || before.temp !== s.temp);
      const sel = selection && selection.kind !== "addition" && selection.id === s.step.id;
      return `<tr class="${changed ? "row-pending" : ""}${sel ? " row-selected" : ""}">
        <th scope="row">${esc(num(s.n))}</th>
        <td>${esc(fmtDay(s.start))}</td>
        <td>${esc(fmtDur(s.end - s.start, "day"))}</td>
        <td>${s.temp === null ? `<span class="gap-text"><span aria-hidden="true">!</span> ${tx("table.unknown")}</span>` : esc(fmtTemp(s.step.temperature))}</td>
        <td>${changed ? `<span class="tag-pending">◇ ${tx("source.proposed")}</span>` : tx(`source.${s.step.source}`)}</td>
        <td><button type="button" class="btn btn-sm" data-key="row-${s.step.id}" data-action="select-step" data-id="${s.step.id}" aria-pressed="${!!sel}"${pending ? ' aria-disabled="true"' : ""}>${tx("table.steps.select", { n: num(s.n) })}</button></td>
      </tr>`;
    });
    if (pending?.removing) {
      const r = cur.find((c) => c.step.id === pending.removing);
      rows.push(`<tr class="row-pending row-removed"><th scope="row">${esc(num(r.n))}</th><td>${esc(fmtDay(r.start))}</td><td>${esc(fmtDur(r.end - r.start, "day"))}</td><td>${esc(fmtTemp(r.step.temperature))}</td><td><span class="tag-pending">◇ ${tx("source.proposed")}: ${tx("insp.remove")}</span></td><td></td></tr>`);
    }
    document.getElementById("steps-table").innerHTML = `<caption class="hint">${tx("source.calculated")}: ${tx("table.steps.start")}, ${tx("table.steps.duration")}</caption>
      <thead><tr><th scope="col">${tx("table.steps.n")}</th><th scope="col">${tx("table.steps.start")}</th><th scope="col">${tx("table.steps.duration")}</th><th scope="col">${tx("table.steps.temp")}</th><th scope="col">${tx("table.steps.source")}</th><th scope="col"><span class="sr-only">${tx("table.selected")}</span></th></tr></thead>
      <tbody>${rows.join("")}</tbody>`;
    const total = stageTotal(shown);
    const adds = (pending ? pending.next : recipe).additions.filter((a) => a.stage === st.id).map((a) => {
      const sel = selection?.kind === "addition" && selection.id === a.id;
      const changed = pending?.movingAddition === a.id;
      return `<tr class="${changed ? "row-pending" : ""}${sel ? " row-selected" : ""}">
        <th scope="row" lang="${esc(a.lang)}">${esc(a.ingredient)} <span class="muted">(${tx(`point.${a.timing.point}`)})</span></th>
        <td>${esc(fmtAmount(a))}</td>
        <td>${esc(timingText(a))}<br><span class="hint">${tx(`timing.anchor.${a.timing.basis}`)}</span></td>
        <td>${esc(fmtDay(additionDay(a, total)))}${changed ? ` <span class="tag-pending">◇ ${tx("source.proposed")}</span>` : ""}</td>
        <td><button type="button" class="btn btn-sm" data-key="row-${a.id}" data-action="select-addition" data-id="${a.id}" aria-pressed="${sel}"${pending ? ' aria-disabled="true"' : ""}>${tx("table.adds.select", { ingredient: a.ingredient })}</button></td>
      </tr>`;
    }).join("");
    document.getElementById("adds-table").innerHTML = `<thead><tr><th scope="col">${tx("table.adds.ingredient")}</th><th scope="col">${tx("table.adds.amount")}</th><th scope="col">${tx("table.adds.timing")}</th><th scope="col">${tx("table.adds.day")}</th><th scope="col"><span class="sr-only">${tx("table.selected")}</span></th></tr></thead><tbody>${adds}</tbody>`;
  }

  function renderPending() {
    const el = document.getElementById("pending");
    if (!pending) { el.hidden = true; el.innerHTML = ""; return; }
    el.hidden = false;
    el.innerHTML = `<h2 id="pending-h"><span aria-hidden="true">◇</span> ${tx("pending.title")}</h2>
      <p>${esc(pending.text)}</p>
      <h3>${tx("pending.effects")}</h3>
      <ul class="effects">${pending.effects.map((k) => `<li><span aria-hidden="true">⊘</span> ${tx(k)}</li>`).join("")}</ul>
      <details><summary>${tx("pending.commands")}</summary><ol class="commands">${pending.commands.map((c) => `<li><code>${esc(c)}</code></li>`).join("")}</ol></details>
      <p class="pending-actions">
        <button type="button" class="btn btn-primary" data-key="pending-apply" data-action="apply">${tx("pending.apply")}</button>
        <button type="button" class="btn" data-key="pending-cancel" data-action="cancel">${tx("pending.cancel")}</button>
      </p>`;
  }

  function field(key, label, value, err, attrs = "") {
    return `<p class="field"><label for="${key}">${tx(label)}</label>
      <input id="${key}" data-key="${key}" type="text" inputmode="decimal" autocomplete="off" value="${esc(err ? err.text : value)}" ${err ? `aria-invalid="true" aria-describedby="${key}-err"` : ""} ${attrs}>
      ${err ? `<span class="field-err" id="${key}-err"><span aria-hidden="true">✕</span> ${esc(err.message)}</span>` : ""}</p>`;
  }
  let fieldErrors = {};
  function renderInspector() {
    const el = document.getElementById("inspector");
    const lock = pending ? ` aria-disabled="true"` : "";
    const lockNote = pending ? `<p class="hint"><span aria-hidden="true">ⓘ</span> ${tx("insp.unavailable")}</p>` : "";
    let body = `<p>${tx("insp.none")}</p>`;
    const st = fermStage(recipe);
    if (selection && selection.kind !== "addition" && exists(selection)) {
      const segs = segments(st);
      const s = segs.find((g) => g.step.id === selection.id);
      const removeBlock = s.i === 0
        ? `<p class="hint">${tx("insp.remove.first")}</p>`
        : `<p><button type="button" class="btn btn-danger" data-key="insp-remove" data-action="remove" data-id="${s.step.id}"${lock}>${tx("insp.remove")}</button></p>
           <p class="hint">${tx("insp.remove.hint", { end: fmtDay(s.end) })}</p>`;
      body = `<h3>${tx("insp.hold", { n: num(s.n), count: num(segs.length) })}</h3>
        <dl class="facts">
          <dt>${tx("insp.start")}</dt><dd>${esc(fmtDay(s.start))} <span class="hint">(${tx("source.calculated")})</span></dd>
          <dt>${tx("insp.duration")}</dt><dd>${esc(fmtDur(s.end - s.start, "day"))}</dd>
          <dt>${tx("insp.temp")}</dt><dd>${s.temp === null ? tx("table.unknown") : esc(fmtTemp(s.step.temperature))} <span class="hint">(${tx(`source.${s.step.source}`)})</span></dd>
        </dl>
        <form data-form="edit" data-id="${s.step.id}" novalidate>
          ${field("f-edit-temp", "insp.edit.temp", s.temp === null ? "" : num(s.temp), fieldErrors["f-edit-temp"])}
          ${s.i > 0 ? field("f-edit-day", "insp.edit.day", num(s.start), fieldErrors["f-edit-day"], 'inputmode="numeric"') : ""}
          <p><button type="submit" class="btn" data-key="insp-edit"${lock}>${tx("insp.edit.preview")}</button></p>
        </form>
        ${removeBlock}
        <h3>${tx("insp.add.title")}</h3>
        <form data-form="add" data-id="${s.step.id}" novalidate>
          ${field("f-add-day", "insp.add.day", "", fieldErrors["f-add-day"], 'inputmode="numeric"')}
          ${field("f-add-temp", "insp.add.temp", "", fieldErrors["f-add-temp"])}
          <p><button type="submit" class="btn" data-key="insp-add"${lock}>${tx("insp.add.preview")}</button></p>
        </form>${lockNote}`;
    } else if (selection?.kind === "addition" && exists(selection)) {
      const a = recipe.additions.find((x) => x.id === selection.id);
      const total = stageTotal(st);
      const offLabel = a.timing.basis === "before_end" ? "insp.addition.offset" : "insp.addition.offsetStart";
      body = `<h3 lang="${esc(a.lang)}">${tx("insp.add.title.addition", { ingredient: a.ingredient })}</h3>
        <dl class="facts">
          <dt>${tx("insp.addition.amount")}</dt><dd>${esc(fmtAmount(a))}</dd>
          <dt>${tx("insp.addition.anchor")}</dt><dd>${tx(`timing.anchor.${a.timing.basis}`)}</dd>
          <dt>${tx("table.adds.timing")}</dt><dd>${esc(timingText(a))} <span class="hint">(${tx(`source.${a.source}`)})</span></dd>
          <dt>${tx("insp.addition.day")}</dt><dd>${esc(fmtDay(additionDay(a, total)))} <span class="hint">(${tx("source.calculated")})</span></dd>
        </dl>
        <form data-form="move" data-id="${a.id}" novalidate>
          ${field("f-move-offset", offLabel, a.timing.offset ? num(a.timing.offset.value) : "0", fieldErrors["f-move-offset"], 'inputmode="numeric"')}
          <p><button type="submit" class="btn" data-key="insp-move"${lock}>${tx("insp.addition.preview")}</button></p>
        </form>${lockNote}`;
    }
    el.innerHTML = `<h2 id="insp-h">${tx("insp.title")}</h2>${body}`;
  }

  function renderStats() {
    const st = fermStage(recipe);
    const sum = st.steps.reduce((n, s) => n + Number(s.duration.value), 0);
    document.getElementById("stats").innerHTML = `<h2 id="stats-h">${tx("stats.title")}</h2>
      <ul class="stats">
        <li class="stat"><h3>${tx("stats.og")}</h3><p class="stat-value">${esc(recipe.stated.og)} <span class="badge">${tx("stats.stated")}</span></p><p class="state"><span aria-hidden="true">◇</span> ${tx("stats.notConnected")}</p></li>
        <li class="stat"><h3>${tx("stats.fg")}</h3><p class="stat-value">${esc(recipe.stated.fg)} <span class="badge">${tx("stats.stated")}</span></p><p class="state"><span aria-hidden="true">⊘</span> ${tx("stats.notCalculated")}</p></li>
        <li class="stat"><h3>${tx("stats.length")}</h3><p class="stat-value">${esc(fmtDur(sum, "day"))} <span class="badge badge-calc">${tx("source.calculated")}</span></p></li>
      </ul>`;
  }

  // ---------- input parsing (never guesses, USABILITY §2.4) ----------
  function parseTemp(text) {
    const s = text.trim();
    if (/^\d+(\.\d+)?$/.test(s)) return { value: Number(s) };
    if (/^\d+,\d+$/.test(s)) return { error: t("err.ambiguous", { text: s }) };
    return { error: t("err.number") };
  }
  function parseDay(text) {
    const s = text.trim();
    if (/^\d+$/.test(s)) return { value: Number(s) };
    return { error: t("err.whole") };
  }

  function submitForm(form) {
    if (pending) { announce(t("insp.unavailable")); return; }
    fieldErrors = {};
    const kind = form.dataset.form;
    const id = form.dataset.id;
    const val = (k) => form.querySelector(`#${k}`)?.value ?? "";
    const fail = (k, message) => { fieldErrors[k] = { text: val(k), message }; };
    const st = fermStage(recipe);
    const segs = segments(st);
    let result = null;
    if (kind === "add") {
      const s = segs.find((g) => g.step.id === id);
      const d = parseDay(val("f-add-day"));
      const tp = parseTemp(val("f-add-temp"));
      if (d.error) fail("f-add-day", d.error);
      else if (!(d.value > s.start && d.value < s.end)) fail("f-add-day", t("err.inside", { from: num(s.start + 1), to: num(s.end - 1) }));
      if (tp.error) fail("f-add-temp", tp.error);
      if (!Object.keys(fieldErrors).length) result = proposeAdd(d.value, tp.value);
    } else if (kind === "edit") {
      const s = segs.find((g) => g.step.id === id);
      const tp = parseTemp(val("f-edit-temp"));
      let day = s.start;
      if (s.i > 0) { const d = parseDay(val("f-edit-day")); if (d.error) fail("f-edit-day", d.error); else day = d.value; }
      if (tp.error) fail("f-edit-temp", tp.error);
      if (!Object.keys(fieldErrors).length) {
        result = proposeEdit(id, tp.value, day);
        if (result.error) { fail(result.error === "err.inside" ? "f-edit-day" : "f-edit-temp", t(result.error, result.params)); result = null; }
      }
    } else if (kind === "move") {
      const a = recipe.additions.find((x) => x.id === id);
      const total = stageTotal(st);
      const d = parseDay(val("f-move-offset"));
      if (d.error) fail("f-move-offset", d.error);
      else if (d.value > total) fail("f-move-offset", t("err.dayRange", { from: num(0), to: num(total) }));
      else {
        const day = a.timing.basis === "before_end" ? total - d.value : d.value;
        result = proposeMove(id, day);
        if (result.error) { fail("f-move-offset", t(result.error, result.params)); result = null; }
      }
    }
    if (result) setPending(result, { focusApply: true });
    else {
      renderAll();
      const first = Object.keys(fieldErrors)[0];
      if (first) { focusKey(first); announce(fieldErrors[first].message); }
    }
  }

  // ---------- chart pointer and keyboard ----------
  function svgPoint(evt) {
    const svg = document.querySelector("#chart-wrap svg");
    const r = svg.getBoundingClientRect();
    return { x: evt.clientX - r.left, y: evt.clientY - r.top };
  }
  function dayAt(px) {
    const g = geom;
    const frac = g.rtl ? (g.W - g.mStart - px) / g.plotW : (px - g.mStart) / g.plotW;
    return Math.max(0, Math.min(g.total, frac * g.total));
  }
  const tempAt = (py) => geom.hi - ((py - geom.plotTop) / geom.plotH) * (geom.hi - geom.lo);

  function setupChart() {
    const wrap = document.getElementById("chart-wrap");
    wrap.addEventListener("pointerdown", (e) => {
      const target = e.target.closest("[data-kind]");
      if (!target || e.button !== 0) return;
      if (pending && !gesture) cancelPending({ silent: true });
      const p = svgPoint(e);
      gesture = { kind: target.dataset.kind, id: target.dataset.id, key: target.dataset.key, x0: p.x, y0: p.y, started: false, cancelled: false, domain: geom.domain, day0: Math.round(dayAt(p.x)) };
      wrap.setPointerCapture(e.pointerId);
      e.preventDefault();
      document.querySelector(`[data-key="${gesture.key}"]`)?.focus({ preventScroll: true });
    });
    wrap.addEventListener("pointermove", (e) => {
      if (!gesture || gesture.cancelled) return;
      const p = svgPoint(e);
      if (!gesture.started && Math.hypot(p.x - gesture.x0, p.y - gesture.y0) < DRAG_THRESHOLD) return;
      gesture.started = true;
      const temp = Math.round(tempAt(p.y));
      const day = Math.round(dayAt(p.x));
      let res;
      if (gesture.kind === "step") res = proposeAdd(gesture.day0, temp);
      else if (gesture.kind === "point") {
        const s = segments(fermStage(recipe)).find((g) => g.step.id === gesture.id);
        res = proposeEdit(gesture.id, temp, s.i > 0 ? day : s.start);
      } else if (gesture.kind === "addition") res = proposeMove(gesture.id, day);
      pending = res && !res.error ? res : null;
      gesture.error = res?.error;
      renderChart();
      renderTables();
      renderPending();
    });
    const end = (e) => {
      if (!gesture) return;
      const g = gesture;
      gesture = null;
      try { wrap.releasePointerCapture(e.pointerId); } catch (_) { /* already released */ }
      if (g.cancelled) return;
      if (!g.started) { select({ kind: g.kind, id: g.id }); focusKey(g.key); return; }
      if (pending) { selection = pending.select ? (pending.select.kind === "addition" ? pending.select : { kind: g.kind === "step" ? "step" : "point", id: g.kind === "step" ? g.id : g.id }) : selection; renderAll(); announce(t("ann.pending", { change: pending.text })); }
      else { renderAll(); if (g.error) announce(t(g.error === "chart.cantSplit" ? "chart.cantSplit" : "err.same")); }
    };
    wrap.addEventListener("pointerup", end);
    wrap.addEventListener("pointercancel", (e) => { if (gesture) { gesture.cancelled = true; pending = null; } end(e); renderAll(); });
    wrap.addEventListener("keydown", (e) => {
      const el = e.target.closest("[data-key]");
      if (!el) return;
      const order = wrap.dataset.order.split(" ");
      const i = order.indexOf(el.dataset.key);
      let nextKey = null;
      const fwd = rtl ? "ArrowLeft" : "ArrowRight";
      const back = rtl ? "ArrowRight" : "ArrowLeft";
      if (e.key === fwd || e.key === "ArrowDown") nextKey = order[Math.min(i + 1, order.length - 1)];
      else if (e.key === back || e.key === "ArrowUp") nextKey = order[Math.max(i - 1, 0)];
      else if (e.key === "Home") nextKey = order[0];
      else if (e.key === "End") nextKey = order[order.length - 1];
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (pending) { announce(t("insp.unavailable")); return; } select({ kind: el.dataset.kind, id: el.dataset.id }); focusKey(el.dataset.key); return; }
      else if ((e.key === "Delete" || e.key === "Backspace") && el.dataset.kind === "point") {
        e.preventDefault();
        if (pending) { announce(t("insp.unavailable")); return; }
        const res = proposeRemove(el.dataset.id);
        if (res.error) announce(t(res.error)); else setPending(res);
        return;
      }
      if (nextKey) {
        e.preventDefault();
        wrap.querySelectorAll("[tabindex]").forEach((n) => n.setAttribute("tabindex", n.dataset.key === nextKey ? "0" : "-1"));
        focusKey(nextKey);
      }
    });
  }

  // ---------- global events ----------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-action]");
    if (!b) return;
    if (b.getAttribute("aria-disabled") === "true") { announce(t("insp.unavailable")); return; }
    const a = b.dataset.action;
    if (a === "apply") applyPending();
    else if (a === "cancel") cancelPending();
    else if (a === "remove") { const r = proposeRemove(b.dataset.id); if (r.error) announce(t(r.error)); else setPending(r, { focusApply: true }); }
    else if (a === "select-step") { select({ kind: "step", id: b.dataset.id }); focusKey(b.dataset.key); }
    else if (a === "select-addition") { select({ kind: "addition", id: b.dataset.id }); focusKey(b.dataset.key); }
    else if (a === "edit-stage") document.getElementById("stage-h").focus();
  });
  document.addEventListener("submit", (e) => { const f = e.target.closest("form[data-form]"); if (f) { e.preventDefault(); submitForm(f); } });
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const inField = e.target.matches?.("input, select, textarea");
    if (e.key === "Escape") {
      if (gesture && gesture.started) { gesture.cancelled = true; pending = null; renderAll(); announce(t("ann.dragCancelled")); return; }
      if (pending && !inField) { cancelPending(); return; }
    }
    if (mod && !inField && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && !inField && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
  });
  document.getElementById("btn-undo").addEventListener("click", undo);
  document.getElementById("btn-redo").addEventListener("click", redo);
  document.getElementById("btn-reset").addEventListener("click", () => {
    recipe = clone(DATA); history = []; pos = 0; pending = null; selection = null; fieldErrors = {};
    renderAll(); announce(t("ann.reset"));
  });

  // ---------- preferences (remembered per browser; nothing else is stored) ----------
  function applyTheme(v) { if (v === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; }
  function applyLocale(v) {
    locale = v;
    MESSAGES = buildCatalog(v);
    rtl = v === "en-XB";
    document.documentElement.lang = v;
    document.documentElement.dir = rtl ? "rtl" : "ltr";
    pluralRules = new Intl.PluralRules("en");
    numberFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
  }
  function pref(name, apply) {
    const sel = document.getElementById(`pref-${name}`);
    let v = null;
    try { v = localStorage.getItem(STORE + name); } catch (_) { /* storage unavailable */ }
    if (v && [...sel.options].some((o) => o.value === v)) sel.value = v;
    apply(sel.value);
    sel.addEventListener("change", () => {
      apply(sel.value);
      try { localStorage.setItem(STORE + name, sel.value); } catch (_) { /* fine */ }
      renderAll();
    });
  }
  pref("theme", applyTheme);
  pref("locale", applyLocale);
  setupChart();
  new ResizeObserver(() => { if (!gesture) renderChart(); }).observe(document.getElementById("chart-wrap"));
  renderAll();
  window.__timelinePrototype = { get recipe() { return recipe; }, get pending() { return pending; }, get pos() { return pos; } };
})();
