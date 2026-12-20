import fs from "fs";
import path from "path";

// Source-level rules for the sync code (PR 7a security controls 23 and 26): nothing
// from the phone's store or the server is written into the page as HTML, and nothing
// logs queue items, tokens or ids.
const SRC = path.join(__dirname, "..");
const FILES = [
  "libs/offlineQueue.js",
  "libs/offlineStore.js",
  "libs/offlineStorage.js",
  "libs/offlineSenders.js",
  "libs/offlineAccountData.js",
  "libs/syncLoop.js",
  "libs/syncState.js",
  "libs/clientId.js",
  "libs/saveObservation.js",
  "libs/photoUploadQueue.js",
  "components/photos/PhotosProvider.jsx",
  "components/photos/UploadTile.jsx",
  "hooks/useScorePhotos.js",
  "components/traits/ScoreSession.jsx",
  "components/traits/PlantTraitsSection.jsx",
  "components/traits/ObservationForm.jsx",
  "hooks/useOfflineData.js",
  "hooks/useItemsWaitingForExpiredUser.js",
  "shell/useSignOut.js",
  ...fs.readdirSync(path.join(SRC, "components/offline")).filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f) && f !== "offlineDataHarness.jsx").map((f) => `components/offline/${f}`),
];

describe("sync source files", () => {
  it("scans the files it should", () => {
    expect(FILES.length).toBeGreaterThan(20);
    expect(FILES).toEqual(expect.arrayContaining(["libs/syncLoop.js", "components/offline/SyncSheet.jsx", "components/offline/OfflineDataProvider.jsx"]));
  });

  it.each(FILES)("%s never logs", (rel) => {
    expect(fs.readFileSync(path.join(SRC, rel), "utf8")).not.toMatch(/\bconsole\./);
  });

  it.each(FILES)("%s writes no HTML from data", (rel) => {
    expect(fs.readFileSync(path.join(SRC, rel), "utf8")).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML|insertAdjacentHTML/);
  });

  it.each(FILES.filter((f) => f !== "libs/offlineQueue.js"))("%s does not touch localStorage or sessionStorage", (rel) => {
    expect(fs.readFileSync(path.join(SRC, rel), "utf8")).not.toMatch(/(local|session)Storage/);
  });

  it("the photo queue keeps pictures only through its store (no direct IndexedDB, no object URLs, no token in the upload path)", () => {
    const queue = fs.readFileSync(path.join(SRC, "libs/photoUploadQueue.js"), "utf8");
    expect(queue).not.toMatch(/indexedDB|openDB|createObjectURL/);
    const provider = fs.readFileSync(path.join(SRC, "components/photos/PhotosProvider.jsx"), "utf8");
    expect(provider).toMatch(/skipAuthRedirect: true/);
    expect(provider).not.toMatch(/indexedDB|openDB|createObjectURL|token/);
  });

  it("the queue uses localStorage for one thing only: a timestamp ping between tabs (never an id, token or value)", () => {
    const source = fs.readFileSync(path.join(SRC, "libs/offlineQueue.js"), "utf8");
    expect(source.match(/(local|session)Storage/g)).toHaveLength(1);
    expect(source).toMatch(/localStorage\.setItem\(PING_KEY, String\(now\(\)\)\)/);
  });
});
