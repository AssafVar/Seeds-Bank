import { groupsPath } from "./aiGroups";
import { plantsWord } from "./aiPopulation";

// The rows of the "From the AI" box on Home. The words are fixed client text built from a run's status and numbers.

export const HOME_AI_ROWS = 3;

// Waiting for the person first, then what went wrong, then results.
const ORDER = ["approval", "failed", "gaps", "ready"];

const aiPath = (run) => `/app/projects/${encodeURIComponent(run.projectId)}/populations/${encodeURIComponent(run.populationId)}/ai`;

export function aiRunKind(run) {
  switch (run?.status) {
    case "awaiting_approval":
      return "approval";
    case "failed":
      return "failed";
    case "done":
      return "ready";
    case "done_with_errors":
      // Not one plant could be checked: there are no groups to look at.
      return (run.scored ?? 0) > 0 ? "gaps" : "failed";
    default:
      return null;
  }
}

const TEXT = {
  approval: () => ({ title: "Check the traits", detail: "Scoring starts after you approve them." }),
  failed: () => ({ title: "The AI stopped with a problem", detail: "Nothing wrong was saved." }),
  gaps: (r) => ({ title: "Groups are ready, with gaps", detail: `${r.failed ?? 0} of ${plantsWord(r.total ?? 0)} could not be checked.` }),
  ready: (r) => ({ title: "Groups are ready", detail: `${r.scored ?? 0} of ${plantsWord(r.total ?? 0)} scored.` }),
};

// "Roma × Brandywine F2 · Spring 2027"
export function runPopulation(run) {
  const gen = run.kind && run.generation !== null && run.generation !== undefined ? `${run.kind}${run.generation}` : run.kind;
  const season = [run.season, run.year].filter(Boolean).join(" ");
  return [[run.lineName, gen].filter(Boolean).join(" "), season].filter(Boolean).join(" · ");
}

// The rows to show, most important first. `seen`: run ids this device no longer shows.
export function aiHomeRows(runs, seen = []) {
  return (Array.isArray(runs) ? runs : [])
    .map((run) => ({ run, kind: aiRunKind(run) }))
    .filter(({ run, kind }) => kind && !seen.includes(run.runId))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || String(b.run.finishedAt).localeCompare(String(a.run.finishedAt)))
    .map(({ run, kind }) => ({
      id: run.runId,
      kind,
      ...TEXT[kind](run),
      population: runPopulation(run),
      projectName: run.projectName,
      to: kind === "gaps" || kind === "ready" ? groupsPath(run.projectId, run.populationId) : aiPath(run),
    }));
}
