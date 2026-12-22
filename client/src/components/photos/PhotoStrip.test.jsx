import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { apiError, photo, photos } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import { prepareImage } from "../../libs/photos";
import PhotosProvider from "./PhotosProvider.jsx";
import PhotoStrip from "./PhotoStrip.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});
jest.mock("../../libs/photos", () => ({ ...jest.requireActual("../../libs/photos"), prepareImage: jest.fn() }));

const plant = { plantId: "pl-1", tag: "A-014", photoCount: 0 };
const file = (name = "a.jpg") => new File(["x"], name, { type: "image/jpeg" });

const setup = (props = {}) => {
  const showToast = jest.fn();
  renderWithProviders(
    <PhotosProvider>
      <PhotoStrip userId="u1" projectId="p1" plant={plant} traits={[]} showToast={showToast} {...props} />
    </PhotosProvider>,
    { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) }
  );
  return { showToast };
};

beforeEach(() => {
  api.getPlantPhotos.mockResolvedValue([]);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.getProjectTraits.mockResolvedValue([]);
  prepareImage.mockResolvedValue({ blob: new Blob(["x"], { type: "image/jpeg" }), width: 10, height: 10, original: false });
});

describe("PhotoStrip", () => {
  it("shows the empty state with the add button and the helper line", async () => {
    setup();
    expect(await screen.findByText("No photos yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add photo to A-014" })).toHaveTextContent("Add a photo");
    expect(screen.getByText("Up to 5 photos per plant.")).toBeInTheDocument();
    expect(screen.getByLabelText("0 of 5 photos")).toBeInTheDocument();
  });

  it("lists the saved photos with the first as the cover, and counts them", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(3));
    setup();
    expect(await screen.findByLabelText("3 of 5 photos")).toBeInTheDocument();
    expect(screen.getByText("Cover")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add photo to A-014" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Plant A-014, photo \d of 3, 12 Sep/ })).toHaveLength(3);
  });

  it("uploads a chosen picture with a fresh photoId and today's date, then shows it saved", async () => {
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId }));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    const [, , plantId, data] = api.uploadPlantPhoto.mock.calls[0];
    expect(plantId).toBe("pl-1");
    expect(data.photoId).toMatch(/^[0-9a-f-]{36}$/);
    expect(data.takenOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await screen.findByLabelText("1 of 5 photos")).toBeInTheDocument();
    expect(await screen.findByText("Cover")).toBeInTheDocument();
  });

  it("shows the tile as uploading while the server works", async () => {
    let finish;
    api.uploadPlantPhoto.mockImplementation((u, p, pl, data) => new Promise((resolve) => { finish = () => resolve(photo(1, { photoId: data.photoId })); }));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    expect(await screen.findByRole("group", { name: /Uploading photo|Preparing photo|Saving photo|Waiting to upload/ })).toBeInTheDocument();
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    finish();
    expect(await screen.findByLabelText("1 of 5 photos")).toBeInTheDocument();
  });

  it("keeps a failed picture, says why, and Retry reuses the same photoId", async () => {
    api.uploadPlantPhoto
      .mockRejectedValueOnce(apiError(503, { code: "uploads_disabled", message: "off" }))
      .mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId }));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    const tile = await screen.findByRole("group", { name: "Upload failed: Paused. Retry. Remove." });
    expect(within(tile).getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("Photo uploads are switched off right now. Your picture is kept here. Try again later.")).toBeInTheDocument();
    const firstId = api.uploadPlantPhoto.mock.calls[0][3].photoId;

    userEvent.click(within(tile).getByRole("button", { name: "Retry upload" }));
    // The queue leaves 3 s between uploads (the server allows 20 a minute).
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(api.uploadPlantPhoto.mock.calls[1][3].photoId).toBe(firstId);
    expect(await screen.findByLabelText("1 of 5 photos")).toBeInTheDocument();
  });

  it("removes a failed picture", async () => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "invalid_image", message: "bad" }));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    const tile = await screen.findByRole("group", { name: "Upload failed: Not a photo. Remove." });
    expect(within(tile).queryByRole("button", { name: "Retry upload" })).not.toBeInTheDocument();
    userEvent.click(within(tile).getByRole("button", { name: "Remove failed photo" }));
    expect(screen.queryByRole("group", { name: /Upload failed/ })).not.toBeInTheDocument();
  });

  it.each([
    [400, { code: "invalid_image" }, "Not a photo", "That file is not a photo the app can use. Try a different picture.", false],
    [400, { code: "image_too_large" }, "Too many pixels", "That picture is too large (over 24 megapixels). Choose a smaller one.", false],
    [400, { code: "file_too_large" }, "Too big", "That picture is over 8 MB even after shrinking. Choose a smaller one.", false],
    [413, null, "Too big", "That picture is over 8 MB even after shrinking. Choose a smaller one.", false],
    [400, { code: "photo_limit" }, "Plant is full", "This plant already has 5 photos. Delete one to add another.", false],
    [400, { code: "quota_exceeded" }, "Project is full", "This project has reached its limit of 2,000 photos. Delete photos you no longer need.", false],
    [400, { code: "account_photo_limit" }, "Account is full", "Your account has reached its limit of 10,000 photos. Delete photos you no longer need.", false],
    [409, { code: "photo_id_conflict" }, "Failed", "Something went wrong saving that photo. Try again.", true],
    [404, null, "Plant gone", "This plant no longer exists.", false],
  ])("answers %s %j with %s", async (status, data, short, message, retry) => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(status, data ? { ...data, message: "x" } : undefined));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    const tile = await screen.findByRole("group", { name: new RegExp(`^Upload failed: ${short}`) }, { timeout: 4000 });
    expect(screen.getAllByText(message).length).toBeGreaterThan(0);
    expect(Boolean(within(tile).queryByRole("button", { name: "Retry upload" }))).toBe(retry);
  });

  it("retries a busy server by itself and keeps the tile waiting", async () => {
    api.uploadPlantPhoto.mockRejectedValueOnce(apiError(503, { code: "image_busy", message: "b" }, { "retry-after": "30" }));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    expect(await screen.findByRole("group", { name: "Waiting to retry upload" })).toBeInTheDocument();
    expect(screen.getByText("The server is busy processing pictures. Trying again in a moment.")).toBeInTheDocument();
    expect(screen.getByText(/Retrying in \d+ s/)).toBeInTheDocument();
  });

  // Deliberate change (PR 7e QA): a bare 500 (the dev proxy's answer while the API restarts) no longer
  // ends in "Failed" at once; the tile keeps waiting and retries by itself.
  it("keeps the tile waiting when the server answers a bare 500 while it restarts", async () => {
    api.uploadPlantPhoto.mockRejectedValueOnce(apiError(500, undefined));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    expect(await screen.findByRole("group", { name: "Waiting to retry upload" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Upload failed/ })).not.toBeInTheDocument();
  });

  it("says there is no signal for a network error", async () => {
    api.uploadPlantPhoto.mockRejectedValue(new Error("Network Error"));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    expect(await screen.findByRole("group", { name: "Waiting to retry upload" })).toBeInTheDocument();
    expect(screen.getByText("No connection. Your picture is kept here. Retry when you have signal.")).toBeInTheDocument();
  });

  it("refuses a file the browser cannot read, with the HEIC words", async () => {
    const { PhotoPrepareError } = jest.requireActual("../../libs/photos");
    prepareImage.mockRejectedValue(new PhotoPrepareError("heic_unsupported"));
    setup();
    await screen.findByText("No photos yet");
    userEvent.upload(screen.getByTestId("photo-input"), file("a.heic"));
    expect(await screen.findByRole("group", { name: "Upload failed: Can't read HEIC. Remove." })).toBeInTheDocument();
    expect(screen.getByText(/choose Most Compatible in Settings/)).toBeInTheDocument();
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
  });

  it("is full at 5: the add tile explains instead of opening, and the note shows", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(5));
    setup();
    expect(await screen.findByText("5 of 5, full")).toBeInTheDocument();
    const add = screen.getByRole("button", { name: "5 of 5 photos, this plant is full" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("This plant has 5 photos, the most it can hold. Delete one to add another.")).toBeInTheDocument();
    userEvent.upload(screen.getByTestId("photo-input"), file());
    await new Promise((r) => setTimeout(r, 50));
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
  });

  it("does not claim 5 saved photos when a failed one holds the last slot", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(4));
    api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "invalid_image", message: "x" }));
    setup();
    await screen.findByLabelText("4 of 5 photos");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    expect(await screen.findByText("Remove the failed photo to add another.")).toBeInTheDocument();
    expect(screen.queryByText(/the most it can hold/)).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Remove failed photo" }));
    expect(screen.queryByText("Remove the failed photo to add another.")).not.toBeInTheDocument();
  });

  it("says a retrying photo is still waiting when it holds the last slot", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(4));
    api.uploadPlantPhoto.mockRejectedValue(new Error("Network Error"));
    setup();
    await screen.findByLabelText("4 of 5 photos");
    userEvent.upload(screen.getByTestId("photo-input"), file());
    expect(await screen.findByText("A photo is still waiting to send. Add another once it is saved.")).toBeInTheDocument();
  });

  it("takes only the pictures that fit and says so", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(3));
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(4, { photoId: data.photoId }));
    const { showToast } = setup();
    await screen.findByLabelText("3 of 5 photos");
    userEvent.upload(screen.getByTestId("photo-input"), [file("1.jpg"), file("2.jpg"), file("3.jpg")]);
    expect(showToast).toHaveBeenCalledWith("Only 2 more photos fit. Added the first 2.", "info");
    await waitFor(() => expect(prepareImage).toHaveBeenCalledTimes(2));
  });

  it("shows a list error with Try again and keeps the add button", async () => {
    api.getPlantPhotos.mockRejectedValueOnce(apiError(500, {})).mockResolvedValueOnce([photo(1)]);
    setup();
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("1 of 5 photos")).toBeInTheDocument();
  });

  it("says the plant is gone on a 404 and hides the add tile", async () => {
    api.getPlantPhotos.mockRejectedValue(apiError(404));
    setup();
    expect(await screen.findByText("This plant is no longer available.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add photo/ })).not.toBeInTheDocument();
  });

  it("opens the viewer on a photo", async () => {
    api.getPlantPhotos.mockResolvedValue([photo(1, { caption: "weak leaves" }), photo(2)]);
    setup();
    const tiles = await screen.findAllByRole("button", { name: /Plant A-014, photo/ });
    userEvent.click(tiles[1]);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
  });
});
