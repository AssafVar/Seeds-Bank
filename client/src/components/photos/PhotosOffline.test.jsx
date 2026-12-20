import React, { useEffect } from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { openMemoryStoreForUser } from "../../test-utils/memoryOfflineStore";
import * as api from "../../services/serverCalls.js";
import { prepareImage } from "../../libs/photos";
import { A, B, httpError, makeHarness } from "../offline/offlineDataHarness";
import PhotosProvider from "./PhotosProvider.jsx";
import UploadTile from "./UploadTile.jsx";
import { usePhotos, useUploadTiles } from "./photosContext";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "syncObservations", "getProjectTraits"]);
});
jest.mock("../../libs/photos", () => ({ ...jest.requireActual("../../libs/photos"), prepareImage: jest.fn() }));

jest.setTimeout(20000);

const seen = { photos: null };
function Tiles() {
  const photos = usePhotos();
  const tiles = useUploadTiles("p1", "pl1");
  useEffect(() => {
    seen.photos = photos;
  });
  return (
    <ul>
      {tiles.map((t) => (
        <li key={t.id} data-testid="tile" data-status={t.status} data-persisted={String(t.persisted)}>
          <UploadTile tile={t} onRetry={(id) => photos.queue.retry(id)} onRemove={(id) => photos.queue.remove(id)} />
        </li>
      ))}
    </ul>
  );
}
const photosUi = <PhotosProvider><Tiles /></PhotosProvider>;
const add = (userId = A) =>
  act(async () => {
    seen.photos.queue.add({ userId, projectId: "p1", plantId: "pl1", tag: "A-014", traitId: 7, takenOn: "2026-12-14" }, [new File(["x"], "a.jpg", { type: "image/jpeg" })]);
  });
const stored = async (h, userId = A) => {
  const store = await openMemoryStoreForUser(h.backend, userId);
  const items = (await store.getItems({ kind: "photo" })).items;
  const blobs = await Promise.all(items.map((i) => store.getBlob(i.blobId)));
  store.close();
  return { items, blobs };
};
const status = () => screen.getByTestId("tile").getAttribute("data-status");

beforeEach(() => {
  seen.photos = null;
  prepareImage.mockResolvedValue({ blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])], { type: "image/jpeg" }), width: 10, height: 10 });
  api.getProjectTraits.mockResolvedValue([]);
  api.getPlantPhotos.mockResolvedValue([]);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.uploadPlantPhoto.mockReset();
});
afterEach(resetConnectivity);

const start = async (h, user = { userId: A, token: "tok" }) => {
  const view = h.show(user, { extra: photosUi });
  await waitFor(() => expect(h.latest.data.ready).toBe(true));
  await waitFor(() => expect(seen.photos).not.toBeNull());
  return view;
};

describe("photos kept on the phone", () => {
  it("offline: the picture is written to the phone, shows Waiting to upload, and nothing is sent", async () => {
    const h = makeHarness();
    await start(h);
    goOffline();
    await add();
    await waitFor(() => expect(screen.getByTestId("tile")).toHaveAttribute("data-persisted", "true"));
    expect(status()).toBe("queued");
    expect(screen.getByRole("group", { name: "Waiting to upload" })).toBeInTheDocument();
    const { items, blobs } = await stored(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "photo", projectId: "p1", plantId: "pl1", plantTag: "A-014", payload: { takenOn: "2026-12-14", traitId: 7 } });
    expect(blobs[0]).toMatchObject({ type: "image/jpeg", userId: A });
    expect(blobs[0].size).toBeGreaterThan(0);
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
    await waitFor(() => expect(h.latest.data.summary.photosWaiting).toBe(1));
  });

  it("coming back online sends it (with skipAuthRedirect), then the item and its blob are gone", async () => {
    api.uploadPlantPhoto.mockResolvedValue({ photoId: "x" });
    const h = makeHarness();
    await start(h);
    goOffline();
    await add();
    await waitFor(() => expect(status()).toBe("queued"));
    goOnline();
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(1));
    expect(api.uploadPlantPhoto.mock.calls[0][4]).toMatchObject({ skipAuthRedirect: true });
    expect(api.uploadPlantPhoto.mock.calls[0][0]).toBe(A);
    await waitFor(async () => expect((await stored(h)).items).toHaveLength(0));
    expect((await stored(h)).blobs).toHaveLength(0);
    expect(screen.queryByTestId("tile")).not.toBeInTheDocument();
  });

  it("after a restart the picture is back as a queued tile, and goes out when there is signal", async () => {
    api.uploadPlantPhoto.mockResolvedValue({ photoId: "x" });
    const h = makeHarness();
    const view = await start(h);
    goOffline();
    await add();
    await waitFor(() => expect(status()).toBe("queued"));
    const first = seen.photos;
    await waitFor(async () => expect((await stored(h)).items).toHaveLength(1));
    view.unmount();
    // a fresh page load over the same phone storage
    const again = makeHarness();
    again.backend.dbs = h.backend.dbs;
    seen.photos = null;
    await start(again);
    await waitFor(() => expect(screen.getByTestId("tile")).toBeInTheDocument());
    expect(seen.photos).not.toBe(first);
    expect(status()).toBe("queued");
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
    goOnline();
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(1));
    expect(api.uploadPlantPhoto.mock.calls[0][3]).toMatchObject({ takenOn: "2026-12-14", traitId: 7 });
    await waitFor(async () => expect((await stored(again)).items).toHaveLength(0));
  });

  it("another account on the same phone sees none of it and sends none of it", async () => {
    const h = makeHarness();
    await start(h);
    goOffline();
    await add();
    await waitFor(() => expect(status()).toBe("queued"));
    // the same page, a different person signs in
    await act(async () => h.latest.setAuth({ userId: B, token: "tokB" }));
    await waitFor(() => expect(h.latest.data.userId).toBe(B));
    await h.settle(100);
    goOnline();
    await h.settle(200);
    expect(screen.queryByTestId("tile")).not.toBeInTheDocument();
    expect(api.uploadPlantPhoto).not.toHaveBeenCalled();
    expect((await stored(h, A)).items).toHaveLength(1);
    expect((await stored(h, B)).items).toHaveLength(0);
  });

  it("one photo with signal on: the chip says 1 waiting (never Sending 0 of 0) and clears once it is sent", async () => {
    let finish;
    api.uploadPlantPhoto.mockImplementation(() => new Promise((r) => { finish = () => r({ photoId: "x" }); }));
    const h = makeHarness();
    await start(h, undefined);
    await add();
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());
    await waitFor(() => expect(h.latest.data.summary.photosWaiting).toBe(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /waiting/i })).toBeInTheDocument());
    expect(screen.queryByText(/Sending 0 of/)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Sending 0 of 0");
    await act(async () => finish());
    await waitFor(() => expect(h.latest.data.summary.photosWaiting).toBe(0));
  });

  it("a 401 keeps the picture on the phone, asks for a sign-in once, and burns no retry", async () => {
    api.uploadPlantPhoto.mockRejectedValue(httpError(401));
    const h = makeHarness();
    await start(h);
    await add();
    await waitFor(() => expect(h.latest.expireSession).toHaveBeenCalled());
    expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(1);
    expect(api.uploadPlantPhoto.mock.calls[0][4]).toMatchObject({ skipAuthRedirect: true });
    await h.settle(200);
    expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(1);
    expect(status()).toBe("queued");
    expect((await stored(h)).items).toHaveLength(1);
    expect(h.latest.data.needsSignIn).toBe(true);
    expect(h.live()).toHaveTextContent(/Sign in to send your \d+ waiting item/);
  });

  it("the sheet lists a photo with a thumbnail, counts it, and discarding a failed photo deletes it and its blob", async () => {
    api.uploadPlantPhoto.mockRejectedValue(Object.assign(new Error("big"), { response: { status: 413, data: { code: "file_too_large" }, headers: {} } }));
    const h = makeHarness();
    await start(h);
    await add();
    await waitFor(() => expect(status()).toBe("failed"));
    await act(async () => h.latest.data.openSheet());
    const sheet = await screen.findByRole("dialog", { name: "On this phone" });
    expect(await within(sheet).findByText("Needs your attention (1)")).toBeInTheDocument();
    const row = within(sheet).getByTestId("sync-row");
    expect(row).toHaveTextContent("A-014");
    expect(row).toHaveTextContent("Photo");
    expect(row).toHaveTextContent("This picture is too large.");
    await waitFor(() => expect(within(row).getByTestId("sync-photo-thumb").querySelector("img")).toHaveAttribute("src", expect.stringMatching(/^data:image\/jpeg/)));
    userEvent.click(within(sheet).getByRole("button", { name: "Discard photo for A-014" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Discard this photo?" });
    userEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    await waitFor(async () => expect((await stored(h)).items).toHaveLength(0));
    expect((await stored(h)).blobs).toHaveLength(0);
    expect(screen.queryByTestId("tile")).not.toBeInTheDocument();
  });

  it("Retry in the sheet puts a failed photo back in line and sends it", async () => {
    api.uploadPlantPhoto.mockRejectedValueOnce(Object.assign(new Error("off"), { response: { status: 503, data: { code: "uploads_disabled" }, headers: {} } })).mockResolvedValue({ photoId: "x" });
    const h = makeHarness();
    await start(h);
    await add();
    await waitFor(() => expect(status()).toBe("failed"));
    await act(async () => h.latest.data.openSheet());
    const sheet = await screen.findByRole("dialog", { name: "On this phone" });
    userEvent.click(await within(sheet).findByRole("button", { name: "Retry photo for A-014" }));
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalledTimes(2), { timeout: 8000 });
    await waitFor(async () => expect((await stored(h)).items).toHaveLength(0));
  });
});
