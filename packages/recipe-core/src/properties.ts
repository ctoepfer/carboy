// Ingredient property table (RECIPE_SCHEMA §7.2; Q9 decided 2026-10-11):
// the one place that says which properties each ingredient kind may carry.
// Closed: a row is added only when a formula with a cited source (D-006) or
// an import format needs it. Imported fields without a row go into
// `ingredient.unmapped` verbatim, never calculated from.

export interface PropertyRow {
  readonly name: string;
  readonly kinds: readonly string[];
  /** Allowed unit tokens. A formula may accept fewer (MCU reads degL only). */
  readonly units: readonly string[];
  /** Formulas that read the property. */
  readonly formulas: readonly string[];
  /** Import fields that need the row when no formula reads it yet. */
  readonly imports?: readonly string[];
  /** Schema MINOR that added the row (RECIPE_SCHEMA Q9: a new row is a MINOR change). Absent: in the table since 0.1. */
  readonly minor?: number;
  /**
   * Optional enum members a value of this row may carry beside value, unit
   * and provenance, each with its allowed values. An absent qualifier means
   * unknown, never a default.
   */
  readonly qualifiers?: { readonly [name: string]: readonly string[] };
}

export const INGREDIENT_PROPERTIES: readonly PropertyRow[] = [
  { name: "color", kinds: ["fermentable", "sugar"], units: ["degL", "SRM", "EBC"], formulas: ["color.mcu"] },
  { name: "extract_yield", kinds: ["fermentable", "sugar"], units: ["fraction", "%"], formulas: ["extract.mass"] },
  { name: "moisture", kinds: ["fermentable", "sugar"], units: ["fraction", "%"], formulas: ["extract.mass"] },
  // IBU formulas wait for their sources (FORMULA_COVERAGE); BeerXML 1.0 requires HOP ALPHA (percent).
  { name: "alpha_acid", kinds: ["hop"], units: ["fraction", "%"], formulas: [], imports: ["BeerXML 1.0 HOP/ALPHA"] },
  // Apparent attenuation (FQ6). `basis` says what the figure was measured on:
  // `plato` (extract, Holle's definition) or `sg_points` ((OG − FG) ÷ (OG − 1)).
  // Absent = unknown basis; only `plato` feeds the FG estimate. Never defaulted.
  { name: "attenuation", kinds: ["culture"], units: ["fraction", "%"], formulas: ["fermentation.fg.apparent-attenuation"], minor: 4, qualifiers: { basis: ["plato", "sg_points"] } },
];

export function propertyRow(kind: string, name: string): PropertyRow | undefined {
  return INGREDIENT_PROPERTIES.find((r) => r.name === name && r.kinds.includes(kind));
}

/**
 * Yes-or-no attributes that decide whether a product suits a recipe
 * (INGREDIENT_CATALOG rule 7, §2.5). Closed like the property table. They are
 * not quantities and no formula reads them: they exist to be required,
 * compared, and warned about.
 */
export interface TraitRow {
  readonly name: string;
  readonly kinds: readonly string[];
}

export const INGREDIENT_TRAITS: readonly TraitRow[] = [
  { name: "diastatic", kinds: ["culture"] },
  { name: "phenolic", kinds: ["culture"] },
];

export function traitRow(kind: string, name: string): TraitRow | undefined {
  return INGREDIENT_TRAITS.find((r) => r.name === name && r.kinds.includes(kind));
}
