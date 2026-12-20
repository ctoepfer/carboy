/*
 * Scripted checks for the UI prototype: keyboard flows, validation, save
 * states, focus, reflow at 320 px, console errors, and axe-core (Chromium
 * only). Throwaway, like the prototype.
 *
 * Installs nothing. Point PLAYWRIGHT_MODULE at an existing Playwright package
 * whose browsers are installed, then:
 *   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node tools/check.js chromium,firefox
 * Screenshots go to $CHECK_OUT (default: a new temporary directory).
 * Results on 2026-11-07 are in docs/product/UI_DESIGN.md §6.
 */
if (!process.env.PLAYWRIGHT_MODULE) { console.error('Set PLAYWRIGHT_MODULE to an installed playwright package.'); process.exit(2); }
const pw = require(process.env.PLAYWRIGHT_MODULE);
const path = require('path');
const fs = require('fs');
const os = require('os');
const ROOT = path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1');
const AXE = path.resolve(__dirname, '..', '..', 'phase1', 'shell-tauri', 'ui', 'shared', 'axe.min.js');
const OUT = process.env.CHECK_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'ui-prototype-'));
console.log(`screenshots: ${OUT}`);
const engines = (process.argv[2] || 'chromium').split(',');
let failures = 0;
function check(name, cond, extra = '') { if (!cond) failures++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); }

(async () => {
  for (const eng of engines) {
    console.log(`\n=== ${eng}`);
    const browser = await pw[eng].launch();
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: 'en-US' });
    // The first part covers the tables-first layout; the timeline-first layout has its own part below.
    await page.addInitScript(() => { try { if (!localStorage.getItem('ui-prototype.layout')) localStorage.setItem('ui-prototype.layout', 'tables'); } catch (_) {} });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
    const mod = 'Control';
    const realClick = page.click.bind(page);
    page.click = async (sel, o) => { await realClick(sel, o); await page.waitForTimeout(80); };
    const status = async () => (await page.textContent('#status')).trim();
    const waitStatus = async (re) => { await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('status').textContent), re.source, { timeout: 3000 }).catch(() => {}); return status(); };
    const convert = (c) => (c * 9) / 5 + 32;
    const focusedKey = () => page.evaluate(() => document.activeElement && (document.activeElement.dataset.key || document.activeElement.tagName));
    const axe = async (label) => {
      await page.addScriptTag({ path: AXE });
      const r = await page.evaluate(async () => { const res = await axe.run(document, { preload: false, runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }); return res.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`); });
      check(`axe ${label}`, r.length === 0, r.join('; '));
    };

    await page.goto('file://' + ROOT);
    await page.waitForSelector('table.data');
    check('library loads, h1 focused', (await page.evaluate(() => document.activeElement.tagName)) === 'H1');
    check('library title', (await page.title()) === 'Recipe library');
    const rows = await page.$$eval('table.data tbody tr', (r) => r.length);
    check('library lists 9 recipes', rows === 9, String(rows));
    if (eng === 'chromium') await axe('library light');

    await page.fill('[data-key=query]', 'stout');
    check('search filters', (await page.$$eval('table.data tbody tr', (r) => r.length)) === 1);
    check('focus stays in search', (await focusedKey()) === 'query');
    await page.fill('[data-key=query]', 'zzz');
    check('empty search state', await page.isVisible('[data-key=clear-search]'));
    await page.click('[data-key=clear-search]');
    check('clear search restores', (await page.$$eval('table.data tbody tr', (r) => r.length)) === 9);

    // Open APA all grain by keyboard.
    await page.focus('[data-key="open-apa-ag"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.doc-head');
    check('editor h1 focused', (await page.evaluate(() => document.activeElement.tagName)) === 'H1');
    check('saved state shown', /Saved as revision 1/.test(await page.textContent('.save-state')));
    const statTexts = await page.$$eval('.stat', (s) => s.map((x) => x.querySelector('.stat-calc').textContent.trim()));
    check('IBU unavailable, not zero', /no accepted formula/.test(statTexts[4]) && !/\b0\b/.test(statTexts[4]));
    check('OG labelled not connected', /not connected/.test(statTexts[0]));
    if (eng === 'chromium') await axe('editor light');

    // Edit an amount by keyboard: Cascade 15 min (second Cascade row).
    const amts = await page.$$eval('[data-commit=amount]:not([data-key^="amt-i-"])', (els) => els.map((e) => e.dataset.key));
    const casc15 = amts[3];
    await page.fill(`[data-key="${casc15}"]`, '21');
    await page.press(`[data-key="${casc15}"]`, 'Enter');
    let s = await waitStatus(/to 21 g/);
    check('amount change announced', /28\.3 g to 21 g/.test(s), s);
    check('focus stays on edited field', (await focusedKey()) === casc15);
    check('unsaved state', /1 unsaved change/.test(await page.textContent('.save-state')));
    check('nav shows change count', /1 change/.test(await page.textContent('#rail-links')));

    // Invalid input.
    for (const [input, re] of [['abc', /isn't an amount/], ['1,5', /comma is ambiguous/], ['2 packets', /count unit, and this ingredient is measured by mass or volume/], ['0', /more than zero/], ['5 furlongs', /isn't a recognised unit/]]) {
      await page.fill(`[data-key="${casc15}"]`, input);
      await page.press(`[data-key="${casc15}"]`, 'Enter');
      const err = await page.evaluate((k) => { const el = document.querySelector(`[data-key="${k}"]`); const id = (el.getAttribute('aria-describedby') || '').split(' ')[0]; return { inv: el.getAttribute('aria-invalid'), msg: id && document.getElementById(id) ? document.getElementById(id).textContent : '' , focused: document.activeElement === el }; }, casc15);
      check(`invalid "${input}" refused with message`, err.inv === 'true' && re.test(err.msg) && err.focused, err.msg);
    }
    await page.press(`[data-key="${casc15}"]`, 'Escape');
    check('Escape restores value', (await page.inputValue(`[data-key="${casc15}"]`)) === '21');
    check('still 1 change after invalid attempts', /1 unsaved change/.test(await page.textContent('.save-state')));
    await page.fill(`[data-key="${casc15}"]`, '1 oz');
    await page.press(`[data-key="${casc15}"]`, 'Enter');
    const unitKey = casc15.replace('amt-', 'unit-');
    check('unit typed with value sets the unit select', (await page.inputValue(`[data-key="${casc15}"]`)) === '1' && (await page.inputValue(`[data-key="${unitKey}"]`)) === 'oz');

    // Undo / redo by keyboard, focus outside a changed text field.
    await page.focus('[data-key=undo]');
    await page.keyboard.press(`${mod}+z`);
    s = await waitStatus(/Undid/);
    check('Ctrl+Z undoes', /Undid/.test(s) && (await page.inputValue(`[data-key="${casc15}"]`)) === '21' && (await page.inputValue(`[data-key="${unitKey}"]`)) === 'g', s);
    await page.keyboard.press(`${mod}+Shift+z`);
    s = await waitStatus(/Redid/);
    check('Ctrl+Shift+Z redoes', (await page.inputValue(`[data-key="${casc15}"]`)) === '1', s);

    // §3.9: quantity and unit are separate. On an existing amount, a unit of the same
    // dimension converts (same physical amount); another dimension asks for a new quantity.
    const grp = await page.evaluate((k) => { const el = document.querySelector(`[data-key="${k}"]`); const g = el.closest('[role=group]'); return g && document.getElementById(g.getAttribute('aria-labelledby')).textContent; }, casc15);
    check('quantity and unit grouped under the addition name', /^Amount of Cascade/.test(grp || ''), grp);
    const hopGroups = await page.$$eval(`[data-key="${unitKey}"] optgroup`, (g) => g.map((x) => x.label));
    check('hop units: weight converts, volume asks; no count', hopGroups.join() === 'Weight: converts, same amount,Volume: enter a new quantity', hopGroups.join());
    await page.focus(`[data-key="${unitKey}"]`);
    await page.selectOption(`[data-key="${unitKey}"]`, 'lb');
    s = await waitStatus(/converted/);
    check('same-dimension unit converts, same amount (1 oz = 0.0625 lb)', /1 oz converted to 0\.0625 lb\. Same amount/.test(s) && (await page.inputValue(`[data-key="${casc15}"]`)) === '0.0625', s);
    check('focus stays on unit select', (await focusedKey()) === unitKey);
    await page.focus('[data-key=undo]');
    await page.keyboard.press(`${mod}+z`);
    await waitStatus(/Undid/);
    check('conversion undoes in one step', (await page.inputValue(`[data-key="${unitKey}"]`)) === 'oz' && (await page.inputValue(`[data-key="${casc15}"]`)) === '1');
    await page.focus(`[data-key="${unitKey}"]`);
    await page.selectOption(`[data-key="${unitKey}"]`, 'L');
    s = await waitStatus(/can't be converted/);
    const pend = await page.evaluate((k) => { const el = document.querySelector(`[data-key="${k}"]`); const ids = (el.getAttribute('aria-describedby') || '').split(' '); return { focused: document.activeElement === el, value: el.value, note: ids.map((i) => (document.getElementById(i) || {}).textContent || '').join(' ') }; }, casc15);
    check('other dimension: no conversion, asks for a new quantity, focus on quantity', /1 oz can't be converted to litres/.test(s) && pend.focused && pend.value === '' && /Type the quantity in litres/.test(pend.note), s);
    check('nothing changed while waiting', /1 unsaved change/.test(await page.textContent('.save-state')));
    await page.keyboard.press('Escape');
    check('Escape keeps the old amount', (await page.inputValue(`[data-key="${casc15}"]`)) === '1' && (await page.inputValue(`[data-key="${unitKey}"]`)) === 'oz');
    await page.focus(`[data-key="${unitKey}"]`);
    await page.selectOption(`[data-key="${unitKey}"]`, 'L');
    await page.waitForTimeout(80);
    await page.keyboard.type('0.5');
    await page.keyboard.press('Enter');
    s = await waitStatus(/to 0\.5 L/);
    check('new quantity entered in the new dimension', /1 oz to 0\.5 L/.test(s), s);
    await page.focus('[data-key=undo]');
    await page.keyboard.press(`${mod}+z`);
    await waitStatus(/Undid/);
    check('re-entry undoes', (await page.inputValue(`[data-key="${casc15}"]`)) === '1' && (await page.inputValue(`[data-key="${unitKey}"]`)) === 'oz');

    // Move an addition to another stage with the select (non-drag).
    const stgKey = amts[6].replace('amt-', 'stg-');
    await page.focus(`[data-key="${stgKey}"]`);
    await page.selectOption(`[data-key="${stgKey}"]`, { label: 'Boil' });
    s = await waitStatus(/moved from/);
    check('move addition announced', /moved from Fermentation to Boil/.test(s), s);
    check('focus stays on stage select', (await focusedKey()) === stgKey);

    // Move a stage with buttons.
    const firstStageId = await page.$eval('.stage-item [data-type=stage]', (b) => b.dataset.id);
    await page.click(`[data-key="down-${firstStageId}"]`);
    s = await waitStatus(/position 2/);
    check('stage moved announced', /position 2 of 4/.test(s), s);
    // Graph stand-in sync: select a node, list follows.
    await page.click('.graph .node >> nth=2');
    await page.waitForTimeout(100);
    const sync = await page.evaluate(() => { const n = document.querySelector('.node.is-selected'); const l = document.querySelector('.stage-item.is-selected [data-type=stage]'); return n && l && n.dataset.id === l.dataset.id; });
    check('graph selection syncs list', sync);
    check('inspector shows stage', /Position/.test(await page.textContent('.inspector')));
    await page.focus('.graph .node[tabindex="0"]');
    await page.keyboard.press('ArrowRight');
    check('graph arrow keys move focus', await page.evaluate(() => document.activeElement.classList.contains('node')));

    // Mouse: type then click Save directly (render hold).
    await page.fill(`[data-key="${amts[0]}"]`, '4800');
    await page.click('[data-key=save]');
    s = await waitStatus(/Saved/);
    check('type then click Save saves both (no lost click)', /as revision 2/.test(s) && (await page.inputValue(`[data-key="${amts[0]}"]`)) === '4800' && /Saved as revision 2/.test(await page.textContent('.save-state')), s);

    // Review: make a change, open review, failure, retry.
    await page.fill(`[data-key="${amts[1]}"]`, '200');
    await page.press(`[data-key="${amts[1]}"]`, 'Enter');
    await page.click('[data-key=review]');
    await page.waitForSelector('.diff');
    check('review h1 focused', (await page.evaluate(() => document.activeElement.textContent)) === 'Review changes');
    const diffText = await page.textContent('.diff');
    check('diff shows before and after', /227 g/.test(diffText) && /200 g/.test(diffText), diffText.replace(/\s+/g, ' ').trim());
    if (eng === 'chromium') await axe('review light');
    await page.click('.proto-controls summary');
    await page.check('#sim-failure');
    await page.click('[data-key=review-save]');
    await page.waitForSelector('[role=alert]');
    check('save failure shown, focus on error', (await focusedKey()) === 'save-error');
    check('draft kept after failure', /1 change/.test(await page.textContent('#rail-links')));
    await page.evaluate(() => { const c = document.getElementById('sim-failure'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.click('[data-key=save-retry]');
    s = await waitStatus(/revision 3/);
    check('retry saves', /revision 3/.test(s), s);

    // Discard with undo.
    await page.fill(`[data-key="${amts[1]}"]`, '150');
    await page.press(`[data-key="${amts[1]}"]`, 'Enter');
    await page.goto(page.url().replace(/#.*/, '') + '#/recipe/apa-ag/review');
    await page.waitForSelector('[data-key=discard]');
    await page.click('[data-key=discard]');
    check('discard offers undo, focused', (await focusedKey()) === 'undo-discard');
    await page.keyboard.press('Enter');
    check('undo discard restores', /1 change/.test(await page.textContent('#rail-links')));

    // Proposal on the Dubbel.
    await page.goto('file://' + ROOT + '#/recipe/dubbel-ag/review');
    await page.waitForSelector('.proposal');
    check('proposal shown with rationale', /Special B/.test(await page.textContent('.proposal')));
    await page.click('[data-key=accept]');
    s = await waitStatus(/accepted/);
    check('proposal accepted as revision 2', /revision 2/.test(s), s);

    // Missing data: Schwarzbier and long recipe.
    await page.goto('file://' + ROOT + '#/recipe/schwarz');
    await page.waitForSelector('.advisories');
    const adv = await page.textContent('.advisories');
    check('Schwarzbier: no culture flagged', /No yeast/.test(adv));
    check('Schwarzbier: mash has no rest', /no rest temperature/.test(adv));
    await page.goto('file://' + ROOT + '#/recipe/long');
    await page.waitForSelector('.advisories');
    const longRows = await page.$$eval('table.editable tbody tr', (r) => r.length);
    check('long recipe renders all additions', longRows === 37, String(longRows));
    const mcu = await page.$$eval('.stat', (s) => s[1].textContent);
    check('MCU names missing inputs', /Missing: Smoked malt/.test(mcu), mcu.replace(/\s+/g, ' '));
    if (eng === 'chromium') await axe('long recipe');
    await page.click('.advisories button >> nth=0');
    check('advisory Show focuses property field', /^prop-/.test(await focusedKey() || ''), await focusedKey());
    await page.fill('[data-key^="prop-"]:focus', '5');
    await page.keyboard.press('Enter');
    s = await waitStatus(/set to/);
    check('property entered', /set to 5/.test(s), s);
    await page.screenshot({ path: `${OUT}/${eng}-long.png`, fullPage: false });

    // New recipe: empty state, add stage, add ingredient with validation.
    await page.goto('file://' + ROOT + '#/library');
    await page.waitForSelector('[data-key=new-recipe]');
    await page.click('[data-key=new-recipe]');
    await page.waitForSelector('.doc-head');
    check('new recipe: not saved yet', /Not saved yet/.test(await page.textContent('.save-state')));
    await page.click('[data-key=add-ingredient]');
    s = await waitStatus(/stage first/);
    check('add ingredient without stage explains', /Add a stage first/.test(s), s);
    await page.click('[data-key=add-stage]');
    await page.selectOption('#as-kind', 'mash');
    await page.click('#dlg-add button[type=submit]');
    await page.click('[data-key=add-ingredient]');
    await page.waitForSelector('#ai-name');
    check('grain defaults to the preference (lb, US brewing)', (await page.inputValue('#ai-unit')) === 'lb');
    check('quantity hint gives an example in that unit', /for example 11 lb/.test(await page.textContent('#ai-amount-hint')));
    await page.selectOption('#ai-type', 'hops');
    check('hops default to oz', (await page.inputValue('#ai-unit')) === 'oz');
    await page.selectOption('#ai-type', 'dryYeastPackaged');
    const yeastGroups = await page.$$eval('#ai-unit optgroup', (g) => g.map((x) => x.label));
    check('packaged dry yeast: count first, defaults to packets', yeastGroups.join() === 'Count,Weight,Volume' && (await page.inputValue('#ai-unit')) === 'package', yeastGroups.join());
    await page.selectOption('#ai-type', 'dryYeastBulk');
    check('bulk dry yeast defaults to grams', (await page.inputValue('#ai-unit')) === 'g');
    await page.fill('#ai-amount', '11');
    await page.selectOption('#ai-unit', 'mg');
    check('new entry: changing the unit keeps the typed number', (await page.inputValue('#ai-amount')) === '11');
    await page.selectOption('#ai-type', 'grain');
    await page.fill('#ai-amount', '');
    await page.click('#dlg-add button[type=submit]');
    const summaryFocused = await page.evaluate(() => document.activeElement.classList.contains('error-summary'));
    const summary = await page.textContent('.error-summary');
    check('dialog errors summarised and focused', summaryFocused && /2 problems/.test(summary), summary);
    await page.fill('#ai-name', 'Local pale malt');
    await page.fill('#ai-amount', '4 kg');
    check('typing "4 kg" sets the unit select', (await page.inputValue('#ai-unit')) === 'kg');
    const errLinked = await page.evaluate(() => { const el = document.getElementById('ai-amount'); return el.getAttribute('aria-invalid') === 'true' && /ai-amount-err/.test(el.getAttribute('aria-describedby')); });
    check('quantity error linked to the field', errLinked);
    await page.click('#dlg-add button[type=submit]');
    s = await waitStatus(/Added Local/);
    check('custom ingredient added', /Added Local pale malt/.test(s), s);
    check('its unknown properties flagged', /Colour unknown/.test(await page.textContent('table.editable')));
    if (eng === 'chromium') await axe('new recipe');
    const added = await page.$eval('table.editable [data-commit=unit]', (e) => e.value);
    check('stored in the unit entered (kg), not the preference (lb)', added === 'kg', added);

    // Measurement units (UQ4a): presets, overrides, Custom, and no effect on recipes.
    await page.goto('file://' + ROOT + '#/recipe/apa-ag');
    await page.waitForSelector('.doc-head');
    const snap = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('[data-commit=amount], [data-commit=unit]')].map((e) => e.value)) + document.querySelector('.save-state').textContent.trim());
    const before = await snap();
    await page.click('[data-key^="ing-"] >> nth=0');
    const shown = await page.textContent('.inspector');
    check('inspector shows the preferred unit beside the stored amount', /In your units: ≈ [\d.]+ lb \(stored as [\d.]+ g\)/.test(shown), (shown.match(/In your units[^)]*\)/) || [''])[0]);
    await page.goto('file://' + ROOT + '#/preferences');
    await page.waitForSelector('#units-h');
    check('preferences: preset US brewing by default (en-US)', await page.isChecked('[data-key=preset-us]'));
    if (eng === 'chromium') await axe('preferences');
    await page.focus('[data-key=preset-metric]');
    await page.keyboard.press('Space');
    s = await waitStatus(/Metric preset/);
    check('Metric preset applied, by keyboard', /Metric preset applied\. Stored amounts are unchanged/.test(s) && (await page.inputValue('#up-grain')) === 'kg' && (await page.inputValue('#up-temperature')) === 'C', s);
    await page.selectOption('#up-grain', 'lb');
    s = await waitStatus(/Custom/);
    check('an override makes it Custom, announced and shown', /Custom: 1 unit differs from Metric/.test(s) && await page.isChecked('[data-key=preset-custom]') && /Differs from Metric \(kg\)/.test(await page.textContent('#up-grain-state')), s);
    if (eng === 'chromium') await axe('preferences custom');
    await page.click('[data-key=reset-units]');
    s = await waitStatus(/Metric preset/);
    check('Reset to preset clears overrides', (await page.inputValue('#up-grain')) === 'kg' && await page.isChecked('[data-key=preset-metric]'), s);
    await page.selectOption('#up-hops', 'oz');
    await page.goto('file://' + ROOT + '#/recipe/apa-ag');
    await page.waitForSelector('.doc-head');
    const after = await snap();
    check('preferences change no stored amount or save state', before === after, after.slice(-60));
    await page.reload();
    await page.goto('file://' + ROOT + '#/preferences');
    await page.waitForSelector('#units-h');
    check('preferences remembered apart from recipes', (await page.inputValue('#up-hops')) === 'oz' && await page.isChecked('[data-key=preset-custom]'));
    await page.evaluate(() => localStorage.removeItem('ui-prototype.units'));
    await page.goto('file://' + ROOT + '#/recipe/apa-ag');
    await page.waitForSelector('.doc-head');

    // Process temperature timeline (§3.8). Start from fresh sample data.
    await page.goto('file://' + ROOT + '#/library'); await page.reload();
    const unedited = await page.evaluate(async () => {
      const bad = []; const go = (h) => new Promise((ok) => { location.hash = h; setTimeout(ok, 60); });
      for (const r of window.PROTOTYPE_DATA.build()) {
        await go(`#/recipe/${r.id}`);
        const shown = [...document.querySelectorAll('.stage-list .steps li')].map((x) => x.textContent.trim());
        const want = r.stages.flatMap((x) => x.steps.map((y) => y.text));
        if (shown.join('|') !== want.join('|')) bad.push(`${r.id}: ${shown.join('|')} <> ${want.join('|')}`);
      }
      return bad;
    });
    check('timeline: unedited steps read exactly as written, all recipes', unedited.length === 0, unedited.join('; '));
    await page.goto('file://' + ROOT + '#/recipe/apa-ag');
    await page.waitForSelector('.tl');
    const tl = await page.evaluate(() => ({ points: document.querySelectorAll('.tl-point').length, gaps: document.querySelectorAll('.tl-gap').length, holds: document.querySelectorAll('.tl-hold').length, joins: document.querySelectorAll('.tl-join').length, ranges: document.querySelectorAll('.tl-band').length, unit: document.querySelector('.tl-unit').textContent }));
    check('timeline: 4 stated temperatures held, 2 marked gaps, 2 ranges, joins only between known ones', tl.points === 4 && tl.gaps === 2 && tl.ranges === 2 && tl.holds === 4 && tl.joins === 2, JSON.stringify(tl));
    check('timeline: axis in the preferred unit', tl.unit === '°F', tl.unit);
    const pt = page.locator('.tl-point').first(); const ptKey = await pt.getAttribute('data-key'); const stepId = ptKey.slice(3);
    check('timeline: point name has the stored and the preferred value', /Step 1 of 6: Mash\. Temperature: 66\.7 °C, ≈ 152 °F\. Duration: 60 min\./.test(await pt.getAttribute('aria-label')), await pt.getAttribute('aria-label'));
    // Keyboard: arrows move, Enter opens the field, typing changes the value.
    await pt.focus(); await page.keyboard.press('ArrowRight');
    check('timeline: arrow keys move between points and change nothing', (await page.evaluate(() => document.activeElement.dataset.tl)) === '1' && /Saved as/.test(await page.textContent('.save-state')));
    await page.keyboard.press('Home'); await page.keyboard.press('Enter'); await page.waitForTimeout(80);
    const tKey = `temp-${stepId}`;
    check('timeline: Enter opens the temperature field', (await focusedKey()) === tKey, await focusedKey());
    check('timeline: selection shared with list and inspector', await page.evaluate((k) => document.querySelector(`[data-key="step-${k}"]`).getAttribute('aria-pressed') === 'true' && /Step 1 of 1/.test(document.querySelector('.inspector').textContent), stepId));
    if (eng === 'chromium') await axe('timeline step selected');
    for (const [input, re] of [['warm', /isn't a temperature/], ['70-60', /higher than the first/], ['66,7', /comma is ambiguous/]]) {
      await page.fill(`[data-key="${tKey}"]`, input); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
      check(`timeline: "${input}" refused with message`, re.test(await page.textContent('.tl-editor .field-error')));
    }
    await page.keyboard.press('Escape'); await page.waitForTimeout(60);
    await page.fill(`[data-key="${tKey}"]`, '65'); await page.keyboard.press('Enter');
    s = await waitStatus(/to 65 °C/);
    check('timeline: temperature edited, unit kept', /Mash: Temperature changed from 66\.7 °C to 65 °C/.test(s), s);
    check('timeline: the process list follows', /65 °C for 60 min/.test(await page.textContent('.stage-list')));
    await page.selectOption(`[data-key="${tKey}-u"]`, 'F');
    s = await waitStatus(/converted/);
    check('timeline: unit change converts, same temperature', /65 °C converted to 149 °F\. Same temperature/.test(s), s);
    await page.selectOption(`[data-key="dur-${stepId}-u"]`, 'h');
    s = await waitStatus(/Same duration/);
    check('timeline: duration converts, same duration', /60 min converted to 1 hour\./.test(s), s);
    for (let i = 0; i < 3; i++) await page.click('[data-key=undo]');
    check('timeline: three undos restore the saved recipe', /Saved as/.test(await page.textContent('.save-state')) && /66\.7 °C for 60 min/.test(await page.textContent('.stage-list')));
    // Dragging: one command, stored unit kept, one undo; Escape cancels.
    const dragBy = async (sel, dy, { escape = false } = {}) => {
      const loc = page.locator(sel); await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox();
      const x = b.x + b.width / 2; const y = b.y + b.height / 2;
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + dy / 2, { steps: 4 }); await page.mouse.move(x, y + dy, { steps: 4 });
      if (escape) await page.keyboard.press('Escape');
      await page.mouse.up(); await page.waitForTimeout(120);
    };
    const ptSel = `[data-key="${ptKey}"]`;
    await dragBy(ptSel, 40);
    s = await waitStatus(/changed from/);
    const dragged = Number((s.match(/to (\d+) °C/) || [])[1]);
    check('timeline: drag down lowers it by whole degrees of the stored unit', dragged < 66 && dragged > 40, s);
    check('timeline: a drag is one change; focus stays on the point', /1 unsaved change/.test(await page.textContent('.save-state')) && (await focusedKey()) === ptKey, await focusedKey());
    await page.keyboard.press(`${mod}+z`); await waitStatus(/Undid/);
    check('timeline: one undo reverts the drag', /Saved as/.test(await page.textContent('.save-state')));
    await dragBy(ptSel, 40, { escape: true });
    check('timeline: Escape cancels a drag', /Saved as/.test(await page.textContent('.save-state')) && /152 °F/.test(await page.textContent(`${ptSel} .tl-temp`)));
    const rangeKey = await page.$$eval('.tl-point', (p) => p[2].dataset.key);
    await dragBy(`[data-key="${rangeKey}"]`, -30);
    s = await waitStatus(/18–19 °C to/);
    const rm = s.match(/to (\d+)–(\d+) °C/) || [];
    check('timeline: dragging a range moves both ends', Number(rm[1]) > 18 && rm[2] - rm[1] === 1, s);
    await page.keyboard.press(`${mod}+z`); await waitStatus(/Undid/);
    // A gap is filled only by the person.
    await page.click('.tl-gap >> nth=0');
    const gapKey = await focusedKey();
    check('timeline: a gap opens an empty field in the preferred unit', /^temp-/.test(gapKey) && (await page.inputValue(`[data-key="${gapKey}"]`)) === '' && (await page.inputValue(`[data-key="${gapKey}-u"]`)) === 'F');
    await page.keyboard.type('212'); await page.keyboard.press('Enter');
    s = await waitStatus(/212/);
    check('timeline: gap filled', /Boil: Temperature changed from Not given to 212 °F/.test(s) && (await page.$$('.tl-gap')).length === 1 && /60 min, 212 °F/.test(await page.textContent('.stage-list')), s);
    await page.click('[data-key=review]'); await page.waitForSelector('.diff');
    check('timeline: change shown in review', /Temperature/.test(await page.textContent('.diff')) && /212 °F/.test(await page.textContent('.diff')));
    await page.click('[data-key=revert-0]');
    check('timeline: revert clears it', !(await page.$('.diff')));
    await page.goto('file://' + ROOT + '#/recipe/apa-ag'); await page.waitForSelector('.tl');
    await page.click('[data-key=tl-table]');
    check('timeline: table has every step', (await page.$$('.tl table tbody tr')).length === 6);
    if (eng === 'chromium') await axe('timeline table');
    await page.locator('.tl').screenshot({ path: `${OUT}/${eng}-timeline.png` });
    await page.click('[data-key=tl-table]');
    // Hidden timeline: the list and inspector still edit.
    await page.uncheck('[data-key=timeline-toggle]');
    await page.click(`[data-key="step-${stepId}"]`);
    check('timeline hidden: inspector has the fields', await page.isVisible(`.inspector [data-key="${tKey}"]`));
    if (eng === 'chromium') await axe('timeline hidden, step in inspector');
    await page.check('[data-key=timeline-toggle]');
    await page.goto('file://' + ROOT + '#/recipe/schwarz'); await page.waitForSelector('.tl');
    check('timeline: no stated temperature, no line and no axis values', (await page.$$('.tl-point, .tl-line *, .tl-axis span:not(.tl-unit)')).length === 0 && (await page.$$('.tl-gap')).length === 2);
    await page.goto('file://' + ROOT + '#/recipe/long'); await page.waitForSelector('.tl');
    if (eng === 'chromium') await axe('timeline long recipe');
    await page.locator('.tl-point').last().click(); await page.waitForTimeout(120);
    check('timeline: a wide chart keeps its scroll position after selecting', await page.evaluate(() => { const b = document.querySelector('.tl-scroll'); const c = document.querySelector('.tl-col.is-selected').getBoundingClientRect(); const w = b.getBoundingClientRect(); return b.scrollLeft > 0 && c.left >= w.left - 1 && c.right <= w.right + 1; }));
    await page.locator('.tl').screenshot({ path: `${OUT}/${eng}-timeline-long.png` });

    // Palette.
    await page.keyboard.press(`${mod}+k`);
    await page.waitForSelector('#pal-q');
    await page.keyboard.type('review');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.view-head h1');
    check('palette runs Review changes', /review/.test(page.url()));

    // Themes: screenshots and axe in dark and contrast.
    for (const theme of ['light', 'dark', 'contrast']) {
      await page.goto('file://' + ROOT + '#/recipe/hefe-ag');
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.waitForSelector('.doc-head');
      await page.focus('[data-commit=amount]');
      await page.screenshot({ path: `${OUT}/${eng}-editor-${theme}.png` });
      await page.locator('.tl').screenshot({ path: `${OUT}/${eng}-timeline-${theme}.png` });
      if (eng === 'chromium' && theme !== 'light') await axe(`editor ${theme}`);
    }
    await page.setViewportSize({ width: 320, height: 800 });
    await page.screenshot({ path: `${OUT}/${eng}-320.png`, fullPage: false });
    const hscroll = await page.evaluate(() => { const w = document.documentElement.clientWidth; const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > w + 1 && !e.closest('.table-wrap'); }).slice(0, 5).map((e) => e.className || e.tagName); return { over: document.documentElement.scrollWidth > w, wide }; });
    check('320px: no page-level horizontal scroll', !hscroll.over, hscroll.wide.join(', '));

    // ---- Timeline-first layout (§3.10). ----
    {
      const url = 'file://' + ROOT;
      await page.setViewportSize({ width: 1360, height: 900 });
      await page.goto(url + '#/library');
      await page.evaluate(() => { localStorage.setItem('ui-prototype.layout', 'timeline'); localStorage.removeItem('ui-prototype.units'); document.documentElement.removeAttribute('data-theme'); });
      await page.reload();
      const go = async (id) => { await page.goto(`${url}#/recipe/${id}`); await page.waitForTimeout(150); };
      const saved = async () => (await page.textContent('.save-state')).trim();
      const commit = async (k, v) => { await page.fill(`[data-key="${k}"]`, v); await page.press(`[data-key="${k}"]`, 'Enter'); await page.waitForTimeout(120); };
      const undo = async () => { await page.click('[data-key=undo]'); await page.waitForTimeout(120); };
      const chips = (cell) => page.$$eval('.tl-cell', (c, n) => [...c[n].querySelectorAll('.tl-chip')].map((x) => x.getAttribute('aria-label')), cell);
      await go('apa-ag');
      check('first: timeline before details before tables, in page and focus order', await page.evaluate(() => [...document.querySelector('.editor-grid').children].map((x) => x.className.split(' ').find((c) => /tl-main|inspector|editor-main/.test(c))).join() === 'tl-main,inspector,editor-main'));
      check('first: an ordinary recipe fits at 1360 px without sideways scrolling', await page.evaluate(() => { const b = document.querySelector('.tl-scroll'); return b.scrollWidth <= b.clientWidth + 1; }));
      const boil = await chips(1);
      check('first: boil additions in time order with stored and preferred amounts', /Cascade, Hop\. 25\.5 g, ≈ 0\.899 oz\. 60 min/.test(boil[0]) && /15 min/.test(boil[1]) && /5 min/.test(boil[2]), boil.join(' | '));
      const marks = await page.$$eval('.tl-mark', (m) => m.map((x) => parseFloat(x.style.insetInlineStart)));
      check('first: boil marks to scale (60, 15, 5 of 60 min)', marks.length === 3 && marks[0] === 0 && marks[1] === 75 && Math.abs(marks[2] - 91.67) < 0.1, marks.join());
      const ids = await page.evaluate(() => [...document.querySelectorAll('.tl-plot [data-key], .tl-lane [data-key], .inspector [data-key], .editor-main [data-key]')].map((e) => e.dataset.key));
      check('first: no duplicate control keys', new Set(ids).size === ids.length, ids.filter((x, n) => ids.indexOf(x) !== n).join());
      if (eng === 'chromium') await axe('timeline first');
      await page.screenshot({ path: `${OUT}/${eng}-first.png` });

      // Edit an ingredient from the timeline, by keyboard.
      await page.focus('.tl-chip[tabindex="0"]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
      const chipKey = await focusedKey(); const aid = chipKey.slice(5);
      check('first: arrow keys move between ingredients', /15 min/.test(await page.getAttribute(`[data-key="${chipKey}"]`, 'aria-label')));
      await page.keyboard.press('Enter'); await page.waitForTimeout(120);
      check('first: Enter opens its amount beside the timeline', (await focusedKey()) === `amt-i-${aid}`, await focusedKey());
      if (eng === 'chromium') await axe('timeline first, ingredient selected');
      check('first: fields stay inside the details panel', await page.evaluate(() => { const p = document.querySelector('.inspector'); const r = p.getBoundingClientRect().right; return [...p.querySelectorAll('input,select,button')].every((x) => x.getBoundingClientRect().right <= r); }));
      await commit(`amt-i-${aid}`, '30');
      check('first: the amount change shows on the timeline and in the table', /30 g/.test(await page.getAttribute(`[data-key="${chipKey}"]`, 'aria-label')) && (await page.inputValue(`[data-key="amt-${aid}"]`)) === '30');
      await commit(`time-${aid}`, '70');
      check('first: timing longer than the boil refused', /boil is 60 min long/.test(await page.textContent(`[id="time-${aid}-err"]`)));
      await commit(`time-${aid}`, '2');
      check('first: timing moves the ingredient on the timeline', /2 min before end/.test((await chips(1))[2]) && /28 g|28\.3 g/.test((await chips(1))[1]), (await chips(1)).join(' | '));
      await page.click('[data-key=review]'); await page.waitForSelector('.diff');
      check('first: timing in review', /15 min before end/.test(await page.textContent('.diff')) && /2 min before end/.test(await page.textContent('.diff')));
      await page.goBack(); await page.waitForSelector('.tl-main');
      await undo(); await undo();
      check('first: two undos restore the recipe', /Saved as/.test(await saved()), await saved());
      await page.click(`[data-key="${chipKey}"]`); await page.waitForTimeout(120);
      await page.selectOption(`[data-key="stg-i-${aid}"]`, { label: 'Fermentation' }); await page.waitForTimeout(120);
      check('first: stage select moves it to another stage', (await chips(1)).length === 2 && (await chips(2)).length === 3);
      await undo();

      // Temperatures: choose, edit, drag.
      const pk = await page.getAttribute('.tl-point >> nth=0', 'data-key'); const sid = pk.slice(3);
      await page.click(`[data-key="${pk}"]`); await page.waitForTimeout(120);
      check('first: choosing a temperature opens its field in the panel', (await focusedKey()) === `temp-${sid}` && await page.evaluate(() => !!document.activeElement.closest('.inspector')));
      await commit(`temp-${sid}`, '65'); check('first: temperature edited', /65 °C/.test(await page.getAttribute(`[data-key="${pk}"]`, 'aria-label'))); await undo();
      await page.locator(`[data-key="${pk}"]`).scrollIntoViewIfNeeded();
      const box = await page.locator(`[data-key="${pk}"] .tl-dot`).boundingBox();
      await page.mouse.move(box.x + 8, box.y + 8); await page.mouse.down(); await page.mouse.move(box.x + 8, box.y + 40, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(150);
      check('first: drag is one change', /1 unsaved change/.test(await saved()), await saved()); await undo();
      await go('marzen-ag');
      check('first: text fits its box in narrow columns', await page.evaluate(() => [...document.querySelectorAll('.tl-gap, .tl-chip, .tl-stage')].every((x) => x.scrollWidth <= x.clientWidth + 1)));
      await go('apa-ag');
      const hold = await page.evaluate(() => [...document.querySelectorAll('.tl-point')].map((pt) => {
        const i = pt.dataset.tl; const h = document.querySelector(`.tl-hold[data-i="${i}"]`).getBoundingClientRect(); const d = pt.querySelector('.tl-dot').getBoundingClientRect(); const c = pt.closest('.tl-col').getBoundingClientRect();
        return { off: Math.abs((h.left + h.right) / 2 - (d.left + d.right) / 2) + Math.abs((h.top + h.bottom) / 2 - (d.top + d.bottom) / 2), share: h.width / c.width };
      }));
      check('first: each temperature is held across its column, through its point', hold.every((x) => x.off < 2.5 && x.share > 0.8), JSON.stringify(hold));
      // Dragging past the top of the axis extends it.
      { const top0 = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.tl-axis span:not(.tl-unit)')].map((x) => Number(x.textContent))));
        const b = await page.locator(`[data-key="${pk}"] .tl-dot`).boundingBox(); await page.mouse.move(b.x + 8, b.y + 8); await page.mouse.down();
        await page.mouse.move(b.x + 8, b.y - 60, { steps: 4 }); await page.mouse.move(b.x + 8, b.y - 200, { steps: 8 });
        const during = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.tl-axis span:not(.tl-unit)')].map((x) => Number(x.textContent))));
        const ptTop = await page.evaluate((k) => parseFloat(document.querySelector(`[data-key="${k}"]`).style.insetBlockStart), pk);
        await page.mouse.up(); await page.waitForTimeout(150);
        const s2 = await status(); const v = Number((s2.match(/to (\d+) °C/) || [])[1]);
        check('first: dragging past the top extends the axis and keeps the point on it', during > top0 && ptTop >= 0 && ptTop <= 100 && convert(v) > top0, `${top0} -> ${during}; ${s2}`);
        check('first: and it is one change', /1 unsaved change/.test(await saved())); await undo();
        check('first: undo returns the axis', (await page.evaluate(() => Math.max(...[...document.querySelectorAll('.tl-axis span:not(.tl-unit)')].map((x) => Number(x.textContent))))) === top0); }
      // Dragging a boil mark changes when the addition goes in.
      { const markAt = async (n) => { await page.locator('.tl-ruler').scrollIntoViewIfNeeded(); return page.locator('.tl-mark').nth(n).boundingBox(); }; const w = (await page.locator('.tl-ruler-line').boundingBox()).width;
        let b = await markAt(1); await page.mouse.move(b.x + 12, b.y + 12); await page.mouse.down(); await page.mouse.move(b.x + 12 - w / 4, b.y + 12, { steps: 6 });
        const tip = await page.textContent('.tl-mark-tip'); await page.mouse.up(); await page.waitForTimeout(150);
        const s3 = await status(); const m = Number((s3.match(/to (\d+) min before end/) || [])[1]);
        check('first: dragging a mark left gives it more time in the boil, shown while dragging', /Cascade: timing changed from 15 min before end/.test(s3) && m >= 28 && m <= 32 && /min left/.test(tip), `${tip}; ${s3}`);
        check('first: the dragged addition is selected and focused, in its new order', /^chip-/.test(await focusedKey()) && /30 min before end|2\d min before end|3\d min before end/.test((await chips(1))[1]), (await chips(1)).join(' | '));
        await undo(); check('first: one undo restores it', /Saved as/.test(await saved()));
        b = await markAt(2); await page.mouse.move(b.x + 12, b.y + 12); await page.mouse.down(); await page.mouse.move(b.x - 60, b.y + 12, { steps: 4 }); await page.keyboard.press('Escape'); await page.mouse.up(); await page.waitForTimeout(150);
        check('first: Escape cancels a mark drag', /Saved as/.test(await saved()));
        b = await markAt(0); await page.mouse.click(b.x + 12, b.y + 12); await page.waitForTimeout(150);
        check('first: clicking a mark selects its addition', /60 min before end/.test(await page.getAttribute('.tl-chip.is-selected', 'aria-label'))); }

      // Steps.
      const mash = await page.getAttribute('.tl-stage >> nth=0', 'data-id');
      await page.click(`[data-key="tstep-${mash}"]`); await page.waitForTimeout(120);
      const nk = await focusedKey(); const nid = nk.slice(9);
      check('first: new step, focus on its name', /^stepname-/.test(nk), nk);
      await commit(nk, 'Mash out'); await commit(`temp-${nid}`, '76 C'); await commit(`dur-${nid}`, '10');
      check('first: step named and given values; the list follows', /Mash out, 76 °C, 10 min/.test(await page.textContent('.stage-list')), (await page.textContent('.stage-list')).replace(/\s+/g, ' ').slice(0, 160));
      await page.click('[data-key=step-up]'); await page.waitForTimeout(120);
      check('first: step moved earlier', /1 of 2/.test(await page.textContent('.inspector')) && /moved to step 1/.test(await status()));
      if (eng === 'chromium') await axe('timeline first, step selected');
      await page.click('[data-key=step-rm]'); await page.waitForTimeout(120);
      check('first: removing a step leaves the recipe as saved, focus on its stage', /Saved as/.test(await saved()) && (await focusedKey()) === `tstage-${mash}`, `${await saved()} ${await focusedKey()}`);
      for (let n = 0; n < 6; n++) await undo();
      check('first: six undos, back to the start', /Saved as/.test(await saved()) && (await page.$$('.tl-point, .tl-gap')).length === 6 && (await page.getAttribute('[data-key=undo]', 'aria-disabled')) === 'true');

      // Add an ingredient to a stage.
      const boilId = await page.getAttribute('.tl-stage >> nth=1', 'data-id');
      await page.click(`[data-key="tadd-${boilId}"]`);
      check('first: add dialog has the stage and a fitting type', (await page.inputValue('#ai-stage')) === boilId && (await page.inputValue('#ai-type')) === 'hops');
      if (eng === 'chromium') await axe('timeline first, add dialog');
      await page.keyboard.press('Escape'); await page.waitForTimeout(80);
      check('first: cancel returns focus to its button', (await focusedKey()) === `tadd-${boilId}`, await focusedKey());
      await page.click(`[data-key="tadd-${boilId}"]`);
      await page.fill('#ai-name', 'Citra'); await page.fill('#ai-amount', '1'); await page.fill('#ai-timing', '30'); await page.click('#dlg-add [type=submit]'); await page.waitForTimeout(150);
      check('first: added in time order, focus on it', /^chip-/.test(await focusedKey()) && /Citra, Hop\. 1 oz\. 30 min before end/.test((await chips(1))[1]), (await chips(1)).join(' | '));
      await page.keyboard.press('Control+z'); await page.waitForTimeout(120);
      check('first: undo removes it and focus stays on the timeline', (await chips(1)).length === 3 && await page.evaluate(() => !!document.activeElement.closest('.tl-main')), await focusedKey());
      const rm = (await page.$$eval('.tl-chip', (c) => c.map((x) => x.dataset.key)))[0];
      await page.click(`[data-key="${rm}"]`); await page.waitForTimeout(100); await page.click('[data-key=insp-rm]'); await page.waitForTimeout(120);
      check('first: remove from the panel, focus on the stage’s add button', (await focusedKey()) === `tadd-${mash}`); await page.keyboard.press('Control+z'); await page.waitForTimeout(120);
      check('first: undo brings it back, focused', (await focusedKey()) === rm, await focusedKey());

      // Stages: usual place, remove, blocked remove.
      await page.click('[data-key=add-stage]'); await page.selectOption('#as-kind', 'whirlpool'); await page.click('#dlg-add [type=submit]'); await page.waitForTimeout(150);
      check('first: a new stage goes in its usual place', (await page.$$eval('.tl-stage', (x) => x.map((y) => y.textContent.trim()))).join() === 'Mash,Boil,Whirlpool,Fermentation,Packaging');
      await page.click('[data-key=review]'); await page.waitForSelector('.diff');
      check('first: adding a stage is one change', (await page.$$('.diff li')).length === 1, (await page.textContent('.diff')).replace(/\s+/g, ' ')); await page.goBack(); await page.waitForSelector('.tl-main');
      await page.click('.tl-stage >> nth=2'); await page.waitForTimeout(100); await page.click('[data-key=insp-rm-stage]'); await page.waitForTimeout(120);
      check('first: an empty stage can be removed', (await page.$$('.tl-stage')).length === 4 && /Saved as/.test(await saved()));
      await page.click('.tl-stage >> nth=1'); await page.waitForTimeout(100); await page.click('[data-key=insp-rm-stage]', { force: true }); await page.waitForTimeout(120);
      check('first: a stage with ingredients can’t be removed, and says why', (await page.$$('.tl-stage')).length === 4 && /Move or remove its ingredients/.test(await status()));

      // New recipe.
      await page.goto(url + '#/library'); await page.waitForSelector('[data-key=new-recipe]'); await page.click('[data-key=new-recipe]'); await page.waitForSelector('[data-key=outline-allGrain]');
      if (eng === 'chromium') await axe('timeline first, new recipe');
      await page.click('[data-key=outline-allGrain]'); await page.waitForTimeout(150);
      check('first: outline gives four stages and no made-up value', (await page.$$('.tl-stage')).length === 4 && (await page.$$('.tl-gap')).length === 4 && (await page.$$('.tl-point, .tl-chip')).length === 0 && !/\d+ ?(°|min)/.test(await page.textContent('.tl-names')));
      const g = await page.getAttribute('.tl-gap >> nth=0', 'data-id');
      await page.click('.tl-gap >> nth=0'); await page.waitForTimeout(100); await commit(`temp-${g}`, '152'); await commit(`dur-${g}`, '60');
      await page.click(`[data-key="tstep-${g}"]`); await page.waitForTimeout(120);
      check('first: adding a step keeps the stage’s own temperature as its first step', (await page.$$('.tl-col')).length === 5 && /152 °F/.test(await page.textContent('.tl-point >> nth=0')) && /step 2/.test(await page.getAttribute('.tl-gap >> nth=0', 'aria-label')));
      for (let n = 0; n < 4; n++) await undo();
      check('first: undo back to the empty recipe', await page.isVisible('[data-key=outline-allGrain]'));

      // Long recipe, switch, narrow, right to left, themes.
      await go('long');
      check('first: long stages show five and a way to see all', /Show 9 more/.test(await page.textContent('.tl-cell >> nth=0')) && (await chips(0)).length === 5);
      const mk = await page.getAttribute('.tl-cell >> nth=0 >> [data-action=tl-more]', 'data-key'); await page.click(`[data-key="${mk}"]`); await page.waitForTimeout(100);
      check('first: show all', (await chips(0)).length === 14 && (await focusedKey()) === mk);
      const lb = await page.$$eval('.tl-cell', (c) => [...c[2].querySelectorAll('.tl-chip')].map((x) => x.getAttribute('aria-label')));
      check('first: 90-minute boil in time order', /90 min/.test(lb[0]), lb[0]);
      if (eng === 'chromium') await axe('timeline first, long recipe');
      check('first: missing inputs still named in the strip', /Missing: Smoked malt/.test(await page.textContent('.stats-slim')));
      await page.screenshot({ path: `${OUT}/${eng}-first-long.png`, fullPage: true });
      for (const theme of ['dark', 'contrast']) { await go('marzen-ag'); await page.evaluate((x) => { document.documentElement.dataset.theme = x; }, theme); await page.click('.tl-chip >> nth=4'); await page.waitForTimeout(120); if (eng === 'chromium') await axe(`timeline first ${theme}`); await page.screenshot({ path: `${OUT}/${eng}-first-${theme}.png` }); }
      await page.evaluate(() => { document.documentElement.removeAttribute('data-theme'); document.documentElement.dir = 'rtl'; }); await page.screenshot({ path: `${OUT}/${eng}-first-rtl.png` }); await page.evaluate(() => { document.documentElement.dir = 'ltr'; });
      await page.setViewportSize({ width: 320, height: 800 }); await page.waitForTimeout(100);
      check('first: 320px, no page-level horizontal scroll', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      await page.screenshot({ path: `${OUT}/${eng}-first-320.png`, fullPage: true });
      await page.setViewportSize({ width: 1360, height: 900 });
      await page.evaluate(() => { const x = document.querySelector('[data-pref=layout]'); x.value = 'tables'; x.dispatchEvent(new Event('change', { bubbles: true })); }); await page.waitForTimeout(120);
      check('first: switching layout keeps the recipe and puts tables first', !(await page.$('.tl-main')) && /Saved as/.test(await saved()) && await page.isVisible('.graph'));
      await page.evaluate(() => localStorage.clear()); await page.reload(); await page.waitForTimeout(150);
    }
    check('no console errors or missing messages', errors.length === 0, errors.join(' | '));
    await browser.close();
  }
  console.log(`\nfailures: ${failures}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
