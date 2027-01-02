// Which AI results this device no longer shows on Home (opened, or hidden with the X). Run ids only, never a name or
// a value (step 9, R-C5-3). Without browser storage the choice lasts until the page is reloaded.
export const AI_SEEN_KEY = "aiSeenRuns";
export const MAX_SEEN = 200;
const RUN_ID = /^[0-9a-f-]{1,64}$/i;

let memory = [];

export function readSeen() {
  let text;
  try {
    text = localStorage.getItem(AI_SEEN_KEY);
  } catch (e) {
    return memory; // storage is blocked
  }
  try {
    const list = JSON.parse(text ?? "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string" && RUN_ID.test(id)) : [];
  } catch (e) {
    return []; // damaged
  }
}

function write(list) {
  memory = list.slice(-MAX_SEEN);
  try {
    localStorage.setItem(AI_SEEN_KEY, JSON.stringify(memory));
  } catch (e) {
    // not kept; `memory` still applies until the page is reloaded
  }
}

export function markSeen(id) {
  if (!RUN_ID.test(String(id ?? ""))) return;
  write([...readSeen().filter((x) => x !== id), id]);
}

// Undo, or the run is going again (a retry keeps its id, and its new result is news).
export function unmarkSeen(id) {
  const list = readSeen();
  if (list.includes(id)) write(list.filter((x) => x !== id));
}
