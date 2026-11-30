// Turns the season board payload (GET /users/:id/fields) into SeasonGantt rows
// and links. Dates stay "YYYY-MM-DD..." strings; season.js reads them.
import { statusLabel } from "./fieldStatus.js";
import { pluralSubFields } from "./fieldFormat.js";
import { attentionText, rollupStatus } from "./season.js";

export const projectFieldsPath = (projectId) => `/app/projects/${encodeURIComponent(projectId)}/fields`;

// A field's page. A sub-field opens its parent's page with the sub-field picked.
export const fieldPagePath = (projectId, topFieldId, { fieldId, tab } = {}) => {
  const params = new URLSearchParams();
  if (tab) params.set("tab", tab);
  if (fieldId != null && fieldId !== topFieldId) params.set("sub", String(fieldId));
  const query = params.toString();
  return `${projectFieldsPath(projectId)}/${encodeURIComponent(topFieldId)}${query ? `?${query}` : ""}`;
};

const isOverdue = (f) => (f.attention || []).includes("harvest-overdue");

// The earliest date of a list ("YYYY-MM-DD" strings compare in date order).
const earliest = (dates) => dates.filter(Boolean).sort()[0] || null;
const latest = (dates) => dates.filter(Boolean).sort().slice(-1)[0] || null;

// One top-level field. A container has no dates of its own: its bar runs from
// the first sowing to the last harvest of its sub-fields.
export const topFieldRow = (field, { indent = false } = {}) => {
  const subs = field.subFields || [];
  const base = { id: `f-${field.id}`, label: field.name, indent, to: fieldPagePath(field.projectId, field.id) };
  if (field.isContainer) {
    const status = rollupStatus(subs);
    return {
      ...base,
      status,
      sub: subs.length ? `${statusLabel(status)} · ${pluralSubFields(subs.length)}` : "No sub-fields yet",
      sowing: earliest(subs.map((s) => s.sowingDate)),
      harvest: latest(subs.map((s) => s.harvestDate)),
      overdue: subs.some(isOverdue),
    };
  }
  return {
    ...base,
    status: field.status || "planning",
    sub: [statusLabel(field.status), field.variety].filter(Boolean).join(" · "),
    sowing: field.sowingDate,
    harvest: field.harvestDate,
    overdue: isOverdue(field),
  };
};

export const subFieldRow = (sub, parent) => ({
  id: `f-${sub.id}`,
  label: sub.name,
  sub: [statusLabel(sub.status), sub.variety].filter(Boolean).join(" · "),
  status: sub.status || "planning",
  sowing: sub.sowingDate,
  harvest: sub.harvestDate,
  overdue: isOverdue(sub),
  indent: true,
  to: fieldPagePath(parent.projectId, parent.id, { fieldId: sub.id, tab: "data" }),
});

// One project's board: each field, then its sub-fields indented under it.
export const projectBoardRows = (items = []) =>
  items.flatMap((f) => [topFieldRow(f), ...(f.subFields || []).map((s) => subFieldRow(s, f))]);

// Every project's board: a heading per project, its fields indented under it.
// Items arrive grouped by project, so a heading starts each run.
export const allFieldsBoardRows = (items = []) => {
  const rows = [];
  let current = null;
  items.forEach((f) => {
    if (f.projectId !== current) {
      current = f.projectId;
      rows.push({ id: `p-${f.projectId}-${rows.length}`, label: f.projectName, headingOnly: true, to: projectFieldsPath(f.projectId) });
    }
    rows.push(topFieldRow(f, { indent: true }));
  });
  return rows;
};

// "2 h", "1.5 h".
export const formatHours = (hours) => {
  const n = Number(hours);
  if (!Number.isFinite(n)) return "";
  return `${Number.isInteger(n) ? n : Number(n.toFixed(2))} h`;
};

// One line for a field's attention codes. A sown field missing both its
// sowing date and its variety gets one sentence, not two.
export const attentionLine = (codes = [], name) => {
  const both = codes.includes("no-sowing-date") && codes.includes("no-variety");
  const sentences = codes
    .filter((c) => !(both && (c === "no-sowing-date" || c === "no-variety")))
    .map((c) => attentionText(c, { name }))
    .filter(Boolean);
  if (both) sentences.push(`${name || "A field"} has no sowing date or variety`);
  return sentences.join(". ");
};
