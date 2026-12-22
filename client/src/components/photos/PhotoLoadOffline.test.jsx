import { fireEvent, screen, waitFor } from "@testing-library/react";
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
// Deliberate change (PR 7e QA, spec section 6): the lists say this, with no Try again while offline.
const NOTE = "Photos need signal to load. Photos you take now are saved on this phone.";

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
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    goOnline();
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
    // Deliberate change (PR 7e, spec section 6): the viewer's list says exactly "Photos need signal to load."
    expect(screen.getByText("Photos need signal to load.")).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText("Photos you take now are saved on this phone.")).not.toBeInTheDocument();
    goOnline();
    // signal is back: it asks again by itself, and the server's answer is a real error
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    expect(api.getPlantPhotos).toHaveBeenCalledTimes(2);
  });

  it("PhotoViewer single photo: with no signal a picture that cannot load is a calm tile, not an error", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(2));
    renderWithProviders(
      <PhotosProvider>
        <PhotoViewer userId="u1" projectId="p1" plantId="pl-1" tag="A-014" photoId={photos(2)[0].photoId} photos={photos(2)} onClose={() => {}} onGone={() => {}} />
      </PhotosProvider>,
      auth
    );
    const images = await screen.findAllByRole("img");
    goOffline();
    // the browser could not fetch the picture
    fireEvent.error(images.find((i) => i.getAttribute("src")?.includes("http")) ?? images[0]);
    expect(await screen.findByText("This photo needs signal.")).toBeInTheDocument();
    expect(screen.queryByText("Could not load this photo")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("a login that has run out lists no photos (no server call) and says so calmly", async () => {
    renderWithProviders(
      <PhotosProvider>
        <ScorePhotoBlock userId="u1" projectId="p1" plant={{ plantId: "pl-1", tag: "A-014", photoCount: 1 }} trait={{ id: 7, name: "Vigor", type: "scale" }} date="2026-09-12" photoCount={1} session="s1" />
      </PhotosProvider>,
      { authValue: buildAuthValue({ activeUser: { userId: "u1", expired: true } }) }
    );
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400)); // the lazy wait of the Score session
    expect(api.getPlantPhotos).not.toHaveBeenCalled();
    expect(api.getPhotoUrls).not.toHaveBeenCalled();
    expect(screen.queryByText("Could not load photos.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Add photo of A-014/ })).toBeInTheDocument();
  });
});
