import fs from "fs";
import path from "path";
import vm from "vm";

const source = fs.readFileSync(path.join(__dirname, "../../public/service-worker.kill.js.txt"), "utf8");

// Runs the kill-switch file against a fake worker scope and returns it.
function runKillSwitch({ cacheNames, windows = [] }) {
  const handlers = {};
  const deleted = [];
  const scope = {
    addEventListener: (type, fn) => {
      handlers[type] = fn;
    },
    skipWaiting: jest.fn(),
    registration: { unregister: jest.fn().mockResolvedValue(true) },
    clients: { matchAll: jest.fn().mockResolvedValue(windows) },
  };
  const caches = {
    keys: jest.fn().mockResolvedValue(cacheNames),
    delete: jest.fn(async (name) => {
      deleted.push(name);
      return true;
    }),
  };
  vm.runInNewContext(source, { self: scope, caches });
  return { handlers, scope, caches, deleted };
}

describe("service worker kill switch", () => {
  it("takes over at once on install", () => {
    const { handlers, scope } = runKillSwitch({ cacheNames: [] });
    handlers.install();
    expect(scope.skipWaiting).toHaveBeenCalled();
  });

  it("on activate deletes our caches, unregisters and reloads open pages", async () => {
    const client = { url: "https://example.org/app", navigate: jest.fn() };
    const { handlers, scope, deleted } = runKillSwitch({
      cacheNames: ["workbox-precache-v2-https://example.org/", "sb-extra", "someone-elses-cache"],
      windows: [client],
    });
    let work;
    handlers.activate({ waitUntil: (p) => { work = p; } });
    await work;
    expect(deleted).toEqual(["workbox-precache-v2-https://example.org/", "sb-extra"]);
    expect(scope.registration.unregister).toHaveBeenCalled();
    expect(client.navigate).toHaveBeenCalledWith("https://example.org/app");
  });

  it("never touches IndexedDB (the unsent queue must survive)", () => {
    expect(source).not.toMatch(/indexedDB|deleteDatabase|openDB|IDB/);
  });
});
