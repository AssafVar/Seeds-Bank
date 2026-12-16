// Files from public/ that webpack does not list, so the worker precaches them
// itself. The revision is the first 16 hex characters of the file's SHA-256;
// precacheRevisions.test.js fails when a file changes without its revision, so
// phones never keep a stale copy. Update with: shasum -a 256 public/<file> | cut -c1-16
export const EXTRA_PRECACHE = [
  { url: "/offline.html", revision: "0aae6cd389237f17" },
  { url: "/offline.js", revision: "0aee762f026cdf30" },
];
