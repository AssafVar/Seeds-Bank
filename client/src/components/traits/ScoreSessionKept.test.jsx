import React from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { plant, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import { prepareImage } from "../../libs/photos";
import { A, makeHarness } from "../offline/offlineDataHarness";
import PhotosProvider from "../photos/PhotosProvider.jsx";
import ScoreSession from "./ScoreSession.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "createObservations", "deleteObservation", "getProjectTraits", "syncObservations"]);
});
jest.mock("../../libs/photos", () => ({ ...jest.requireActual("../../libs/photos"), prepareImage: jest.fn() }));

jest.setTimeout(30000);

const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600 });
const plants = [plant({ plantId: "a", tag: "A-014", photoCount: 0 }), plant({ plantId: "b", tag: "A-015", photoCount: 0 })];
// What prepareImage really returns: JPEG bytes (the phone's store now checks them on write too, PR 7e).
const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])], { type: "image/jpeg" });
const file = () => new File(["x"], "a.jpg", { type: "image/jpeg" });
const unloadPrevented = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

const session = (
  <PhotosProvider>
    <ScoreSession userId={A} projectId="p1" trait={weight} plants={plants} date="2026-09-12" auto={false} capped={false} onExit={() => {}} populationNames={{}} />
  </PhotosProvider>
);

beforeEach(() => {
  window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  api.getPlantPhotos.mockResolvedValue([]);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.getProjectTraits.mockResolvedValue([weight]);
  api.uploadPlantPhoto.mockReset();
});
afterEach(() => {
  delete window.matchMedia;
  resetConnectivity();
});

describe("leaving the Score session (beforeunload) only warns for what is not yet on the phone", () => {
  it("an idle session, with nothing typed, does not warn; a half-typed value does", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: session });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    expect(unloadPrevented()).toBe(false);
    await act(async () => { userEvent.type(screen.getByLabelText("Value for A-014"), "42"); });
    expect(unloadPrevented()).toBe(true);
    await act(async () => { userEvent.clear(screen.getByLabelText("Value for A-014")); });
    expect(unloadPrevented()).toBe(false);
  });

  it("a picture still being shrunk or written warns; once it is kept on the phone it does not, even offline", async () => {
    let release;
    prepareImage.mockImplementation(() => new Promise((r) => { release = () => r({ blob: jpeg(), width: 1, height: 1 }); }));
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: session });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    userEvent.click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(screen.getByTestId("score-photo-input"), file());
    await waitFor(() => expect(release).toBeDefined());
    expect(unloadPrevented()).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(h.latest.data.summary.photosWaiting).toBe(1));
    await waitFor(() => expect(unloadPrevented()).toBe(false));
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
  });

  it("the finish screen and the leave dialog say a kept picture will send and the app can be closed", async () => {
    prepareImage.mockResolvedValue({ blob: jpeg(), width: 1, height: 1 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: <PhotosProvider><ScoreSession userId={A} projectId="p1" trait={weight} plants={[plants[0]]} date="2026-09-12" auto={false} capped={false} onExit={() => {}} populationNames={{}} /></PhotosProvider> });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    userEvent.click(screen.getByRole("button", { name: /^Add photo of A-014/ }));
    userEvent.upload(screen.getByTestId("score-photo-input"), file());
    await waitFor(() => expect(h.latest.data.summary.photosWaiting).toBe(1));
    userEvent.click(screen.getByRole("button", { name: "Close scoring session" }));
    expect(await screen.findByText("1 photo is saved on this phone and will send.")).toBeInTheDocument();
    expect(screen.queryByText(/still sending/)).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Keep scoring" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await act(async () => { userEvent.click(screen.getByRole("button", { name: "Skip plant" })); });
    expect(await screen.findByText("1 photo is saved on this phone and will send. You can close the app.")).toBeInTheDocument();
    expect(screen.queryByText(/Keep the app open/)).not.toBeInTheDocument();
  });
});
