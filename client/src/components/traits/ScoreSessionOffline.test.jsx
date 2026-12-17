import { screen } from "@testing-library/react";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { plant, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import PhotosProvider from "../photos/PhotosProvider.jsx";
import ScoreSession from "./ScoreSession.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "createObservations", "deleteObservation", "getProjectTraits"]);
});

let mockAvailable = true;
jest.mock("../../hooks/useOfflineAvailable", () => ({
  __esModule: true,
  default: () => ({ available: mockAvailable, blocked: !mockAvailable, dismissWarning: () => {}, warningDismissed: false }),
}));

const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600 });
const plants = [plant({ plantId: "a", tag: "A-014", photoCount: 0 })];

const setup = () =>
  renderWithProviders(
    <PhotosProvider>
      <ScoreSession userId="u1" projectId="p1" trait={weight} plants={plants} date="2026-09-12" auto={false} capped={false} onExit={() => {}} populationNames={{}} />
    </PhotosProvider>,
    { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) }
  );

describe("Score session Offline chip", () => {
  beforeEach(() => {
    mockAvailable = true;
    api.getPlantPhotos.mockResolvedValue([]);
    api.getPhotoUrls.mockResolvedValue({ items: [] });
  });
  afterEach(resetConnectivity);

  it("shows beside the close button with no signal and goes when signal returns", () => {
    setup();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
    goOffline();
    const chip = screen.getByText("Offline");
    const close = screen.getByRole("button", { name: "Close scoring session" });
    expect(chip.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    goOnline();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
  });

  it("is not shown when this phone cannot keep offline data", () => {
    mockAvailable = false;
    setup();
    goOffline();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
  });
});
