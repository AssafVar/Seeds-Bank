import { screen } from "@testing-library/react";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { apiError } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import PhotosProvider from "./PhotosProvider.jsx";
import PhotoStrip from "./PhotoStrip.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});

describe("PhotoStrip load failure while offline", () => {
  afterEach(resetConnectivity);

  it("shows the neutral Needs signal note, not the red error, and the red error online", async () => {
    api.getPlantPhotos.mockRejectedValue(apiError(500, {}));
    api.getPhotoUrls.mockResolvedValue({ items: [] });
    api.getProjectTraits.mockResolvedValue([]);
    renderWithProviders(
      <PhotosProvider>
        <PhotoStrip userId="u1" projectId="p1" plant={{ plantId: "pl-1", tag: "A-014", photoCount: 0 }} traits={[]} showToast={() => {}} />
      </PhotosProvider>,
      { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) }
    );
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    goOffline();
    expect(screen.queryByText("Could not load photos.")).not.toBeInTheDocument();
    expect(screen.getByText("Photos need signal to load. Photos you take now are saved on this phone.")).toBeInTheDocument();
    goOnline();
    expect(screen.getByText("Could not load photos.")).toBeInTheDocument();
  });
});
