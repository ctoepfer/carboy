# Botanical Bitterness Modeling

- Status: **Proposed research and product design**, merged as a proposal 2026-12-13. The owner decided its evidence policy and naming (D-046) and pack distribution (D-047) ([Roadmap](../ROADMAP.md#accepted-decisions)). Nothing else here is accepted, scheduled, or implemented.
- Date: 2026-12-13
- Related: [Multi-beverage fermentation design](MULTI_BEVERAGE_FERMENTATION_DESIGN.md), [Beverage scope](BEVERAGE_SCOPE.md), [Formula coverage](../architecture/FORMULA_COVERAGE.md), [Ingredient catalog](../architecture/INGREDIENT_CATALOG.md).

## 1. Purpose

Extend Carboy's recipe design and batch-learning capabilities to support bitterness produced by non-hop ingredients, including traditional gruit herbs, roots, flowers, bark and other food-suitable botanicals. The goal is to make botanical bitterness describable, measurable, and eventually predictable without presenting experimental estimates as conventional International Bitterness Units (IBU).

This capability is useful for gruit, historical and experimental beer, mixed hop-and-herb beer, and eventually botanical mead, cider, wine, and other beverages. It may also provide a foundation for an independently useful, openly documented botanical bitterness dataset.

## 2. Scientific basis and terminology

Conventional hop IBU prediction models estimate bitterness from hop alpha-acid content, utilization, and brewing conditions. The ASBC Beer-23 spectrophotometric procedure measures absorbance of a solvent extract at 275 nm; its conventional result is calculated as 50 times absorbance under the specified method. Other extractable UV-absorbing compounds can contribute to the result, and some botanical bitter compounds may not be captured. Even in hopped beer, instrumental bitterness and sensory intensity can have a nonlinear relationship [1–3].

A sensory comparison against a reference is a defensible research approach. The WHO's botanical quality-control method compares bitterness detection thresholds to quinine hydrochloride [4]. That method is precedent for reference-based sensory measurement, not validation of the proposed Carboy scale, which instead matches perceived intensity against hop-derived references.

| Metric | Meaning | Unit / display |
|---|---|---|
| Calculated hop bitterness | Prediction from an accepted hop formula | IBU (calculated; or parity-only when applicable) |
| Laboratory bitterness | Instrumental result, with method and sample stage | IBU / BU (measured; method-specific) |
| Botanical bitterness estimate | Predicted intensity for botanical additions within a calibrated context | eIBU (experimental) |
| Overall sensory bitterness | Observed intensity matched to a hop reference series | eIBU (sensory observation) |
| Bitterness character | Onset, persistence, quality, and distinct astringency | Defined sensory scales and descriptors |

**eIBU** (equivalent IBU) is a provisional Carboy research term, not an ASBC/EBC unit, a chemical concentration, or an established industry standard. It is meaningful only with its reference protocol and beverage matrix. **Decided (D-046, owner, 2026-12-13):** eIBU stays as provisional shorthand for the user-facing name **Hop-equivalent sensory bitterness (experimental)**. It gets its own statistic identifier and scale, and the existing `IBU` unit token (RQ1), reserved for conventional bitterness, is never used for it. The identifier and the scale definition are still to be written and approved under the D-046 evidence pathway ([FORMULA_COVERAGE](../architecture/FORMULA_COVERAGE.md#decisions)) before adoption.

An unhopped beer can be bitter. A measured instrumental reading is not necessarily zero in an unhopped beer. A hop-derived estimate, when applicable and supported, can be zero when no hop-derived bittering sources are present; unknown botanical contributions must not become zero. A recipe's overall bitterness must never silently fall back to its hop-only estimate.

## 3. Product scope

### Initial candidate catalog

| Common name | Scientific name (candidate identity) | Material / research focus |
|---|---|---|
| Mugwort | *Artemisia vulgaris* | Identified aerial parts; herbal bitterness; safety review required |
| Heather | *Calluna vulgaris* | Identified flowering tips; distinguish from other heather species |
| Yarrow | *Achillea millefolium* | Identified aerial parts; bitterness versus astringency; safety review required |
| Horehound | *Marrubium vulgare* | Identified aerial parts; persistent bitterness |
| Sweet gale / bog myrtle | *Myrica gale* | Verified species and plant part; safety review required |
| Dandelion | *Taraxacum officinale* | Root; processing-dependent effects |
| Gentian | *Gentiana lutea* | Root; strong bittering potential; safety review required |
| Common juniper | *Juniperus communis* | Verified food-suitable berries; aroma and bitterness separation |

This is a research shortlist, not an approved ingredient list, a safety assessment, or a claim of measured bitterness. No default alpha-acid percentages, extraction rates, usage limits, eIBU values, or relative rankings are supplied. Botanical identity, plant part, preparation, and safety must be reviewed separately for each material.

### Non-goals

- Replacing or altering standard hop IBU calculations, including existing Lumina parity references.
- Treating botanicals as hops with invented alpha-acid percentages or using Tinseth/Rager on herbs.
- Universal conversion between IBU and eIBU; automatic addition of hop IBU and botanical eIBU.
- Predicting safety, regulatory compliance, or maximum consumption from perceived bitterness.
- Requiring AI, an internet connection, a spectrophotometer, or a cloud service.
- Making the botanical model a desktop 1.0 release blocker.

## 4. Proposed data model

This is a conceptual extension to the existing catalog, recipe statistics, batch records, and formula registry; names below are illustrative, not final schema keys. Reuse existing identities, quantity representations, evidence/provenance and ingredient addition timing wherever possible. Do not add unrestricted keys to the closed recipe property table.

| Record | Candidate fields |
|---|---|
| Botanical catalog group/product | Stable identity, common and scientific names, plant part, cultivar where relevant, form (fresh, dried, extract), supplier/lot, processing, source claims, safety evidence |
| Addition | Ingredient reference, mass or other supported quantity, stage, contact time, temperature, extraction method, volume basis; optional lot and dry-matter information |
| Reference protocol | ID/version, reference hop extract identity and assay, concentrations, base beverage, preparation, serving and scoring method |
| Experiment / batch | Recipe revision, equipment/process, ingredient lot, dose, volume basis, wort/finished-beverage conditions, control, fermentation, packaging and sample identity |
| Sensory observation | Sample ID, protocol reference, replicate/panel count, matched eIBU or bracket, uncertainty, onset, persistence, astringency, descriptor notes |
| Instrumental observation | Sample ID, lab/method/version, measured BU/IBU, date, uncertainty and limitations |
| Model / calibration | Versioned formula or curve, training observations, applicability envelope, uncertainty, validation status, source and license, model snapshot/hash |

Fresh and dried botanicals are not interchangeable without appropriate data. Extracts require specific concentration/identity evidence; their mass cannot be substituted for dried herb mass by default. Volume at extraction and at measurement may differ; always identify the denominator (e.g., finished volume) and capture losses/dilution. Preserve lot, method and data-pack versions to keep old results reproducible even when catalog knowledge changes.

### Provenance and availability

- Preserve declared, imported, inferred, calculated, measured, manually entered and AI-proposed origins according to existing Recipe Core rules. Use the existing origin taxonomy; the calculation's experimental status is separate metadata.
- Keep observations and predictions separate. A manual estimate must not be marked as a measured observation; a sensory match is not an instrumental IBU assay.
- Record formula/model version, input values, reference protocol, assumptions, evidence, applicable conditions and uncertainty where available.
- No calibration or missing required inputs: unavailable/unknown, with a useful reason. Never silently substitute a zero, a generic herb coefficient or a hop model.
- Community observations remain staged/unreviewed until curated. Only distributable data with appropriate rights can enter the official catalog. Local and community data packs retain identity and trust status; no automatic publishing or uploading.
- Use normalized decimal strings and deterministic calculations under existing Recipe Core policies. Treat eIBU as a distinct empirical scale, never a unit conversion from IBU.

## 5. Research and estimation strategy

### 5.1 Reference calibration

Prepare a series of references using the same finished, neutral, unhopped base beer and a food-suitable isomerized hop extract with known assay/concentration. Illustrative nominal hop-derived reference points are 0, 10, 20, 30, 40, 50 and 60 IBU-equivalent concentration levels, subject to reference product instructions and a suitable sensory range. Record nominal versus laboratory-verified concentrations; do not claim measured IBUs without measurements. Use measured references when available. Base beer may have background bitterness even at the zero-added-hop reference.

Match unknown samples to reference intensity with blind, randomized, repeated tasting. Maintain temperature, carbonation, glassware, base beverage and serving conditions. Record independent panel responses, matched bracket, median or other predefined summary, variability, and a separate assessment of astringency, onset, persistence, and aroma. Use a documented panel protocol, adequate rest/water and small samples; review food safety, allergies and ingredient suitability before any tasting. Avoid pooling across incompatible base beverages or protocols.

### 5.2 Botanical extraction trials

Start with a small number of reviewed food-suitable botanicals, selecting candidates from the catalog shortlist only after safety screening. Use matched mini-batches with an unhopped control, consistent base wort and processing. Vary one factor at a time or use a planned factorial design:

- Dose: at least several approved levels, including zero; choose concentrations from verified food-use evidence, not from a target eIBU.
- Contact time: candidate boil durations 5, 15, 30 and 60 minutes; treat other stages (steep, fermentation, cold infusion) as separate protocols.
- Replication: independent replicate brews and repeated blind evaluations; keep ingredient lots identifiable.
- Record extraction temperature, pH, gravity, alcohol, residual extract, volume, fermentation/aging, and carbonation as appropriate.
- Compare observations to an appropriate matched reference; retain the control result rather than assuming no background bitterness.
- Optionally send selected samples to a qualified brewing lab for ASBC/EBC results. Chemical testing is complementary, not ground truth for sensory intensity. Do not include hazardous solvent handling as a home tasting requirement.

### 5.3 Candidate model (research only)

For a tightly controlled context, first explore a local linear relationship:

```
dose_g_per_L = mass_g / reference_volume_L
response(dose) = baseline + K * dose_g_per_L
K = (matched_eIBU - matched_control_eIBU) / dose_g_per_L
```

Here `K` is a fitted, context-specific slope in eIBU per (g/L), not an alpha-acid percentage. Subtracting the matched control is a candidate local response model, not proof that sensory contributions are additive. Establish the volume basis and conditions before fitting. Prefer fitting several concentrations and checking residuals over relying on a single observation.

**Synthetic example:** If a control matches 5 eIBU, and a 0.5 g/L test sample matches 15 eIBU, a single-point exploratory slope is 20 eIBU per (g/L). A 1.0 g/L sample would have a model prediction of 25 eIBU including baseline only if local linearity holds and this dose lies inside the independently supported domain. These numbers are invented for illustrating arithmetic; they are not dosage guidance for any herb.

As data grows, evaluate piecewise interpolation or constrained extraction/dose-response models. Time, temperature, pH, gravity, residual sweetness, alcohol, ingredient form, and mixture interactions may affect results. Do not choose a particular extraction curve (including exponential saturation) or assume monotonicity without evidence. Quantify predictive error on held-out lots/batches and define tolerances and minimum evidence before enabling a model. If a sample lies outside the calibrated domain, return unavailable/out-of-domain rather than extrapolating by default.

Mixed botanicals and hop-plus-botanical recipes need separate validation. The system can display separate known estimates and overall sensory observations, but cannot calculate their combined sensory intensity until a suitable mixture model has been validated. Do not sum arbitrary eIBU values across additions with incompatible contexts or assume a sensory equivalent equals a chemical IBU.

## 6. User experience

### Recipe editor and process graph

- Botanical ingredients appear in the ingredient catalog and can be associated with existing process additions (boil, steep, fermentation, or other supported stages).
- Addition inspector shows botanical identity, form, quantity, timing, source, available experimental calibration, and safety notices. If a selected model lacks valid inputs, explain what is missing.
- Preserve the conventional IBU result; add an optional botanical bitterness section and a separate overall sensory metric. Show only available metrics relevant to the beverage; do not force wine/mead/cider into the beer IBU style rules.
- In the results graph, use separate axes or tracks for IBU and eIBU (or a clearly labeled separate experimental panel), with accessible text labels and confidence/status. Never stack them as a single numerical total.
- A target-driven edit or ingredient substitution based on botanical bitterness is a later feature, gated on calibrated models and supported ranges. Preview the recipe diff, assumptions and predicted effect. Never automatically increase dose or recommend amounts beyond reviewed limits; where suitability is unknown, disable dose recommendations.

Illustrative recipe summary (not real ingredient data):

| Field | Example |
|---|---|
| Hop bitterness | 15 IBU — calculated, if an accepted formula is available |
| Botanical bitterness estimate | Unavailable — no calibration for this ingredient lot |
| Laboratory bitterness | 18 BU — ASBC Beer-23A, recorded result |
| Overall sensory bitterness | 24 eIBU — matched reference, experimental |
| Persistence / astringency | High / low — panel observations |

### Batch learning and data sharing

Capture sensory observations against actual brewed batches and recipe revisions. Compare prediction versus observed results without modifying historical batch records or silently recalibrating earlier recipes. Allow review of a proposed updated calibration or ingredient substitution. Support local export of de-identified research records and optional curated data packs; sharing is explicit. Retain reference methods and provenance with exported data.

Native format support must be schema-versioned and backward compatible according to existing migration rules. BeerXML's standard hop fields must not carry botanical eIBU or invented alpha-acid data. Map botanical additions only where a verified destination representation exists; preserve additional information in native format and identify loss in export reports. Treat BeerJSON support similarly after confirming format capabilities. Markdown/print summaries label experimental results and their limitations.

## 7. Roadmap integration (proposed, not commitments)

The public roadmap currently places the application in Phase 3, with D-006 and FQ1 governing formula acceptance. Tinseth/Lumina parity exists as a reference variant, but the production IBU statistic is still gated. Preserve that gate and the existing phase/release boundaries.

| Phase | Proposed work / dependency |
|---|---|
| 3 — Catalog | Record botanical group/product and evidence requirements; assess schema extension points. Research can proceed independently. Do not divert the current core milestone. |
| 4 — Editing / import-export | If approved, allow basic botanical additions and preservation through native/export paths, with no unsupported numerical estimate. Evaluate data-pack compatibility. |
| 5 — Graph | Reserve a distinct sensory/experimental presentation concept; implement only if useful and scheduled. |
| 7 — Batches / improvement | Natural home for sensory observation capture, reference protocols and pilot calibration datasets; depends on batch records. |
| 14 — Extensions | Candidate milestone for validated predictive models, mixture models, data-pack curation and target-driven editing. Can move earlier if evidence and priorities justify it. |

A minimal, useful release could capture botanical additions and tasting notes without calculating any eIBU. The prediction feature remains unavailable until the owner accepts the evidence, model, scale and tests under a documented decision consistent with D-006/FQ1. The current formula-source policy may require an explicit decision about whether and how original experimental studies qualify; do not bypass it by labeling a formula experimental. Do not make this proposal a release gate. No Phase 13/AI Bridge dependency: local Recipe Core remains authoritative and the Bridge can consume the same public contracts later.

## 8. Safety and regulatory considerations

Food-suitable identification and preparation, contraindications and relevant restrictions must be independently reviewed before trials. A culinary ingredient is not automatically suitable at concentrated or extended-extraction doses. Some botanicals may contain thujone or other constituents of concern; content can vary with species, part, lot and preparation. In the US, TTB identifies ingredients typically containing thujone as requiring commercial formula approval with lab analysis for applicable products [5]. Rules vary by jurisdiction, beverage type, and use; do not infer that a homebrew formulation is legal to sell or that a particular herb is approved. Maintain sourced, jurisdiction-specific notices rather than claiming compliance. Safety notes do not replace qualified review or appropriate lab tests. No dosage recommendations when identity, suitability, or supporting limits are unknown.

## 9. Acceptance and verification criteria

These are proposed tests, not completed work. Split them across schema, recording, and prediction milestones.

- BB1: Existing hop IBU/parity behavior and gating remain unchanged; no botanical additions enter hop formula inputs.
- BB2: An unhopped botanical recipe round-trips; absent botanical calibration is unknown, not zero. A confirmed zero hop-derived contribution is distinct from unavailable production IBU.
- BB3: Fresh/dried/extract forms and ingredient lots are retained; incompatible substitutions cannot inherit a calibration silently.
- BB4: Instrumental results, sensory observations, declared targets and predicted eIBU retain separate units, method, origin and displayed status.
- BB5: Matched reference data, uncertainty and baseline survive native serialization, version negotiation and batch/revision links; older batches never change when a model is updated.
- BB6: A synthetic in-domain fixture reproduces the approved arithmetic deterministically across platforms, with no computation for missing or out-of-domain inputs. An approved model has independent validation fixtures and recorded error.
- BB7: Mixed-hop/botanical recipes never silently produce a combined eIBU/IBU total. Style IBU validation uses the relevant conventional metric only.
- BB8: Export tests verify botanical data retention where supported and explicit loss reporting elsewhere; BeerXML never receives invented alpha acids or eIBU values as IBU.
- BB9: Local/community data retain trust and license status, do not silently merge into the official catalog, and work offline without a Bridge account.
- BB10: Safety-unknown ingredients can be documented subject to existing rules, but receive no unsupported dosing advice; target-based suggestions respect verified scope and existing edit-command review.
- BB11: UI presents experimental metrics distinctly, with accessible labels and text equivalents; no visual implication of additivity.

## 10. Open decisions and next actions

1. Confirm whether to adopt `eIBU` or a less ambiguous sensory scale name, and define reference protocol and unit/statistic semantics before schema changes.
2. Decide where botanical group/product information and batch-specific calibration records fit within the catalog and statistics contracts; review native schema/version requirements.
3. Select a first safety-reviewed ingredient and reference product; define pilot protocol, evidence thresholds and test/validation design before collecting measurements.
4. Review D-006/FQ1 eligibility for original research-derived models; document an explicit owner decision before enabling any experimental calculation.
5. Any pilot with volunteer brewers needs food-safety screening first, and participant identifiers stay out of shared datasets. No trial has been conducted or authorized by this document.
6. If accepted for planning, add a backlog entry and cross-links to the appropriate planning documents. Assign a decision identifier only through the established project process.

**Suggested backlog entry:** Botanical Bitterness Modeling — preserve and characterize non-hop bittering additions, record reference-based sensory and analytical bitterness independently, and investigate validated ingredient/process-specific empirical prediction. Keep conventional IBU semantics intact; experimental results require provenance, calibrated applicability and explicit source/validation approval. Candidate work spans catalog, batch records and later extensions; not a 1.0 blocker.

## References

Scientific references establish the limitations and research rationale; they do not validate a botanical coefficient or a Carboy eIBU model.

1. American Society of Brewing Chemists. [Beer 23: Master the Method](https://www.asbcnet.org/methods/beer-methods/beer-23-master-method). Official method overview and limitations.
2. Hahn CD, Lafontaine SR, Pereira CB, Shellhammer TH. Evaluation of Nonvolatile Chemistry Affecting Sensory Bitterness Intensity of Highly Hopped Beers. *J Agric Food Chem.* 2018. [DOI: 10.1021/acs.jafc.7b05784](https://doi.org/10.1021/acs.jafc.7b05784).
3. [Physicochemical and Sensory Properties of Czech Lager Beers with Increasing Original Wort Extract Values during Cold Storage](https://pmc.ncbi.nlm.nih.gov/articles/PMC9657140/). 2022. Section 2.4 describes EBC 9.8-based spectrophotometric measurement and the absorbance factor.
4. World Health Organization. [Quality control methods for medicinal plant materials](https://www.who.int/docs/default-source/medicines/norms-and-standards/guidelines/quality-control/quality-control-methods-for-medicinal-plant-materials.pdf#page=44). Bitterness-value method using quinine hydrochloride. Reference-based threshold testing is distinct from intensity matching.
5. US Alcohol and Tobacco Tax and Trade Bureau. [Formula Approval with Laboratory Sample Analysis](https://www.ttb.gov/regulated-commodities/formulation/formula-approval-with-laboratory-sample-analysis-2) and [Malt Beverage Formula Approval](https://www.ttb.gov/formulation/mbev). Commercial regulatory context; applicability must be checked independently.

Reference check, 2026-12-13: every link above resolves; the DOI in [2] and the PubMed Central record in [3] match the titles given; the ASBC overview in [1] confirms the 275 nm reading and the factor of 50. The section of [3] cited for its method was not checked. Project context: [ROADMAP](../ROADMAP.md), [RECIPE_CORE](../architecture/RECIPE_CORE.md), [FORMULA_COVERAGE](../architecture/FORMULA_COVERAGE.md), [INGREDIENT_CATALOG](../architecture/INGREDIENT_CATALOG.md), [BEVERAGE_SCOPE](BEVERAGE_SCOPE.md), [INVARIANTS](../architecture/INVARIANTS.md).
