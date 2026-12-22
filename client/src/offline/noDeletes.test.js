import fs from "fs";
import path from "path";

// Rule: nothing deletes offline data. Sign-out, a 401, an expired login, the
// 30 day sweep and "Free space" leave every user's database alone; the only
// deletions are of single items or single bundles, by key, after the server
// answered or the person chose. ONE deliberate exception (PR 7a, user answer 4):
// when the server confirms an account is deleted, that user's OWN database goes.
// It lives in libs/offlineAccountData.js, is called only from the offline data
// provider, and is pinned here so a later change has to be deliberate.
const SRC = path.join(__dirname, "..");

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(js|jsx)$/.test(entry.name) && !/\.test\.jsx?$/.test(entry.name) && !full.includes("test-utils") ? [full] : [];
  });
}

describe("offline data is never wiped by code", () => {
  const files = walk(SRC);
  it("scans real source files", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  const read = (f) => fs.readFileSync(f, "utf8");
  const rel = (f) => path.relative(SRC, f).split(path.sep).join("/");
  const EXCEPTION = "libs/offlineAccountData.js";

  it("only the account-delete helper calls deleteDatabase", () => {
    const offenders = files.filter((f) => /deleteDatabase\s*\(/.test(read(f))).map(rel);
    expect(offenders).toEqual([EXCEPTION]);
  });

  it("the helper deletes one database, named from one user id, and nothing else", () => {
    const source = read(path.join(SRC, EXCEPTION));
    expect(source.match(/deleteDatabase\s*\(/g)).toHaveLength(1);
    expect(source).toMatch(/deleteDatabase\(dbNameFor\(userId\)\)/);
    expect(source).toMatch(/isValidUserId\(userId\)/);
    expect(source).not.toMatch(/\.clear\s*\(/);
  });

  it("only the offline data provider (after a confirmed account delete) imports the helper", () => {
    const importers = files.filter((f) => /offlineAccountData/.test(read(f)) && rel(f) !== EXCEPTION).map(rel);
    expect(importers).toEqual(["components/offline/OfflineDataProvider.jsx"]);
  });

  it("only the account-delete screen asks the provider to remove its own data", () => {
    const callers = files.filter((f) => /removeOwnData\s*\(/.test(read(f))).map(rel).sort();
    expect(callers).toEqual(["components/account/AccountDelete.jsx"]);
  });

  it("sign-out, the loop, the queue and the 401 handler have no way to reach the helper", () => {
    ["shell/useSignOut.js", "components/AuthProvider.js", "services/serverCalls.js", "libs/syncLoop.js", "libs/offlineQueue.js", "libs/offlineStore.js", "libs/offlineSenders.js"].forEach((f) => {
      expect(read(path.join(SRC, f))).not.toMatch(/offlineAccountData|deleteOwnOfflineDatabase|removeOwnData|deleteDatabase/);
    });
  });

  it("nobody lists databases (no registry of other users on this phone)", () => {
    const offenders = files.filter((f) => /indexedDB\.databases|\.databases\s*\(/.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("the IndexedDB adapter deletes only by key (no clear, no argument-less delete)", () => {
    const adapter = files.filter((f) => /offlineStore\.js$/.test(f));
    expect(adapter).toHaveLength(1);
    expect(read(adapter[0])).not.toMatch(/\.delete\(\s*\)/);
  });

  it("the IndexedDB adapter never clears a whole store", () => {
    const adapter = files.filter((f) => /offlineStore\.js$/.test(f));
    expect(adapter).toHaveLength(1);
    expect(fs.readFileSync(adapter[0], "utf8")).not.toMatch(/\.clear\s*\(/);
  });

  it("the auth provider and the 401 handler never mention IndexedDB", () => {
    ["components/AuthProvider.js", "services/serverCalls.js"].forEach((rel) => {
      expect(fs.readFileSync(path.join(SRC, rel), "utf8")).not.toMatch(/indexedDB|offlineStore|openForUser/i);
    });
  });

  it("the bundle code (prepare, sweep, remove) only deletes one bundle by key, through the store", () => {
    ["libs/offlineBundles.js", "libs/bundleScoring.js", "hooks/useOfflineBundles.js", "components/offline/PopulationOfflineCard.jsx", "components/offline/UseOfflineSection.jsx", "components/offline/FreeSpaceDialog.jsx", "components/home/OfflineHome.jsx"].forEach((f) => {
      const source = fs.readFileSync(path.join(SRC, f), "utf8");
      expect(source).not.toMatch(/deleteDatabase|indexedDB|removeItem|discard\s*\(/);
    });
    const manager = fs.readFileSync(path.join(SRC, "libs/offlineBundles.js"), "utf8");
    expect(manager.match(/deleteBundle\(/g)).toHaveLength(3); // the sweep, Remove and Remove all (Account), each by key through the store
  });

  it("Remove all (Account) touches only prepared copies, and only the Account section (through the hook) asks for it", () => {
    const manager = fs.readFileSync(path.join(SRC, "libs/offlineBundles.js"), "utf8");
    const removeAll = manager.slice(manager.indexOf("async removeAll()"), manager.indexOf("// Start-up sweep"));
    expect(removeAll).toMatch(/store\.listBundles\(\)/);
    expect(removeAll).toMatch(/store\.deleteBundle\(/);
    expect(removeAll).not.toMatch(/removeItem|discard|getBlob|deleteDatabase|\.clear\(/);
    const callers = files.filter((f) => /\.removeAll\s*\(/.test(read(f))).map(rel).sort();
    expect(callers).toEqual(["components/account/AccountOffline.jsx", "hooks/useOfflineBundles.js"]); // the hook only forwards to the manager
  });

  it("the removal notices live in the user's own meta store and are written by key only", () => {
    const adapter = fs.readFileSync(path.join(SRC, "libs/offlineStore.js"), "utf8");
    expect(adapter).toMatch(/get\("meta", "removalNotices"\)/);
    expect(adapter).not.toMatch(/\.delete\(\s*"removalNotices"/);
  });

  it("no new offline file stores a token or lists other users", () => {
    ["libs/offlineBundles.js", "libs/bundleScoring.js", "hooks/useOfflineBundles.js"].forEach((f) => {
      const source = fs.readFileSync(path.join(SRC, f), "utf8");
      expect(source).not.toMatch(/localStorage|sessionStorage|\.token|Authorization|databases\s*\(/);
    });
  });
});
