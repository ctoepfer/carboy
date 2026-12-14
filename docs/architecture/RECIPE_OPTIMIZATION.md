# Recipe optimization — architecture proposal

- Status: **Proposed, 2026-12-13**, merged as a proposal. The owner decided D-043 (target layer), D-044 (solver placement and proposal form) and D-045 (arithmetic) ([Roadmap](../ROADMAP.md#accepted-decisions)); §1a records what changed. Not a schema change, implementation or release commitment.
- Related: [Recipe Core](RECIPE_CORE.md), [Recipe Schema](RECIPE_SCHEMA.md), [Editor Commands](EDITOR_COMMANDS.md), [Formula Coverage](FORMULA_COVERAGE.md), [Invariants](INVARIANTS.md), [AI Tools](AI_TOOLS.md), [Beverage Scope](../product/BEVERAGE_SCOPE.md), [Target-driven design](../product/TARGET_DRIVEN_RECIPE_DESIGN.md).
- Companion research: [Multi-beverage fermentation design](../product/MULTI_BEVERAGE_FERMENTATION_DESIGN.md) and [Botanical bitterness](../product/BOTANICAL_BITTERNESS_DESIGN.md).

## 1. Purpose and boundary

Support three ways to design the same recipe: edit ingredients/process and calculate forward; change a desired result and propose input changes; fit a recipe to a versioned style or user profile. The latter two are the same constrained inverse problem. A single-target adjustment is the smallest useful slice, not a separate engine.

Where the solver lives is open (§1a). Either way it is public, Core stays independent of UI, storage, service and AI, and no new package appears until the work is scheduled. The optimizer is a pure, bounded operation over an immutable recipe snapshot and explicit request. It never writes storage, recipe content, calculated values, measured batch history, catalog facts or equipment profiles. It returns typed absolute edit commands, validated candidate results, a semantic diff and explanation. The editor applies an accepted candidate as one transaction. This preserves E1 (no overriding calculated values), C9 (no invented values) and D-006/FQ1.

Do not overload the existing AI proposal author kind or assume the reserved E4 user proposal mechanism is available: local optimizer preview is transient editor state, not an AI inbox item. AI-submitted changes use the established proposal contract and review workflow separately.

## 1a. Relation to existing contracts (checked and decided 2026-12-13)

| Existing contract | What it already says | Consequence |
|---|---|---|
| E1 ([EDITOR_COMMANDS](EDITOR_COMMANDS.md#decisions)) | Nobody writes the calculated layer; a user who disagrees states a `declared` value | Editing a shown statistic opens an adjustment, never an overwrite. Unchanged by this proposal |
| UD11, UD12 ([UI_DESIGN §3.7](../product/UI_DESIGN.md#37-edit-where-its-shown); approved directions, owner, 2026-12-13) | *Adjust to a target* is enabled per statistic only with an enabled forward model and an accepted adjustment policy; releasing a slider finalizes a reviewable preview, and *Apply* makes one atomic, undoable change | This proposal is the architecture behind UD12; it adds no earlier enablement |
| `scale_recipe` ([RECIPE_CORE §7a](RECIPE_CORE.md#7a-scaling-policy-v1-2026-10-14)) | The only existing inverse-style operation is a pure Recipe Core function (`scaleRecipe`) expanded by an Editor Commands macro | Precedent for where a single-target solver can live (option A below) |
| Macros on rebase ([§5.8](EDITOR_COMMANDS.md#58-macros), [§9](EDITOR_COMMANDS.md#9-stale-proposals-and-rebasing-c5)) | A macro is recomputed on every application, so a rebased proposal re-expands against the new base | A recorded *adjust* macro would silently re-solve on rebase. **Decided (D-044, 2026-12-13):** a proposal carries expanded absolute commands, with the original request kept as its rationale. A stale proposal is recalculated and reviewed again, never re-expanded |
| Statistics layers ([RECIPE_SCHEMA §8](RECIPE_SCHEMA.md#8-statistics-layers)) | `declared` holds "the source's stated value, or one the user typed as a target" | Targets are currently stored as declared values. **Decided (D-043, 2026-12-13):** a distinct target layer, added by a schema migration that doesn't reinterpret existing declared values ([RECIPE_SCHEMA §8](RECIPE_SCHEMA.md#8-statistics-layers)). Until it lands, the first slice keeps its goal in a transient request (§2) |
| Enabled formulas ([FORMULA_COVERAGE](FORMULA_COVERAGE.md#implemented-in-recipe-core-2026-10-13)) | Enabled: OG (mass method), MCU colour, SG ⇄ °P, FG estimate from stated attenuation, SO₂ released, YAN added. IBU, SRM and ABV are parity references only | The first single-target slice can only target OG, by changing permitted fermentable amounts. An IBU slider waits for an accepted IBU source |

**Where the solver lives (decided: option A, D-044, owner, 2026-12-13).** Option A: solver functions in Recipe Core beside `scaleRecipe`, pure and dependency-free, with the editor applying their absolute commands. Option B: a separate public module consuming Recipe Core and Editor Commands. Recommendation: A for the single-target slice, because it needs no search library and keeps one engine (invariant 6). Revisit B only if multi-target search needs code or dependencies that would burden Recipe Core's portability. Neither creates a package before the work is scheduled. The decision adds: the request and result contract (§3) is beverage-independent, so advanced optimization can move to a dedicated public module later; OG through explicitly permitted fermentable amounts is the first inverse candidate; any other target needs an enabled forward model and an accepted adjustment policy; an accepted adjustment applies atomically and is undoable; calculated values are never overwritten. Transparent arithmetic used by a solver (ratios, percentages, conversions) follows D-045 ([FORMULA_COVERAGE](FORMULA_COVERAGE.md#decisions)).

**Capability registry.** Prefer a read-only view derived from the tables that already exist (the formula registry, the stage-kind table, and a future statistic table) over a separately maintained registry that could drift from them.

## 2. Distinguish intent from fact

| Layer | Meaning | Mutability |
|---|---|---|
| Derived statistic | Result of an enabled forward formula | Recalculate only |
| Declared/imported value | Claim or estimate supplied by source/user | Existing stated-statistic commands; never a solver success signal |
| Measurement | Method-specific observation of a batch | Recorded history; never rewritten to satisfy an objective |
| Design intent | Desired point, interval, direction, tolerance and priority | Proposed adjustment request, optionally persisted later |
| Style/profile range | Versioned external guidance or personal profile | Explicit selection, not automatically a recipe target |

Current declared values may be presented as targets in legacy imports; do not infer that every declared value is a goal. The existing `targets` member includes actual calculation inputs (batch volume, efficiency), not a generic objective map. First slice keeps goals/locks in a transient request. Persistent intent needs a separate schema decision, commands, migration, native/legacy export loss handling and fixtures; no silent reinterpretation of old files. Choosing a display layer never changes the recipe or invokes the optimizer.

## 3. Proposed request and response contract (not frozen)

Request inputs: schema version, immutable content snapshot plus canonical base revision/draft fingerprint; exact enabled formula/settings versions and catalog snapshots; goal list (statistic ID, unit, point or interval, tolerance, priority, scope/stage, method/basis where needed); explicit editable variables by stable addition/stage/property IDs; quantity bounds, measurement resolution/step, ratio-group constraints, result locks, equipment limits, permitted discrete choices; objective strategy, normalized preferences, pinned style source/version if used; solver policy version and deterministic evaluation budget.

Response: status, same base fingerprint and versions, diagnostics and coverage, feasible ranked candidates with canonical command lists, before/after derived results, achieved vs desired values, residuals, locks checked, assumptions, evaluation count, and diff. Optional best-effort candidate must be clearly marked and never quietly pass as successful. Unknown, not applicable and unsupported remain distinct. No invented defaults, implicit unit conversion across scales or unverified formula input.

Suggested statuses: satisfied/no-change, feasible, partial (soft goals not all met), infeasible (only when proven within declared domain), no-solution-found (search exhausted), missing-input, unsupported, invalid-request, stale-base, cancelled. Hard constraints never relaxed in partial results. For each diagnostic, include path/ID and stable code, not user text interpolated into instructions. Solver may not declare global optimality unless demonstrated.

## 4. Variables, permissions and constraints

The allowed set is an explicit allowlist; everything else remains fixed. Identity, quantity, ratio, timing, process parameters and results are independent locks. A locked identity permits quantity change only if separately allowed. Proportional groups preserve ratios in a defined unit/basis; specify whether total mass or constituent mass is fixed. A zero-amount variable cannot be increased implicitly into a new addition; adding/removing/substituting is a later opt-in discrete operation. Catalog requirements and approved alternatives must still hold.

Initial defaults proposed: retain batch volume, equipment/calibration, culture identity, specialty and signature ingredients, aroma/dry-hop quantities, addition timings and process profile; allow user-selected existing fermentable/bittering amounts only. A proportional grain adjustment is explicit. Never change alpha acid, attenuation, efficiency or yield facts just to satisfy a goal. Inventory/cost constraints require known supplied values; unknown availability is not unlimited inventory.

Hard constraints: command validity, nonnegative quantities, actual equipment bounds when required/known, locks, accepted ingredient requirements, permitted usage bounds and verified safety-related limits. Missing mandatory bound or measurement prevents a candidate. Result locks use typed tolerances on enabled forward results; a missing locked result cannot be claimed preserved. Soft constraints: style bands, preferred targets, cost, number of changes, proportional preservation, process deviation. User can explicitly choose which soft goals are hard. Do not relax a hard constraint automatically.

## 5. Objective and candidate generation

Use lexicographic priorities by default: (1) hard feasibility, (2) satisfy required goals, (3) minimize normalized deviation from soft target intervals, (4) preserve recipe character with minimal permitted edits and magnitude, (5) optional preferences such as cost. A weighted objective inside a priority tier may be considered; normalize by explicitly versioned meaningful tolerances or range widths, not mixed physical units. Point error is distance from target; range error is zero inside interval. A recipe within all targeted bands has a zero-change solution for minimum-adjustment mode; do not optimize to a midpoint unless requested. Handle zero-width ranges and zero baseline quantities without division by zero. Deterministic tie-break on stable IDs and canonical normalized command sequence.

Single target: where a sourced forward relationship is monotonic in one permitted amount, bracket and solve within bounds (or use an algebraic inverse), then verify forward. Multiple targets: bounded deterministic coordinate/interval search or other reviewed constrained optimizer, with explicit evaluation limits and convergence policy. No algorithm or numerical library is selected here. Candidate evaluation uses the same public forward calculator, not a second approximation that can disagree. Any fast surrogate may suggest candidates only, never validate them. Round to actual brewable quantity increments, recalculate, and recheck all constraints after rounding; show achieved result rather than promised target. Detect invalid evaluations and exclude them. Cache by canonical input and versions; fixed iteration/evaluation budget and ordering avoid machine-speed-dependent results. A UI cancellation/deadline may terminate preview without committing a candidate.

Discrete substitution, new ingredients, process redesign and inventory optimization are later opt-in search domains, not v1. Return a small number of non-dominated alternatives when genuinely distinct (preserve proportions, fewest edits, lowest known cost). No fake variety.

## 6. Beverage capability registry

Register supported goal IDs and applicable forward model/version, input requirements, stage/measurement basis, allowable variable kinds, bounds, tolerances and strategy. Match the actual process graph and beverage profile rather than assuming beverage name alone is sufficient. Registry is public, offline and versioned; availability is derived from D-006 enabled formulas, schema capabilities and validated fixtures. Unknown inputs fail closed. Same objective engine, different forward capabilities.

| Transformation | Candidate goal and variable types | Model limits |
|---|---|---|
| Extraction | Grain/tea/herb/oak concentration, extract, hop IBU or botanical eIBU; quantity, contact time, temperature | Only accepted models in applicable ranges; sensory eIBU is not additive with IBU |
| Sequential alcoholic fermentation | Initial fermentable extract, predicted FG/ABV; sugar composition, permitted ingredient amounts, dilution | No beer attenuation default for wine/mead/cider; staged feeds and mixed cultures require compatible models |
| Parallel saccharification and alcoholic fermentation | Rice/koji/water ratios; future conversion and yield goals | No OG/FG-derived ABV or independent duplicate starch/sugar inputs |
| Lactic/malolactic fermentation | Measured acid composition, planned substrate/ratio, conditional endpoint | pH not linearly additive, MLF completion requires appropriate measurement |
| Aerobic acetic transformation with concurrent yeast | Initial sugar, tea, starter, vessel/exposure parameters; later validated kinetics | Final acid, ethanol, pH and safety cannot be inferred from time, SG or sugar alone |
| Spontaneous/mixed or continuous culture | Initial ratios, replenishment, measured endpoint | Culture variability and carryover; no guaranteed yield or safe endpoint |
| Blending/dilution | Component quantities, compatible conserved analyte concentration, ratio | Use appropriate mass/volume basis, validated density/volume assumptions; pH and sensory response not linear |
| Maturation/packaging | Bench-trial treatments, carbonation, measured endpoint | Stabilization, pressure and preservation require explicit verified domain rules |

The companion product proposal lists specific beverage goals and starter examples. A graph may contain several transformations concurrently or sequentially; a solver must not claim support for branch/blend/concurrency if the forward calculator reports unsupported. No prediction solely because a user can enter a desired value. Recording a target and measuring later is a valid workflow.

## 7. Transactions, provenance and UI previews

A preview is against a snapshot of the current local draft; on slider changes compute a new request, discard older results by request identity, and do not accumulate mutations from intermediate slider positions. Keep computed values separate from ghost preview. On release or keyboard commit show a reviewable candidate. Apply only if draft fingerprint, formula/settings versions, permissions and relevant catalog snapshots are still compatible; otherwise regenerate and review. All commands applied atomically through Editor Commands, recalculated and checked against hard constraints again. One undo restores previous content; redo uses accepted absolute commands rather than a fresh optimization. Explicit save creates revision under existing session rules; preview never saves or syncs drafts.

Preserve original measurements, claims and catalog provenance. Input changes from a local accepted optimization follow current editor-channel provenance; optimizer-generated rationale/versions may be retained in a separate audit record after a reviewed schema decision. AI-originated commands remain AI proposals, including optimizer-derived ones initiated through AI. Do not label model estimates measured. No solver edits to archived batches.

## 8. Verification and staged delivery

Proposed test cases (independent numeric fixtures and deterministic command/diff checks):
1. Increase OG with one adjustable amount; fixed batch size, efficiency, locked specialty grains.
2. Preserve grain ratio with different extract yields; post-round forward result within tolerance or explicit miss.
3. Two interacting objectives; recalculate hop utilization when supported, and preserve locked IBU only within tolerance.
4. Already in style yields no changes; midpoint mode explicitly different.
5. Contradictory locks yield infeasible/no-solution-found; no silent unlock.
6. Missing alpha acid, formula, style version, bounds or result lock produces correct diagnostics; no zero fallback.
7. Stale preview after user edit or formula version change cannot apply; undo/redo atomic.
8. Same input and budget produce the same output on every platform and in the Bridge, which run the one public engine (invariant 6); cancellation does not mutate.
9. Wine blending with compatible concentration units; reject linear pH or incompatible TA basis.
10. Sake ratio target permitted when sourced; OG/FG ABV unsupported.
11. Kombucha initial formulation allowed when validated; final pH, alcohol/safety not predicted without approved models.
12. Botanical eIBU unknown without calibration; never sum with conventional IBU.
13. Measured history untouched; source-stated statistic never counted as calculated success.
14. No AI/Bridge dependency; malicious proposal metadata cannot bypass permission, validation or review.

Sequence proposed: contract review alongside editor design when scheduled; one-target existing-ingredient slice after applicable forward formula acceptance; multi-target and style fitting after D-020 style catalog plus relevant formulas; graph preview after editor/graph contracts; experimental models and more beverages only as validated. Existing Phase 3 focus and release commitments are unchanged. No tests executed for this documentation-only proposal.

Open questions for owner review: intent persistence and lock scope (session/recipe/profile), default adjustable sets by beverage, exact target tolerances and brewable increments, style dataset/version and redistribution, optimization policy and budget, result lock semantics, solver rationale storage, and whether initial release includes any inverse feature. Assign formal decision IDs only through established planning workflow.
