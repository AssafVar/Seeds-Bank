import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { resetConnectivity } from "../../test-utils/connectivityControl";
import { openMemoryStoreForUser } from "../../test-utils/memoryOfflineStore";
import { syncObservations } from "../../services/serverCalls";
import { requestPersistence, resetPersistenceMemory } from "../../libs/offlineStorage";
import { A, makeHarness, okAnswer } from "./offlineDataHarness";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations"]));
jest.mock("../../hooks/useInstall", () => ({ __esModule: true, default: () => ({ isIos: true, canInstall: false, isStandalone: false, install: async () => "unavailable", hintHidden: false, hideHint: () => {} }) }));

const openSheet = async (h) => {
  await act(async () => h.latest.data.openSheet());
  return screen.findByRole("dialog", { name: "On this phone" });
};

beforeEach(() => {
  syncObservations.mockReset();
  syncObservations.mockImplementation(okAnswer);
});
afterEach(() => {
  resetConnectivity();
  resetPersistenceMemory();
  Object.defineProperty(navigator, "storage", { value: undefined, configurable: true });
});

describe("SyncSheet: a damaged stored photo (7c m7)", () => {
  it("is listed under Needs your attention in plain words, can only be discarded, and discarding removes the item and its blob", async () => {
    const h = makeHarness();
    const store = await openMemoryStoreForUser(h.backend, A);
    await store.addItem({ id: "ph1", kind: "photo", projectId: "p1", plantId: "pl1", payload: { photoId: "ph1" }, createdAt: new Date(2026, 11, 17, 14, 5).toISOString(), plantTag: "A-014" }, { id: "ph1", bytes: new Uint8Array([1, 2, 3, 4]).buffer, type: "image/jpeg" });
    await store.updateItem("ph1", { status: "attention", lastError: { code: "damaged", message: "x" } });
    h.show();
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    const sheet = await openSheet(h);
    expect(within(sheet).getByText("Needs your attention (1)")).toBeInTheDocument();
    expect(within(sheet).getByText("This picture on this phone is damaged and cannot be sent. Discard it.")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: /^Retry/ })).not.toBeInTheDocument();
    userEvent.click(within(sheet).getByRole("button", { name: "Discard photo for A-014" }));
    userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await waitFor(async () => expect((await (await openMemoryStoreForUser(h.backend, A)).getItems()).items).toEqual([]));
    expect(await (await openMemoryStoreForUser(h.backend, A)).getBlob("ph1")).toBeNull();
  });
});

describe("SyncSheet footer: the iPhone note", () => {
  it("says items go out when the app is opened with signal, and adds the refusal line only when the browser refused", async () => {
    const h = makeHarness();
    h.show();
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    const sheet = await openSheet(h);
    expect(within(sheet).getByText("On iPhone, items waiting to send go out when you open Seeds-Bank with signal, not in the background.")).toBeInTheDocument();
    expect(within(sheet).queryByText(/may clear offline data/)).not.toBeInTheDocument();
    Object.defineProperty(navigator, "storage", { value: { persist: jest.fn().mockResolvedValue(false) }, configurable: true });
    await act(async () => {
      await requestPersistence(A);
    });
    expect(within(sheet).getByText("Your phone may clear offline data if it runs low on space. Send waiting items often.")).toBeInTheDocument();
  });
});
