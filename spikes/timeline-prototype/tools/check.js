/*
 * Scripted checks for the timeline prototype. Throwaway, like the prototype.
 * Installs nothing. Point PLAYWRIGHT_MODULE at an installed Playwright
 * package whose Chromium is installed; optionally AXE at an axe.min.js:
 *   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright AXE=/path/to/axe.min.js node tools/check.js
 * Screenshots go to $CHECK_OUT (default: a new temporary directory).
 */
if (!process.env.PLAYWRIGHT_MODULE) { console.error("Set PLAYWRIGHT_MODULE to an installed playwright package."); process.exit(2); }
const pw = require(process.env.PLAYWRIGHT_MODULE);
const path = require("path");
const fs = require("fs");
const os = require("os");
const ROOT = "file://" + path.resolve(__dirname, "..", "index.html");
const OUT = process.env.CHECK_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "timeline-prototype-"));
let failures = 0;
const check = (name, cond, extra = "") => { if (!cond) failures++; console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

(async () => {
  const browser = await pw.chromium.launch();
  console.log(`chromium ${browser.version()}; screenshots: ${OUT}`);
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(m.text()); });
  const status = async () => (await page.textContent("#status")).trim();
  const waitStatus = async (re) => { await page.waitForFunction((s) => new RegExp(s).test(document.getElementById("status").textContent), re.source, { timeout: 3000 }).catch(() => {}); return status(); };
  const steps = () => page.evaluate(() => window.__timelinePrototype.recipe.stages.find((s) => s.editable).steps.map((s) => [s.duration.value, s.temperature && s.temperature.value]));
  const center = async (sel) => { await page.locator(sel).first().evaluate((e) => e.scrollIntoView({ block: "center" })); const b = await page.locator(sel).first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };
  // Pixel position of a day and temperature in the chart, from the page's own geometry.
  const at = (day, temp) => page.evaluate(([d, tp]) => {
    const svg = document.querySelector("#chart-wrap svg"); const r0 = svg.getBoundingClientRect();
    if (r0.top < 0 || r0.bottom > innerHeight - 60) svg.scrollIntoView({ block: "center" });
    const r = svg.getBoundingClientRect();
    const g = svg.viewBox.baseVal; const W = g.width; const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const mStart = 3.75 * rem, mEnd = 1.75 * rem, plotW = W - mStart - mEnd, plotTop = 1.75 * rem, plotH = 12 * rem;
    const rtl = document.documentElement.dir === "rtl";
    const ticks = [...svg.querySelectorAll("text.tick")].map((n) => n.textContent).filter((s) => /°F/.test(s)).map((s) => parseFloat(s.replace(/[^\d.]/g, "")));
    const lo = Math.min(...ticks), hi = Math.max(...ticks);
    const x = rtl ? W - mStart - (d / 14) * plotW : mStart + (d / 14) * plotW;
    return { x: r.left + x, y: r.top + plotTop + ((hi - tp) / (hi - lo)) * plotH };
  }, [day, temp]);

  await page.goto(ROOT);
  await page.waitForSelector("#chart-wrap svg");

  // 1. Start state: one stated 68 °F hold of 14 days, gaps for unknown temperatures, stated estimates.
  check("start: one 14-day hold at 68 °F", JSON.stringify(await steps()) === JSON.stringify([["14", "68"]]));
  const ov = await page.textContent("#overview");
  check("overview: gaps for boil and chill", (ov.match(/Temperature not given/g) || []).length === 2, `${(ov.match(/Temperature not given/g) || []).length}`);
  check("overview: scale breaks labelled between stages", (await page.$$eval(".ov-break", (n) => n.filter((e) => /Scale break/.test(e.textContent)).length)) === 3);
  check("overview: each stage states its own time scale", (ov.match(/Time scale:/g) || []).length === 4);
  const stats = await page.textContent("#stats");
  check("stats: stated vs calculated distinguished", /Stated estimate/.test(stats) && /Calculated from the step durations/.test(stats) && /Not calculated: no accepted formula yet/.test(stats));
  check("table: source column says stated", /Stated by the recipe/.test(await page.textContent("#steps-table")));

  // 2. Click a hold selects it (no change).
  let p = await at(3, 68);
  await page.mouse.click(p.x, p.y);
  check("click hold: selected", (await page.getAttribute('[data-key="hold-sp-ferm-1"]', "aria-pressed")) === "true");
  check("click hold: no pending change", (await page.isHidden("#pending")));
  check("click hold: inspector shows it", /Hold 1 of 1/.test(await page.textContent("#inspector")));

  // 3. Drag the hold body from day 7 up to 72 °F: preview inserting a point at day 7.
  p = await at(7, 68);
  const q = await at(9, 72);
  await page.mouse.move(p.x, p.y); await page.mouse.down();
  await page.mouse.move(p.x + 2, p.y - 2); // under the threshold
  check("drag under threshold: no preview", await page.evaluate(() => !window.__timelinePrototype.pending));
  await page.mouse.move(q.x, q.y, { steps: 6 });
  const live = await page.evaluate(() => window.__timelinePrototype.pending && window.__timelinePrototype.pending.text);
  check("drag hold: live preview at the day where the drag began", /day 7: hold at 72 °F through day 14/.test(live || ""), live);
  await page.mouse.up();
  await page.screenshot({ path: `${OUT}/light-pending-add.png`, fullPage: true });
  const pend = await page.textContent("#pending");
  check("pending: shown with Apply and Cancel", /Apply/.test(pend) && /Cancel/.test(pend));
  check("pending: Effect on FG not calculated", /Effect on FG not calculated/.test(pend));
  check("pending: not applied yet", JSON.stringify(await steps()) === JSON.stringify([["14", "68"]]));
  check("pending: table marks the proposed rows", /Proposed, not applied/.test(await page.textContent("#steps-table")));
  await page.click('[data-key="pending-apply"]');
  check("apply: two seven-day holds, 68 then 72", JSON.stringify(await steps()) === JSON.stringify([["7", "68"], ["7", "72"]]), JSON.stringify(await steps()));
  check("apply: announced", /^Applied: setpoint added at day 7, 72 °F/.test(await waitStatus(/Applied/)));
  check("apply: one undo step", (await page.evaluate(() => window.__timelinePrototype.pos)) === 1);
  check("table: second hold entered by you", /Entered by you/.test(await page.textContent("#steps-table")));

  // 4. Undo and redo the whole change in one step each.
  await page.click("#btn-undo");
  check("undo: back to one hold", JSON.stringify(await steps()) === JSON.stringify([["14", "68"]]));
  check("undo: announced", /^Undid: setpoint added/.test(await waitStatus(/Undid/)));
  await page.keyboard.press("Control+Shift+Z");
  check("redo (Ctrl+Shift+Z): two holds again", JSON.stringify(await steps()) === JSON.stringify([["7", "68"], ["7", "72"]]));

  // 5. Drag the second point's handle: edits that setpoint; Cancel leaves it.
  const newId = await page.evaluate(() => window.__timelinePrototype.recipe.stages.find((s) => s.editable).steps[1].id);
  let c = await center(`[data-key="pt-${newId}"] .hit`);
  const r = await at(8, 76);
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(r.x, r.y, { steps: 6 }); await page.mouse.up();
  const ed = await page.evaluate(() => window.__timelinePrototype.pending && window.__timelinePrototype.pending.text);
  check("drag point: proposes moving it to day 8 at 76 °F", /day 7 to day 8 and change it from 72 °F to 76 °F/.test(ed || ""), ed);
  await page.keyboard.press("Escape");
  check("Escape: cancels the pending change", await page.evaluate(() => !window.__timelinePrototype.pending) && JSON.stringify(await steps()) === JSON.stringify([["7", "68"], ["7", "72"]]));

  // 6. Escape during a drag cancels the gesture.
  c = await center(`[data-key="pt-${newId}"] .hit`);
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x, c.y - 40, { steps: 4 });
  await page.keyboard.press("Escape"); await page.mouse.up();
  check("Escape during drag: nothing pending", await page.evaluate(() => !window.__timelinePrototype.pending));

  // 7. Inspector, keyboard only: remove the second setpoint; the first hold extends through day 14.
  await page.click(`[data-key="row-${newId}"]`);
  await page.focus('[data-key="insp-remove"]');
  await page.keyboard.press("Enter");
  check("remove: pending text", /continues through day 14\. The stage stays 14 days/.test(await page.textContent("#pending")));
  check("remove: focus on Apply", (await page.evaluate(() => document.activeElement.dataset.key)) === "pending-apply");
  await page.keyboard.press("Enter");
  check("remove applied: one 14-day hold at 68", JSON.stringify(await steps()) === JSON.stringify([["14", "68"]]));

  // 8. Inspector add with fields: validation, then 72 °F at day 7.
  await page.click('[data-key="row-sp-ferm-1"]');
  await page.fill("#f-add-day", "14"); await page.fill("#f-add-temp", "72,5");
  await page.click('[data-key="insp-add"]');
  check("add: day outside the hold refused with a reason", /Choose a day between 1 and 13/.test(await page.textContent("#inspector")));
  check("add: ambiguous decimal refused", /ambiguous/.test(await page.textContent("#inspector")));
  check("add: focus on the first invalid field", (await page.evaluate(() => document.activeElement.id)) === "f-add-day");
  await page.fill("#f-add-day", "7"); await page.fill("#f-add-temp", "72");
  await page.press("#f-add-temp", "Enter");
  await page.keyboard.press("Enter"); // focus moved to Apply
  check("add by fields: two seven-day holds", JSON.stringify(await steps()) === JSON.stringify([["7", "68"], ["7", "72"]]));

  // 9. Chart keyboard: one tab stop, arrows move, Delete proposes removing an interior setpoint.
  await page.focus('[data-key^="pt-sp-ferm-1"]');
  const stops = await page.$$eval('#chart-wrap [tabindex="0"]', (n) => n.length);
  check("chart: one tab stop", stops === 1, `${stops}`);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  const fk = await page.evaluate(() => document.activeElement.dataset.key);
  check("chart: arrows reach the second setpoint", fk.startsWith("pt-sp-new"), fk);
  await page.keyboard.press("Delete");
  check("chart: Delete proposes removal", /Remove the setpoint at day 7/.test(await page.textContent("#pending")));
  await page.click('[data-key="pending-cancel"]');

  // 10. Dry hop: drag from day 10 to day 8; anchor stays "before the end"; then the timing field.
  c = await center('[data-key="add-ad-dryhop"] .hit');
  const d8 = await at(8, 68);
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(d8.x, c.y, { steps: 6 }); await page.mouse.up();
  const mv = await page.textContent("#pending");
  check("dry hop drag: proposes day 8, 6 days before the end", /from day 10 to day 8: 6 days before the end of the stage/.test(mv), mv.slice(0, 160));
  check("dry hop drag: anchor kept", /anchor stays at the end of the stage/.test(mv));
  await page.click('[data-key="pending-apply"]');
  const timing = await page.evaluate(() => window.__timelinePrototype.recipe.additions[0].timing);
  check("dry hop applied: before_end 6 days", timing.basis === "before_end" && timing.offset.value === "6", JSON.stringify(timing));
  check("table: anchor visible", /Anchored to the end of the stage/.test(await page.textContent("#adds-table")));
  await page.click('[data-key="row-ad-dryhop"]');
  await page.fill("#f-move-offset", "3"); await page.press("#f-move-offset", "Enter"); await page.keyboard.press("Enter");
  check("dry hop by field: day 11", /day 11/.test(await page.textContent("#adds-table")));
  await page.screenshot({ path: `${OUT}/light-after.png`, fullPage: true });

  // 11. Pointer target sizes: every interactive element at least 24 x 24 px (WCAG 2.5.8).
  const small = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll("button, input, select, summary, a[href], #chart-wrap [role=button] .hit").forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) return;
      if (b.width < 24 || b.height < 24) out.push(`${el.dataset.key || el.id || el.tagName} ${Math.round(b.width)}x${Math.round(b.height)}`);
    });
    return out;
  });
  check("targets: all >= 24 px", small.length === 0, small.join(", "));

  // 12. Keyboard: Tab reaches the chart, tables, and inspector; no focus traps.
  await page.reload(); await page.waitForSelector("#chart-wrap svg");
  const seen = [];
  for (let i = 0; i < 40; i++) { await page.keyboard.press("Tab"); seen.push(await page.evaluate(() => document.activeElement.dataset.key || document.activeElement.id || document.activeElement.tagName)); }
  check("Tab order: undo, chart, table rows", seen.includes("btn-undo") && seen.some((k) => /^pt-|^hold-/.test(k)) && seen.some((k) => /^row-/.test(k)), seen.join(" "));

  // 13. Themes, pseudo-locales, RTL, narrow width: render, screenshot, check overflow and axe.
  const axePath = process.env.AXE;
  const axe = async (label) => {
    if (!axePath) return;
    await page.addScriptTag({ path: axePath });
    const res = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"], preload: false })).violations.map((v) => `${v.id} (${v.nodes.length})`));
    check(`axe: ${label}`, res.length === 0, res.join(", "));
  };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const setPref = async (theme, locale) => {
    await page.evaluate(() => { document.querySelector(".proto-controls").open = true; });
    await page.selectOption("#pref-theme", theme); await page.selectOption("#pref-locale", locale); await page.waitForTimeout(150);
  };
  for (const [theme, locale] of [["light", "en"], ["dark", "en"], ["contrast", "en"], ["light", "en-XA"], ["dark", "en-XB"]]) {
    await setPref(theme, locale);
    await page.mouse.click(...Object.values(await at(3, 68)));
    const name = `${theme}-${locale}`;
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
    check(`${name}: no sideways scroll at 1360 px`, (await overflow()) <= 0, `${await overflow()}`);
    await axe(name);
  }
  // RTL: day 0 is on the right.
  const xs = await page.evaluate(() => [...document.querySelectorAll("#chart-wrap text.tick")].filter((n) => /^\d+$/.test(n.textContent.trim())).map((n) => [Number(n.textContent), Number(n.getAttribute("x"))]));
  const d0 = xs.find((v) => v[0] === 0); const d14 = xs.find((v) => v[0] === 14);
  check("RTL: time runs right to left", d0 && d14 && d0[1] > d14[1], JSON.stringify([d0, d14]));
  await page.mouse.click(...Object.values(await at(7, 68))); // select
  p = await at(7, 68); const pr = await at(5, 74);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(pr.x, pr.y, { steps: 6 }); await page.mouse.up();
  const rtlNext = await page.evaluate(() => { const p = window.__timelinePrototype.pending; return p && p.next.stages.find((s) => s.editable).steps.map((s) => [s.duration.value, s.temperature.value]); });
  check("RTL: drag proposes a setpoint at the day where it began", JSON.stringify(rtlNext) === JSON.stringify([["7", "68"], ["7", "74"]]), JSON.stringify(rtlNext));
  await page.screenshot({ path: `${OUT}/dark-en-XB-pending.png`, fullPage: true });
  await page.keyboard.press("Escape");
  // Long text and RTL at a narrow width.
  for (const locale of ["en-XA", "en-XB"]) {
    await page.setViewportSize({ width: 390, height: 900 });
    await setPref("light", locale);
    await page.screenshot({ path: `${OUT}/narrow-${locale}.png`, fullPage: true });
    check(`narrow ${locale}: no sideways scroll at 390 px`, (await overflow()) <= 0, `${await overflow()}`);
  }
  await page.setViewportSize({ width: 1360, height: 1000 });
  await setPref("light", "en");

  const missing = errors.filter((e) => /missing message/.test(e));
  check("no missing messages", missing.length === 0, missing.join("; "));
  check("no console errors", errors.length === 0, errors.slice(0, 5).join("; "));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exit(failures ? 1 : 0);
})();
