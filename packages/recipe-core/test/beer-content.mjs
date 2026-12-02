// Shared test recipe: a small pale ale with a mash, boil, and fermentation
// stage, and sugar added both in the boil and during fermentation.
const q = (value, unit) => ({ value, unit });
const U = (n) => `0192f3a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export function beerContent() {
  return {
    name: "Calculator test pale ale",
    beverage: { type: "beer" },
    targets: { batch_volume: q("20", "L"), efficiency: q("0.72", "fraction") },
    ingredients: [
      { id: U(10), kind: "fermentable", name: "Pale malt", properties: { color: q("3", "degL"), extract_yield: q("0.8", "fraction"), moisture: q("0.04", "fraction") } },
      { id: U(11), kind: "fermentable", name: "Crystal 60", properties: { color: q("60", "degL"), extract_yield: q("0.74", "fraction"), moisture: q("0.05", "fraction") } },
      { id: U(12), kind: "sugar", name: "Cane sugar", properties: { color: q("0", "degL"), extract_yield: q("1", "fraction"), moisture: q("0", "fraction") } },
      { id: U(13), kind: "hop", name: "Bittering hop", properties: {} },
    ],
    process: {
      stages: [
        { id: U(20), kind: "mash", parameters: {}, steps: [] },
        { id: U(21), kind: "boil", parameters: {}, steps: [] },
        { id: U(22), kind: "fermentation", parameters: {}, steps: [] },
      ],
      flows: [
        { id: U(25), kind: "transfer", from: U(20), to: U(21) },
        { id: U(26), kind: "transfer", from: U(21), to: U(22) },
      ],
    },
    additions: [
      { id: U(30), ingredient: U(10), stage: U(20), amount: q("4", "kg"), timing: { basis: "at_start" } },
      { id: U(31), ingredient: U(11), stage: U(20), amount: q("250", "g"), timing: { basis: "at_start" } },
      { id: U(32), ingredient: U(10), stage: U(20), amount: q("500", "g"), timing: { basis: "at_start" } },
      { id: U(33), ingredient: U(12), stage: U(21), amount: q("200", "g"), timing: { basis: "before_end", offset: q("10", "min") } },
      { id: U(34), ingredient: U(13), stage: U(21), amount: q("30", "g"), timing: { basis: "before_end", offset: q("60", "min") } },
      { id: U(35), ingredient: U(12), stage: U(22), amount: q("100", "g"), timing: { basis: "after_start", offset: q("3", "day") } },
    ],
    statistics: { og: { declared: { value: "1.05", unit: "SG", provenance: { origin: "declared" } }, display: "declared" } },
    calculation_settings: {},
    notes: [],
  };
}
