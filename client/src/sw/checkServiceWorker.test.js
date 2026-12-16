const { checkServiceWorker, readPrecacheList } = require("../../scripts/check-sw");

// Shaped like the built worker: the injected list (single quotes), then the
// worker's own list for public files, with unrelated code around them.
const worker = (built, extras = [{ url: "/offline.html", revision: "a" }, { url: "/offline.js", revision: "b" }]) =>
  `var x=[{a:1}];(function(e){})([].concat(n(${JSON.stringify(built).replace(/"/g, "'")}),n(de)));` +
  `var de=${JSON.stringify(extras)};`;
const good = [
  { revision: "abc", url: "/index.html" },
  { revision: null, url: "/static/js/main.1.js" },
];

describe("check-sw (CI check of the built worker)", () => {
  it("accepts a clean precache list and reads both lists", () => {
    expect(checkServiceWorker(worker(good))).toEqual([]);
    expect(readPrecacheList(worker(good)).map((e) => e.url)).toEqual([
      "/index.html",
      "/static/js/main.1.js",
      "/offline.html",
      "/offline.js",
    ]);
  });

  it("rejects an /api URL", () => {
    expect(checkServiceWorker(worker([...good, { revision: null, url: "/api/health" }])).join()).toMatch(/API URL/);
  });

  it("rejects a source map and the kill switch", () => {
    expect(checkServiceWorker(worker([...good, { revision: null, url: "/static/js/main.1.js.map" }])).join()).toMatch(/source map/);
    expect(checkServiceWorker(worker([...good, { revision: "1", url: "/service-worker.kill.js.txt" }])).join()).toMatch(/kill switch/);
  });

  it("requires the shell, offline.html and offline.js to be IN the parsed list, not merely mentioned", () => {
    expect(checkServiceWorker(worker([{ revision: null, url: "/static/x.js" }])).join()).toMatch(/index\.html/);
    expect(checkServiceWorker(worker(good, [{ url: "/offline.js", revision: "b" }])).join()).toMatch(/offline\.html/);
    const mentioned = worker(good, [{ url: "/offline.js", revision: "b" }]) + 'var s="/offline.html";';
    expect(checkServiceWorker(mentioned).join()).toMatch(/offline\.html/);
  });

  it("rejects an unreplaced placeholder and unreadable output", () => {
    expect(checkServiceWorker("precacheAndRoute(self.__WB_MANIFEST)").join()).toMatch(/placeholder/);
    expect(checkServiceWorker("nothing here").join()).toMatch(/Could not find/);
  });
});
