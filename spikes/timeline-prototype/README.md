# Timeline prototype (throwaway)

An interactive prototype of an **editable fermentation temperature timeline**,
to try the interaction proposed for a graph-first editor. It is separate from
the T12–T14 prototype in [`../ui-prototype/`](../ui-prototype/README.md),
which it doesn't change. It is **not** production code. It isn't wired to
Recipe Core, the Recipe Library, or the shell, and it chooses no framework,
graph library, message format, or theme-pack format.

Nothing here is a product decision. The graph-first layout, its phase, and
the drag semantics are open for review (UI_DESIGN UD11–UD13 are proposed
there; nothing is accepted).

## Open it

No build, no install, no network. Open `index.html` in a browser. It links
`../ui-prototype/tokens.css`, so keep the two folders side by side. For the
platform's webview engine use GNOME Web (WebKitGTK) on Linux, Safari on macOS,
and Edge on Windows.

**Prototype controls** (top of the page): theme (system, light, dark,
increased contrast), language (English; a pseudo-locale with about 40 %
longer text; the same, right to left), and *Reset sample data*. Theme and
language are remembered in the browser; nothing else is stored.

## What it shows

- **Whole process:** four stages (mash, boil, chill, fermentation), equal
  width and not to scale with each other. Each states its own time scale, and
  each stage after the first is marked *Scale break*. Boil and chill state no
  temperature, so they show a gap, *Temperature not given*. No line joins
  stages, because the sample defines no ramps.
- **Fermentation stage:** 14 days at a stated 68 °F. **Time is linear within
  the stage.** A hold is a step (RECIPE_SCHEMA Q5b: a temperature change in
  the same vessel is a step). Below it, an additions lane with one dry hop,
  Cascade 28 g, stored as `before_end` 4 days (day 10).
- **Synchronized table view** of the holds and the additions. Selecting in
  either selects in the other and in the inspector.
- **Estimates:** OG and FG are *Stated estimate* values from the sample; OG
  says *Recipe Core not connected here*, FG *Not calculated: no accepted
  formula yet*. Stage length and each hold's start day are labelled
  *Calculated from the step durations*. No brewing formula runs.

## The interaction under test

| Action | Result |
|---|---|
| Click a hold | Selects it. Nothing changes |
| Drag a hold's body past 6 px | Previews a new setpoint **at the day where the drag began**; vertical movement sets its temperature (1 °F steps). Release keeps it as a pending change |
| Drag a setpoint handle | Edits that setpoint: up or down for its temperature; sideways for its day (not the first setpoint) |
| Inspector: *Add setpoint*, *Remove setpoint* | The same, with fields: day (whole days, inside the hold) and temperature (°F). Ambiguous input such as `72,5` is refused with a reason |
| Chart keyboard | One tab stop; arrow keys move between setpoints, holds, and the dry hop (mirrored in right to left); Enter selects; Delete proposes removing an interior setpoint; Escape cancels |
| Drag the dry hop sideways, or edit its timing field | Moves it to another day. The stored anchor is kept: it stays "before the end of the stage", and only the offset changes |
| Every change | Shown as a **pending change**: dashed, labelled *Proposed*, marked in the tables, described in words with *Effect on FG not calculated*, with the editor commands it would become. *Apply* makes it one undo step; *Cancel* or Escape drops it |

Adding 72 °F at day 7 splits the 14-day hold into two seven-day holds
(`set_step_parameter` + `add_step`). Removing that setpoint extends the hold
before it through day 14 (`set_step_parameter` + `remove_step`); the stage
stays 14 days. Undo (Ctrl/Cmd+Z) and redo (Ctrl/Cmd+Shift+Z or Ctrl+Y) work
per applied change, and the result is announced once in the status region.

## Themes and text

- **Tokens:** components use only the semantic tokens of
  `../ui-prototype/tokens.css` plus the graph roles in
  [`graph-tokens.css`](graph-tokens.css). The roles are graph line, point,
  handle hit size, selection, pending, gap, addition, scale break, gridline
  and label. Each role is an alias of an existing semantic token, so the
  existing light, dark, and increased-contrast themes cover it with no new
  colour values, and forced-colours mode maps them to system colours.
- **State without colour alone:** selection is a heavier line and a double
  ring; a pending change is dashed and labelled; a gap is a dashed box with
  words; disabled actions say why.
- **Messages:** every user-visible string, including the announcements, is in
  [`messages.js`](messages.js). Whole sentences use named placeholders and
  plural forms, and numbers and units are formatted outside the messages.
  Recipe data (the recipe, stage, and ingredient names) is never a message.
  In right to left, inserted values are isolated (FSI/PDI) so numbers and
  units keep their order inside sentences.
- **Pseudo-locales** `en-XA` and `en-XB` are generated from the catalog at
  run time.

## Checked (2026-12-01, Linux)

`tools/check.js` drives headless Chromium 149.0.7827.55 at 1360 × 1000 and
390 × 900: **58 of 58 checks pass.**

- **Interactions:**
  - click to select; a drag under the threshold changes nothing;
  - dragging the hold previews day 7 at 72 °F live, then pending;
  - Apply gives two seven-day holds (68, 72), with one undo step, and undo and
    redo work;
  - dragging a handle proposes day 8 at 76 °F, and Escape cancels it;
  - Escape during a drag cancels it;
  - remove from the inspector by keyboard, with focus moving to Apply;
  - add with fields, including the refusals for a day outside the hold and for
    `72,5`;
  - chart keyboard: one tab stop, arrows, Delete;
  - the dry hop by drag (day 10 to day 8, stored `before_end` 6 days, anchor
    kept) and by field (day 11).
- **Content:**
  - the gaps, the scale-break labels, and the per-stage time scales;
  - stated, calculated and not-calculated values told apart;
  - *Effect on FG not calculated* shown.
- **Tab order and targets:** Tab reaches undo, the chart, and the table rows.
  Every button, field, and chart hit target is at least 24 × 24 px (chart
  targets 28 px).
- **Themes and languages:** light, dark, and increased contrast in English;
  light with `en-XA`; dark with `en-XB`.
  - axe-core 4.13.0 finds no violations in any of them;
  - there's no sideways scroll at 1360 px, and none at 390 px with either
    pseudo-locale;
  - in right to left, day 0 is on the right and a drag still proposes the day
    where it began;
  - no console errors and no missing messages.

Screenshots were read by eye in light (pending), dark right to left
(pending), increased contrast, and 390 px right to left.

**Defects found and fixed while checking:**
- The current hold's label covered the proposed point. While a change is
  pending, the proposed holds carry the labels now.
- Inserted values reordered in right to left, which is why they're isolated
  now.
- A chip label was put together in code instead of coming from the catalog.
- The theme and language selects overflowed at 390 px with long text.
- A visually hidden table header widened the page.
- Content sat outside landmarks (axe "region").

**Still to look at:**
- At 390 px the steps table scrolls inside its frame. The additions table fits
  only by squeezing its Timing column into a narrow column of words, so narrow
  widths may need a stacked layout.
- In the right-to-left pseudo-locale, cells that hold only a value ("68 °F")
  still read in reversed order, because Latin pseudo-text sits in a
  right-to-left paragraph. That needs a real right-to-left translation to
  judge.

**Not checked:**
- WebKit and real webviews (WebKitGTK, WKWebView, WebView2): Playwright's
  WebKit build here doesn't match the installed package, and nothing was
  downloaded.
- Firefox, macOS and Windows.
- Touch on a real device; drags were made with a mouse.
- Screen readers by ear.
- 200 % and 400 % zoom, and OS text size.
- Forced-colours mode on Windows.
- Any person using it.

```sh
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright AXE=/path/to/axe.min.js node tools/check.js
```

## Still needs a brewer trial

These need people, not scripts. Ask at least one newer and one experienced
brewer, and someone using a screen reader.

1. **Discovery.** Without being told, does a brewer find that dragging a hold
   adds a setpoint? Or do they expect the drag to change the whole hold's
   temperature? This is the main open question about the drag semantics.
2. **Preview, then Apply, for every change.** Is it reassuring, or too slow
   for an experienced brewer, compared with committing on release and undoing?
   It applies to the dry hop too.
3. **The time scales.** Is the overview with labelled scale breaks understood,
   next to the linear stage view?
4. **The anchor.** When moving the dry hop, is "before the end of the stage"
   understood, and is keeping it what they expect?
5. **What isn't calculated.** Is *Effect on FG not calculated* read as "unknown",
   rather than "no effect"?
6. **Chart and table.** Does the synchronized table work as the non-pointer
   way to do everything? Is the keyboard model in the chart learnable?

## Follow-on work, not in this slice

| Feature | Depends on |
|---|---|
| IBU *Adjust recipe* and *Set target* | An accepted IBU formula (D-006), an adjustment policy, and a rule for which addition counts as bittering (owner decisions; UI_DESIGN UD12) |
| Style fit and suggested styles | Style data, edition and licence (D-020) |
| Estimated pour colour in a glass | An enabled colour calculation (D-006), and a sourced mapping from colour to screen colour. Glassware is a display preference. The colour is recipe data, not theme |
| Dragging ingredients in from a catalog | Catalog data (D-009). Until then, custom ingredients through the add dialog |
| An *Unscheduled* tray | A schema decision: `addition.stage` is required today. Plus a rule for how unscheduled additions count in estimates |
| AI proposals through a connector | See below |

## Handoff notes: AI and the Bridge

- **The public repository owns the contracts:** the recipe format and
  revision envelope, the editor commands, and the proposal format
  ([EDITOR_COMMANDS](../../docs/architecture/EDITOR_COMMANDS.md) §5, §8–9;
  [PUBLIC_PRIVATE_BOUNDARY](../../docs/architecture/PUBLIC_PRIVATE_BOUNDARY.md)).
  The optional, private hosted Bridge **consumes** them. It never defines a
  second recipe model or operation contract.
- **The hosted workflow uses saved revisions.** An assistant reads a revision,
  and its proposal names that revision as its base. Accepting it makes a new
  revision. A stale proposal is rebased and needs a fresh review. Drafts stay
  app-local. Whether AI may read or write a draft is **D-014**, still open.
- **The first interoperability test is snapshot and proposal exchange:** a
  saved revision exported as a file, and a proposal file brought back, then
  validated and previewed as the editor would. It needs no service and no
  account. The local connector (Phase 8) and the hosted Bridge (Phase 13)
  come later, as the roadmap states.
- An intent such as "reach 40 IBU and keep the late hops" would need a public
  macro command that Recipe Core expands, like `scale_recipe`. That command
  doesn't exist yet.

## Files

- `index.html`: the page.
- `graph-tokens.css`: the graph roles.
- `app.css`: layout and components, using tokens only.
- `messages.js`: the catalog.
- `data.js`: the synthetic sample.
- `app.js`: behaviour.
- `tools/check.js`: the scripted checks.
