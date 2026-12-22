import fs from "fs";
import path from "path";

// The offline states must work in every palette, so no colour value is written
// into them: colours come from the MUI theme.
const FILES = [
  "styles/offlineStyle.js",
  "components/offline",
  "hooks/useNeedsSignalAction.js",
  "libs/saveObservation.js",
  "components/traits/ScoreSession.jsx",
  "components/traits/PlantTraitsSection.jsx",
  "components/traits/ObservationForm.jsx",
  "hooks/useOfflineAvailable.js",
  "components/home/ReferenceTeasers.jsx",
  // PR 7d: prepare and start offline
  "components/home/OfflineHome.jsx",
  "components/traits/ScoreSetup.jsx",
  "pages/app/AppHomePage.jsx",
  "pages/projects/ScorePlantsPage.jsx",
  "routes/ProjectLayout.jsx",
  "hooks/useOfflineBundles.js",
  "libs/offlineBundles.js",
  "libs/bundleScoring.js",
  // PR 7e: install hint, Account section, photo markers, history rows
  "components/install",
  "components/account/AccountOffline.jsx",
  "components/photos/UploadTile.jsx",
  "components/traits/ObservationHistory.jsx",
  "hooks/usePersistenceDenied.js",
];

const listFiles = (target) => {
  const full = path.join(__dirname, "..", target);
  if (fs.statSync(full).isDirectory()) {
    return fs.readdirSync(full).filter((f) => !/\.test\./.test(f)).map((f) => path.join(full, f));
  }
  return [full];
};

describe("offline files", () => {
  it.each(FILES.flatMap(listFiles))("%s has no hard-coded colour", (file) => {
    const source = fs.readFileSync(file, "utf8");
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/\brgba?\(/);
  });
});
