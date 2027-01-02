// Pure helpers for the AI groups of a population (step 9, C4): what the URL may hold, and the words for a group.
// Everything from the server is shown as text; a group key is an opaque string that is only sent back.

export const MAX_GROUP_TRAITS = 6;
export const GROUPS_STEP = 8;
export const UNSURE = "unsure";
export const OTHER = "other";

const TRAITS_PARAM = /^[1-9]\d{0,8}(,[1-9]\d{0,8}){0,5}$/;
const KEY_PARAM = /^(unsure|other|\d{1,9}:\d{1,9}(,\d{1,9}:\d{1,9}){0,5})$/;

export const groupsPath = (projectId, populationId) =>
  `/app/projects/${encodeURIComponent(projectId)}/populations/${encodeURIComponent(populationId)}/groups`;

// ?traits=4,5&group=4:12,5:1&view=table. Anything else in the URL is ignored.
export function parseGroupView(params) {
  const traits = params.get("traits") ?? "";
  const group = params.get("group") ?? "";
  return {
    traitIds: TRAITS_PARAM.test(traits) ? [...new Set(traits.split(",").map(Number))] : null, // null: the server's default traits
    group: KEY_PARAM.test(group) ? group : null,
    view: params.get("view") === "table" ? "table" : "cards",
  };
}

// The chosen traits after one is switched, in the project's order.
// { ids } or { refused: "last" | "max" } when the switch cannot be made.
export function toggleTrait(traits, chosenIds, id) {
  const on = chosenIds.includes(id);
  if (on && chosenIds.length === 1) return { refused: "last" };
  if (!on && chosenIds.length >= MAX_GROUP_TRAITS) return { refused: "max" };
  const next = on ? chosenIds.filter((t) => t !== id) : [...chosenIds, id];
  return { ids: traits.map((t) => t.id).filter((t) => next.includes(t)) };
}

// "Purple" for a category; a scale or yes/no value needs its trait's name to mean anything: "Leaf damage: 3".
export const valueText = (trait, label) => {
  const text = label ?? "not known";
  return trait?.type === "category" && label ? text : `${trait?.name ?? "Trait"}: ${text}`;
};

export function groupTitle(group, traits) {
  if (group.key === UNSURE) return "Unsure";
  if (group.isOther || group.key === OTHER) return "Other small groups";
  return (group.values ?? []).map((v) => valueText(traits.find((t) => t.id === v.traitId), v.label)).join(" · ");
}

// "Fruit colour (3), Shape (1)": which traits the unsure plants lack.
export const missingLine = (unsure, traits) =>
  (unsure?.missingByTrait ?? [])
    .filter((m) => m.plantCount > 0)
    .map((m) => `${traits.find((t) => t.id === m.traitId)?.name ?? "Trait"} (${m.plantCount})`)
    .join(", ");

export const findGroup = (data, key) => (key === UNSURE ? { ...data.unsure, key: UNSURE } : data.groups.find((g) => g.key === key) ?? null);

// "confirmed" every value was typed or accepted by the breeder, "ai" at least one is only suggested, null no value at all.
export const plantState = (plant) => {
  const known = (plant.values ?? []).filter((v) => v.value !== null && v.value !== undefined);
  if (known.length === 0) return null;
  return known.every((v) => v.confirmed) ? "confirmed" : "ai";
};
