// The four trait columns of the plants table, in display order. `summary`
// formats a value for the phone cards.
export const TRAIT_COLUMN_DEFS = [
  { key: "fruitColor", label: "Fruit color", width: 110, summary: (v) => v },
  { key: "fruitWeight", label: "Fruit wt (g)", width: 100, summary: (v) => (v ? `${v} g` : v) },
  { key: "seedColor", label: "Seed color", width: 110, summary: (v) => v },
  { key: "seedWeight", label: "Seed wt (mg)", width: 100, summary: (v) => (v ? `${v} mg` : v) },
];

export const ALL_TRAIT_KEYS = TRAIT_COLUMN_DEFS.map((c) => c.key);

// Tag, mother, father and actions are always shown.
export const FIXED_COLUMNS = 4;
export const TAG_WIDTH = 210;
export const PARENT_WIDTH = 150;
export const ACTIONS_WIDTH = 150;

export const traitColumns = (keys = ALL_TRAIT_KEYS) => TRAIT_COLUMN_DEFS.filter((c) => keys.includes(c.key));
