#!/usr/bin/env node
// CI check for the built service worker (run after `npm run build`).
// Fails when build/service-worker.js is missing, when the precache list cannot
// be read, or when the list holds an /api URL, a source map or the kill switch,
// or lacks the shell, /offline.html or /offline.js.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// The built worker holds its precache lists as array literals of
// { revision, url } objects: the one the build injected (hashed bundles, index.html)
// and the one for public files (offline.html, offline.js). Find every such array,
// parse it, and return all entries.
function readPrecacheList(source) {
  const entries = [];
  let from = source.indexOf("[{");
  while (from >= 0) {
    let depth = 0;
    let end = -1;
    for (let i = from; i < source.length; i += 1) {
      if (source[i] === "[") depth += 1;
      else if (source[i] === "]") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) break;
    try {
      const list = vm.runInNewContext(`(${source.slice(from, end + 1)})`);
      list.forEach((e) => {
        if (e && typeof e.url === "string" && "revision" in e) entries.push(e);
      });
    } catch (e) {
      // not a precache list (code that happens to start with "[{")
    }
    from = source.indexOf("[{", end);
  }
  if (entries.length === 0) throw new Error("Could not find the precache list in service-worker.js");
  return entries;
}

// Returns a list of problems (empty when fine).
function checkServiceWorker(source) {
  const problems = [];
  if (source.includes("__WB_MANIFEST")) problems.push("The precache placeholder was not replaced by the build.");
  let entries;
  try {
    entries = readPrecacheList(source);
  } catch (e) {
    return [...problems, e.message];
  }
  const urls = entries.map((e) => e.url);
  urls.forEach((url) => {
    if (/^\/?api(\/|$)/.test(url) || url.includes("/api/")) problems.push(`Precache list contains an API URL: ${url}`);
    if (/\.map(\?|$)/.test(url)) problems.push(`Precache list contains a source map: ${url}`);
    if (/kill/.test(url)) problems.push(`Precache list contains the kill switch: ${url}`);
  });
  ["/index.html", "/offline.html", "/offline.js"].forEach((required) => {
    if (!urls.includes(required)) problems.push(`Precache list does not contain ${required}.`);
  });
  return problems;
}

function main() {
  const file = path.join(__dirname, "..", "build", "service-worker.js");
  if (!fs.existsSync(file)) {
    console.error("build/service-worker.js is missing.");
    process.exit(1);
  }
  const problems = checkServiceWorker(fs.readFileSync(file, "utf8"));
  if (problems.length) {
    problems.forEach((p) => console.error(`FAIL: ${p}`));
    process.exit(1);
  }
  console.log("service-worker.js: precache list OK");
}

if (require.main === module) main();
module.exports = { readPrecacheList, checkServiceWorker };
