# Statistic table and target layer (D-042, D-043): migration proposal

- Status: **Proposed for review (2026-12-14). Not implemented.** Schema 0.4
  is unchanged until the owner accepts this proposal and the migration lands
  with its fixtures.
- Decisions it implements: D-042 (statistic table and measurement
  semantics) and D-043 (target storage), both accepted by the owner on
  2026-12-13 ([ROADMAP](../ROADMAP.md),
  [RECIPE_SCHEMA §8](RECIPE_SCHEMA.md#8-statistics-layers)). It also
  carries the carbonation unit the owner approved on 2026-12-14 (§7).
- Reads with: [RECIPE_SCHEMA](RECIPE_SCHEMA.md) §4 (versioning), §5 (typed
  quantities), §6 (provenance), §8 (layers), §9 (derived);
  [EDITOR_COMMANDS](EDITOR_COMMANDS.md) §5.2 and §12;
  [FORMULA_COVERAGE](FORMULA_COVERAGE.md); [AI_TOOLS](AI_TOOLS.md);
  [RECIPE_OPTIMIZATION](RECIPE_OPTIMIZATION.md) §1a and §3;
  [RECIPE_FORMAT](RECIPE_FORMAT.md).

## 1. What changes, in one paragraph

Recipe statistics get **one versioned table** in Recipe Core. Each row is a
stable identifier, with its dimension, units, the beverages it applies to,
the layers it may hold, how it is measured and on what basis, and how
precisely it is shown. Everything that names a statistic reads this table:
validation, formulas, editor commands, importers and exporters, AI tools,
the optimizer request, and the UI's messages. A new **`target` layer**
holds what the brewer wants (a point or a range, with an optional tolerance
and priority). It sits beside `declared`, `imported_estimate` and
`measured` in `content`, and `calculated` in `derived`, and is never
confused with any of them. Stated values gain an optional `method` and
`basis`. Statistics the table doesn't know are kept exactly as they are and
take part in nothing. The change is additive: **schema 0.5, a MINOR**. A 0.4
file opens unchanged, keeps its hash, and is never reinterpreted.

## 2. One table, no duplicates

Today statistic names are free strings. The same idea appears in four
places: keys in `content.statistics`; formula `output.name` (free text, such
as "original gravity"); keys in `derived.statistics` (`og`, `og_plato`,
`mcu`, `extract`); and the AI tools' `statistic` arguments. After the
migration:

- **The statistic table is the only registry of recipe statistics.** It is
  data, shipped with Recipe Core and versioned with the schema (each row
  records the MINOR that added it, as property-table rows do; §4 of
  RECIPE_SCHEMA).
- **Formulas point at it.** A formula definition names its output by
  statistic `id` (`output.statistic: "og"`) instead of free text. A
  registry test fails if any formula's output isn't a table row with
  `calculated` allowed, or uses a unit the row doesn't permit.
- **Everything else keys by `id`:** `content.statistics`,
  `derived.statistics`, command arguments, AI tool arguments, optimizer
  goals, import mappings, and message keys (`stat.<id>`, U8).
- **Not merged into it:** the ingredient property table (RECIPE_SCHEMA
  §7.2, Q9). Properties describe an ingredient (alpha acid, colour,
  attenuation). Statistics describe the recipe or its product. Both tables
  share the same row conventions (id, dimension, units, qualifiers, the
  MINOR that added the row), so there is one pattern, not one table for two
  different things.
- **Intermediate results** (`mcu`, `extract`) become rows with only
  `calculated` allowed and `targetable: false`. `og_plato` and `fg_plato`
  go away as separate entries. They are `og` and `fg` shown in °P, a
  display conversion through `gravity.sg-plato`. `derived` isn't hashed
  (RECIPE_SCHEMA §9), so this costs no revision.

## 3. A table row

| Field | Meaning | Example (`ta`) |
|---|---|---|
| `id` | Stable, lowercase, never reused or renamed. A renamed meaning is a new row | `ta` |
| `added_in` | The schema MINOR that introduced the row | `0.5` |
| `dimension` | One Recipe Core dimension (RECIPE_CORE §3) | `concentration` |
| `units` | Permitted unit tokens; anything else is `unit-not-permitted` | `g/L` |
| `basis` | Required or optional, with its closed list, when the number means nothing without it | required: `tartaric`, `sulfuric`, `malic`, `citric`, `lactic`, `acetic` |
| `beverages` | Which of the five beverage types the row applies to; `all` is allowed | `wine`, `mead`, `cider`, `beer`, `sake` |
| `scope` | Where a value attaches: `recipe` now; `stage` and `lot` reserved (below) | `recipe` |
| `layers` | Which of `declared`, `imported_estimate`, `measured`, `target`, `calculated` the row allows | all but `calculated` (no formula) |
| `methods` | Measurement methods, each with an id, a cited source and a status; `other` with free text is always allowed | `titration_ph_endpoint` (source cited per method) |
| `targets` | Which target shapes are allowed: `point`, `range`, or none (`targetable: false`) | point, range |
| `precision` | Display precision for values marked exact; converted values follow UI_DESIGN §3.9 | 1 decimal (needs confirmation) |
| `status` | `established`, or `experimental` under D-046 (shown as experimental everywhere) | `established` |

Rules:

- **Applicability is a check, not a filter.** A statistic outside its
  `beverages` (beer colour on a wine recipe, for example) gives a warning
  `statistic-not-applicable` and is kept. Errors are
  for broken data, not unusual recipes.
- **Basis and method belong to the value.** A required basis that is
  missing is `basis-required` for values written by commands from 0.5 on.
  For imported values it is a warning, and the value is shown with "basis
  unknown". No acid is ever converted into another's equivalent without an
  accepted formula (D-006). There is no universal acid equivalent.
- **Scope.** Version 0.5 has only recipe-level statistics. Stage-level
  values (gravity at the end of a stage) and lot-level values (a juice
  lot's Brix, wine WN2) are reserved names in the row format. They come
  with their own MINOR when the batch schema or the wine lot member needs
  them. Detection limits ("not detected", "below quantitation") and time
  series belong to the batch schema (RECIPE_SCHEMA §10), as D-042 says.

**Initial rows (proposal).** For each one, the units, bases and methods are
cited when the row is added. Values marked "needs source" aren't invented.

| id | Dimension | Units | Basis | Beverages | Layers | Notes |
|---|---|---|---|---|---|---|
| `og` | scale | `SG`, `Plato`, `Brix` | — | all | all | Brix for wine and cider musts. Scales convert only through `gravity.sg-plato` |
| `fg` | scale | `SG`, `Plato`, `Brix` | — | all | all | Apparent; `calculated` only from FQ6 |
| `abv` | fraction | `%` | `v/v` (temperature reference needs source) | all | all but `calculated` until a source is enabled | Potential alcohol is a different row (`potential_abv`), never mixed with measured ABV |
| `ibu` | scale | `IBU` | — | beer | all | Conventional IBU only. Experimental bitterness is a separate row under D-046, never this one |
| `color` | scale | `SRM`, `EBC`, `degL` | — | beer | all | The id Lumina import already uses. SRM↔EBC only through a versioned formula (RECIPE_CORE §3) |
| `ph` | scale | `pH` | — | all | declared, imported_estimate, measured, target | Never calculated by linear blending |
| `ta` | concentration | `g/L` | required (list above) | wine, mead, cider (beer, sake allowed with a warning) | as above | MULTI_BEVERAGE wine and cider sections |
| `residual_sugar` | concentration | `g/L` | required (needs source for the list) | all | as above | |
| `so2_free`, `so2_total` | concentration | `mg/L`, `ppm` | — | wine, mead, cider | as above | `so2_molecular` waits for FQ5 |
| `yan` | concentration | `mg/L` | — | wine, mead, cider | as above | `yan_added` (calculated from DAP) is a separate row |
| `carbonation` | `co2_volume` (new, §7) | `vol` | reference conditions (§7) | all | declared, imported_estimate, measured, target | Never a pressure, never g/L |
| `mcu`, `extract` | — | as today | — | beer | calculated only | Intermediate; `targetable: false` |
| `potential_abv`, `yan_added`, `so2_released` | as their formulas | | | as formulas | calculated (and declared) | Names for today's formula outputs |

## 4. The target layer (D-043)

### 4.1 Where it lives

**Recommendation: a `target` member inside each statistic entry**, beside
the stored layers:

```json
"statistics": {
  "og": {
    "declared": { "value": "1.062", "unit": "SG", "provenance": { "origin": "imported" } },
    "target": {
      "kind": "range", "min": "1.058", "max": "1.064", "unit": "SG",
      "priority": "required",
      "provenance": { "origin": "manually_entered" }
    }
  }
}
```

Why there, and not a new top-level member:

- One key (`og`) finds every value of one statistic, and the table checks
  them all in one place.
- It stays a **distinct layer**: `target` is never shown in the value slot,
  never chosen by `display` (validation refuses `display: "target"`), and
  never read by a formula.
- The existing **`content.targets` member stays what it is: process inputs**
  (`batch_volume`, `efficiency`), read by calculations. The name clash is
  unfortunate. Renaming it to `process_settings` would be a MAJOR change,
  so it is an open question for 1.0 (SQ2), not part of this MINOR.

The alternative is a separate `content.goals` map keyed by statistic id.
It would keep the statistic entry smaller, but it would put one
statistic's values in two places and need the same validation twice.

### 4.2 Shape

| Member | Required | Meaning |
|---|---|---|
| `kind` | yes | `point` or `range` |
| `value` | for `point` | Decimal string, as in typed quantities |
| `min`, `max` | for `range`, at least one | `min ≤ max`; an open side is allowed (`max` only = "at most") |
| `unit` | yes | A unit the row permits |
| `basis` | when the row requires it | As for stated values |
| `tolerance` | no | `{ "value", "unit" }` absolute in the row's unit, or `{ "value", "unit": "%" }` relative. Never negative |
| `priority` | no | `required` or `preferred` (default `preferred`). A numeric `rank` may follow later without a MAJOR change, because it would be a new optional member |
| `provenance` | yes | `manually_entered`, `ai_proposed` (only through an accepted proposal), or `imported` |
| `note` | no | Free text, user content (U12) |

Invalid shapes give their own codes: `target-range-inverted`,
`target-range-empty`, `target-tolerance-negative`, `unit-not-permitted`,
`statistic-not-targetable`.

### 4.3 What a target is not

- **Not a declared value.** The migration doesn't touch `declared`. A file
  whose `declared` OG was really a goal keeps it as `declared`. The user
  can choose *Use as target*, which copies it into `target` as one command
  and one undo step. Carboy never does this on its own (D-043: no silent
  reinterpretation).
- **Not style guidance.** Style ranges live in style data (D-020), cited by
  style id and version. *Fit to style* compares against them directly. A
  target may record that the brewer built it from a style
  (`provenance.source`: style id and version), but changing or removing
  style data never changes a target, and a target never claims to be the
  style.
- **Not a calculation input.** No formula reads `target`. Only the
  optimizer request does, and only when the brewer starts an adjustment
  (RECIPE_OPTIMIZATION §3; D-044).

## 5. Stated values gain method and basis

`declared`, `imported_estimate` and `measured` values may carry two
optional members, both checked against the row:

- `method`: a method id from the row, or `other` with `method_note`;
- `basis`: from the row's list.

`measured` stays unwritable by editor commands and AI (C7). Measured
values come from batch readings (Phase 7) and from imports that state them.

## 6. Commands, diff, AI and optimizer

| Surface | Change |
|---|---|
| Editor commands (EDITOR_COMMANDS §5.2) | New `set_statistic_target { statistic, target }` and `clear_statistic_target { statistic }`. `set_stated_statistic` accepts optional `method`, `basis`. Every command validates against the table (unknown statistic: `unknown-statistic`; unit: `unit-not-permitted`; layer: `layer-not-allowed`). New `use_declared_as_target { statistic }` for the explicit copy (§4.3) |
| Lumina mapping (§12) | Lumina's `set_target_abv` and `set_target_ibu` commands map to `set_statistic_target` with `kind: "point"` from 0.5 on, because that is what they meant. **Files already imported keep `declared`** |
| Diff | A new entity type `statistic_target`, shown as "Target" in review, never mixed with "Stated" rows |
| AI tools (AI_TOOLS) | `propose_changes` may contain the new target commands; values are `ai_proposed` and land only on acceptance (T3). `explain_calculation` and `search_recipes` take table ids. A tool may list the table, read-only |
| Optimizer (RECIPE_OPTIMIZATION §3) | Goals name a table `id`, its unit and basis. A persisted target can seed a request, and a request can offer to save its goal as a target. The solver never writes `target` itself, and never changes one to make a problem feasible. Rows carry what later multi-beverage optimization needs (dimension, basis, applicability, methods, precision for tolerances) without new structures |
| Display (UI_DESIGN §3.7) | The *Target* row in the statistic editor reads this layer. Targets never take the value slot |

## 7. Carbonation unit (owner, 2026-12-14)

Volumes of CO₂ becomes its own dimension, `co2_volume`, with one token,
`vol`. It is the volume of carbon dioxide gas per volume of liquid,
measured at stated reference conditions.

- **Reference conditions** are part of the unit's definition and are
  recorded with their source before the row ships. Needs source: the
  conditions conventionally used in brewing references.
- **It is not a pressure, and not a mass concentration.** Converting
  volumes to g/L of dissolved CO₂ multiplies by the density of CO₂ at the
  reference conditions. That is transparent arithmetic under D-045 once the
  constant is recorded with its source and fixtures. Relating carbonation
  to pressure and temperature is an empirical model (D-006), never a unit
  conversion.
- The token is added with this migration. Nothing converts to or from it
  until the D-045 entry and its fixtures exist.

## 8. Compatibility and upgrade

- **0.5 is a MINOR.** Every addition is optional: rows, the `target`
  member, `method` and `basis`, and the `co2_volume` dimension. RECIPE_SCHEMA
  §4's reader rules apply unchanged: a 0.4 reader opens a 0.5 file
  read-only.
- **0.4 files open unchanged.** Their content isn't rewritten, so their
  `content_hash` is unchanged. Writing a new revision stamps 0.4 when the
  content uses nothing from 0.5 (D-022, "write at version X").
- **Unknown statistics are kept losslessly.** A key that isn't a table id
  stays under its original key, byte for byte, with a warning
  `unknown-statistic`. It is excluded from calculation, display defaults,
  targets, the optimizer and AI writes, and it is exported where the format
  can hold it. A later table version that adds the id makes it known; the
  file doesn't change.
- **Existing ids are kept.** The ids Lumina import writes today (`og`,
  `fg`, `abv`, `ibu`, `color`; recipe-format `lumina.ts`) become table rows
  as they are, so no existing file holds an unknown statistic because of
  this migration.
- **Legacy names map at import, not in files.** An importer may map a
  source's statistic name to a table id (for example BeerXML `IBU` to
  `ibu`) and record the original name in provenance. Already-saved native
  files are never renamed.
- **Exports** report what they can't carry (a target, a basis, a method) in
  the export's loss report, never silently.

## 9. Validation fixtures (independent)

Shared vectors, run by the `vectors` CI job, written from the rules above
and not from the implementation:

1. **Compatibility:** every 0.4 fixture in the repository opens with no new
   errors, unchanged content, the same hash, and writes back as 0.4.
2. **Unknown statistic:** a file with `"statistics": { "foo_bar": {...} }`
   round-trips byte for byte; `foo_bar` appears in no calculation, display
   default or target.
3. **Target shapes:** valid point, range, open range, tolerance (absolute
   and relative), and priority. Invalid: inverted range, empty range,
   negative tolerance, wrong dimension, non-targetable row,
   `display: "target"`.
4. **No reinterpretation:** a 0.4 file with a `declared` OG still has it as
   `declared`, with no `target`, after opening and saving.
5. **Basis and method:** TA without a basis is refused from a command and
   warned on import; an unknown method needs `other` with a note; no TA
   value converts between bases.
6. **Applicability:** `color` on a wine recipe gives
   `statistic-not-applicable` and is kept.
7. **Single registry:** every formula output id is a row with `calculated`
   allowed and a permitted unit; every `stat.<id>` message key exists.
8. **Commands and AI:** `set_statistic_target` round-trips through undo
   and redo; an AI proposal can set a target but not `measured`; the diff
   lists it as a target.
9. **Carbonation:** `vol` accepted only for `carbonation`, refused for
   pressure; no conversion until the D-045 entry exists.

## 10. Open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| SQ1 | Target inside the statistic entry (§4.1), or a separate `goals` map? | Inside the entry |
| SQ2 | Rename `content.targets` (process inputs) to `process_settings`? | Yes, but at the 1.0 MAJOR, not now |
| SQ3 | Display precision per row: who confirms the values? | Agent proposes per row with a source where one exists; owner confirms |
| SQ4 | `priority`: two levels now, numeric rank later? | Yes |
| SQ5 | Lumina `set_target_*` commands map to the target layer from 0.5 on, while imported files keep `declared`? | Yes |
| SQ6 | Stage- and lot-scoped statistics: with the batch schema (Phase 7) and wine WN2, not 0.5? | Yes |

## 11. Not in this proposal

Implementation; batch measurement series and detection limits; the
experimental bitterness row (it waits for D-046's acceptance criteria);
style data (D-020); persistent optimizer locks; any new formula.
