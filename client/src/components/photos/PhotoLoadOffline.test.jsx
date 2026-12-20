import { screen, waitFor } from "@testing-library/react";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { apiError, photos } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import PhotosProvider from "./PhotosProvider.jsx";
import PhotoViewer from "./PhotoViewer.jsx";
import ScorePhotoBlock from "./ScorePhotoBlock.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});

const auth = { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) };
const NOTE = "Needs signal. Photos will work again when you are back online.";

beforeEach(() => {
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.getProjectTraits.mockResolvedValue([]);
});
afterEach(resetConnectivity);

describe("photo lists that cannot load without signal", () => {
  it("ScorePhotoBlock: neutral Needs signal note offline, red error online, camera button stays", async () => {
    api.getPlantPhotos.mockRejectedValue(apiError(500, {}));
    renderWithProviders(
      <PhotosProvider>
        <ScorePhotoBlock userId="u1" projectId="p1" plant={{ plantId: "pl-1", tag: "A-014", photoCount: 1 }} trait={{ id: 7, name: "Vigor", type: "scale" }} date="2026-09-12" photoCount={1} session="s1" />
      </PhotosProvider>,
      auth
    );
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    goOffline();
    expect(screen.queryByText("Could not load photos.")).not.toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Add photo of A-014/ })).toBeInTheDocument();
    expect(screen.getByText("Photos you take now are saved on this phone.")).toBeInTheDocument();
    goOnline();
    expect(screen.queryByText("Photos you take now are saved on this phone.")).not.toBeInTheDocument();
    expect(screen.getByText("Could not load photos.")).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it("PhotoViewer list: neutral Needs signal note offline, red error with Try again online", async () => {
    api.getPlantPhotos.mockRejectedValue(apiError(500, {}));
    renderWithProviders(
      <PhotosProvider>
        <PhotoViewer userId="u1" projectId="p1" plantId="pl-1" tag="A-014" photoId={photos(3)[0].photoId} onClose={() => {}} onGone={() => {}} />
      </PhotosProvider>,
      auth
    );
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    goOffline();
    await waitFor(() => expect(screen.queryByText("Could not load photos.")).not.toBeInTheDocument());
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.queryByText("Photos you take now are saved on this phone.")).not.toBeInTheDocument();
    goOnline();
    expect(screen.getByText("Could not load photos.")).toBeInTheDocument();
  });
});
