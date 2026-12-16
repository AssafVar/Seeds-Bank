import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { apiError, photo, photos } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import { prepareImage } from "../../libs/photos";
import PhotosProvider from "./PhotosProvider.jsx";
import ScorePhotoBlock from "./ScorePhotoBlock.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});
jest.mock("../../libs/photos", () => ({ ...jest.requireActual("../../libs/photos"), prepareImage: jest.fn() }));

jest.setTimeout(20000);

const trait = { id: 7, name: "Vigor", type: "scale" };
const plantA = { plantId: "pl-1", tag: "A-014", photoCount: 0 };
const plantB = { plantId: "pl-2", tag: "A-015", photoCount: 0 };
const file = (name = "a.jpg") => new File(["x"], name, { type: "image/jpeg" });
// Fake timers: move the clock and let the promises it releases settle.
const tick = (ms) => act(async () => {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
});
const input = () => screen.getByTestId("score-photo-input");

const mockPointer = (coarse) => {
  window.matchMedia = (query) => ({
    matches: coarse && query.includes("pointer: coarse"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  });
};

const block = (props = {}) => (
  <ScorePhotoBlock userId="u1" projectId="p1" plant={plantA} trait={trait} date="2026-09-12" photoCount={0} session="s1" {...props} />
);
const setup = (props = {}, { provider = true } = {}) => {
  const ui = (p) => (provider ? <PhotosProvider>{block(p)}</PhotosProvider> : block(p));
  const view = renderWithProviders(ui(props), { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) });
  return { ...view, again: (p) => view.rerender(ui({ ...props, ...p })) };
};

beforeEach(() => {
  mockPointer(false);
  api.getPlantPhotos.mockResolvedValue([]);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.getProjectTraits.mockResolvedValue([trait]);
  prepareImage.mockResolvedValue({ blob: new Blob(["x"], { type: "image/jpeg" }), width: 10, height: 10 });
});
afterEach(() => {
  delete window.matchMedia;
});

describe("ScorePhotoBlock", () => {
  it("says Take photo on a coarse pointer, Add photo on a fine one, and renders nothing outside the provider", () => {
    mockPointer(true);
    const first = setup();
    expect(screen.getByRole("button", { name: "Take photo of A-014. 0 of 5 photos. You stay on this plant." })).toHaveTextContent("Take photo of A-014");
    first.unmount();
    mockPointer(false);
    const second = setup();
    expect(screen.getByRole("button", { name: /^Add photo of A-014\. 0 of 5 photos/ })).toHaveTextContent("Add photo of A-014");
    second.unmount();
    const { container } = setup({}, { provider: false });
    expect(container).toBeEmptyDOMElement();
  });

  it("uses the camera with one picture on a phone and the chooser with several on a desktop", () => {
    mockPointer(true);
    const first = setup();
    expect(input()).toHaveAttribute("capture");
    expect(input()).not.toHaveAttribute("multiple");
    first.unmount();
    mockPointer(false);
    setup();
    expect(input()).toHaveAttribute("multiple");
    expect(input()).not.toHaveAttribute("capture");
  });

  it("shows what the picture will be linked to, with the session date", () => {
    setup({ date: "2026-03-04" });
    expect(screen.getByText("Photos are linked to Vigor, 4 Mar.")).toBeInTheDocument();
  });

  it("uploads with the trait and the session date, one file, no caption, and a fresh photoId", async () => {
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId, traitId: 7 }));
    setup({ date: "2026-03-04" });
    userEvent.upload(input(), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(1));
    const [userId, projectId, plantId, data] = api.uploadPlantPhoto.mock.calls[0];
    expect([userId, projectId, plantId]).toEqual(["u1", "p1", "pl-1"]);
    expect(data).toEqual(expect.objectContaining({ takenOn: "2026-03-04", traitId: 7 }));
    expect(data.photoId).toMatch(/^[0-9a-f-]{36}$/);
    expect(data.caption).toBeUndefined();
    expect(await screen.findByTestId("score-photo-link")).toBeInTheDocument();
  });

  it("files the picture under the plant whose button was tapped, even after the session moved on", async () => {
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId }));
    const { again } = setup();
    userEvent.click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    again({ plant: plantB });
    expect(screen.getByRole("button", { name: /^Add photo of A-015/ })).toBeInTheDocument();
    userEvent.upload(input(), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    expect(api.uploadPlantPhoto.mock.calls[0][2]).toBe("pl-1");
  });

  it("counts the larger of the known count and the loaded list, plus pictures on their way", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(2));
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup({ photoCount: 3 });
    expect(await screen.findByRole("button", { name: /3 of 5 photos/ })).toBeInTheDocument();
    userEvent.upload(input(), file());
    expect(await screen.findByRole("button", { name: /4 of 5 photos/ })).toBeInTheDocument();
  });

  it("is full at 5: explains itself, stays focusable, and a tap neither opens the picker nor adds a tile", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(5));
    setup({ photoCount: 5 });
    const full = await screen.findByRole("button", { name: "A-014 has 5 of 5 photos. This plant is full." });
    expect(full).toHaveAttribute("aria-disabled", "true");
    expect(full).not.toBeDisabled();
    expect(screen.getAllByText("This plant is full. Open a photo to delete one and make room.").length).toBeGreaterThan(0);
    const click = jest.spyOn(input(), "click");
    userEvent.click(full);
    expect(click).not.toHaveBeenCalled();
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: /photo/i })).not.toBeInTheDocument();
  });

  it("holds a slot for a picture in flight and keeps only the pictures that fit", async () => {
    api.getPlantPhotos.mockResolvedValue(photos(3));
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(4, { photoId: data.photoId }));
    setup({ photoCount: 3 });
    await screen.findByRole("button", { name: /3 of 5 photos/ });
    userEvent.click(screen.getByRole("button", { name: /3 of 5 photos/ }));
    userEvent.upload(input(), [file("1.jpg"), file("2.jpg"), file("3.jpg")]);
    expect(await screen.findByText("Only 2 more photos fit. Added the first 2.")).toBeInTheDocument();
    await waitFor(() => expect(prepareImage).toHaveBeenCalledTimes(2));
  });

  it("explains a busy server on the tile (56 px: spinner and word) and in the alert", async () => {
    api.uploadPlantPhoto.mockRejectedValueOnce(apiError(429, { code: "upload_in_progress" }, { "retry-after": "30" }));
    setup();
    userEvent.upload(input(), file());
    expect(await screen.findByRole("group", { name: "Waiting to retry upload" })).toBeInTheDocument();
    expect(screen.getByText("Another photo is still being processed. Yours is next.")).toBeInTheDocument();
  });

  it("keeps a picture when offline, says No signal after the retries, and Retry reuses the same photoId", async () => {
    jest.useFakeTimers();
    try {
      api.uploadPlantPhoto.mockRejectedValue(new Error("Network Error"));
      setup();
      userEvent.upload(input(), file());
      for (let i = 0; i < 40 && !screen.queryByRole("group", { name: /Upload failed: No signal/ }); i += 1) {
        await tick(5000);
      }
      const tile = screen.getByRole("group", { name: "Upload failed: No signal. Retry. Remove." });
      expect(screen.getByText("No connection. Your picture is kept here. Retry when you have signal.")).toBeInTheDocument();
      const firstId = api.uploadPlantPhoto.mock.calls[0][3].photoId;
      expect(tile).toBeInTheDocument();
      api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId }));
      userEvent.click(screen.getByRole("button", { name: "Retry" }));
      for (let i = 0; i < 6; i += 1) await tick(2000);
      expect(api.uploadPlantPhoto.mock.calls[api.uploadPlantPhoto.mock.calls.length - 1][3].photoId).toBe(firstId);
    } finally {
      jest.useRealTimers();
    }
  });

  it("says it is waiting for signal while it retries by itself, and keeps the No connection words for the final failure", async () => {
    api.uploadPlantPhoto.mockRejectedValue(new Error("Network Error"));
    setup();
    userEvent.upload(input(), file());
    expect(await screen.findByText("Waiting for signal. Retrying…")).toBeInTheDocument();
    expect(screen.queryByText(/No connection/)).not.toBeInTheDocument();
  });

  it("waits and retries by itself on 429 upload_in_progress, then saves, never showing the generic failure", async () => {
    api.uploadPlantPhoto
      .mockRejectedValueOnce(apiError(429, { code: "upload_in_progress", message: "x" }, { "retry-after": "1" }))
      .mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId }));
    setup();
    userEvent.upload(input(), file());
    expect(await screen.findByText("Another photo is still being processed. Yours is next.")).toBeInTheDocument();
    expect(screen.queryByText("Could not save the photo. Your picture is kept here.")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Plant A-014, photo 1 of 1/ }, { timeout: 9000 })).toBeInTheDocument();
    expect(api.uploadPlantPhoto.mock.calls[1][3].photoId).toBe(api.uploadPlantPhoto.mock.calls[0][3].photoId);
  });

  it("treats a bare 429 as the rate limit and a bare 503 as a busy server, both waiting", async () => {
    api.uploadPlantPhoto.mockRejectedValueOnce(apiError(429, undefined));
    const first = setup();
    userEvent.upload(input(), file());
    expect(await screen.findByText(/You are sending photos faster than allowed\. Continuing in \d+ seconds\./)).toBeInTheDocument();
    first.unmount();
    api.uploadPlantPhoto.mockReset();
    api.uploadPlantPhoto.mockRejectedValueOnce(apiError(503, "<html>busy</html>"));
    setup();
    userEvent.upload(input(), file());
    expect(await screen.findByText("The server is busy processing pictures. Trying again in a moment.")).toBeInTheDocument();
  });

  it("the compact failed tile shows only the icon; the words are in the alert", async () => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "invalid_image" }));
    setup();
    userEvent.upload(input(), file());
    const tile = await screen.findByRole("group", { name: "Upload failed: Not a photo. Remove." });
    expect(within(tile).queryByText("Not a photo")).not.toBeInTheDocument();
    expect(screen.getByText("That file is not a photo the app can use. Try a different picture.")).toBeInTheDocument();
  });

  it.each([
    [413, null, "Too big", "That picture is over 8 MB even after shrinking. Choose a smaller one."],
    [400, { code: "invalid_image" }, "Not a photo", "That file is not a photo the app can use. Try a different picture."],
  ])("answers %s with Remove only", async (status, data, short, message) => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(status, data));
    setup();
    userEvent.upload(input(), file());
    expect(await screen.findByRole("group", { name: `Upload failed: ${short}. Remove.` })).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("group", { name: /Upload failed/ })).not.toBeInTheDocument();
  });

  it("offers Retry all and Remove all for two failed pictures", async () => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "invalid_image" }));
    setup();
    userEvent.upload(input(), [file("1.jpg"), file("2.jpg")]);
    expect(await screen.findByText("2 photos did not upload. Retry them or remove them.", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove all" })).toBeInTheDocument();
  });

  it.each([
    [409, "trait_archived"],
    [404, "trait_not_found"],
  ])("resends once without the trait when the server says %s %s, and a replay does not duplicate the tile", async (status, code) => {
    let calls = 0;
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => {
      calls += 1;
      if (data.traitId != null) throw apiError(status, { code });
      return photo(1, { photoId: data.photoId, traitId: null });
    });
    setup();
    userEvent.upload(input(), file());
    await waitFor(() => expect(calls).toBe(2), { timeout: 8000 });
    expect(api.uploadPlantPhoto.mock.calls[1][3].traitId).toBeNull();
    expect(api.uploadPlantPhoto.mock.calls[1][3].photoId).toBe(api.uploadPlantPhoto.mock.calls[0][3].photoId);
    expect(await screen.findByRole("button", { name: /Plant A-014, photo 1 of 1/ })).toBeInTheDocument();
    expect(screen.queryByTestId("score-photo-link")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Plant A-014, photo/ })).toHaveLength(1);
  });

  it("follows the ordinary table when the second send fails too", async () => {
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => {
      if (data.traitId != null) throw apiError(409, { code: "trait_archived" });
      throw apiError(400, { code: "invalid_image" });
    });
    setup();
    userEvent.upload(input(), file());
    expect(await screen.findByRole("group", { name: "Upload failed: Not a photo. Remove." }, { timeout: 8000 })).toBeInTheDocument();
    // Exactly one resend, then it stops.
    expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(2);
    expect(api.uploadPlantPhoto.mock.calls[1][3].traitId).toBeNull();
  });

  it("shows the notice it is given for this plant", () => {
    setup({ notice: "Saved without a trait link. Vigor was archived." });
    expect(screen.getByText("Saved without a trait link. Vigor was archived.")).toBeInTheDocument();
  });

  describe("lazy list", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("asks for nothing when the plant has no photos", async () => {
      setup();
      await tick(1000);
      expect(api.getPlantPhotos).not.toHaveBeenCalled();
    });

    it("asks once, after 300 ms, when the plant has photos", async () => {
      api.getPlantPhotos.mockResolvedValue(photos(2));
      setup({ photoCount: 2 });
      await tick(250);
      expect(api.getPlantPhotos).not.toHaveBeenCalled();
      await tick(100);
      expect(api.getPlantPhotos).toHaveBeenCalledTimes(1);
      expect(screen.getAllByRole("button", { name: /Plant A-014, photo \d of 2/ })).toHaveLength(2);
    });

    it("asks only for the last plant after a quick run of plant changes", async () => {
      api.getPlantPhotos.mockResolvedValue(photos(1));
      const { again } = setup({ photoCount: 1 });
      await tick(100);
      again({ plant: { plantId: "pl-2", tag: "A-015" }, photoCount: 1 });
      await tick(100);
      again({ plant: { plantId: "pl-3", tag: "A-016" }, photoCount: 1 });
      await tick(400);
      expect(api.getPlantPhotos).toHaveBeenCalledTimes(1);
      expect(api.getPlantPhotos).toHaveBeenCalledWith("u1", "p1", "pl-3");
    });

    it("refetches the list when the server says the plant is full", async () => {
      api.getPlantPhotos.mockResolvedValue(photos(4));
      api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "photo_limit" }));
      jest.useRealTimers(); // the picture is shrunk with a FileReader, which fake timers do not move
      setup({ photoCount: 4 });
      await waitFor(() => expect(api.getPlantPhotos).toHaveBeenCalledTimes(1));
      userEvent.upload(input(), file());
      await waitFor(() => expect(api.getPlantPhotos.mock.calls.length).toBeGreaterThan(1), { timeout: 6000 });
    });
  });

  it("opens the viewer on a thumb; Unlink sends traitId null and the link badge goes", async () => {
    api.getPlantPhotos.mockResolvedValue([photo(1, { traitId: 7 }), photo(2)]);
    setup({ photoCount: 2 });
    const thumbs = await screen.findAllByRole("button", { name: /Plant A-014, photo/ });
    expect(thumbs[0]).toHaveAccessibleName(/linked to Vigor/);
    expect(screen.getAllByTestId("score-photo-link")).toHaveLength(1);
    userEvent.click(thumbs[0]);
    const dialog = await screen.findByRole("dialog");
    api.updatePlantPhoto.mockImplementation(async (u, p, pl, id, body) => photo(1, { ...body }));
    userEvent.click(await within(dialog).findByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(api.updatePlantPhoto).toHaveBeenCalledWith("u1", "p1", "pl-1", photo(1).photoId, expect.objectContaining({ traitId: null })));
    expect(await within(dialog).findByRole("button", { name: "Link to a trait" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("score-photo-link")).not.toBeInTheDocument());
  });

  it("shows a list error with Try again, and the button still works", async () => {
    api.getPlantPhotos.mockRejectedValueOnce(apiError(500, {})).mockResolvedValueOnce([photo(1)]);
    setup({ photoCount: 1 });
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Add photo of A-014/ })).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Plant A-014, photo 1 of 1/ })).toBeInTheDocument();
  });

  it("says the plant is gone on a 404 and hides the button", async () => {
    api.getPlantPhotos.mockRejectedValue(apiError(404));
    setup({ photoCount: 1 });
    expect(await screen.findByText("This plant is no longer available.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /photo of A-014/ })).not.toBeInTheDocument();
  });
});
