# Multi-beverage fermentation design

- Status: **Proposed research and design**, merged as a proposal 2026-12-13. The owner decided scope (D-041), the statistic table (D-042), arithmetic (D-045), evidence (D-046), and research packs (D-047) ([Roadmap](../ROADMAP.md#accepted-decisions)). No release commitment is changed and nothing is implemented.
- Date: 2026-12-13
- Related: [Beverage scope](BEVERAGE_SCOPE.md), [Botanical bitterness](BOTANICAL_BITTERNESS_DESIGN.md), [Formula coverage](../architecture/FORMULA_COVERAGE.md), [Recipe Core](../architecture/RECIPE_CORE.md), [Ingredient catalog](../architecture/INGREDIENT_CATALOG.md), [AI tools](../architecture/AI_TOOLS.md), [Invariants](../architecture/INVARIANTS.md), [Roadmap](../ROADMAP.md).

## 1. Purpose and scope

Carboy should represent fermented beverages on their own terms, rather than applying beer gravity, bitterness, color or fermentation assumptions to every product. This proposal extends the existing first-class beer, wine, mead, cider and sake scope with a future kombucha profile and extension candidates. It identifies shared capabilities that can be researched independently and added only when scheduled. No current launch gate is changed. Existing accepted D-006/FQ1 formula sourcing and independent fixtures remain mandatory.

The existing scope already recognizes sake's multiple parallel fermentation, wine/cider acid and sulfite management, mead nutrition, blending and staged additions. These are not new commitments. Current formula coverage includes some parity-only calculations; a registered parity formula is not an enabled production calculation. Section 2a records how the current schema and code (schema 0.4, checked 2026-12-13) already represent these ideas, and where they don't.

## 2. Shared transformation vocabulary

A beverage profile selects permitted inputs, stages, measurements, models and validation rules. Reuse small, deterministic, versioned calculation kernels; do not build an independent recipe engine per beverage. Candidate transformations:

| Transformation | Inputs and observations | Applications |
|---|---|---|
| Extraction | source, part, preparation, dose, solvent matrix, time, temperature, surface area | hops, herbs, tea, fruit, oak, coffee, ginger |
| Saccharification | starch source, water, enzyme identity/activity, time, temperature, pH | malt mash, koji/rice, other grain fermentation |
| Alcoholic fermentation | sugar species, culture, conditions, ethanol and CO2 observations | beer, wine, sake, kombucha, mead, cider |
| Acid formation/conversion | substrate, organism, oxygen, acid species, conditions | acetic acid formation, lactic fermentation, malolactic conversion |
| Mixing and separation | input and output flows, mass, volume, loss, composition, temperature | blending, pressing, racking, dilution, fining |
| Maturation | contact material, time, temperature, oxygen, observation | oak, aging, conditioning, clarification |
| Packaging | residual fermentables, CO2, volume, pressure, stability observations | still, sparkling, bottle-conditioned products |

Represent simultaneous processes as relationships to a shared vessel and interval, not duplicate liquid flows. Sake couples saccharification and alcoholic fermentation; kombucha couples yeast and bacterial metabolism; wine may undergo overlapping or sequential malolactic fermentation. A process graph must not imply known reaction rates when none exist. Record actual sequence, concurrency, transfer and losses first; predictive kinetics are later research. Continuous brewing can be modeled as dated withdrawal/replenishment events with a retained culture/batch lineage rather than an infinitely cyclic recipe graph. Assess current stage and vessel contracts before proposing schema changes; no new stage identifiers are frozen here.

## 2a. Fit with the current schema (checked 2026-12-13)

What exists on `main` today, so that the gaps below are concrete rather than assumed:

| Topic | Current state | Consequence for this proposal |
|---|---|---|
| Beverage types | `beverage.type` is a closed set of five: `beer`, `wine`, `mead`, `cider`, `sake` ([RECIPE_SCHEMA §7.1](../architecture/RECIPE_SCHEMA.md#71-beverage)). Lumina's `gruit` and `soda` are open question Q7 / D-019; there is deliberately no `other` | Kombucha, gruit as a type, and every extension candidate in §5 need a new type value and an owner scope decision first. Gruit *recipes* can already be written as `beer` with herb additions |
| Vessels and concurrency | A stage is a vessel; temperature and time changes are steps within it (Q5b, [§7.3](../architecture/RECIPE_SCHEMA.md#73-process)) | Concurrent transformations in one vessel (sake's parallel fermentation, kombucha's yeast and bacteria, overlapping malolactic conversion) are facts about one stage, not extra stages or flows. No new graph structure is needed to record them |
| Branches and blends | `flows[]` already has `transfer`, `addition`, `loss`, `dilution`, `blend`; branches and merges validate, and their calculations report "unsupported" | Recording a sake moto as its own stage feeding the main mash is representable now; drawing it needs branch rendering (Phase 5). Blend calculations stay later (BEVERAGE_SCOPE staging) |
| Sake stages | The stage-kind table has the nine beer-derived kinds only; sake kinds (moto, the three additions with the rest day) are added "with the beverage formulas" ([FORMULA_COVERAGE, Sake](../architecture/FORMULA_COVERAGE.md#sake)) | Desktop 1.0 promises sake recipe and schedule recording, so sake stage kinds are needed before 1.0 even though no sake calculation is |
| Statistic names | Layers are validated; statistic *names* in `content.statistics` are not a closed table | TA with its acid basis, free versus total SO₂, SMV and similar measurements have no defined identity, dimension or basis yet. A closed statistic table (like the Q9 property table) is the anticipation this proposal most needs |
| Measurement metadata | A measured value is a quantity with provenance; there is no method, basis, sample or detection-limit member | Method and reporting basis matter before 1.0 for measured free SO₂ (CQ4). Not detected, below quantitation and measured zero need a representation in the Phase 7 batch schema |
| Bitterness unit | `IBU` is an approved unit token (RQ1) for conventional IBU | An experimental sensory scale must never be stored with the `IBU` token |
| Botanical ingredients | Ingredient kinds include `adjunct` and `other`; property rows are closed (Q9) | Herbs can be recorded now as additions with amounts and timing. Plant part, form and lot need property rows or catalog fields, added only when a formula or import needs them |
| Continuous fermentation | Recipes are revision snapshots; batches are Phase 7 | Withdrawal, replenishment and culture lineage belong to batch records, not to a cyclic recipe graph |

## 3. Extensible measurement framework

Separate targets, declared values, imported readings, measured results, manually entered observations, calculated estimates and AI-proposed values using existing provenance/statistic layers. A measurement's semantic definition is more than a unit. Preserve sample, batch/revision, vessel/stage, timestamp, method/version, instrument and calibration metadata, sample preparation, reporting basis, uncertainty/range and detection/quantitation limit when relevant. Use existing canonical decimal, units and versioning rules. Do not overload an existing metric or silently convert between incompatible methods. A missing observation, not detected, below quantitation, unsupported and measured zero are distinct. Never rewrite a historical measurement when a new model is installed.

| Domain | Candidate measurements and distinctions |
|---|---|
| Acidity | pH, titratable acidity with endpoint and acid equivalent, buffering capacity, volatile acidity with reporting basis, individual organic acids |
| Sugar/extract | SG with temperature convention, refractive Brix, residual sugar by method, sugar composition, real/apparent extract; do not treat sucrose-equivalent readings as composition |
| Alcohol | ABV, ABW, method, temperature; gravity estimate only in its validated domain, not sake or kombucha by default |
| Nitrogen | YAN, nitrogen source and measured versus added amount; sake amino acid degree is a separate method |
| Phenolics | tannin, total phenolics, pigment or color indices with assay; not interchangeable with perceived astringency |
| Bitterness | conventional calculated hop IBU, method-specific laboratory BU, experimental hop-equivalent sensory intensity (see companion) |
| Sulfur | free, total and molecular SO2; released dose is not achieved free SO2 |
| Physical | dissolved oxygen, CO2, turbidity, viscosity, temperature, pressure, color with method; do not apply beer SRM formula to all products |
| Beverage-specific | sake meter value (SMV), sake acidity and amino acid degree, caffeine, individual fermentation metabolites as justified |

Time-series display should distinguish sampled data, targets, interpolation and prediction; no invented readings or misleading extrapolation. Provide accessible tabular/text alternatives to graphs. Record methods as structured definitions with citations and versioning, not arbitrary free-text units consumed by calculations.

## 4. Sensory profile design

Use a common observation contract with optional beverage-specific descriptors. Dimensions: sweetness, sourness, bitterness, astringency, umami, pungency, body, aroma, alcohol warmth and effervescence. Add descriptors for onset, persistence, quality, faults and finish as appropriate. Profile scales must define anchors, direction, protocol, panel context, serving conditions and aggregation. Distinguish individual ratings, group summaries, targets and validated estimates. Do not compare scores across uncalibrated protocols or treat missing ratings as zero. Radar charts are optional views, not compositional models.

Analytical readings may correlate with perception but are not substitutes: pH and TA do not uniquely predict sourness; tannin assay does not uniquely determine astringency; residual sugar does not uniquely predict sweetness; sake meter value does not uniquely determine dryness; amino acid degree does not directly measure umami. eIBU is a provisional, reference-dependent sensory term, not standard IBU. Keep the two separate. Support batch comparisons and style targets without forcing sensory observations into existing analytical style limits.

## 5. Beverage profiles and candidate work

### Wine

Record kits and fresh fruit/must; fruit identity, lot, ripeness, mass, pressing yield and juice composition. Record skin contact, maceration and extraction, press fractions, fermentation, malolactic conversion, racking, stabilization, fining, aging and blending. Track pH, TA (with acid basis), tartaric/malic/lactic and other acids, residual sugars, volatile acidity, YAN, free/total SO2, color, phenolics and dissolved oxygen. Distinguish intended oak character from actual wood species, toast, format, mass/surface area, contact duration, previous use and observed extraction. Tannin and oak prediction require matched matrix and validated data; do not supply universal coefficients. Bench trials can compare acid/tannin/oak/fining treatments with recorded results and scaling limits. Track cold stabilization and stability tests separately from treatment intent.

### Kombucha (future beverage profile; not yet in current five-beverage launch scope)

Record tea type/lot, steep conditions, sugar source, starter liquid volume and measured acidity, culture lineage (liquid inoculum and pellicle separately when used), vessel geometry and exposed surface, temperature and oxygen exposure. Model yeast ethanol/CO2 production and bacterial acid formation as concurrent transformations without assuming a fixed kinetic curve. Track pH, TA, residual sugar, ethanol, individual acids, optional caffeine, observations and sampling methods. Log continuous brew replenishment, withdrawals, fruit additions, closed secondary fermentation and packaging pressure. Conventional OG/FG does not establish ABV; pH alone does not establish food safety. No time, recipe or gravity-based claim of nonalcoholic status. Safety, alcohol and pressure guidance needs separately reviewed methods and jurisdiction-specific sources. No automatic packaging recommendation from an unvalidated model.

### Sake

Retain existing rice/koji/water ratios and sandan shikomi schedule (including rest), starter/moto methods, rice polishing ratio (remaining mass fraction), soaking and steaming hydration, separate koji and plain rice masses and basis. Record enzyme activity (assay and units) when known, saccharification and yeast activity, temperature history, pressing yield and lees, dilution, maturation and pasteurization records. Record SMV, acidity degree, amino acid degree and measured ABV with method. Distinguish analytical quantities from sensory sweetness, body and umami. No OG/FG alcohol formula for multiple parallel fermentation. Enzymatic and kinetic models are research candidates; no inferred rates from rice mass alone.

### Cider and perry

Record cultivar, orchard/lot, harvest, maturity, pressing yield, juice chemistry, tannins and fruit blending. A Long Ashton-type classification can display sweet, sharp, bittersweet and bittersharp categories when method and sourced thresholds are known; retain actual measured fruit composition and uncertainty, not fixed cultivar values. Explore mass-balance blend targets for sugar, TA and phenolics only for compatible measurement bases; pH and sensory attributes are not linear blend averages. Track malolactic conversion, keeving, sorbitol (especially perry), carbonation, stabilization and storage. Keeving remains advanced research.

### Mead

Expand existing nutrient planning with honey floral source, lot, moisture, measured sugar composition, fruit contributions, step feeding, acid and buffering observations, residual sugar, sensory sweetness, varietal aroma, honey/fruit blending and maturation. Preserve the distinction between YAN added and must YAN or requirements. Do not infer nutrient targets from unspecified products or honey variety. Staged additions change cumulative extract and invalidate simple OG/FG assumptions unless a supported method accounts for them.

### Beer, gruit and further extensions

Preserve all existing hop IBU semantics. See botanical bitterness proposal for gruit, herbs and mixed bittering sources. Sour beer can reuse acid fermentation records; beer blends and fruit additions can reuse flow/composition handling. Future profiles may include tepache (fruit and spontaneous fermentation), water kefir (culture grains and mineral context), milk kefir (lactose and milk matrix), ginger beer (pungency and culture), kvass (grain/bread and acid), makgeolli and huangjiu (grain saccharification and mixed starters), pulque (agave and viscosity), root beer (botanical extraction), coffee/tea ferments (caffeine/extraction), and vinegar (ethanol oxidation). These are extension candidates, not supported beverage types or promises.

## 6. Acid chemistry, extraction and calibration

Keep pH distinct from TA and acid mass. TA requires a specified endpoint, titrant and acid-equivalent basis; acidity degree and volatile acidity likewise require their methods. Buffering affects pH response: no generic pH adjustment from acid mass alone. Model chemical mass balance only with compatible units, sample basis and accepted assumptions; transformations, precipitation and binding can invalidate ideal mass balances. Acid, sulfite, stabilization, microbiological safety and carbonation are high-verification domains.

A shared extraction experiment records botanical/wood/tea/fruit identity, lot, preparation, dose, contact time, temperature, matrix, process losses and matched control. Define method, reference series, randomization, replication, sampling and blinded sensory evaluation where appropriate. Record raw measurements, exclusions, uncertainty and independent validation data. Compare intensity, persistence and other dimensions separately. The botanical bitterness companion defines one candidate protocol. Tannin, oak, tea/caffeine, ginger pungency and other extraction curves can use the same experiment record without assuming the same mathematical form.

Model registration requires formula ID/version, cited source or explicitly accepted original research, dataset version/license, feature definitions, valid domain, error/uncertainty, limitations and independent fixtures. D-006/FQ1 still applies; original empirical modeling may require an owner decision on evidence policy. No out-of-domain extrapolation by default. No hidden fitted coefficients, universal dose equivalences or AI-generated measurements. Safety review precedes consumption trials. Use local records and explicit opt-in exports; no dependence on hosted analytics.

## 7. Blending and bench trials

Model candidate blends from identified ingredient lots or batch fractions. Preserve source volumes/masses, method, composition, loss, target and resulting measurement. Linear mass balances are appropriate only for conserved quantities and compatible bases; density, pH, color, sensory attributes and volume contraction need dedicated validated treatment. Trial records include control, small-sample amount, actual treatment, method, observation, outcome, selected treatment and rationale. Scaling is a preview using matched concentration basis and approved assumptions, not automatic dosing. Preserve batch history and review edits via typed commands. Allow constrained target-search only over validated inputs, with infeasibility and uncertainty reported.

## 8. Catalog and culture lineage

Use the existing group/product/source/claim structure. Distinguish botanical species, cultivar, plant part, preparation, food suitability, manufacturer and lot. Culture identity, propagation, storage, source batch and inoculation context are separate from claimed strain/organism composition. A mixed culture or SCOBY is not a known fixed species mixture by default. Preserve unreviewed claims in staged local data packs; no silent promotion to curated data. Redistribution and source licensing gates apply. No inferred equivalence from names. Track source and version snapshots on revisions/batches so catalog updates do not rewrite history.

## 9. Editing, graph, native format and interchange

Use the same validated editor commands and native revision rules. User selects a beverage and appropriate target/measurement panels; graph renders transformations, simultaneous processes, timed additions and separate sensory/chemical views. Non-drag and keyboard workflows remain essential. Calculated, measured and sensory values remain distinct; unsupported metrics are marked unavailable. Preserve unknown imported data as allowed by existing contracts and report losses. Never export eIBU as BeerXML IBU, sake acidity as beer pH, or unsupported beverage as beer without explicit review. Native version negotiation and backward compatibility require fixtures; new tokens and schema members need formal decisions. Do not invent a new extension namespace or loosen closed validation as part of this proposal.

## 10. Integration and staging (recommendations only)

| Existing phase | Candidate work |
|---|---|
| 3 catalog / equipment | Review extensibility for botanical, fruit, honey, rice and culture data; record research requirements only if active milestone permits |
| 4 direct editing / import | Review measurement and process record shape, basic additions, loss reporting, schema migration; no unsupported forecasts |
| 5 graph | Assess concurrency, shared vessel intervals, branch/blend and accessible alternative views |
| 7 batches / learning | Measurement time series, sensory protocols, culture lineage, bench trials and calibration records |
| 8 AI tiers | Shared public tool contract exposes only supported, typed read/preview/proposal capabilities; no remote engine |
| 14 extensions | Validated extraction, acidification and enzymatic kinetics, additional beverage profiles and curated datasets. Target-driven adjustment has its own staging proposal ([TARGET_DRIVEN_RECIPE_DESIGN](TARGET_DRIVEN_RECIPE_DESIGN.md)). Under D-041 an additional beverage isn't tied to this phase: it can come earlier when that becomes practical without disrupting existing commitments |

Prioritize measurement semantics and process representability over predictive models. Next: compare the actual native schema and graph requirements against representative wine, sake and kombucha fixture recipes; record gaps and explicit decisions before implementation. **D-041 (owner, 2026-12-13):** beer, wine, mead, cider and sake stay the five first-class beverages, and the architecture accommodates more. Kombucha is the first expansion candidate, starting with formulation, process recording and measured results; further beverages follow by implementation complexity, available scientific models and domain validation. No release placement is set for kombucha. Keep Phase 3 and Desktop 1.0 commitments intact. Do not add code scaffolding or new packages solely for this proposal.

## 11. Proposed acceptance criteria

- MB1: Existing beer fixtures and accepted statistic behavior remain unchanged; parity-only models are never exposed as approved production formulas.
- MB2: Sake parallel processes and kombucha mixed fermentation can be represented without duplicating matter or applying gravity-based alcohol prediction.
- MB3: Missing, unsupported, measured zero and below-quantitation values round-trip distinctly; method and reporting basis survive native and batch export.
- MB4: pH, TA, VA, sake acidity and individual acids cannot be silently substituted or summed across incompatible bases.
- MB5: Sensory scores, chemical measurements and predictions stay separate; a model update never rewrites a batch observation.
- MB6: Bench trial and blend previews preserve inputs, assumptions, invalid/unknown outputs and an explicit acceptance step.
- MB7: Community and experimental datasets retain source/license/trust; unreviewed data never becomes curated implicitly.
- MB8: All approved calculations have cross-platform deterministic fixtures and independent reference checks; unavailable on missing, ambiguous or out-of-domain inputs.
- MB9: Native revisions, legacy readers and export loss reports handle new beverage types and statistics explicitly; no silent beer fallback.
- MB10: Accessible graph/list alternatives preserve commands and provenance; no color-only metric meaning.
- MB11: Offline operation requires neither account nor AI; the Bridge consumes public contracts without duplicating calculations.
- MB12: Safety-critical estimates cannot be substituted for measured stability, alcohol, pressure or regulatory compliance.

## 12. Research leads and unresolved decisions

These are starting points, not completed primary-source reviews or approval to enable formulas. Checked 2026-12-13: each link below resolves. None of them is yet a citation that meets FQ1 for any formula. Review applicable methods and redistribution rights, then record accepted citations in the project bibliography.

- Wine methods: [OIV Compendium of International Methods of Wine and Must Analysis](https://www.oiv.int/standards/compendium-of-international-methods-of-wine-and-must-analysis); [Australian Wine Research Institute](https://www.awri.com.au/) technical and analytical resources. Investigate tannin assay, acid species, malolactic monitoring, oak and bench trial methods.
- Sake: [National Research Institute of Brewing, Japan](https://www.nrib.go.jp/English/), [Japan Sake and Shochu Makers Association](https://japansake.or.jp/sakagura/en/). Verify SMV, acidity, amino acid degree, rice processing and parallel fermentation methods with published literature and primary sources.
- Kombucha: peer-reviewed work on mixed-culture metabolism, oxygen-dependent ethanol oxidation, validated analytical methods and variation by culture and vessel; [TTB kombucha guidance](https://www.ttb.gov/regulated-commodities/beverage-alcohol/kombucha) for commercial US regulatory context (verify current applicability before use).
- Cider/perry: Long Ashton classification and published cider chemistry/blending sources; verify assay basis and cultivar variability.
- Sensory: [ASBC methods](https://www.asbcnet.org/), published sensory science and reference methods (see botanical companion); choose protocol, anchors, repeatability and validation before adopting scales.

Open decisions: measurement extensibility and versioning; shared process representation; supported first profiles and release staging; sensory scale and experimental evidence policy; model applicability and uncertainty representation; local pack review/export policy; safety and jurisdictional review process. Assign decision IDs only via established project workflow.
