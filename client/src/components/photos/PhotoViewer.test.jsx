import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { apiError, photo, photos } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import PhotosProvider from "./PhotosProvider.jsx";
import PhotoViewer from "./PhotoViewer.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});

const traits = [
  { id: 7, name: "Fruit color", archived: false },
  { id: 8, name: "Old trait", archived: true },
];

const setup = (props = {}) => {
  const onClose = jest.fn();
  const onGone = jest.fn();
  renderWithProviders(
    <PhotosProvider>
      <PhotoViewer userId="u1" projectId="p1" plantId="pl-1" tag="A-014" photoId={photo(2).photoId} photos={photos(3)} onClose={onClose} onGone={onGone} {...props} />
    </PhotosProvider>,
    { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) }
  );
  return { onClose, onGone };
};

beforeEach(() => {
  api.getProjectTraits.mockResolvedValue(traits);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.getPlantPhotos.mockResolvedValue(photos(3));
  api.updatePlantPhoto.mockImplementation(async (u, p, pl, id, body) => ({ ...photos(3).find((x) => x.photoId === id), ...body }));
});

describe("PhotoViewer", () => {
  it("opens at the chosen photo with the position, details and close focus", async () => {
    setup();
    expect(screen.getByRole("heading", { name: "A-014" })).toBeInTheDocument();
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByLabelText(/Date taken/)).toHaveValue("2026-09-12");
    expect(screen.getByText(/Added Sep 12, .* · 1600 x 1200 · 380 KB/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close photo viewer" })).toHaveFocus();
    expect(screen.queryByText("This is the cover photo.")).not.toBeInTheDocument();
  });

  it("moves with the arrows and the keys, and hides the arrow at each end", async () => {
    setup();
    userEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(await screen.findByText("3 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next photo" })).not.toBeInTheDocument();
    userEvent.keyboard("{Home}");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    expect(screen.getByText("This is the cover photo.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Previous photo" })).not.toBeInTheDocument();
    userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByText("2 of 3")).toBeInTheDocument();
    userEvent.keyboard("{End}");
    expect(await screen.findByText("3 of 3")).toBeInTheDocument();
  });

  it("hides both arrows for a single photo", () => {
    setup({ photos: [photo(1)], photoId: photo(1).photoId });
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Next photo|Previous photo/ })).not.toBeInTheDocument();
  });

  it("saves the date and caption as one full replace and says Saved", async () => {
    setup();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    userEvent.type(screen.getByLabelText("Caption"), "weak leaves");
    expect(save).toBeEnabled();
    expect(api.updatePlantPhoto).not.toHaveBeenCalled();
    userEvent.click(save);
    await waitFor(() => expect(api.updatePlantPhoto).toHaveBeenCalledWith("u1", "p1", "pl-1", photo(2).photoId, { takenOn: "2026-09-12", caption: "weak leaves", traitId: null }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps showing Saved after the server's copy replaces the photo", async () => {
    setup();
    userEvent.type(screen.getByLabelText("Caption"), "fresh");
    userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByLabelText("Caption")).toHaveValue("fresh");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("puts a thumbnail under the large picture while it loads, with no referrer sent", async () => {
    setup();
    const thumb = document.querySelector('img[src="https://store/thumb-2"]');
    expect(thumb).toBeInTheDocument();
    expect(thumb).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(await screen.findByAltText("Plant A-014, photo 2 of 3, 12 Sep")).toHaveAttribute("referrerpolicy", "no-referrer");
  });

  it("Cancel puts the saved values back", () => {
    setup();
    userEvent.type(screen.getByLabelText("Caption"), "oops");
    userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Caption")).toHaveValue("");
    expect(api.updatePlantPhoto).not.toHaveBeenCalled();
  });

  it("refuses a future date without calling the server", async () => {
    setup();
    fireEvent.change(screen.getByLabelText(/Date taken/), { target: { value: "2999-01-01" } });
    userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Pick a date up to today.")).toBeInTheDocument();
    expect(api.updatePlantPhoto).not.toHaveBeenCalled();
  });

  it("shows the caption counter from 160 characters", () => {
    setup();
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "x".repeat(182) } });
    expect(screen.getByText("182 / 200")).toBeInTheDocument();
  });

  it("saves a dirty photo before moving on, and stays when the save fails", async () => {
    api.updatePlantPhoto.mockRejectedValueOnce(apiError(500, {}));
    setup();
    userEvent.type(screen.getByLabelText("Caption"), "keep me");
    userEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(await screen.findByText("Could not save changes. Try again.")).toBeInTheDocument();
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Caption")).toHaveValue("keep me");

    userEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(await screen.findByText("3 of 3")).toBeInTheDocument();
    expect(api.updatePlantPhoto).toHaveBeenCalledTimes(2);
  });

  it("saves before closing, and stays open if that fails", async () => {
    api.updatePlantPhoto.mockRejectedValueOnce(apiError(500, {}));
    const { onClose } = setup();
    userEvent.type(screen.getByLabelText("Caption"), "x");
    userEvent.click(screen.getByRole("button", { name: "Close photo viewer" }));
    expect(await screen.findByText("Could not save changes. Try again.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    userEvent.click(screen.getByRole("button", { name: "Close photo viewer" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("links a trait from the active ones only, and unlinks at once", async () => {
    setup();
    userEvent.click(screen.getByRole("button", { name: "Link to a trait" }));
    fireEvent.mouseDown(screen.getByRole("button", { name: /Trait/ }));
    const list = await screen.findByRole("listbox");
    expect(await within(list).findByRole("option", { name: "Fruit color" })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: "None" })).toBeInTheDocument();
    expect(within(list).queryByRole("option", { name: /Old trait/ })).not.toBeInTheDocument();
    userEvent.click(within(list).getByRole("option", { name: "Fruit color" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(screen.getByText("Fruit color, 12 Sep")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updatePlantPhoto).toHaveBeenCalledWith("u1", "p1", "pl-1", photo(2).photoId, expect.objectContaining({ traitId: 7 })));
    await screen.findByText("Saved");

    userEvent.click(await screen.findByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(api.updatePlantPhoto).toHaveBeenLastCalledWith("u1", "p1", "pl-1", photo(2).photoId, expect.objectContaining({ traitId: null })));
    expect(await screen.findByRole("button", { name: "Link to a trait" })).toBeInTheDocument();
  });

  it("marks an archived linked trait", async () => {
    setup({ photos: [photo(1, { traitId: 8 }), photo(2), photo(3)], photoId: photo(1).photoId });
    expect(await screen.findByText("Old trait (archived)")).toBeInTheDocument();
  });

  it.each([
    [{ code: "trait_not_found", message: "x" }, 400, "That trait no longer exists. Pick another or unlink."],
    [{ code: "trait_archived", message: "x" }, 400, "That trait is archived and cannot be linked. Pick another."],
  ])("explains %j", async (data, status, text) => {
    api.updatePlantPhoto.mockRejectedValueOnce(apiError(status, data));
    setup({ photos: [photo(1, { traitId: 7 }), photo(2), photo(3)], photoId: photo(1).photoId });
    userEvent.click(await screen.findByRole("button", { name: "Unlink" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("says a photo that is already gone was deleted, and removes it", async () => {
    api.updatePlantPhoto.mockRejectedValueOnce(apiError(404));
    setup();
    userEvent.type(screen.getByLabelText("Caption"), "x");
    userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This photo was already deleted.")).toBeInTheDocument();
    expect(await screen.findByText(/of 2$/)).toBeInTheDocument();
  });

  it("asks before deleting, with the exact words, and moves on to the next photo", async () => {
    api.getPlantPhotos.mockResolvedValue([photo(1), photo(3)]);
    api.deletePlantPhoto.mockResolvedValue();
    setup();
    userEvent.click(screen.getAllByRole("button", { name: "Delete photo" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "Delete this photo?" });
    expect(within(dialog).getByText("This permanently deletes the photo of A-014 from Sep 12. This cannot be undone.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(api.deletePlantPhoto).not.toHaveBeenCalled();
    userEvent.click(within(dialog).getByRole("button", { name: "Delete photo" }));
    await waitFor(() => expect(api.deletePlantPhoto).toHaveBeenCalledWith("u1", "p1", "pl-1", photo(2).photoId));
    // the new list comes from the server, which decides the cover
    expect(await screen.findByText("2 of 2")).toBeInTheDocument();
    expect(api.getPlantPhotos).toHaveBeenCalled();
  });

  it("closes the viewer after the last photo is deleted", async () => {
    api.getPlantPhotos.mockResolvedValue([]);
    api.deletePlantPhoto.mockResolvedValue();
    const { onClose } = setup({ photos: [photo(1)], photoId: photo(1).photoId });
    userEvent.click(screen.getAllByRole("button", { name: "Delete photo" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "Delete this photo?" });
    userEvent.click(within(dialog).getByRole("button", { name: "Delete photo" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("keeps everything and says so when the delete fails", async () => {
    api.deletePlantPhoto.mockRejectedValue(apiError(500, {}));
    const { onClose } = setup();
    userEvent.click(screen.getAllByRole("button", { name: "Delete photo" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "Delete this photo?" });
    userEvent.click(within(dialog).getByRole("button", { name: "Delete photo" }));
    expect(await screen.findByText("Could not delete the photo. Nothing was changed.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  describe("links", () => {
    const soon = () => new Date(Date.now() + 5000).toISOString();

    it("uses the links that came with the list and asks for none while they are fresh", async () => {
      setup();
      await new Promise((r) => setTimeout(r, 100));
      expect(api.getPhotoUrls).not.toHaveBeenCalled();
    });

    it("renews links about to expire in one request for the neighbours, at the display size", async () => {
      api.getPhotoUrls.mockImplementation(async (u, p, { photoIds }) => ({ items: photoIds.map((photoId) => ({ photoId, url: `https://store/new-${photoId}`, expiresAt: new Date(Date.now() + 60000).toISOString() })) }));
      setup({ photos: photos(3).map((p) => ({ ...p, urlExpiresAt: soon() })) });
      await waitFor(() => expect(api.getPhotoUrls).toHaveBeenCalledTimes(1));
      expect(api.getPhotoUrls).toHaveBeenCalledWith("u1", "p1", { photoIds: photos(3).map((p) => p.photoId), size: "display" });
    });

    it("asks for a new link once when a picture fails to load, then shows Try again", async () => {
      api.getPhotoUrls.mockResolvedValue({ items: [{ photoId: photo(2).photoId, url: "https://store/fresh", expiresAt: new Date(Date.now() + 60000).toISOString() }] });
      setup();
      const img = await screen.findByAltText("Plant A-014, photo 2 of 3, 12 Sep");
      fireEvent.error(img);
      await waitFor(() => expect(api.getPhotoUrls).toHaveBeenCalledTimes(1));
      expect(api.getPhotoUrls.mock.calls[0][2]).toEqual({ photoIds: [photo(2).photoId], size: "display" });
      fireEvent.error(await screen.findByAltText("Plant A-014, photo 2 of 3, 12 Sep"));
      expect(await screen.findByText("Could not load this photo")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });
  });

  it("loads the list itself when it is not given, and closes if the plant is gone", async () => {
    api.getPlantPhotos.mockRejectedValue(apiError(404));
    const { onGone } = setup({ photos: undefined });
    await waitFor(() => expect(onGone).toHaveBeenCalled());
  });

  it("shows a load error with Try again", async () => {
    api.getPlantPhotos.mockRejectedValueOnce(apiError(500, {})).mockResolvedValueOnce(photos(3));
    setup({ photos: undefined });
    expect(await screen.findByText("Could not load photos.")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("2 of 3")).toBeInTheDocument();
  });
});
