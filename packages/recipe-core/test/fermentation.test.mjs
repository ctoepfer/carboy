// FG estimate from a culture's stated apparent attenuation (FQ6; FORMULA_COVERAGE).
// Expected values: an independent Python decimal oracle (80 digits) that reads
// fixtures/reference-tables/nbs-c440-sucrose-20c.json directly and shares no
// code with Recipe Core: AE = OE x (1 - ADF) in °P, SG by linear
// interpolation in Table 114, OE from an SG by inverse interpolation. The
// exact-step cases are also checked by hand against the table rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FG_APPARENT_ATTENUATION,
  calculateStatistics,
  checkSchemaVersion,
  displayedStatistic,
  finalGravityFromAttenuation,
  isCalculatedCurrent,
  requiredSchemaVersion,
  validateContent,
} from "../dist/index.js";
import { beerContent } from "./beer-content.mjs";

const q = (value, unit) => ({ value, unit });
const U = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const fg = (og, a) => finalGravityFromAttenuation("beer", og, a);
/** An attenuation confirmed as °P basis: the only kind that feeds the estimate. */
const plato = (value, unit) => ({ value, unit, basis: "plato" });

test("registry entry: enabled, secondary checked with both citations, estimate assumptions stated", () => {
  const d = FG_APPARENT_ATTENUATION;
  assert.equal(d.status, "enabled");
  assert.equal(d.source.status, "secondary-checked");
  assert.deepEqual(d.source.citations.map((c) => c.checked), ["read", "via", "read"]);
  assert.ok(d.assumptions[0].startsWith("Estimate, not a measurement"));
  assert.ok(d.assumptions.some((a) => a.startsWith("Apparent attenuation, not real")));
  assert.deepEqual(d.inputs.map((i) => [i.name, i.units]), [["og", ["SG", "Plato"]], ["attenuation", ["fraction", "%"]]]);
});

test("independent oracle: OE in °P and in SG", () => {
  const cases = [
    // [og, attenuation, FG SG, AE °P]
    [q("12", "Plato"), plato("0.75", "fraction"), "1.01173", "3"], // table row 3.0 °P -> 1.01173
    [q("12", "Plato"), plato("80", "%"), "1.00937", "2.4"], // table row 2.4 °P
    [q("20", "Plato"), plato("0.7", "fraction"), "1.02369", "6"], // table row 6.0 °P
    [q("1.04837", "SG"), plato("0.75", "fraction"), "1.01173", "3"], // 1.04837 is Table 114 at 12.0 °P
    [q("1.06", "SG"), plato("0.77", "fraction"), "1.01327", "3.39"],
    [q("1.0318", "SG"), plato("73", "%"), "1.00843", "2.16"],
    [q("13.12", "Plato"), plato("0.76", "fraction"), "1.01232", "3.15"],
  ];
  for (const [og, a, sg, ae] of cases) {
    const r = fg(og, a);
    assert.equal(r.status, "computed", JSON.stringify([og, a, r]));
    assert.deepEqual([r.value.toString(), r.unit, r.plato.toString()], [sg, "SG", ae], JSON.stringify([og, a]));
    assert.deepEqual(r.formula, { id: "fermentation.fg.apparent-attenuation", version: 1 });
    assert.equal(r.assumptions, FG_APPARENT_ATTENUATION.assumptions);
  }
});

test("edges: 0 attenuation returns the OG; 100 % reaches 0 °P", () => {
  assert.deepEqual([fg(q("12", "Plato"), plato("0", "fraction")).value.toString()], ["1.04837"]);
  assert.deepEqual([fg(q("12", "Plato"), plato("1", "fraction")).value.toString(), fg(q("12", "Plato"), plato("100", "%")).plato.toString()], ["1", "0"]);
});

test("missing inputs stay unknown: never a default attenuation (Lumina's 0.75 is not used)", () => {
  const none = fg(q("12", "Plato"), undefined);
  assert.deepEqual([none.status, none.reason, none.details], ["unavailable", "missing-input", ["attenuation"]]);
  const noOg = fg(undefined, plato("0.75", "fraction"));
  assert.deepEqual([noOg.reason, noOg.details], ["missing-input", ["og"]]);
  assert.deepEqual(fg(undefined, undefined).details, ["og", "attenuation"]);
});

test("basis: only a confirmed °P figure feeds the estimate; unknown, SG-point, and ambiguous values don't", () => {
  const unknown = fg(q("12", "Plato"), q("0.75", "fraction"));
  assert.deepEqual([unknown.status, unknown.reason, unknown.details], ["unavailable", "missing-input", ["attenuation.basis"]]);
  const points = fg(q("12", "Plato"), { ...q("0.75", "fraction"), basis: "sg_points" });
  assert.deepEqual([points.reason, points.details], ["formula-unavailable", ["attenuation.basis"]]);
  const ambiguous = fg(q("12", "Plato"), { ...plato("0.75", "fraction"), provenance: { origin: "imported", confidence: "ambiguous" } });
  assert.deepEqual([ambiguous.reason, ambiguous.details], ["invalid-input", ["attenuation.provenance.confidence"]]);
  // An estimated value on a confirmed basis is used (the result is an estimate anyway).
  assert.equal(fg(q("12", "Plato"), { ...plato("0.75", "fraction"), provenance: { origin: "imported", confidence: "estimated" } }).value.toString(), "1.01173");
});

test("invalid and out-of-range inputs are refused, never extrapolated", () => {
  const reason = (og, a) => { const r = fg(og, a); return [r.reason, r.details]; };
  assert.deepEqual(reason(q("12", "Brix"), plato("0.75", "fraction")), ["invalid-input", ["og"]]);
  assert.deepEqual(reason(q("12", "Plato"), plato("0.75", "SG")), ["invalid-input", ["attenuation"]]);
  assert.deepEqual(reason(q("12", "Plato"), plato("-0.1", "fraction")), ["invalid-input", ["attenuation"]]);
  assert.deepEqual(reason(q("12", "Plato"), plato("1.02", "fraction")), ["out-of-range", ["attenuation"]]);
  assert.deepEqual(reason(q("41", "Plato"), plato("0.75", "fraction")), ["out-of-range", ["og"]]);
  assert.deepEqual(reason(q("1.2", "SG"), plato("0.75", "fraction")), ["out-of-range", ["og"]]);
  assert.deepEqual(reason(q("0.998", "SG"), plato("0.75", "fraction")), ["out-of-range", ["og"]]);
  assert.equal(finalGravityFromAttenuation("wine", q("12", "Plato"), plato("0.75", "fraction")).reason, "unsupported-beverage");
});

// ---- From content ------------------------------------------------------------

/** beerContent() without its fermentation-stage sugar, plus one culture. */
function withCulture(attenuation) {
  const c = beerContent();
  c.additions = c.additions.filter((a) => a.id !== U(35));
  c.ingredients.push({ id: U(15), kind: "culture", name: "Ale yeast", properties: attenuation ? { attenuation } : {} });
  c.additions.push({ id: U(37), ingredient: U(15), stage: U(22), amount: q("11", "g"), timing: { basis: "at_start" } });
  return c;
}

test("content: FG from the calculated OG and the culture's stated attenuation, with provenance", () => {
  const c = withCulture(plato("76", "%"));
  assert.deepEqual(validateContent(c), []);
  const { statistics } = calculateStatistics(c);
  assert.equal(statistics.og_plato.value, "13.12");
  // OE from OG 1.05311 SG (13.1238 °P, unrounded inverse), AE = OE x 0.24; oracle: 1.01232 SG
  assert.deepEqual(statistics.fg, { value: "1.01232", unit: "SG", provenance: { origin: "calculated", formula: { id: "fermentation.fg.apparent-attenuation", version: "1" } } });
  assert.deepEqual(statistics.fg_plato, { value: "3.15", unit: "Plato", provenance: { origin: "calculated", formula: { id: "fermentation.fg.apparent-attenuation", version: "1" } } });
  assert.ok(isCalculatedCurrent(statistics.fg, FG_APPARENT_ATTENUATION));
});

test("content: missing attenuation, no culture, two cultures, late extract: FG unavailable with the reason", () => {
  const noAtt = calculateStatistics(withCulture(undefined)).statistics.fg.unavailable;
  assert.deepEqual([noAtt.reason, noAtt.details], ["missing-input", ["/ingredients/4/properties/attenuation"]]);

  const noCulture = beerContent();
  noCulture.additions = noCulture.additions.filter((a) => a.id !== U(35));
  assert.deepEqual(calculateStatistics(noCulture).statistics.fg.unavailable.details, ["/additions"]);

  const two = withCulture(plato("0.75", "fraction"));
  two.ingredients.push({ id: U(16), kind: "culture", name: "Brett", properties: { attenuation: plato("0.9", "fraction") } });
  two.additions.push({ id: U(38), ingredient: U(16), stage: U(22), amount: q("1", "package"), timing: { basis: "at_start" } });
  const t = calculateStatistics(two).statistics.fg.unavailable;
  assert.deepEqual([t.reason, t.details], ["formula-unavailable", ["/ingredients/4", "/ingredients/5"]]);

  // The original fixture adds sugar during fermentation: the fermenting wort's
  // original extract is not the calculated OG, so no estimate.
  const late = withCulture(plato("0.75", "fraction"));
  late.additions.push({ id: U(39), ingredient: U(12), stage: U(22), amount: q("100", "g"), timing: { basis: "after_start", offset: q("3", "day") } });
  const l = calculateStatistics(late).statistics.fg.unavailable;
  assert.deepEqual([l.reason, l.details], ["formula-unavailable", [`/additions/${late.additions.length - 1}`]]);

  const over = calculateStatistics(withCulture(plato("103", "%"))).statistics.fg.unavailable;
  assert.deepEqual([over.reason, over.details], ["out-of-range", ["/ingredients/4/properties/attenuation"]]);

  const noOg = withCulture(plato("0.75", "fraction"));
  delete noOg.ingredients[0].properties.moisture;
  const n = calculateStatistics(noOg).statistics.fg.unavailable;
  assert.deepEqual([n.reason, n.details], ["missing-input", ["/ingredients/0/properties/moisture"]]);
  for (const k of ["fg", "fg_plato"]) assert.equal("value" in (calculateStatistics(noOg).statistics[k] ?? {}), false, k);
});

test("content: supplier, manual, and imported attenuation of unknown or SG-point basis never feeds the estimate", () => {
  const at = "/ingredients/4/properties/attenuation";
  const cases = [
    // [attenuation as stored, reason, detail]
    [{ ...q("0.75", "fraction"), provenance: { origin: "manually_entered" } }, "missing-input", `${at}/basis`], // typed in, basis not given
    [{ ...q("78", "%"), provenance: { origin: "imported", source: { format: "beerxml", field: "ATTENUATION" } } }, "missing-input", `${at}/basis`], // imported, basis unknown
    [{ ...q("0.75", "fraction"), provenance: { origin: "declared", note: "maker's sheet, 73-77 %" } }, "missing-input", `${at}/basis`], // supplier figure, basis not stated
    [{ ...q("0.75", "fraction"), basis: "sg_points", provenance: { origin: "manually_entered" } }, "formula-unavailable", `${at}/basis`],
    [{ ...plato("0.75", "fraction"), provenance: { origin: "imported", confidence: "ambiguous" } }, "invalid-input", `${at}/provenance/confidence`],
  ];
  for (const [attenuation, reason, detail] of cases) {
    const c = withCulture(attenuation);
    assert.deepEqual(validateContent(c), [], JSON.stringify(attenuation));
    const { statistics } = calculateStatistics(c);
    assert.deepEqual([statistics.fg.unavailable?.reason, statistics.fg.unavailable?.details], [reason, [detail]], JSON.stringify(attenuation));
    assert.equal(statistics.fg_plato, undefined);
  }
  // The same figure confirmed as °P basis is used, whatever its origin.
  const ok = withCulture({ ...plato("0.75", "fraction"), provenance: { origin: "imported", confidence: "confirmed" } });
  assert.equal(calculateStatistics(ok).statistics.fg.value, "1.01284"); // oracle: OG 1.05311 SG, 75 %
});

test("schema: basis takes only its listed values and exists only on rows that define it", () => {
  const bad = withCulture({ ...q("0.75", "fraction"), basis: "brix" });
  assert.deepEqual(validateContent(bad).map((i) => [i.code, i.path]), [["invalid-qualifier", "/content/ingredients/4/properties/attenuation/basis"]]);
  const elsewhere = withCulture(plato("0.75", "fraction"));
  elsewhere.ingredients[0].properties.moisture = { ...elsewhere.ingredients[0].properties.moisture, basis: "plato" };
  assert.deepEqual(validateContent(elsewhere).map((i) => [i.code, i.path]), [["unknown-member", "/content/ingredients/0/properties/moisture/basis"]]);
});

test("a stated FG stays in its own layer: never read, replaced, or merged with the estimate", () => {
  const c = withCulture(plato("0.75", "fraction"));
  c.statistics.fg = { imported_estimate: { value: "1.009", unit: "SG", provenance: { origin: "imported", source: { format: "beerxml", field: "FG" } } } };
  const before = JSON.stringify(c);
  const { statistics } = calculateStatistics(c);
  assert.equal(JSON.stringify(c), before); // content untouched
  assert.notEqual(statistics.fg.value, "1.009");
  // The stated value is shown by default; the estimate only when chosen, with its formula.
  assert.deepEqual(displayedStatistic(c.statistics.fg, statistics.fg), { status: "shown", layer: "imported_estimate", value: "1.009", unit: "SG", provenance: c.statistics.fg.imported_estimate.provenance });
  const chosen = displayedStatistic({ ...c.statistics.fg, display: "calculated" }, statistics.fg);
  assert.deepEqual([chosen.layer, chosen.value, chosen.provenance.formula], ["calculated", statistics.fg.value, { id: "fermentation.fg.apparent-attenuation", version: "1" }]);
  // No stated value and no estimate: unknown, never zero.
  assert.deepEqual(displayedStatistic(undefined, calculateStatistics(withCulture(undefined)).statistics.fg), { status: "unknown" });
  // A calculated FG can't be stored in content.
  c.statistics.fg.declared = { value: "1.011", unit: "SG", provenance: { origin: "calculated", formula: { id: "fermentation.fg.apparent-attenuation", version: "1" } } };
  assert.ok(validateContent(c).some((i) => i.code === "calculated-in-content"));
});

test("schema: the culture attenuation row was added in 0.4", () => {
  const c = withCulture(plato("0.75", "fraction"));
  assert.deepEqual(requiredSchemaVersion(c), { version: "0.4", uses: [{ path: "/content/ingredients/4/properties/attenuation", version: "0.4" }] });
  assert.deepEqual(checkSchemaVersion(c, "0.3").map((i) => [i.code, i.path]), [["member-newer-than-schema", "/content/ingredients/4/properties/attenuation"]]);
  assert.deepEqual(checkSchemaVersion(c, "0.4"), []);
  assert.equal(requiredSchemaVersion(withCulture(undefined)).version, "0.1");
});
