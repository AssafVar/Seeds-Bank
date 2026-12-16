import fs from "fs";
import path from "path";

// PR 6 rule: nothing deletes offline data. Sign-out and a 401 leave every
// user's database alone; the only deletions are of single items after the
// server answered. This pins the source so a later change has to be deliberate.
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

  it("nothing calls deleteDatabase", () => {
    const offenders = files.filter((f) => /deleteDatabase\s*\(/.test(fs.readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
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
});
