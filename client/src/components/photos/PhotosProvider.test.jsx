import { useEffect } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import * as api from "../../services/serverCalls.js";
import { prepareImage } from "../../libs/photos";
import PhotosProvider from "./PhotosProvider.jsx";
import { usePhotos } from "./photosContext";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});
jest.mock("../../libs/photos", () => ({ ...jest.requireActual("../../libs/photos"), prepareImage: jest.fn() }));

const seen = { current: null };
function Capture() {
  const photos = usePhotos();
  useEffect(() => { seen.current = photos; });
  return <p>{photos ? "ready" : "starting"}</p>;
}

const ctxOf = (userId) => ({ userId, projectId: "p1" });
const expiry = () => new Date(Date.now() + 60000).toISOString();

const mount = (userId) =>
  renderWithProviders(<PhotosProvider key={userId}><Capture /></PhotosProvider>, { authValue: buildAuthValue({ activeUser: { userId } }) });

describe("PhotosProvider across accounts", () => {
  beforeEach(() => {
    seen.current = null;
    prepareImage.mockResolvedValue({ blob: new Blob(["x"], { type: "image/jpeg" }), width: 1, height: 1 });
    api.getProjectTraits.mockResolvedValue([]);
  });

  it("starts empty and provides the shared pieces", () => {
    mount("u1");
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(seen.current.queue.getAll()).toEqual([]);
  });

  it("drops the links, the queued pictures and the request on its way when it unmounts", async () => {
    let signal;
    api.uploadPlantPhoto.mockImplementation((u, p, pl, d, o) => { signal = o.signal; return new Promise(() => {}); });
    const { unmount } = mount("u1");
    const first = seen.current;
    first.urls.seed(ctxOf("u1"), "thumb", "a", "https://store/a", expiry());
    first.queue.add({ userId: "u1", projectId: "p1", plantId: "pl-1", tag: "A-014" }, [new File(["x"], "a.jpg", { type: "image/jpeg" })]);
    await waitFor(() => expect(signal).toBeDefined());
    expect(first.queue.getAll()).toHaveLength(1);

    unmount();
    expect(first.urls.get(ctxOf("u1"), "thumb", "a")).toBeUndefined();
    expect(first.queue.getAll()).toEqual([]);
    expect(signal.aborted).toBe(true);
  });

  it("signing in as someone else starts with an empty store and none of the previous user's pictures", async () => {
    api.uploadPlantPhoto.mockImplementation(() => new Promise(() => {}));
    const view = mount("u1");
    const first = seen.current;
    first.urls.seed(ctxOf("u1"), "thumb", "a", "https://store/a", expiry());
    first.queue.add({ userId: "u1", projectId: "p1", plantId: "pl-1", tag: "A-014" }, [new File(["x"], "a.jpg", { type: "image/jpeg" })]);
    await waitFor(() => expect(api.uploadPlantPhoto).toHaveBeenCalled());

    view.unmount();
    mount("u2");
    const second = seen.current;
    expect(second).not.toBe(first);
    expect(second.queue.getAll()).toEqual([]);
    expect(second.urls.get(ctxOf("u1"), "thumb", "a")).toBeUndefined();
    expect(second.urls.get(ctxOf("u2"), "thumb", "a")).toBeUndefined();
    expect(first.urls.get(ctxOf("u1"), "thumb", "a")).toBeUndefined();
  });
});
