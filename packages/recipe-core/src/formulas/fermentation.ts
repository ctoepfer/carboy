import { Decimal } from "../decimal.js";
import { convert, validateQuantity, type Quantity } from "../quantity.js";
import { platoAtSg, sgAtPlato, sgInTable } from "./gravity.js";
import { blockers } from "./checks.js";
import { checkBeverage, computed, unavailable, type Beverage, type FormulaDefinition, type FormulaResult } from "./registry.js";

// FG estimate from a culture's stated apparent attenuation (FQ6, decided
// 2026-11-05: yes, labelled as an estimate, in Holle's °P form, attenuation
// required and never defaulted). Source review and gate: FORMULA_COVERAGE.md.

export const FG_APPARENT_ATTENUATION: FormulaDefinition = {
  id: "fermentation.fg.apparent-attenuation",
  version: 1,
  title: "Final gravity estimate from apparent attenuation",
  status: "enabled",
  source: {
    status: "secondary-checked",
    citations: [
      { work: "Holle 2003, A Handbook of Basic Brewing Calculations", locator: "ch. 9 (apparent degree of fermentation, ADF = (OE − AE) ÷ OE, in °P)", checked: "read" },
      { work: "DeClerck 1957, A Textbook of Brewing", locator: "1:392 (cited by Holle in this section; whether it states the ADF definition itself is unconfirmed)", checked: "via" },
      { work: "Bates et al. 1942, NBS Circular C440", locator: "Table 114 (°P ↔ SG, via gravity.sg-plato)", checked: "read" },
    ],
  },
  expression: "AE_°P = OE_°P × (1 − ADF); FG = SG(AE_°P) (gravity.sg-plato). OE from the OG in °P, or from an SG through the same table",
  assumptions: [
    "Estimate, not a measurement: the culture's stated apparent attenuation is taken as this wort's apparent degree of fermentation. The real result depends on wort fermentability (mash, adjuncts), pitching, temperature, and fermentation health; no source quantifies that error",
    "Apparent attenuation, not real: the drop in hydrometer extract (alcohol present, uncorrected) divided by the original extract. A real degree of fermentation must not be entered here",
    "The attenuation must be stated on the °P basis (basis \"plato\"), Holle's definition. A figure measured on SG points ((OG − FG) ÷ (OG − 1)) or of unknown basis is not used: suppliers seldom state their basis, and for the same figure the two differ by about 0.2 to 1.2 points of FG at 8 to 20 °P",
    "Gravities are sucrose-equivalent: apparent SG at 20/20 °C and °P from Plato's sucrose table (gravity.sg-plato)",
    "The original extract is that of the wort the culture ferments; extract added after the hot side is not included, so such recipes are not estimated",
    "Apparent attenuation from 0 to 1 only: an apparent extract below 0 °P (SG under 1.000, possible with very attenuative cultures) lies outside the table and is unavailable",
  ],
  inputs: [
    { name: "og", description: "Original gravity (original extract) of the fermenting wort", units: ["SG", "Plato"] },
    { name: "attenuation", description: "The culture's stated apparent attenuation, with basis \"plato\" (confirmed °P basis); a value marked ambiguous is refused", units: ["fraction", "%"] },
  ],
  applicability: { beverages: ["beer"], notes: "Beer wort fermented by one culture with a stated apparent attenuation" },
  rounding: "AE exact (one product); FG half-even to 5 decimals (the table's precision), AE half-even to 2 decimals. From an SG, OE is taken unrounded by inverse interpolation",
  output: { name: "final gravity (estimate)", unit: "SG" },
  limitation: "Requires a stated attenuation on a confirmed °P basis (never defaulted or assumed); 0 to 40 °P original extract; attenuation above 1 is out of range",
};

/** An attenuation value as stored on the culture: a quantity with its basis qualifier and provenance. */
export interface AttenuationInput extends Quantity {
  readonly basis?: string;
  readonly provenance?: { readonly confidence?: string };
}

/** FG estimate. Returns SG; `plato` holds the apparent extract in °P. */
export function finalGravityFromAttenuation(
  beverage: Beverage,
  og: Quantity | undefined,
  attenuation: AttenuationInput | undefined,
): FormulaResult & { readonly plato?: Decimal } {
  const def = FG_APPARENT_ATTENUATION;
  const bad = checkBeverage(def, beverage);
  if (bad) return bad;
  const missing: string[] = [];
  const invalid: string[] = [];
  if (!og) missing.push("og");
  else if (!["SG", "Plato"].includes(og.unit) || validateQuantity(og).length > 0) invalid.push("og");
  if (!attenuation) missing.push("attenuation");
  else if (!["fraction", "%"].includes(attenuation.unit) || validateQuantity(attenuation).length > 0) invalid.push("attenuation");
  const blocked = blockers(def, missing, invalid);
  if (blocked) return blocked;
  // Only a confirmed °P-basis figure feeds the estimate: unknown stays unknown.
  if (attenuation!.basis === undefined) {
    return unavailable(def, "missing-input", ["attenuation.basis"], "the attenuation's basis is unknown; the estimate needs a figure confirmed as °P basis (basis \"plato\")");
  }
  if (attenuation!.basis !== "plato") {
    return unavailable(def, "formula-unavailable", ["attenuation.basis"], `no enabled formula for an attenuation on basis "${attenuation!.basis}"; the estimate uses Holle's °P definition`);
  }
  if (attenuation!.provenance?.confidence === "ambiguous") {
    return unavailable(def, "invalid-input", ["attenuation.provenance.confidence"], "the attenuation is marked ambiguous; resolve it before it feeds an estimate");
  }

  const ogValue = Decimal.parse(og!.value);
  let oe: Decimal;
  if (og!.unit === "SG") {
    if (!sgInTable(ogValue)) return unavailable(def, "out-of-range", ["og"], `OG ${og!.value} is outside the gravity table (SG 1.00000 to 1.17874)`);
    oe = platoAtSg(ogValue);
  } else {
    if (ogValue.compare(Decimal.parse("40")) > 0) return unavailable(def, "out-of-range", ["og"], `OG ${og!.value} °P is above 40, the gravity table's end`);
    oe = ogValue;
  }
  const adf = convert(attenuation!, "fraction");
  if (adf.compare(Decimal.ONE) > 0) {
    return unavailable(def, "out-of-range", ["attenuation"], "apparent attenuation above 100 % puts the apparent extract below 0 °P, outside the gravity table");
  }
  const ae = oe.mul(Decimal.ONE.sub(adf));
  return { ...computed(def, sgAtPlato(ae).round(5), "SG"), plato: ae.round(2) };
}
