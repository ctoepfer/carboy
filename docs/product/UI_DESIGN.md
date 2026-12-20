# Desktop UI Design Proposal v0

- Status: **Proposed.** Open decisions UD1–UD10 and UD14, timeline first (§8). UD3 is accepted (owner, 2026-11-24). UD11–UD13 are approved as design directions (owner, 2026-12-13), reconciled with D-042–D-045; they aren't implemented, and their usability tests are still to run. The §3.9 quantity and unit entry is in the prototype (2026-12-14), with its unit presets approved as UQ4a. UD12's OG adjustment policy is approved (owner, 2026-12-14; §3.7) but not implemented. Nothing else here is accepted or implemented. Separately, the UI framework is decided: React (D-010, owner, 2026-11-24); that doesn't accept this proposal.
- Date: 2026-11-07
- Decision owner: Charles Toepfer
- Prototype: [`spikes/ui-prototype/`](../../spikes/ui-prototype/README.md) (throwaway; simulated behaviour labelled in the page)
- Builds on: [USABILITY.md](../architecture/USABILITY.md) rules U1–U12 (accepted),
  [INVARIANTS.md](../architecture/INVARIANTS.md),
  [EDITOR_COMMANDS.md](../architecture/EDITOR_COMMANDS.md) (commands, diff, proposals),
  [RECIPE_LIBRARY.md](../architecture/RECIPE_LIBRARY.md) (revisions),
  D-006 (formula gate), ADR 0008 (themes are data-only tokens).

This proposal covers how the desktop app should look and behave in Phase 4:
the Recipe Library, the Recipe Editor, and change review. The aim is an
application that a new brewer finds approachable and an experienced brewer
finds fast.

**It decides nothing about architecture.** The UI framework was decided
separately: **React** (D-010, owner, 2026-11-24). The evidence is limited:
both candidates (React 19.3 with React Flow 12.12, Svelte 5.57 with Svelte
Flow 1.7) passed the same graph checks, 7/7, and Svelte Flow exposed 16
focusable "Handle" controls where React Flow exposed none
([GRAPH_REPORT](../../spikes/phase1/GRAPH_REPORT.md)). The report notes that
Svelte Flow's handles may be fixable and that bundle size favoured Svelte.
That choice doesn't decide this proposal's direction (UD1, which waits on
T12–T14) or the graph library (D-017). The graph library (D-017), message
format (UQ2), application shell (ADR 0003), and persistence (ADR 0006) stay
open here. The prototype is plain HTML, CSS, and JavaScript with no
dependencies, so it favours none of them. Autosave and crash recovery are not
designed here beyond what the editing model needs to assume (§3.4).

## 1. Who and what for

Two kinds of user, both on the same screens:

- **Newer brewers** need plain words, visible state, clear next steps when
  something is missing, and forgiveness (undo, never a silent loss).
  Guided creation (UQ10) is a separate path for them and isn't covered here.
- **Experienced brewers** edit many numbers quickly. They need keyboard entry
  without dialogs, dense lists, and no confirmation prompts for routine edits.

Both need to trust the numbers: what was calculated, by which formula; what
was only stated by a source; what is unknown (invariant 7, D-006).

### Primary journeys

| # | Journey | Views |
|---|---|---|
| J1 | Find a recipe by name or style and open it | Library |
| J2 | Start a new recipe from nothing (stages, then ingredients) | Library → Editor |
| J3 | Adjust amounts, stages, and properties quickly by keyboard | Editor |
| J4 | Fill in missing information the app points to | Editor |
| J5 | Rearrange the process: move an addition to another stage, reorder stages; with or without the graph | Editor |
| J6 | Review what changed, save it as a revision, or discard it; recover from a failed save | Review |
| J7 | Review a suggestion (AI proposal or import) and accept or reject it as a whole | Review |
| J8 | Find out where a number comes from | Editor |
| J9 | Change a value where it's shown: a step on the temperature timeline, an amount, a statistic (§3.7) | Editor |

Later journeys this layout must leave room for, not prototyped: import review
with loss reports, revision history and comparison, scaling, catalog search
(after D-009), applying an equipment profile, printing, guided creation,
brew-day mode (Phase 7).

## 2. Navigation model

**One window, three connected views, one recipe open at a time.**

- A **navigation rail** on the start side: *Library*, then the open recipe's
  *Editor* (with the recipe name beneath) and *Review changes* (with an
  unsaved-change count), then *Commands*. The rail is a `nav` landmark with
  links; `aria-current="page"` marks where you are.
- **Library → Editor → Review** is the main path. A breadcrumb in each view
  gives the way back. The browser-style back and forward work, because each
  view has its own address.
- **Moving between views never loses work.** An unsaved draft stays with its
  recipe; the library marks it ("2 unsaved changes"). No "Save before
  leaving?" dialog (U11).
- **Commands are first** (U1): every action is on screen as a labelled
  control *and* in the command palette (Ctrl/Cmd+K). Shortcuts: Ctrl/Cmd+S
  save, Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z (or Ctrl+Y) redo, F6 / Shift+F6
  move between rail, view, and inspector. No single-key shortcuts by default
  (WCAG 2.1.4).
- On a view change, focus moves to the view's `h1` and the title changes.

Tabs for several open recipes, and multiple windows, are left out of 1.0
(UD9): they double the state to explain and test.

## 3. Editing model

### 3.1 One draft per recipe, edited by commands

The editor always shows the recipe's **working draft**. Every edit, whether
typed, picked from a list, or clicked, becomes one editor command
(EDITOR_COMMANDS) applied to that draft at once. There is no separate "edit
mode" and no Apply button per form.

- **Typed values commit on Enter or on leaving the field**; Escape cancels.
  A value that doesn't parse is never applied: the field keeps what was typed,
  shows the reason beside it, and focus stays (§4.6).
- **Undo and redo** cover every command. After undo, focus returns to the
  item that changed, and the change is announced once ("Undid: Cascade: 28.3 g
  to 21 g").
- **Status is always visible** in the header in words, with an icon: "Saved as
  revision 3", "2 unsaved changes", "Not saved yet".

### 3.2 Saving makes a revision

Saving turns the draft into a new immutable revision (RECIPE_LIBRARY).

- **Ctrl/Cmd+S and the Save button save directly** for your own edits. The
  status line confirms ("Saved 2 changes as revision 4"). This keeps the
  common case to one keystroke for experienced users (UD2).
- **Review changes** is always one step away and lists the semantic diff
  (EDITOR_COMMANDS §7): grouped by recipe, ingredients, process; each line
  with before and after in text, not only colour or strike-through; a
  **Revert** per line; recalculated statistics before and after; an optional
  description of the revision; then *Save as revision N*, *Keep editing*, or
  *Discard all changes*.
- **Discarding** is immediate and offers *Undo discard* in a status message,
  instead of asking first (U11).
- **A failed save** keeps the draft, shows an error with what happened, what
  is safe ("your changes are still here"), and what to do (*Try saving
  again*), and moves focus to it.

### 3.3 Suggestions always go through review

AI proposals and imports never write the recipe (invariant 8). They appear in
**Review changes** as a separate *Suggested change* with its author, the
revision it was written against, its stated reason (shown as written, U12),
the same diff, and *Accept* / *Reject*. Acceptance is all or nothing (E3).
While your own draft has unsaved changes, *Accept* is unavailable and says why;
rebasing and stale proposals follow EDITOR_COMMANDS §9 and need their own
screens later. Under D-014 (decided 2026-12-04), AI proposals never auto-apply
to an unsaved draft, and AI-created recipes and assistant-submitted imports
wait in a reviewable inbox until accepted.

### 3.4 What this assumes about autosave and recovery

The draft is the unit autosave will protect. This proposal assumes, without
designing it: drafts are stored apart from revisions and never become
revisions on their own; after a crash, recovery offers the draft for review
rather than restoring it silently (USABILITY §3). Both stay tracked separately
and unstarted.

### 3.5 Ingredients and process without the graph

The list editor is complete on its own (U3, D-015):

- **Ingredients** are shown as **additions grouped by kind** (fermentables,
  hops, cultures, water agents, other), one native table per kind, because the
  useful columns differ per kind. Columns: ingredient, amount (editable),
  stage (a select: the non-drag *move addition*), timing, key properties, and
  *Remove*. Unknown properties show "Colour unknown", never a blank or a zero.
- **Process** is an ordered list of stages, each with its steps and the
  additions in it, and *Move earlier* / *Move later* (the non-drag *move
  stage*).
- **Inspector**: selecting an addition or stage shows its details in a side
  panel: amount, properties with their provenance ("From the recipe's source
  document", "Entered by you, not saved yet", "Unknown"), steps, move
  commands. With nothing selected it shows the recipe's own details. Below
  70em it moves under the lists.
- **Missing information** is listed under the statistics: each item says what
  is missing and has *Show*, which selects the item and puts focus in the
  field that fixes it.

### 3.6 The graph, when present

The graph is another view of the same draft (principle 1), shown above the
stage list and hidden with one switch. **Selection is shared**: choosing a
stage in the graph selects it in the list and inspector, and choosing an
addition highlights its stage in both. Every graph action is a command with a
button elsewhere; the graph never deletes; arrow keys move between stages;
stages are named "Stage N of M: name, K additions" (the spike's tested
phrasing). The prototype draws a plain stand-in, not a graph library.

### 3.7 Edit where it's shown

Added 2026-11-30 at the owner's direction; proposed, not yet in the
prototype (UD11). **Every recipe value shown on screen is also a way to
change it**: a step on the timeline (§3.8), an amount, a timing, a
statistic. The user clicks it, or focuses it and presses Enter, and its
editor opens next to it. This holds in every view, not only in the lists.

- **One command per change.** The editor in place uses the same field, units
  and checks as the list or inspector. Committing makes one editor command
  (§3.1): Enter, leaving the field, or releasing a slider. Escape cancels;
  undo returns the value and puts focus back on the element. This is for
  values the user enters directly (an amount, a temperature, a time). A
  slider on a *calculated* result never commits on release: see *Adjust to
  a target* below.
- **Recalculated at once.** After each command, Recipe Core recalculates the
  draft, and every statistic that depends on the change updates. The change
  and its effect are announced once ("Mash rest 1: 64 °C to 66 °C"; with any
  statistic it moved, before and after). While a slider moves, the editor
  previews the recalculated statistics. Nothing reaches the draft until the
  slider is released. Only statistics Recipe Core calculates change: a
  *Stated estimate* stays as stated, and a statistic without an accepted
  formula stays *Not calculated* (D-006).
- **Sliders where a range is known.** A slider is always paired with the
  number field. It appears only where the parameter has a sourced range
  (for example, a row of the stage-kind table, RECIPE_SCHEMA §7.3). Without
  one, the editor shows the field and step buttons. No range is invented to
  draw a slider.
- **Not gesture-only (U1, U3).** Each element that opens an editor is a
  native button whose name starts with what it shows ("Mash rest 1, 66 °C,
  60 minutes"; U6). The same value is editable in the list or inspector.
  Nothing depends on hover, and targets are at least 24 px (WCAG 2.5.8).
  Changing how something is displayed (units, zoom, density) is still
  display only (U10). Opening an editor and committing is an edit.

What a click on a **statistic** opens depends on its kind:

| Statistic shown as | Click or Enter opens | Changes |
|---|---|---|
| *Stated estimate* | The stated value, editable, still labelled as stated | `set_stated_statistic` only; no ingredient changes |
| *Target* (D-043; after the schema migration) | The target, editable: a value now, ranges, tolerances and priorities later; always labelled as a target, never in the calculated slot | A target-layer command, specified with the migration; no ingredient changes |
| Calculated by Recipe Core | *Source* (J8), and *Adjust to a target* where one is defined | See below |
| *Not calculated* or *Can't calculate* | *Source*, and *Show* for each missing input (§3.5) | Nothing directly |

**Adjust to a target** is how a slider or a typed value on a calculated
statistic changes the recipe (UD12, approved direction 2026-12-13). The user
picks the value they want. Carboy works out which inputs change and shows a
**reviewable preview**: the diff, before and after, and every statistic the
change moves. Nothing reaches the draft until the user chooses *Apply* in
that preview.

- **Releasing the slider finalizes the preview; it doesn't apply it.** While
  the slider moves, each preview is worked out from the snapshot taken when
  the drag started, not from earlier positions. On release the preview stops
  changing and waits for *Apply* or *Cancel*, because the change may touch
  several ingredients. The number field and the keyboard reach the same
  preview, and screen readers hear the final preview once, not every step.
- **One atomic, undoable change.** *Apply* records the expanded absolute
  editing commands as one change, with the user's request ("OG 1.060")
  kept as its rationale (D-044). One undo reverts all of it. A calculated
  value is never overwritten (E1).
- **Stale previews are worked out again.** If the draft changes after a
  preview was made, the preview is recalculated and shown for review again.
  An old request is never silently re-applied.

It is enabled per statistic, only when both of these exist:

1. **An enabled forward model** for that statistic: an accepted formula
   under D-006 and FQ1, or transparent arithmetic that meets D-045
   (dimensional checks, stated assumptions, independent fixtures). IBU, ABV
   and SRM are not enabled yet.
2. **An accepted adjustment policy**: which inputs may change, and which
   stay fixed. This works like the scaling policy (RECIPE_CORE §7a). Carboy
   doesn't guess one.

The first candidate is **OG, by changing explicitly permitted fermentable
amounts** (D-044), after the basic editor works. Its policy was approved
by the owner on 2026-12-14. Nothing is implemented yet, and the D-044
sequence still applies. The brewer picks one of three methods:

1. **Base fermentables.** Adjust the base fermentables the brewer has
   explicitly permitted, and keep specialty ingredients as they are.
2. **Proportional.** Scale the permitted fermentables together, so their
   relative proportions stay the same.
3. **Selected ingredients.** Adjust only the ingredients the brewer picks.

The default scope is conservative. Batch volume, equipment properties,
efficiency, ingredient identity, yeast, specialty ingredients and signature
ingredients stay fixed unless the brewer explicitly permits a change.
Ingredient specifications, attenuation and efficiency are never changed
just to reach the value. Adjusting batch volume or dilution may come later.
The solver uses only accepted forward calculations. Its preview shows every
statistic the change affects and says which targets or constraints it
couldn't meet. It returns absolute editing commands, applied as one
undoable change. An IBU slider waits for an
accepted IBU source and its policy (only bittering additions,
proportionally? one chosen hop?). The solver is a pure Recipe Core function
beside `scaleRecipe` ([RECIPE_OPTIMIZATION §1a](../architecture/RECIPE_OPTIMIZATION.md#1a-relation-to-existing-contracts-checked-and-decided-2026-12-13)).

Until both exist, the statistic's editor shows *Source* and says why it
can't adjust yet. Setting a target is a separate action that changes no
ingredient. After the D-043 migration it records a target-layer value.
Today, Lumina's `set_target_ibu`, which records a target without changing
any hops, maps to `set_stated_statistic` (EDITOR_COMMANDS §12). That mapping
is revisited with the migration, and old declared values aren't
reinterpreted as targets. Neither is this feature.

### 3.8 Process temperature timeline

Proposed 2026-11-30; approved as a design direction (UD13, owner,
2026-12-13); in the prototype since 2026-12-15 (below). It comes from
Lumina's read-only *Process Temperature Timeline* (`brains/recipes/timeline.py`
`build_recipe_timeline`; `brains/recipes/web_chat.py`
`RecipeTimelineChartService.render_svg`). In Carboy it is a view of the
draft, and editable through §3.7.

**What it shows**

- **One column per step,** in process order, because a change of
  temperature is a step (RECIPE_SCHEMA Q5b). A stage without steps gets one
  column.
- **Columns are equal width:** not to scale in time, and a caption says so.
- **Values:** temperature on the vertical axis in the user's unit (U9); the
  duration below each column in its own unit.
- **A range bar,** where the recipe gives a range. Whether a step parameter
  can be a range isn't in the schema yet. Needs confirmation.
- **Each step is held** at its temperature for its duration: a flat line
  across its column, or a shaded band for a range (owner, 2026-12-20). A
  dashed line joins one step to the next, because the recipe doesn't say how
  fast the temperature changes. A missing temperature has neither.
- **Process groups** (brew day, fermentation, conditioning, packaging): named
  in a label band over their columns, not by colour alone (U4).

**How it's edited**

- **Click or Enter on a point** opens its editor: temperature and duration,
  through `set_step_parameter` or `set_stage_parameter`.
- **Arrow keys** move between points.
- **Shared selection:** selecting a point selects the step in the process
  list and the inspector, as with the graph (§3.6).
- **Dragging a point up or down** is an optional gesture for the temperature.
  It commits one command on release, and the editor is the non-drag way to do
  the same (WCAG 2.5.7).
- **Adding, removing and reordering steps** stay in the process list. The
  timeline doesn't delete, like the graph.

The height of a point *is* the temperature, so moving it is an edit, not
layout. Column positions come from process order and aren't stored, so
presentation data and R9 aren't involved.

**Beside the process graph, not instead of it** (owner feedback,
2026-12-13). The process graph (§3.6) shows what happens to the liquid:
stages, vessels, and flows. This timeline shows time and temperature. Both
are kept; they are complementary views of the same draft:

- **Same data, same commands.** Both read the same recipe content and edit
  it only through the editor commands. Neither has data of its own.
- **Synchronized.** Selecting a step or stage in one selects it in the
  other, in the process list, and in the inspector. An edit in either is
  one command, and both views redraw from it.
- **Scope grows in this order.** First, temperature setpoints and durations
  per step (above). Later, holds and ramps, and scheduled additions as
  markers at their timing points (RECIPE_SCHEMA §7.2). Schema 0.4 has no
  ramp parameter in the stage-kind table, so drawing or editing a ramp needs
  a sourced table row first. Needs confirmation. Until then a line between
  holds means only "next step", as above.

**Changed from Lumina** (read 2026-11-30; Lumina isn't modified)

- **No made-up values.** Lumina fills gaps with display defaults (a 152 °F,
  60-minute mash; a 212 °F boil; 68 °F; 14 days), and draws a complete
  default timeline for a recipe with no process. Carboy draws only what the
  recipe states:
  - a missing temperature is a marked gap, "Temperature not given", with
    *Show* to fix it;
  - a recipe without a process shows an empty state that says how to add
    stages.
- **Typed values.** Lumina stores whole degrees Fahrenheit. Carboy shows
  typed quantities in the user's unit and rounds only for display (U10).
- **Accessible as a table.** Lumina has an SVG with a text description and
  a notes list. Carboy adds a real table of the same steps (step,
  temperature, duration, group), so a screen-reader user can move through
  it step by step (U3; USABILITY §3, "Charts").
- **Localized.** Strings come from the message catalog (U8), and direction
  in right-to-left languages follows UQ6.

**In the prototype** (2026-12-15; throwaway, and no change to the phases in
UD13). What it settles for trying out, none of it decided:

- Choosing a point moves focus to its temperature field, directly under the
  chart. With the timeline hidden, the same fields are in the inspector.
- A range can be shown and typed ("18-20"). Whether the schema allows a range
  is still open (above). Dragging moves both ends together.
- Dragging moves in whole degrees of the *stored* unit, so it never changes
  the unit. The label shows the preferred unit, marked ≈. Escape cancels.
- The unit select converts an existing temperature or duration, as for
  amounts (§3.9).
- The axis fits the stated temperatures with some room at both ends, and a
  missing temperature breaks the line. Dragging a point past either end
  grows the axis while dragging (owner, 2026-12-20). The same distance
  always means the same change, so the point and the pointer part company
  past the end. Values beyond the axis can also be typed.
- Time to scale and ramps aren't there. Additions, and adding or removing
  steps, are in the timeline-first layout (§3.10).

### 3.9 Entering a quantity, and unit preferences

Proposed 2026-12-13, from the owner's walkthrough of T14 (an owner review,
not an independent brewer session; §9). When adding an ingredient, the
single field labelled "Amount" was confusing. It didn't say whether it
meant weight, volume or a count, or which units it took. The owner also
looked for a way to change the default units and found none. This section
is the response.

The owner approved the presets and overrides on 2026-12-14 (UQ4a). As of
2026-12-14 the prototype has the quantity and unit controls and the
*Measurement units* section, and its scripted checks pass (§6). T14 is
retested with brewers on this version.

**Quantity and unit are two controls**, grouped under the addition's name
("Amount of Cascade"):

- **Quantity**: a text field for the number (`inputmode="decimal"`), so
  it accepts a point for decimals and refuses a comma with the existing
  message (T2).
- **Unit**: a select. Its options are grouped and labelled by what they
  measure: **Weight**, **Volume**, **Count**. So kilograms, litres and
  packets can't be confused, and the group is spoken with the option.
- **Only units that fit are offered.** Recipe Core accepts an amount in
  mass, volume or count, and a count only where the ingredient allows it
  (EDITOR_COMMANDS `add_addition`). The select lists those dimensions and
  nothing else. Which dimensions are *usual* for an ingredient kind (grain
  by weight; liquid additions by volume or weight) only orders the list and
  picks the default. It isn't a rule. Needs confirmation per kind.
- **The default unit comes from preferences** (below), by ingredient
  category: for example pounds for grain and ounces for hops in the US
  brewing preset.
- **Direct entry stays.** Typing "1.5 kg" into the quantity field sets the
  unit select to kilograms, for experienced users who type faster than
  they pick. Common spellings ("lbs", "gallons", "packets") are accepted
  and mapped to the unit, in the way an importer maps aliases. A unit that doesn't fit gives the existing message, which
  names the dimension and the units that do fit.
- **Examples and messages.** The hint gives an example in the default unit
  ("For example 11 lb"). Errors are linked to the field
  (`aria-describedby`), listed in the dialog's error summary, and read once
  (R3, R7).
- **Three different operations, never confused** (owner clarification,
  2026-12-14):
  1. **Entering a quantity.** Typing a number enters it in the unit
     selected. While a *new* amount is being entered (the add-ingredient
     dialog), changing the unit keeps the typed number, because nothing has
     been stored yet: "5" with kilograms selected, then switched to pounds,
     is 5 lb. Typing a number with a unit ("2 kg") into an *existing*
     amount is also entering: it sets that quantity in that unit. That is
     the clear way to change the actual quantity.
  2. **Converting an existing amount.** On an amount already in the
     recipe, choosing another unit of the **same dimension** converts it,
     preserving the physical amount. 1 lb becomes 0.45359237 kg, not 1 kg.
     The status says "converted … Same amount", and one undo reverts it.
     Conversion uses Recipe Core's exact factors (RECIPE_CORE §3). The
     prototype keeps nine significant figures, so a terminating result
     such as 1 lb → kg is exact. Core's own rounding rule for a stored
     conversion needs confirmation.
  3. **Changing a display preference.** This changes no recipe data at
     all (below).

  The unit list on an existing amount says which kind of choice is which.
  The same-dimension group is labelled "Weight: converts, same amount".
  Other groups are labelled "Volume: enter a new quantity" or "Count:
  enter a new quantity". **Weight, volume and count never convert into
  each other** without ingredient-specific data (density, packet size)
  and an accepted conversion method. Count units never convert into each
  other either. Choosing a unit of another dimension stores nothing. It
  empties the quantity, moves focus there, and says why: "1 oz can't be
  converted to litres without more information about this ingredient.
  Type the quantity in litres and press Enter, or press Escape to keep
  1 oz." The recipe stores the quantity in the unit entered
  (RECIPE_SCHEMA typed quantities).

**Measurement units in Preferences.** A *Measurement units* section, stored
apart from recipes (the Phase 3 preferences item) and independent of
language (U9, UQ4):

- **Presets: US brewing and Metric.** Choosing one fills every default
  below, and the user can then override any of them individually. Once a
  setting differs from the preset, the preset shows as **Custom**, with how
  many settings differ and a note on each one that does. *Reset to
  preset* clears the overrides. Named user presets may come later.
- **Initial defaults (owner, 2026-12-14).** Ingredient categories set the
  unit a new amount starts in. Measurements set the unit values are shown
  in.

  | Setting | US brewing | Metric |
  |---|---|---|
  | Grain and fermentables | lb | kg |
  | Hops and botanicals | oz | g |
  | Honey | lb | kg |
  | Liquids | US gal | L |
  | Salts and nutrients | g | g |
  | Small additive quantities | mg | mg |
  | Liquid cultures | mL | mL |
  | Dry yeast, packaged (count supported) | packets | packets |
  | Dry yeast, bulk | g | g |
  | Temperature | °F | °C |
  | Gravity | SG | SG |
  | Wine sugar concentration | Brix | Brix |
  | Beer colour | SRM | EBC |
  | Bitterness | IBU | IBU |
  | Pressure | psi | bar |
  | Carbonation | volumes CO₂ | volumes CO₂ |
  | Acidity | g/L, with basis | g/L, with basis |

  Each setting offers only units of the dimensions it allows, and each can
  be overridden. Details decided by the owner on 2026-12-14:
  - **Dry yeast:** packets for packaged yeast where the ingredient
    supports a count (Core token `package`); grams for bulk yeast. Packets
    and grams never convert into each other.
  - **Acidity:** every value names its measurement basis, for example "g/L
    as tartaric acid". No acid is treated as equivalent to another, across
    beverages or methods. The basis belongs to the measurement (D-042), not
    to the preference.
  - **Display rounding:** sensible precision for the quantity and its
    measurement type. Converted values are clearly marked approximate (≈)
    and shown beside the stored value, and stored precision is never
    reduced. The prototype rounds to three significant figures, and to whole
    numbers from 1000 up. Per-measurement precision (temperatures, gravity,
    pH) is set with the statistic table (D-042).
  - **Carbonation:** volumes of CO₂ is approved as a dedicated Recipe Core
    unit. It needs documented reference conditions and validated
    conversions, and is never conflated with pressure or with dissolved CO₂
    as g/L. It is specified in the statistics-and-targets proposal, and is
    not implemented yet.

  Still open: which ingredient kinds use which category beyond the
  prototype's list of types.
- **Display only.** A preference sets the default unit for new entries and
  the unit values are *shown* in. It never changes a stored quantity, a
  revision or a content hash (U10, invariant 6). A recipe entered in
  kilograms stays in kilograms when the preference says pounds. **Fields
  you can edit always show the stored value and unit**, so editing never
  rewrites a value through a conversion. Read-only places show your unit
  beside the stored value, marked ≈ and rounded: for example the
  inspector's "In your units: ≈ 0.90 oz (stored as 25.5 g)". Rounding
  rules need confirmation.
- **No conversion across dimensions.** Weight, volume and count never
  convert into each other: honey in pounds is never shown in gallons, and
  packets are never shown as grams. That would need data the recipe
  doesn't have, such as density or the packet size.
- **Scales convert only through an enabled formula.** Gravity, colour and
  bitterness scales convert only through a versioned formula
  (RECIPE_CORE §3). Until one is enabled, a value is shown in the unit it
  was given, and the preference only sets the unit for new entries.

This extends UQ4 ("per dimension, with regional defaults") with ingredient
category overrides. It is **UQ4a** in USABILITY §6, approved by the owner on
2026-12-14.

### 3.10 Timeline first

**Proposed 2026-12-16** (owner direction: make the temperature timeline the
main feature of the recipe editor, and get feedback on it). In the prototype
for testing. Whether it becomes the Phase 4 starting point is UD14, open; it
replaces the list-first part of §5 only if accepted.

**Layout.** A slim statistics strip, then the timeline, with the details of
whatever is selected beside it. The ingredient tables and the process list
stay below. Under 70em, the details come directly after the timeline.

**On the timeline**

- **Stages** are buttons above the chart. Choosing one shows its details,
  with moving, adding a step, and removing it. A stage that still has
  ingredients can't be removed.
- **Temperatures** work as in §3.8, with their fields in the details panel.
- **Ingredients** sit under their stage, with amount and timing. Choosing one
  opens its amount, stage, timing and properties. Long stages show five, and
  a button shows the rest.
- **The boil** orders its additions by time. Marks on a line show how long
  before the end each goes in, to scale, when the recipe states one boil
  length. A mark can be dragged along the line in whole minutes, with the time
  shown while dragging (owner, 2026-12-20). The timing field does the same
  without dragging. Escape cancels, and clicking a mark selects its addition. Timings in words are kept as written and come first, except
  *Flameout*, which is the end.
- **Adding** starts from the stage: *Ingredient* and *Step* buttons. New
  stages are suggested a place in the usual order.
- **A new recipe** offers an all-grain or extract outline. It adds stages
  only. Temperatures, times and ingredients stay empty, as marked gaps.

**What doesn't change.** Every edit is one command with one undo, shown in
review. The tables and lists edit the same draft, so nothing needs the chart,
a pointer or dragging (U1, WCAG 2.5.7). Values aren't made up, and stored
amounts keep their unit.

**Known limits**

- Columns aren't to scale in time, and their widths are unequal, to give
  ingredients room. A 60-minute boil and a six-week lager don't fit one scale.
- Ingredients can be dragged to another time only in the boil, and not to
  another stage; the fields do both.
- Boil timing is matched from the sample text. The native format has typed
  timing points (RECIPE_SCHEMA §7.2), and the real editor would use those.
- `set_steps` and `set_stages` in the prototype stand in for adding, moving
  and renaming single steps and stages. The mapping to EDITOR_COMMANDS needs
  confirmation, including whether an outline is one command.
- Recipes with many steps still scroll sideways.

*Prototype controls* has a **Recipe layout** switch between this and the
tables-first layout (§5), so testers can compare them.

## 4. Visual foundation

The tokens are in [`spikes/ui-prototype/tokens.css`](../../spikes/ui-prototype/tokens.css).
Components use nothing else, so themes stay data-only (ADR 0008).

### 4.1 Typography

- **System fonts** (`system-ui` and platform fallbacks): native feel on each
  OS, every script covered, the user's font settings respected (USABILITY §2.5).
- **Sizes in rem**, so OS text size and zoom apply: 13, 14, 16 (body), 18, 22
  (view title), 28 px (statistic values).
- **Tabular numerals** for amounts, statistics, and diff values, so columns of
  numbers line up.
- Weight 600–700 for headings and labels; no all-caps (it doesn't localize and
  reads worse).

### 4.2 Spacing and shape

A 4 px base: 4, 8, 12, 16, 24, 32, 48 px (Lumina's scale plus two steps).
Radii 5 and 9 px. One soft shadow for panels. Content up to 1440 px wide.

### 4.3 Colour

Neutral cool greys for structure, a dark navy rail, and **one warm amber accent**
for the primary action and selection: malt and wort colours, distinct from the
blue focus ring and the status colours. The light palette starts from Lumina's
tokens (the maintainer's own code, D-002); the accent was darkened for text
contrast, and Lumina's orange focus colour (2.2:1 on white) replaced with blue.

| Role | Light | Dark | Increased contrast |
|---|---|---|---|
| Text / surface | `#172033` / `#ffffff` | `#e6ebf2` / `#19202a` | `#000000` / `#ffffff` |
| Accent (primary button, selection) | `#a84d17` | `#f0965c` | `#7a2e00` |
| Focus ring | `#2457c5`; `#8ab4ff` on the rail | `#8ab4ff` | `#0000c8`; `#ffff00` on the rail; 4 px |
| Danger, success, warning, info | `#9d2727`, `#246b3c`, `#815d08`, `#175a78` | `#ff8f86`, `#7fd49a`, `#e8c35a`, `#7cc4e4` | darker, on white |
| Simulated (prototype only) | `#5b4a8a`, dashed | `#c3b5f0` | `#3b1f7a` |

**Contrast, measured** with the WCAG 2.x formula on 27 pairs per theme
(text on every surface, muted text, links, accent text, text on the accent,
the rail, control borders, focus ring on every background, each status colour
on its tint): **all 81 pass**. Lowest per theme: control borders, 3.34:1 on the
light page background and 4.17:1 on dark panels (3:1 needed); 8.06:1 in increased
contrast. The first
measurement failed the focus ring on the dark rail (2.36:1), which is why the
rail has its own focus colour.

The dark theme follows the OS setting unless chosen; the increased-contrast
theme follows `prefers-contrast: more` unless chosen; forced-colours mode
(Windows contrast themes) uses system colours, keeps borders, and marks
selection with an outline.

### 4.4 Information hierarchy

In the editor, from the top:

1. **Identity and state**: recipe name, style, method, source badge, save
   status, and the four actions (Undo, Redo, Review changes, Save).
2. **Statistics**: one card each, value first. A card never shows a number in
   the calculated position unless Recipe Core calculated it. A number stated by
   a source is labelled *Stated estimate*; a statistic without an accepted
   formula says *Not calculated: no accepted formula yet*; one with an unknown
   input names what is missing. *Source* expands the explanation (J8).
3. **Missing information**, only when there is something to fix.
4. **Ingredients**, then **Process** (with the graph), then **Notes**; the
   **inspector** beside them.

### 4.5 Control states

| State | How it shows (never by colour alone, U4) |
|---|---|
| Focus | 3 px ring, 2 px offset, ≥ 3:1 against every background; never hidden under the status bar (`scroll-padding`) |
| Hover | Background tint; underline on links |
| Pressed / active | Darker tint |
| Selected (row, stage, node) | Tint, a 4 px start-edge bar or heavier border, and `aria-pressed` |
| Related (the stage of the selected addition) | Double border |
| Unavailable | 55 % opacity, still focusable, `aria-disabled`; activating it says why |
| Invalid | 2 px danger border, ✕ and a message that says how to fix it, `aria-invalid`, linked by `aria-describedby` |
| Unknown value | "Unknown" in words, with "!" |
| Unsaved | "● N unsaved changes" in the header, the library, and the rail |
| Simulated (prototype only) | Dashed border and a *Simulated* badge |

### 4.6 Errors and messages

Messages say what happened, what is safe, and what to do, in plain words:
"“1,5” is ambiguous: use a point for decimals, for example 1.5" rather than
"Invalid input". Numbers are never guessed (USABILITY §2.4). Forms with several
fields show an error summary that takes focus and links to each field.
Results of actions go to one polite live region, announced once per committed
change, not per keystroke (USABILITY §1.3). Every string comes from the
message catalog (U8); recipe text is shown as written and marked with its
language (U12).

### 4.7 Density

*Comfortable* is the default: 40 px controls, 16 px table text. *Compact*: 32 px
controls, 14 px text, tighter rows, with every target still at least 24 px
(WCAG 2.5.8). Density is a preference (USABILITY §3), stored apart from
recipes.

## 5. Recommended direction and tradeoffs

**Recommendation: the "workbench" direction shown in the prototype.** Calm
neutral surfaces, one warm accent, a dark rail, native controls, list-first
editing with an inspector, and a graph that follows the list. It looks like a
modern desktop app rather than a web form, and it leaves the brewing data as
the most prominent thing on screen.

| Choice | Benefit | Cost | Alternative considered |
|---|---|---|---|
| Native tables and buttons, not an ARIA grid | Works with every screen reader without custom keyboard code (U2) | Tab passes through every field in long recipes | APG grid with arrow-key cell navigation: faster for experts, more to build and verify per webview. Revisit if testing shows Tab fatigue (UD5) |
| Grouped tables per ingredient kind | Columns fit each kind; scanning a grain bill is easy | A dry hop appears under Hops, not under Fermentation (the process list shows it there) | One mixed table sorted by stage: matches the process, but most columns are blank for most rows |
| Inspector panel | The list stays dense; details have room and provenance | Needs 70em width; below that it moves under the lists | Expanding rows: no side panel, but rows jump and lose their place |
| Commit on Enter or leaving the field, undo instead of confirmation | Fast; forgiving | A mistyped value lands in the draft (one undo away) | Per-form Apply: slower, and loses edits when leaving |
| Direct save; review optional for own edits | One keystroke for experts | Some users won't look at the diff before saving | Review on every save: safer for beginners, slower; could be a preference (UD2) |
| Stated figures shown, labelled | Users see the numbers they expect from a source document | Risk of being read as Carboy's result | Hide stated figures until formulas are enabled: safer, less useful (UD7) |
| System fonts | Native, every script, no download | Looks a little different on each OS | Bundled typeface: consistent, but Latin-only fonts break localization |
| Amber accent | Warm, brewing-related, not used for status | Close to the warning hue | Blue accent: conventional, but collides with the focus ring and links |

## 6. Prototype

[`spikes/ui-prototype/`](../../spikes/ui-prototype/README.md) shows the three
views with realistic data: the example recipes
([EXAMPLE_BEER_RECIPES.md](EXAMPLE_BEER_RECIPES.md); stated figures labelled
as external estimates), the owner's Schwarzbier as far as the parity fixture
records it (no culture, mash schedule, or fermentation: real missing data),
and a synthetic long recipe (9 stages, 37 additions, unknown values), labelled
"do not brew". Simulated behaviour is marked in the page: no Recipe Core, no
calculations, saving kept in memory, a graph stand-in, a failure switch.

**Checked on 2026-11-07 on Linux**, with `tools/check.js` driving Chromium
149 and Firefox 150 headless: 62 of 62 checks pass in both (keyboard paths,
focus after every action, validation messages, undo and redo, save, failed
save and retry, discard and undo, proposal acceptance, missing-data links,
the command palette, reflow at 320 px, no console errors or missing
messages). axe-core 4.13.0 in Chromium: no violations on the library,
editor (light, dark, increased contrast), long recipe, new recipe, and review
pages. The checks found eight defects, all fixed: among them a stale value
re-applied when undo re-rendered a focused field, the status bar covering the
bottom of the rail, an invalid `aria-pressed` value, and a hidden table header
that made the page scroll sideways at 320 px. Reading the screenshots found two
more: a clipped *Remove* column and a review line that didn't say which of three
Cascade additions had changed.

**Rechecked on 2026-12-14 on Linux** after the T14 iteration (§3.9). The
script now also covers the T14 iteration:
- quantity and unit grouped under the addition's name;
- only the dimensions the ingredient allows;
- a unit change that keeps the number and says so, and its undo;
  replaced on the same day by the conversion checks below;
- the default unit following the preference, with an example in that unit;
- typing "4 kg" setting the unit select;
- an error linked to the quantity field;
- storing the amount in the unit entered;
- preset, override, *Custom* and *Reset to preset* by keyboard;
- preferences remembered apart from recipes;
- the inspector's "In your units" line;
- a recipe's amounts and save state unchanged after a preference change.

Results, with Playwright 1.60: Chromium 148 passes 83 of 83 checks and
Firefox 150 passes 74 of 74 (axe runs only in Chromium). axe-core 4.13.0
found no violations on any of the nine pages it scanned, including
*Preferences* in its preset and *Custom* states. Reading the screenshots
found three layout defects, all fixed:
- the quantity and unit wrapped onto two lines in table rows;
- unit names were doubled ("IBU (IBU)");
- the *Type* select overflowed the dialog at 320 px.

**Rechecked again on 2026-12-14** after the owner's clarification (§3.9,
three operations), with the same tools:
- on an existing amount, a same-dimension unit converts (1 oz → 0.0625 lb,
  "Same amount") and undoes in one step;
- a unit of another dimension stores nothing and asks for a new quantity,
  with focus on the field;
- Escape keeps the old amount, and the new quantity undoes;
- in the add-ingredient dialog, changing the unit keeps the typed number;
- packaged dry yeast defaults to packets and bulk dry yeast to grams.

Chromium 148 passes 90 of 90 and Firefox 150 passes 81 of 81. axe-core
4.13.0 found 0 violations on the same nine pages.

**Rechecked on 2026-12-15 on Linux** after adding the temperature timeline
(§3.8), with the same tools. New checks:
- every unedited step reads exactly as written, in all nine recipes;
- missing temperatures are gaps, with no line or axis values invented;
- arrow keys move between points and change nothing; Enter opens the field;
- values are validated, edited, converted, and undone one step at a time;
- a mouse drag is one change with one undo, and Escape cancels it;
- the list, inspector, review and *Revert* follow;
- the table view, the hidden timeline, and scroll position in a wide chart.

Chromium 148 passes 122 of 122 and Firefox 150 passes 109 of 109. axe-core
4.13.0 found 0 violations in 13 scans. Reading the screenshots found four
layout defects, all fixed: a narrow range hidden behind its point, the
selected column covering the line, misaligned fields, and reordered values in
a right-to-left layout. Dragging was checked with a mouse only, not by touch.

**Rechecked on 2026-12-16 on Linux** after adding the timeline-first layout
(§3.10). The earlier checks run on the tables-first layout, and a new part
covers the new one: page and focus order, boil marks to scale, editing
amounts, timing, stage and temperatures from the timeline, adding, moving and
removing steps and stages, outlines without made-up values, focus after each
action and undo, review, and switching layout. Chromium 148 passes 173 of 173
and Firefox 150 passes 152 of 152. axe-core 4.13.0 found 0 violations in 21
scans. The checks and screenshots found, all fixed: fields running out of the
details panel, focus going to the wrong button after adding an ingredient in
Firefox, and gap labels wider than their column. At 1360 px the ingredient
tables scroll sideways in both layouts; that isn't new.

**Rechecked on 2026-12-20** after the owner's three changes: held steps,
an axis that grows while dragging, and draggable boil marks. New checks: each
temperature held across its column through its point; joins only between
known temperatures; dragging past the top grows the axis and keeps the point
on it, as one change that undo reverses; dragging a boil mark changes its
timing, shows the time while dragging, and reorders and selects the
addition; Escape cancels; a click selects. Chromium 148 passes 181 of 181 and
Firefox 150 passes 160 of 160; axe-core 4.13.0 found 0 violations in 21 scans.
Screenshots found one defect, fixed: at the top of a grown axis, a point's
label touched the stage buttons.

**Not checked:** WebKit (Playwright's WebKit needs system packages that
weren't installed), any real webview (WebKitGTK, WKWebView, WebView2), macOS,
Windows, any screen reader by ear, zoom and OS text size, forced colours, and
any person using it. Those are §7.

## 7. Usability checklist

Task-based, for Linux, macOS, and Windows. Open the prototype in the browser
that uses the platform's webview engine: GNOME Web or another WebKitGTK
browser on Linux, Safari on macOS, Edge on Windows. A browser isn't the
webview, so the same tasks repeat in the real shell in Phase 4. The prototype
README has setup and a results template.

**[P]** needs a person watching or answering; **[SR]** needs someone listening
to a screen reader (Orca on Linux, VoiceOver on macOS, NVDA and Narrator on
Windows). Everything else can also be scripted, and partly is.

| # | Task | Passes when |
|---|---|---|
| T1 | Find the Märzen and open it, keyboard only | Found with search; opened with Enter; focus on its name |
| T2 | In the American Pale Ale (all grain), change the 15-minute Cascade addition to 21 g; then type `1,5`; then press Escape | Change applied and announced; `1,5` refused with a message saying how to fix it; Escape restores |
| T3 | Undo and redo that change | Value and focus return each time; one announcement each |
| T4 | In the same recipe, move the dry hop to the boil without a pointer; undo | Done with the stage list; announced; undone |
| T5 | Move the Boil stage earlier with buttons; then select a stage in the graph | Order and announcement correct; list and inspector follow the graph |
| T6 | In the long recipe, fill in the experimental hop's alpha acid from *Show* | *Show* lands in the right field; the missing item disappears |
| T7 | Turn on *Make saving fail*, save, then turn it off and retry | The error says the changes are safe; focus is on it; retry saves |
| T8 | Discard changes in Review, then undo the discard | Changes return |
| T9 | Open the Dubbel's suggestion with an unsaved change, then without | First blocked with a reason; then accepted as a new revision |
| T10 | Create a recipe: add a stage, then an ingredient with no name; fix it | Error summary takes focus and links to the field; the ingredient is added with unknown properties flagged |
| T11 | Do T3 and T7 from the command palette only | Both reachable by name |
| T12 **[P]** | Ask: "Did Carboy calculate this OG? What would make it calculate?" | The tester tells stated from calculated and names the missing input, unprompted |
| T13 **[P]** | Ask an experienced brewer to change five amounts in the long recipe | Time and errors noted; asked whether Tab-through rows are acceptable (UD5) |
| T14 **[P]** | Ask a newer brewer to start a recipe | Notes where they hesitate; whether the empty state tells them what to do; whether, adding an ingredient, they understand what the amount is measured in and which units it takes (§3.9) |
| T15 **[P]** | Ask: "This malt is 1 lb. Show it in kilograms in the recipe." | Chooses kilograms on the amount; the amount becomes 0.45359237 kg and the tester says it's the same weight. Fail if they expected 1 kg, or can't tell conversion from re-entry |
| T16 **[P]** | Ask: "Change this hop addition from grams to millilitres." | Carboy asks for a new quantity and explains why; nothing is converted or stored until they type one; Escape keeps the old amount |
| T17 **[P]** | Ask: "Change your units to Metric, then tell me whether the recipe changed." | Tester answers that the recipe didn't change (same amounts, still saved); finds the "In your units" line and reads it as approximate |
| T18 | By keyboard only: convert an amount, undo it; enter a quantity in another dimension; cancel one with Escape | Each step announced once; one undo reverts a conversion; nothing stored on Escape |
| T19 **[P]** | Ask: "Raise the fermentation temperature by a few degrees." Don't mention the timeline | Which way they choose (point, drag, or process list); the change is the one they meant; they can undo it |
| T20 **[P]** | Ask: "What does this chart say about the boil temperature? And about how long fermentation takes?" | Reads the gap as "not given", not as a low or zero value; doesn't read column width or the line as time or a ramp |
| T21 | By keyboard only: move along the points, open one, change its temperature and duration, undo both; then do the same on a touch screen | Each step announced once; no drag needed; touch scrolls the page and the chart without moving a point by accident |
| T22 **[P]** | Timeline first: "The mash should be 150 °F. Change it." | Which way they choose; 150 °F is stored; they can undo it |
| T23 **[P]** | Timeline first: "Add an ounce of Citra with 30 minutes left in the boil." | Added to the boil at 30 minutes; whether they start from the boil; whether they read the marks correctly |
| T24 **[P]** | Timeline first: "Add a mash-out at 168 °F for 10 minutes." | A second mash step with both values; whether *Step* is understood |
| T25 **[P]** | Show both layouts with the same recipe, then ask: "Which would you rather build a recipe in? Why?" | Their choice and reasons, in their words. Vary which layout comes first |

**Settings and display (each platform):**

| # | Check |
|---|---|
| S1 | 200 % and 400 % zoom: nothing cut off, no sideways scrolling except inside wide tables |
| S2 | OS text size at its largest: text grows, nothing overlaps |
| S3 | Dark mode and increased contrast follow the OS; Windows contrast themes (forced colours) keep borders, focus, and selection visible |
| S4 **[P]** | Focus ring visible on every control in each theme, including the rail; never under the status bar |
| S5 **[P]** | View in greyscale, or with a colour-vision simulator: every state still distinguishable |
| S6 **[P]** | Overall impression: does it feel calm and modern; is anything hard to find? |

**Screen readers [SR] (Orca, VoiceOver, NVDA, Narrator):**

| # | Check |
|---|---|
| R1 | Headings list gives the view's structure; landmarks named (main navigation, location, inspector) |
| R2 | In an ingredient table, an amount field reads its ingredient and stage ("Amount of Cascade, Boil") and the hint |
| R3 | A refused value reads the error, once |
| R4 | Status messages (changed, moved, saved, undone) are spoken once, not repeated or cut off |
| R5 | The review diff reads "Before … After …", and *Revert* says what it reverts |
| R6 | Graph stages read "Stage 2 of 4: Boil, 3 additions"; pressed state spoken |
| R7 | The add-ingredient dialog: focus on open, error summary read, focus returns on close |
| R8 | Statistic cards: "No value" and "Not calculated: …" read clearly; units and gravity read sensibly |

## 8. Open decisions

| # | Question | Recommendation |
|---|---|---|
| UD1 | Adopt this direction (§5) as the Phase 4 starting point? | Yes, after T12–T14 with at least one newer and one experienced brewer |
| UD2 | Save directly, or always through review? | Direct save for your own edits; review mandatory for suggestions and imports. Optionally a "review before saving" preference |
| UD3 | Drafts separate from revisions; a revision only on an explicit save | **Accepted by the owner 2026-11-24**, with drafts keeping their undo history; implemented in the Recipe Library (RECIPE_LIBRARY, Drafts) |
| UD4 | Palette: neutral greys, navy rail, amber accent, blue focus (§4.3) | Yes, as the default light, dark, and increased-contrast token packs |
| UD5 | Ingredient editing: native tables per kind, or an ARIA grid | Native tables now; a grid only if T13 shows the need |
| UD6 | Details in an inspector panel | Yes, moving under the lists below 70em |
| UD7 | Show stated statistics from a recipe's source, labelled | Yes, never in the calculated slot; owner to confirm against D-006 |
| UD8 | Default density comfortable, compact as a preference | Yes |
| UD9 | One recipe open at a time in 1.0; no tabs or multiple windows | Yes |
| UD10 | Shortcut set (§2): Ctrl/Cmd+K, S, Z, Shift+Z, F6; no single-key shortcuts by default | Yes; shown in the palette, remappable later |
| UD11 | Edit where it's shown (§3.7): every recipe value on screen opens its editor in place, everywhere in the interface | **Approved direction (owner, 2026-12-13).** Every value editable where it's shown, with the same field always in the list or inspector. To be added to the prototype and tested before Phase 4 |
| UD12 | *Adjust to a target* for calculated statistics (§3.7): which inputs change, and when is it enabled? | **Approved direction (owner, 2026-12-13).** Per statistic, only with an enabled forward model (D-006 or D-045) and an accepted adjustment policy. Releasing a slider finalizes a reviewable preview; *Apply* makes one atomic, undoable change of absolute commands (D-044). First candidate: OG by permitted fermentable amounts, after the basic editor works; its policy (three methods, conservative default scope) was approved 2026-12-14 (§3.7). Targets live in their own layer (D-043) |
| UD14 | Make the timeline the main editing view (§3.10), with tables and lists below? | **Proposed (owner direction, 2026-12-16).** Decide with UD1, after brewer sessions on this layout (T12–T14, T22–T25). If accepted, it replaces "list-first" in §5, and the §3.8 view and editing, with the ingredient lane, move to the front of Phase 4 |
| UD13 | Process temperature timeline (§3.8): which phase, and is dragging included? | **Approved direction (owner, 2026-12-13).** The view and click or keyboard editing with the Phase 4 editor (the commands exist); optional dragging with the Phase 5 graph work. Kept beside the process graph and synchronized with it. An inline SVG needs no chart or graph library |

**Decided elsewhere:** D-042 to D-045 (owner, 2026-12-13: statistic
table, target layer, solver placement and proposal form, arithmetic; see
the [Roadmap](../ROADMAP.md#accepted-decisions)); D-010, the UI framework: React (owner, 2026-11-24; see
the introduction for the evidence and its limits); D-014 (2026-12-04: AI
proposals never auto-apply to unsaved drafts; AI-created recipes and
assistant-submitted imports wait in a reviewable inbox until accepted).

**Not decided here and still open elsewhere:** D-017 graph
library, UQ2 message format, RECIPE_SCHEMA Q4 (whether layout edits make
revisions), D-015 (list-only 1.0), and the
autosave and recovery UI design.

## 9. Status of the work

**Timeline first (2026-12-16).** §3.10 is proposed and in the prototype, not
accepted (UD14). Brewer sessions use that layout. T1–T11 and T18 were written
for the tables-first layout and need a pass on the new one.

Proposal and prototype only. **No production UI exists**, nothing here is wired
to Recipe Core, the Recipe Library, or the shell, and no part of Phase 4 is
started by it. The prototype is throwaway: it informs the real build and is
not carried over. Editing a statistic in place (§3.7) isn't in the prototype
yet. The temperature timeline (§3.8) is, since 2026-12-15; T19–T21 cover it,
and T1–T14 don't. UD11–UD13 are
approved directions, not implementations: their usability tests come
first, and UD12 also needs the D-042/D-043 schema migration. UD12's OG adjustment
policy was approved on 2026-12-14 (§3.7); nothing is implemented yet.

**T12–T14 (2026-12-13): still open.** No independent brewer session has
been run, so UD1 is undecided. The owner walked through the three tasks as
a design review, which doesn't count as brewer testing: T12 passed (stated
and calculated statistics were told apart), T13 passed (quantity editing
was satisfactory), and T14 found the add-ingredient "Amount" field
confusing and no way to set default units. The response is §3.9, which
the prototype has had since 2026-12-14, with its scripted and axe checks
passing (§6). T14 is retested with brewers on that version. Earlier T14
runs count as a baseline.
