# Target-driven recipe design and Fit to Style

- Status: **Proposed, 2026-12-13**, merged as a proposal. The owner decided target storage (D-043) and solver placement and proposal form (D-044) ([Roadmap](../ROADMAP.md#accepted-decisions)). A single-target OG adjustment is a *candidate* after the basic editor works. Not a release commitment.
- See [Recipe optimization architecture](../architecture/RECIPE_OPTIMIZATION.md), [UI Design](UI_DESIGN.md) (*Adjust to a target*, UD12), [Beverage Scope](BEVERAGE_SCOPE.md), [Editor Commands](../architecture/EDITOR_COMMANDS.md).
- Related: [Multi-beverage fermentation design](MULTI_BEVERAGE_FERMENTATION_DESIGN.md), [Botanical bitterness](BOTANICAL_BITTERNESS_DESIGN.md).

## 1. Interaction model

Design from ingredients or desired results. Statistics cards and the graph show the actual calculated result, separately labeled source claims, optional target and a versioned style band when available. Editing a number opens “Adjust recipe to target,” not an overwrite of the calculated layer (E1). Provide a numeric input, keyboard-accessible stepper/slider where meaningful, units, tolerance and a clear reset; no drag-only action. Display-only layer choice and declaring a value remain separate actions. Unknown model/input shows why adjustment is unavailable and offers a route to the missing information or a target-only note; never show a fake estimate.

Flow: choose desired point/range → choose allowed variables/strategy → preview → compare original, target and achieved result → review actual changed quantities and side effects → apply once to draft → explicit save or undo. A drag previews from its starting snapshot, not from prior drag ticks. Highlight affected nodes without treating solver dependencies as material flows. Releasing slider does not silently commit; keyboard/non-drag route uses the same commands. Screen readers announce final preview changes and failures without flooding during drag. A stale preview is regenerated, not silently applied. A locked result is indicated in text as well as icon/color.

Example (illustrative, not calculated): change OG from 1.050 to 1.055. Options: adjust only existing base malt, scale permitted fermentables proportionally, or select specific ingredients. Keep batch volume, equipment, specialty grain, aroma hops and yeast fixed unless explicitly unlocked. If bitterness preservation is requested, recalculate using enabled IBU model and allow existing bittering addition changes only if permitted. If that model is unavailable, say so rather than claim IBU preserved. Show all affected statistics, including ones outside style, before Apply.

## 2. Fit to Style / Auto Adjust

An explicit button invokes the same optimizer with supported objectives from the selected versioned style profile. Changing style alone never changes ingredients; free-text style is never interpreted as numerical guidance. Compare each comparable statistic against its range, label unknown/unsupported and show coverage, not a misleading compliance percentage. For no structured style, let the user select a personal target profile or manual goals.

Default strategy: minimum change to reach the nearest feasible point inside relevant ranges while preserving recipe identity. An already compliant recipe needs no change. Optional center-of-style, personal targets, and opt-in redesign strategies; midpoint is arithmetic, not guaranteed sensory ideal. Style ranges are guidance, not safety limits. Quantitative fit cannot establish sensory authenticity; show style qualitative requirements separately as review prompts, never fabricated numerical targets. No automatic additions/substitutions, yeast changes or process changes by default. Provide candidate alternatives, explicit compromises, and clear reasons for infeasibility. User can keep an intentionally out-of-style recipe.

Permissions controls: ingredient identity, addition amount, group proportions, stage/timing, process parameters, result locks with tolerance, equipment and batch volume. Default conservative scope per beverage; show editable variables before solving. Advanced permission changes are explicit; no unlocking on failure. User-selected signature ingredients (e.g. orange blossom honey, specific grape variety or heather) stay protected. Do not optimize away flavor simply to match color, sugar or bitterness.

## 3. Beverage-specific target profiles

The following are candidates, not claims of implemented calculations. “Formulation” means a controlled input or composition target, which may be supported earlier than predicted fermentation endpoints. “Outcome” requires a validated forward model or direct measurements; the software may record an intention without promising to achieve it. All targets must have explicit scope, units, method and applicable process conditions.

| Beverage / process | Formulation goals and permitted levers | Later outcome goals / guardrails |
|---|---|---|
| Beer (ale/lager) | Extract/OG, ingredient proportions, batch volume; existing grain/extract amount; hop IBU/color only as formulas accepted | FG/ABV, carbonation and mash pH within validated models; do not alter attenuation facts or equipment efficiency |
| Sour beer / gruit | Grain bill, separate hop and botanical additions, permitted acidification plan | TA/pH and eIBU only with matching validated models; separate sourness/astringency; mixed culture endpoints not inferred |
| Grape/fruit wine | Initial sugar concentration, blend proportions, juice volume, compatible TA or analyte concentration; grape/juice/sugar/water inputs | Potential alcohol distinct from measured ABV, residual sugar and malolactic status; pH not linearly mixed; sulfites/acid dosing requires verified chemistry and measurements |
| Mead | Honey varietal ratio, must sugar, volume, known YAN addition, staged feeds | Residual sweetness vs residual sugar, ABV and acid balance only with compatible models; no invented must YAN or universal nutrient target |
| Cider/perry | Apple/pear blend with known sugar, compatible TA/tannin method, volume/yield | Dryness, sorbitol, tannin perception, carbonation and MLF measured or calibrated; don't assume all extract ferments |
| Sake | Rice polishing as ingredient fact, total rice, koji fraction of total rice, water/rice ratio, permitted addition schedule | Measured SMV, acidity, amino acid degree, ABV, pressing yield; parallel conversion prevents standard OG/FG alcohol estimate; later measured-alcohol dilution with validated mass balance |
| Kombucha | Tea g/L, initial added sugar g/L, starter liquid fraction with explicit final-volume basis, batch size, vessel/exposure conditions | Measured pH/TA/ethanol/residual sugar and carbonation; concurrent yeast and acetic bacteria; do not certify low alcohol or safety from recipe/time/SG; live bottling can change outcomes |
| Tepache / kvass / ginger beer | Fruit/bread/ginger concentration, water and added sugar, chosen starter ratios | Mixed/spontaneous culture endpoints, acidity, ethanol, pungency and pressure require appropriate methods; no fixed attenuation assumption |
| Water kefir / milk kefir | Water/milk substrate, sugar or lactose composition, culture/grain ratios and lineage | Acidity, residual sugars, ethanol and viscosity; use culture-specific models only |
| Makgeolli / other grain beverages | Rice/grain, water and enzyme/culture ratios; process schedule | Parallel conversion/mixed culture yield, turbidity and final ABV measured unless validated |
| Vinegar | Feed ethanol concentration, dilution, vessel exposure, staged inoculation | Acetic acid, residual ethanol, conversion yield; aerobic metabolism is not beer attenuation; safe acidity requires measurement and applicable guidance |
| Continuous fermentation | Withdrawal/replenishment amounts, feed concentration, culture carryover and vessel capacity | Time-varying mass balance/kinetics require validated model, not batch-only calculations |

Style data differs by beverage. Beer, mead and cider may use appropriate versioned published guidelines where available and licensed; wine, sake and kombucha may use process/style descriptors, producer-defined or user-defined target profiles and measurement ranges, not manufactured BJCP-equivalent bands. Support independently optional numeric ranges with source/version, basis and qualitative criteria. No style target is inferred from a beverage label, named appellation or sake category alone.

## 4. Example workflows

**Wine/cider blending:** User selects two measured batches/juices and a target for a conserved analyte (compatible methods and explicit basis). Preview blend proportions and other supported concentrations; pH needs a separate measured bench trial or validated equilibrium model. Keep source batches immutable. As an illustrative arithmetic fixture only: 6 and 10 g/L compatible TA on the same acid-equivalent basis, equal volumes with assumed additive volume gives nominal 8 g/L; actual measurement and applicable blend model still govern. Do not use this example as an acid-treatment recommendation.

**Sake:** User fixes total dry rice at 2 kg and changes desired koji-rice share from 20% to 25%; on a total dry rice basis the simple formulation arithmetic reallocates 0.1 kg from plain rice to koji rice, retaining 2 kg total (if both amounts are explicitly adjustable). Show water ratio and schedule effects; no predicted final SMV or ABV merely from the ratio. If koji mass uses a different hydration basis, stop and resolve it. Whether ratio and share arithmetic like this needs a cited source under D-006 is open: FORMULA_COVERAGE lists sake ratios as *Needs source* with domain review.

**Kombucha:** User specifies a 4 L final mixture and changes starter fraction from 10% to 15% by final volume. Illustrative arithmetic changes starter from 0.4 to 0.6 L and other liquid from 3.6 to 3.4 L (volume-additivity assumption); show added-sugar and tea concentration basis and require separate starter composition if total sugar is requested. These are not recommended starter rates. Later measured pH/TA/ABV guide a bench trial or next-batch change; no automatic fermentation endpoint or package safety claim.

**Mead:** User locks orange blossom honey identity and blend share, chooses a must sugar target and batch size. Adjust honey/water amounts using accepted source composition and mass-based solver only; keep YAN and nutrient schedule separate. If honey sugar/moisture unknown, record target without promising OG.

**Botanical beer:** User sets a desired bitterness sensation with a calibration pack that matches botanical identity, matrix and method. Only estimate eIBU if accepted model applicable. Otherwise suggest a controlled trial, not an invented dose or blending of IBU/eIBU scales.

## 5. Experimental and measurement-driven adjustment

Where an inverse model is unavailable, offer “plan a bench trial” or “record next-batch target” rather than an optimizer result. Define comparison sample sizes, measured values/method/basis, sensory assessment, accepted treatment and scaling assumptions; record uncertainty and original observations. Empirical model fits must satisfy project evidence/redistribution/fixture gates before prediction. No extrapolation beyond calibration domain. A taste target (e.g. dry, sour, umami, aromatic) is not automatically converted to a chemical concentration. Future mixed fermentation requires state, time, culture lineage and transformation dependencies, not a scalar attenuation factor.

## 6. Research leads (not accepted formulas)

- Australian Wine Research Institute, [Acidity and pH](https://www.awri.com.au/industry_support/winemaking_resources/frequently_asked_questions/acidity_and_ph/) and [TA method](https://www.awri.com.au/industry_support/winemaking_resources/laboratory_methods/chemical/ta/): distinct acidity measures and measurement basis.
- Japan Sake and Shochu Makers Association, [Sake Brewing Processes and Flavor](https://japansake.or.jp/sake/en/professional/sake-brewing-processes-flavor/): parallel fermentation and multi-stage additions.
- [Kombucha: Production and Microbiological Research](https://pubmed.ncbi.nlm.nih.gov/36360067/) and [Oxygen management during kombucha production](https://pubmed.ncbi.nlm.nih.gov/35473977/): mixed cultures and oxygen effects. [Colorado State University food source information](https://www.chhs.colostate.edu/fsi/food-articles/complex-food/kombucha/): analytical monitoring and food safety context.
- These are research leads, not D-006/FQ1 approvals or verified predictive coefficients. Full source review and independently verified fixtures are required before enabling any corresponding calculations. Existing beverage scope, safety and launch decisions remain authoritative.

## 7. Delivery and usability review

Propose first slice with one supported goal and existing ingredient quantity changes, using the list editor and a complete diff. On today's enabled formulas that goal is OG, reached by changing permitted fermentable amounts; bitterness waits for an accepted IBU source. Next: multiple goals, locks and alternatives; style fitting after structured style data and enabled formulas; graph previews after process-graph review. Expand by capabilities, not by a beer-first hard-coded optimizer. Sake and kombucha formulation/measurement workflows can be useful without predictive fermentation. Test with novice and experienced brewers plus winemaker/mead/cider and sake/kombucha domain reviewers. Acceptance includes keyboard operation, accessible feedback, no unapproved mutation, no change when already in range, and unambiguous unsupported-result diagnostics. Existing T12–T14 and Phase 3 work are not displaced. No release milestone is accepted by this document.
