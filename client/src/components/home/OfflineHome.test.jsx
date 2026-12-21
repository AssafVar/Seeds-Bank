import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { A, B, ageBundle, makeHarness, seedBundle } from "../offline/offlineDataHarness";
import OfflineHome from "./OfflineHome";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "getOfflineBundle"]));

jest.mock("../../hooks/useOfflineAvailable", () => ({
  __esModule: true,
  default: () => ({ available: true, blocked: false, dismissWarning: () => {}, warningDismissed: false }),
}));

afterEach(resetConnectivity);

describe("OfflineHome", () => {
  it("shows one card per prepared population with a full-width Score button, the one used last first", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn F2", projectId: "p2", projectName: "Pepper" });
    // Autumn was opened later than Spring.
    const store = await h.openStore(A);
    await new Promise((r) => setTimeout(r, 5));
    await store.touchBundle("p2", 8);
    store.close();
    h.show({ userId: A, token: "t" }, { extra: <OfflineHome /> });
    const cards = await screen.findAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByRole("heading", { level: 3 })).toHaveTextContent("Autumn F2");
    expect(within(cards[1]).getByRole("heading", { level: 3 })).toHaveTextContent("Spring F3");
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Ready offline" })).toBeInTheDocument();
    expect(within(cards[0]).getByText("Pepper, Roma")).toBeInTheDocument();
    expect(within(cards[0]).getByText("2 plants, 1 trait")).toBeInTheDocument();
    expect(within(cards[0]).getByText(/^Saved \d\d:\d\d$/)).toBeInTheDocument();
    const score = within(cards[1]).getByRole("link", { name: "Score Spring F3" });
    expect(score).toHaveAttribute("href", "/app/projects/p1/score?population=7");
    expect(screen.getAllByRole("link", { name: /^Score / })).toHaveLength(2);
  });

  it("sorts on the saved time when the last-used time is missing (no NaN order)", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Older" });
    await seedBundle(h.backend, A, { populationId: 8, name: "Newer", projectId: "p2" });
    ageBundle(h.backend, A, "p1", 7, { savedDays: 3, usedDays: 3 });
    const bundles = h.backend.dbs.get(A).bundles;
    const key = JSON.stringify(["p2", 8]);
    bundles.set(key, { ...bundles.get(key), lastUsedAt: "garbage" });
    h.show({ userId: A, token: "t" }, { extra: <OfflineHome /> });
    const cards = await screen.findAllByRole("listitem");
    expect(within(cards[0]).getByRole("heading", { level: 3 })).toHaveTextContent("Newer");
  });

  it("says plainly when nothing is ready offline yet", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: <OfflineHome /> });
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing is ready offline yet" })).toBeInTheDocument();
    expect(screen.getByText(/With signal, open Score setup and choose Make available offline/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Score/ })).not.toBeInTheDocument();
  });

  it("warns when a copy will be removed soon", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    ageBundle(h.backend, A, "p1", 7, { savedDays: 25, usedDays: 25 });
    h.show({ userId: A, token: "t" }, { extra: <OfflineHome /> });
    expect(await screen.findByText(/^Will be removed from this phone on \d{1,2} \w{3} if not used\.$/)).toBeInTheDocument();
  });

  it("a second account on the same phone sees none of the first account's copies", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { name: "Secret population" });
    h.show({ userId: B, token: "t" }, { extra: <OfflineHome /> });
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing is ready offline yet" })).toBeInTheDocument();
    expect(screen.queryByText("Secret population")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Secret/);
  });

  it("works with no signal and with an expired login (no network call is needed)", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, expired: true, isAdmin: false }, { extra: <OfflineHome /> });
    goOffline();
    expect(await screen.findByRole("link", { name: "Score Spring F3" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("Offline").length).toBeGreaterThan(0));
    const api = require("../../services/serverCalls");
    expect(api.getOfflineBundle).not.toHaveBeenCalled();
    expect(api.syncObservations).not.toHaveBeenCalled();
  });
});
