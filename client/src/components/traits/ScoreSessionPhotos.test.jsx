import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { observation, plant, trait } from "../../test-utils/pedigreeFixtures.js";
import { apiError, photo } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import { prepareImage } from "../../libs/photos";
import PhotosProvider from "../photos/PhotosProvider.jsx";
import ScoreSession from "./ScoreSession.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "createObservations", "deleteObservation", "getProjectTraits"]);
});
jest.mock("../../libs/photos", () => ({ ...jest.requireActual("../../libs/photos"), prepareImage: jest.fn() }));

jest.setTimeout(30000);

const vigor = trait({
  id: 2,
  name: "Vigor",
  type: "scale",
  unit: null,
  options: [
    { id: 11, label: "Weak", position: 1 },
    { id: 12, label: "Average", position: 2 },
    { id: 13, label: "Strong", position: 3 },
  ],
});
const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600 });
const plants = [
  plant({ plantId: "a", tag: "A-014", photoCount: 0 }),
  plant({ plantId: "b", tag: "A-015", photoCount: 2 }),
  plant({ plantId: "c", tag: "A-016", photoCount: 0 }),
];
const file = (name = "a.jpg") => new File(["x"], name, { type: "image/jpeg" });
const input = () => screen.getByTestId("score-photo-input");

const setup = (props = {}) => {
  const onExit = jest.fn();
  const view = renderWithProviders(
    <PhotosProvider>
      <ScoreSession userId="u1" projectId="p1" trait={vigor} plants={plants} date="2026-09-12" auto capped={false} onExit={onExit} populationNames={{}} {...props} />
    </PhotosProvider>,
    { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) }
  );
  return { ...view, onExit };
};
const status = () => screen.getAllByRole("status").map((n) => n.textContent).join("|");
const click = (el) => act(async () => { userEvent.click(el); });

let nextId;
beforeEach(() => {
  nextId = 100;
  window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  api.getPlantPhotos.mockResolvedValue([]);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.getProjectTraits.mockResolvedValue([vigor]);
  api.deleteObservation.mockResolvedValue(undefined);
  api.createObservations.mockImplementation(async (u, p, plantId, { items }) => {
    const item = items[0];
    const opt = vigor.options.find((o) => o.id === item.optionId);
    return [observation({ id: nextId++, plantId, traitId: item.traitId, value: item.value ?? null, optionId: item.optionId ?? null, optionLabel: opt?.label ?? null, observedOn: item.observedOn })];
  });
  prepareImage.mockResolvedValue({ blob: new Blob(["x"], { type: "image/jpeg" }), width: 10, height: 10 });
});
afterEach(() => {
  delete window.matchMedia;
});

describe("Score session photos", () => {
  it("the photo button never saves, advances or touches the draft (typed trait)", async () => {
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup({ trait: weight, auto: false });
    const value = screen.getByLabelText("Value for A-014");
    await act(async () => { userEvent.type(value, "42"); });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    expect(api.createObservations).not.toHaveBeenCalled();
    expect(screen.getByText("Plant 1 of 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Value for A-014")).toHaveValue("42");
    expect(screen.queryByRole("group", { name: "Saved for this plant" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A-014, not yet" })).toBeInTheDocument();
    // After a file is chosen the cursor goes back to the value field.
    expect(screen.getByLabelText("Value for A-014")).toHaveFocus();
  });

  it("keeps focus on the photo button for a choice trait", async () => {
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup();
    const button = screen.getByRole("button", { name: /^Add photo of A-014/ });
    await click(button);
    userEvent.upload(input(), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    expect(button).toHaveFocus();
    expect(api.createObservations).not.toHaveBeenCalled();
  });

  it("Enter in the number field still saves and advances once", async () => {
    setup({ trait: weight, auto: false });
    await act(async () => { userEvent.type(screen.getByLabelText("Value for A-014"), "42{enter}"); });
    await waitFor(() => expect(screen.getByText("Plant 2 of 3")).toBeInTheDocument());
    expect(api.createObservations).toHaveBeenCalledTimes(1);
  });

  it("a value tap saves and advances once; a photo for plant A keeps going and lands on A, the header says Sending 1", async () => {
    let finish;
    api.uploadPlantPhoto.mockImplementation((u, p, pl, data) => new Promise((resolve) => { finish = () => resolve(photo(1, { photoId: data.photoId, plantId: pl, traitId: 2 })); }));
    setup();
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    expect(await screen.findByText("Sending 1")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "2, Average" }));
    await screen.findByText("Plant 2 of 3");
    expect(api.createObservations).toHaveBeenCalledTimes(1);
    expect(api.uploadPlantPhoto.mock.calls[0][2]).toBe("a");
    // B has no tile of its own; the header still says one is on its way.
    expect(screen.queryByRole("group", { name: /Uploading photo|Saving photo|Waiting to upload|Preparing photo/ })).not.toBeInTheDocument();
    expect(screen.getByText("Sending 1")).toBeInTheDocument();
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.queryByText("Sending 1")).not.toBeInTheDocument());
    // The message about the photo comes after the scoring one, politely.
    await waitFor(() => expect(status()).toContain("Photo added to A-014, linked to Vigor"), { timeout: 3000 });
  });

  it("shows a failed picture in the header as a button that jumps to its plant", async () => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "invalid_image" }));
    setup();
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    const failed = await screen.findByRole("button", { name: "1 photo failed" });
    await waitFor(() => expect(status()).toContain("Upload failed: Not a photo"), { timeout: 3000 });
    await click(screen.getByRole("button", { name: "Skip plant" }));
    await screen.findByText("Plant 2 of 3");
    await click(failed);
    expect(await screen.findByText("Plant 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close scoring session" })).toBeInTheDocument();
  });

  it("files the picture under plant A when the picker was opened there and the session moved to B before the file came back", async () => {
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup();
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    await click(screen.getByRole("button", { name: "2, Average" }));
    await screen.findByText("Plant 2 of 3");
    userEvent.upload(input(), file());
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    expect(api.uploadPlantPhoto.mock.calls[0][2]).toBe("a");
    expect(api.uploadPlantPhoto.mock.calls[0][3].traitId).toBe(2);
  });

  it("a sign-out or account change mid-upload leaves no tiles, no chip and no notices", async () => {
    let finish;
    api.uploadPlantPhoto.mockImplementation((u, p, pl, data) => new Promise((resolve) => { finish = () => resolve(photo(1, { photoId: data.photoId })); }));
    const tree = (k) => (
      <PhotosProvider key={k}>
        <ScoreSession key={k} userId="u1" projectId="p1" trait={vigor} plants={plants} date="2026-09-12" auto capped={false} onExit={jest.fn()} populationNames={{}} />
      </PhotosProvider>
    );
    const view = renderWithProviders(tree("u1"), { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await screen.findByText("Sending 1");
    view.rerender(tree("u2"));
    expect(screen.queryByText("Sending 1")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /photo/i })).not.toBeInTheDocument();
    await act(async () => { finish?.(); });
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryByText(/Saved without a trait link/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sending/)).not.toBeInTheDocument();
  });

  it("the Leave dialog agrees the verb with the count", async () => {
    setup();
    await click(screen.getByRole("button", { name: "2, Average" }));
    await screen.findByText("Plant 2 of 3");
    await click(screen.getByRole("button", { name: "Close scoring session" }));
    expect(await screen.findByText("The 1 value already saved stays saved. You can start another session any time.")).toBeInTheDocument();
  });

  it("a picture that failed for good does not hold the unload warning, and can be removed on the finished screen", async () => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(400, { code: "invalid_image" }));
    setup({ plants: [plants[0]] });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await screen.findByRole("button", { name: "1 photo failed" });
    await click(screen.getByRole("button", { name: "Skip plant" }));
    expect(await screen.findByText("1 photo did not upload.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry failed photos" })).not.toBeInTheDocument();
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    await click(screen.getByRole("button", { name: "Remove failed photos" }));
    expect(screen.queryByText("1 photo did not upload.")).not.toBeInTheDocument();
  });

  it("has no photo chip when nothing is on its way", () => {
    setup();
    expect(screen.queryByText(/Sending/)).not.toBeInTheDocument();
    expect(screen.queryByText(/photos? failed/)).not.toBeInTheDocument();
  });

  it("the Leave dialog mentions pictures still sending, only when there are some", async () => {
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup();
    await click(screen.getByRole("button", { name: "Close scoring session" }));
    let dialog = await screen.findByRole("dialog", { name: "Leave this session?" });
    expect(within(dialog).queryByText(/still sending/)).not.toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Keep scoring" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await screen.findByText("Sending 1");
    await click(screen.getByRole("button", { name: "Close scoring session" }));
    dialog = await screen.findByRole("dialog", { name: "Leave this session?" });
    expect(within(dialog).getByText("1 photo is still sending. They keep going if you stay in the app, but closing it stops them.")).toBeInTheDocument();
  });

  it("warns before unload on the finished screen only while a picture is unsaved", async () => {
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup({ plants: [plants[0]] });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await screen.findByText("Sending 1");
    await click(screen.getByRole("button", { name: "Skip plant" }));
    await screen.findByText("Session finished");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not warn on the finished screen when every picture is saved or there are none", async () => {
    setup({ plants: [plants[0]] });
    await click(screen.getByRole("button", { name: "Skip plant" }));
    await screen.findByText("Session finished");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("finished screen: counts the photos added, and Undo says photos stay without deleting any", async () => {
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId, plantId: pl, traitId: 2 }));
    setup({ plants: [plants[0]] });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    // Prepare + upload run through async queue steps; under a loaded parallel run they can
    // take longer than the default 1 s, so wait for the upload call, then for the tile.
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled(), { timeout: 5000 });
    await screen.findByRole("button", { name: /Plant A-014, photo 1 of 1/ }, { timeout: 5000 });
    await click(screen.getByRole("button", { name: "2, Average" }));
    await screen.findByText("Session finished");
    expect(screen.getByText("1 photo added")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Undo session" }));
    expect(screen.getByText("Plants keep their earlier history. Photos stay.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.deleteObservation).toHaveBeenCalled());
    expect(api.deletePlantPhoto).not.toHaveBeenCalled();
  });

  it("finished screen: says pictures are still sending", async () => {
    api.uploadPlantPhoto.mockReturnValue(new Promise(() => {}));
    setup({ plants: [plants[0]] });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await screen.findByText("Sending 1");
    await click(screen.getByRole("button", { name: "Skip plant" }));
    expect(await screen.findByText("1 photo is still sending. Keep the app open until they finish.")).toBeInTheDocument();
  });

  it("finished screen: a failed picture shows Retry failed photos", async () => {
    api.uploadPlantPhoto.mockRejectedValue(apiError(503, { code: "uploads_disabled" }));
    setup({ plants: [plants[0]] });
    await click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(input(), file());
    await screen.findByRole("button", { name: "1 photo failed" });
    await click(screen.getByRole("button", { name: "Skip plant" }));
    expect(await screen.findByText("1 photo did not upload.")).toBeInTheDocument();
    api.uploadPlantPhoto.mockImplementation(async (u, p, pl, data) => photo(1, { photoId: data.photoId, plantId: pl }));
    await click(screen.getByRole("button", { name: "Retry failed photos" }));
    await waitFor(() => expect(screen.queryByText("1 photo did not upload.")).not.toBeInTheDocument(), { timeout: 8000 });
  });

  it("the desktop list shows a camera and the count only for plants that have photos", () => {
    setup();
    const list = screen.getByRole("list", { name: "Plants" });
    expect(within(list).getByRole("img", { name: "2 photos" })).toBeInTheDocument();
    expect(within(list).getAllByRole("img", { name: /photo/ })).toHaveLength(1);
  });

  it("names the button with the plant and the count, and says when the plant is full", () => {
    setup({ plants: [plant({ plantId: "f", tag: "F-001", photoCount: 5 }), plants[1]] });
    expect(screen.getByRole("button", { name: "F-001 has 5 of 5 photos. This plant is full." })).toBeInTheDocument();
  });

  it("says nothing about photos outside a PhotosProvider", () => {
    renderWithProviders(
      <ScoreSession userId="u1" projectId="p1" trait={vigor} plants={plants} date="2026-09-12" auto capped={false} onExit={jest.fn()} populationNames={{}} />,
      { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) }
    );
    expect(screen.queryByRole("button", { name: /photo of/ })).not.toBeInTheDocument();
    expect(screen.getByText("Plant 1 of 3")).toBeInTheDocument();
  });
});
