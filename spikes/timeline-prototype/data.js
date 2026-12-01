/*
 * Sample data for the timeline prototype: synthetic, labelled "do not brew".
 * Shaped like RECIPE_SCHEMA §7.2–7.3 (stages with steps; additions with a
 * stage and a timing anchor), simplified. Every value is stated by this sample;
 * nothing is a display default. The boil and chill stages state no
 * temperature, so the timeline shows gaps there.
 *
 * Values are kept as decimal strings with a unit, as in the schema.
 */
window.PROTOTYPE_RECIPE = {
  name: "Timeline sample ale (synthetic, do not brew)",
  lang: "en",
  stages: [
    { id: "st-mash", kind: "mash", name: "Mash", duration: { value: "60", unit: "min" },
      steps: [ { id: "sp-mash-1", temperature: { value: "152", unit: "F" }, duration: { value: "60", unit: "min" }, source: "stated" } ] },
    { id: "st-boil", kind: "boil", name: "Boil", duration: { value: "60", unit: "min" },
      steps: [ { id: "sp-boil-1", temperature: null, duration: { value: "60", unit: "min" }, source: "stated" } ] },
    { id: "st-chill", kind: "chilling", name: "Chill", duration: { value: "20", unit: "min" },
      steps: [ { id: "sp-chill-1", temperature: null, duration: { value: "20", unit: "min" }, source: "stated" } ] },
    { id: "st-ferm", kind: "fermentation", name: "Fermentation", duration: { value: "14", unit: "day" }, editable: true,
      steps: [ { id: "sp-ferm-1", temperature: { value: "68", unit: "F" }, duration: { value: "14", unit: "day" }, source: "stated" } ] },
  ],
  additions: [
    { id: "ad-dryhop", ingredient: "Cascade", lang: "en", stage: "st-ferm", amount: { value: "28", unit: "g" },
      timing: { basis: "before_end", offset: { value: "4", unit: "day" }, point: "dry_hop" }, source: "stated" },
  ],
  // Stated estimates from the sample's "source document". Nothing is calculated here.
  stated: { og: "1.050", fg: "1.012" },
};
