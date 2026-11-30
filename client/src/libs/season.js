// Date math for the season views. Everything here works on calendar dates
// ("YYYY-MM-DD") in the local calendar, never on UTC midnight, so a date does
// not slide by a day in some time zones.

const DAY_MS = 86400000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-07-20" (or an ISO timestamp starting with it) -> a local Date, or null.
export const parseDateOnly = (value) => {
  if (typeof value !== "string") return null;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
};

export const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

// Whole days from a to b on the calendar (DST safe).
export const daysBetween = (a, b) =>
  Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS);

// "20 Jul" for a date-only string, "" when it is not a date.
export const formatShortDate = (value) => {
  const d = parseDateOnly(value);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : "";
};

const MIN_SPAN_DAYS = 90;

// The visible window of a season board: from the first of the earliest month
// to the first of the month after the latest date, at least MIN_SPAN_DAYS wide.
// Today always lies inside it. `rows` have `sowing` and `harvest` date strings.
export const seasonRange = (rows = [], today = new Date()) => {
  const t = startOfDay(today);
  const dates = [t];
  rows.forEach((r) => {
    [parseDateOnly(r.sowing), parseDateOnly(r.harvest)].forEach((d) => d && dates.push(d));
  });
  const min = dates.reduce((a, b) => (b < a ? b : a));
  const max = dates.reduce((a, b) => (b > a ? b : a));
  const start = new Date(min.getFullYear(), min.getMonth(), 1);
  let end = new Date(max.getFullYear(), max.getMonth() + 1, 1);
  while (daysBetween(start, end) < MIN_SPAN_DAYS) end = new Date(end.getFullYear(), end.getMonth() + 1, 1);
  return { start, end, totalDays: daysBetween(start, end) };
};

// Month labels with their left offset in percent.
export const monthTicks = (range) => {
  const ticks = [];
  let cursor = new Date(range.start);
  while (cursor < range.end) {
    ticks.push({
      label: MONTHS[cursor.getMonth()],
      key: `${cursor.getFullYear()}-${cursor.getMonth()}`,
      left: (daysBetween(range.start, cursor) / range.totalDays) * 100,
    });
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return ticks;
};

const pct = (range, date) => Math.min(100, Math.max(0, (daysBetween(range.start, date) / range.totalDays) * 100));

// Where the today line sits, 0 to 100.
export const todayOffset = (range, today = new Date()) => pct(range, startOfDay(today));

const MIN_BAR = 1.5;

// Bar position in percent, or null when the row has no dates. A sowing date
// without a harvest date runs to today (open ended); a harvest date alone is
// drawn as a marker.
export const barSpan = (row, range, today = new Date()) => {
  const sow = parseDateOnly(row.sowing);
  const har = parseDateOnly(row.harvest);
  if (!sow && !har) return null;
  const t = startOfDay(today);
  const from = sow || har;
  const to = har || (t > sow ? t : sow);
  const left = Math.min(pct(range, from), 100 - MIN_BAR);
  const right = Math.min(100, Math.max(pct(range, to), left + MIN_BAR));
  return { left, width: right - left, openEnded: !har };
};

// Percent of the season passed, or null when it cannot be told.
export const seasonProgress = (row, today = new Date()) => {
  if (row.status === "harvested") return 100;
  if (row.status === "planning" || !row.status) return 0;
  const sow = parseDateOnly(row.sowing);
  const har = parseDateOnly(row.harvest);
  if (!sow || !har) return null;
  const total = daysBetween(sow, har);
  if (total <= 0) return null;
  return Math.round(Math.min(100, Math.max(0, (daysBetween(sow, startOfDay(today)) / total) * 100)));
};

// The status of a container from its sub-fields.
export const rollupStatus = (children = []) => {
  if (!children.length) return "planning";
  const statuses = children.map((c) => c.status || "planning");
  if (statuses.every((s) => s === "harvested")) return "harvested";
  if (statuses.includes("growing")) return "growing";
  if (statuses.includes("sown")) return "sown";
  return "planning";
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The next dated thing on a field's calendar: an overdue harvest first, then
// the nearest upcoming harvest or sowing. `fields` carry name, status, dates.
export const nextEvent = (fields = [], today = new Date()) => {
  const t = startOfDay(today);
  const events = [];
  fields.forEach((f) => {
    if (f.status === "harvested") return;
    const har = parseDateOnly(f.harvestDate);
    const sow = parseDateOnly(f.sowingDate);
    if (har) events.push({ type: "harvest", name: f.name, date: f.harvestDate, days: daysBetween(t, har) });
    if (sow && (f.status === "planning" || !f.status) && daysBetween(t, sow) >= 0) {
      events.push({ type: "sowing", name: f.name, date: f.sowingDate, days: daysBetween(t, sow) });
    }
  });
  if (!events.length) return null;
  const overdue = events.filter((e) => e.type === "harvest" && e.days < 0).sort((a, b) => a.days - b.days);
  if (overdue.length) return overdue[0];
  const upcoming = events.filter((e) => e.days >= 0).sort((a, b) => a.days - b.days || a.type.localeCompare(b.type));
  return upcoming[0] || null;
};

export const nextEventText = (event) => {
  if (!event) return "";
  const noun = event.type === "harvest" ? "Harvest" : "Sowing";
  if (event.days < 0) return `${noun} overdue by ${plural(-event.days, "day")}`;
  if (event.days === 0) return `${noun} today`;
  return `${noun} in ${plural(event.days, "day")}`;
};

const ATTENTION_TEXT = {
  "harvest-overdue": (n) => `${n} is past its harvest date`,
  "harvest-soon": (n) => `${n} is due for harvest within 14 days`,
  "no-sowing-date": (n) => `${n} has no sowing date`,
  "no-variety": (n) => `${n} has no variety assigned`,
};

// A sentence for a server attention code; "" for a code this client does not know.
export const attentionText = (code, row) => {
  const make = ATTENTION_TEXT[code];
  return make ? make(row?.name || "A field") : "";
};

// "14 Jun", with the year when it is not this year's.
export const formatLogDate = (value, today = new Date()) => {
  const d = parseDateOnly(value);
  if (!d) return "";
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === today.getFullYear() ? base : `${base} ${d.getFullYear()}`;
};

// Today as "YYYY-MM-DD" in the local calendar, for a date input.
export const todayInputValue = (today = new Date()) =>
  `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
