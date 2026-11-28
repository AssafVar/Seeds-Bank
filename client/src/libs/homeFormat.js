import { pluralPlants } from "./pedigree";

export const greeting = (hour) => (hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");

export const greetingText = (hour, userName) => {
  const name = String(userName ?? "").trim();
  return name ? `${greeting(hour)}, ${name}` : greeting(hour);
};

export const pluralProjects = (n) => `${n} ${n === 1 ? "project" : "projects"}`;
export const pluralLines = (n) => `${n} ${n === 1 ? "line" : "lines"}`;
export const pluralPopulations = (n) => `${n} ${n === 1 ? "population" : "populations"}`;

// "Saturday 28 November · 3 projects, 524 plants"
export const summaryLine = (now, projectCount, plantCount) => {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" })
    .format(now)
    .replace(",", "");
  return `${day} · ${pluralProjects(projectCount)}, ${pluralPlants(plantCount)}`;
};

const UNITS = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

// "3 days ago", "yesterday", "just now". Dates the server sends as UTC.
export const relativeTime = (value, now = new Date()) => {
  const then = new Date(value);
  if (Number.isNaN(then.getTime())) return "";
  const seconds = Math.round((then.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return "just now";
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const [unit, size] = UNITS.find(([, s]) => abs >= s);
  return rtf.format(Math.trunc(seconds / size), unit);
};

const seasonLabel = (a) => [a.season, a.year].filter((x) => x !== null && x !== undefined && x !== "").join(" ");

// Title, detail line and link target for one recent-activity entry.
export const activityRow = (a) => {
  const pid = encodeURIComponent(a.projectId);
  const gen = a.kind && a.generation !== null && a.generation !== undefined ? `${a.kind}${a.generation}` : a.kind;
  if (a.type === "fieldLog") {
    const hours = a.hoursWorked ?? 0;
    return {
      title: `Logged ${hours} h on ${a.fieldName ?? "a field"}`,
      detail: a.projectName,
      to: `/app/projects/${pid}/fields`,
    };
  }
  const to = `/app/projects/${pid}/lines`;
  if (a.type === "population") {
    return {
      title: "New population",
      detail: [a.lineName, gen, seasonLabel(a), a.projectName].filter(Boolean).join(" · "),
      to,
    };
  }
  return {
    title: `Added plant ${a.tag}`,
    detail: [a.lineName, gen, a.projectName].filter(Boolean).join(" · "),
    to,
  };
};
