import React from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { connectivity } from "../../libs/connectivity";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { line, page, plant, population, trait } from "../../test-utils/pedigreeFixtures.js";
import { A, B, ageBundle, makeHarness, obs, seedBundle } from "../../components/offline/offlineDataHarness";
import PhotosProvider from "../../components/photos/PhotosProvider.jsx";
import * as api from "../../services/serverCalls.js";
import ScoreSetup from "../../components/traits/ScoreSetup.jsx";
import ScorePlantsPage from "./ScorePlantsPage.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectOverview", "getProjectTraits", "getPlants", "createObservations", "deleteObservation", "syncObservations", "getOfflineBundle"]);
});
jest.mock("../../hooks/useOfflineAvailable", () => ({
  __esModule: true,
  default: () => ({ available: true, blocked: false, reason: undefined, dismissWarning: () => {}, warningDismissed: false }),
}));

jest.setTimeout(30000);

const height = trait({ id: 1, name: "Height", type: "number", unit: "cm", min: 0, max: 300 });
const heightBundle = { id: 1, name: "Height", type: "number", unit: "cm", min: 0, max: 300, displayOrder: 1, options: [] };
const overviewLines = [line({ id: 1, name: "Roma", plantCount: 2, populations: [population({ id: 7, label: "F3", name: "Spring F3", plantCount: 2 }), population({ id: 8, label: "F2", name: "Autumn F2", plantCount: 1 })] })];

const show = (h, user, route = "/app/projects/p1/score") =>
  h.show(user, {
    route,
    extra: (
      <PhotosProvider>
        <Routes>
          <Route path="/app/projects/:projectId/score" element={<ScorePlantsPage />} />
          <Route path="/app" element={<p>Home page</p>} />
        </Routes>
      </PhotosProvider>
    ),
  });

const mockNothingFromServer = () => {
  [api.getProjectOverview, api.getProjectTraits, api.getPlants, api.createObservations, api.getOfflineBundle, api.getPlantPhotos, api.getPhotoUrls].forEach((fn) => fn.mockRejectedValue(new Error("Network Error")));
};

beforeEach(() => {
  connectivity.start(); // so goOffline() works before the first render
  jest.resetAllMocks();
  api.getProjectOverview.mockResolvedValue({ projectHeaders: { project_name: "Heirloom" }, lines: overviewLines });
  api.getProjectTraits.mockResolvedValue([height]);
  api.getPlants.mockResolvedValue(page([plant({ plantId: "a", tag: "P-001" })], { pageSize: 100 }));
  api.getPlantPhotos.mockResolvedValue([]);
  api.getPhotoUrls.mockResolvedValue({ items: [] });
  api.syncObservations.mockImplementation(() => new Promise(() => {}));
});
afterEach(resetConnectivity);

describe("Score with no signal", () => {
  it("opens from the copy saved on the phone: no server call, the copy's trait, the saved time", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    goOffline();
    show(h, { userId: A, token: "t" });
    expect(await screen.findByRole("heading", { level: 1, name: "Score plants" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Height/ })).toBeInTheDocument();
    expect(api.getProjectOverview).not.toHaveBeenCalled();
    expect(api.getProjectTraits).not.toHaveBeenCalled();
    expect(api.getPlants).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/app");
  });

  it("a project with no copy shows Not ready for offline, and calls nothing", async () => {
    const h = makeHarness();
    goOffline();
    show(h, { userId: A, token: "t" });
    expect(await screen.findByRole("heading", { name: "Not ready for offline" })).toBeInTheDocument();
    expect(api.getProjectOverview).not.toHaveBeenCalled();
  });

  it("only a prepared population can start: All plants and One line need signal, Start works for the population", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    goOffline();
    show(h, { userId: A, token: "t" }, "/app/projects/p1/score?population=7");
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    expect(screen.getByRole("radio", { name: /All plants/ })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("radio", { name: /One line/ })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("radio", { name: /One population/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Using the copy saved \d\d:\d\d\./)).toBeInTheDocument();
    expect(screen.getByText(/Ready offline, saved \d\d:\d\d/)).toBeInTheDocument();
    const start = screen.getByRole("button", { name: /^Start/ });
    expect(start).not.toHaveAttribute("aria-disabled");
    await act(async () => { userEvent.click(start); });
    expect(await screen.findByText(/Plant 1 of 2/)).toBeInTheDocument();
    expect(screen.getAllByText("T-001").length).toBeGreaterThan(0);
    expect(api.getPlants).not.toHaveBeenCalled();
  });

  it("Start is dimmed with a Needs signal caption until a prepared population is picked; a tap gives the Toast", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn F2" });
    goOffline();
    show(h, { userId: A, token: "t" });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    const start = screen.getByRole("button", { name: /^Start/ });
    expect(start).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Needs signal", { selector: "span" })).toBeInTheDocument();
    await act(async () => { userEvent.click(start); });
    expect(await screen.findByText("Needs signal. This population is not ready for offline.")).toBeInTheDocument();
    expect(screen.queryByText(/Plant 1 of/)).not.toBeInTheDocument();
  });

  it("'Only plants with no value yet' counts the copy's values and values waiting to send", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A); // a has no value, b already has 12
    goOffline();
    show(h, { userId: A, token: "t" }, "/app/projects/p1/score?population=7");
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    await h.settle(30);
    await h.enqueue(obs("c1", { plantId: "a", payload: { traitId: 1, value: 5, observedOn: "2026-12-20" } }));
    userEvent.click(screen.getByRole("checkbox", { name: /Only plants with no value yet/ }));
    await act(async () => { userEvent.click(screen.getByRole("button", { name: /^Start/ })); });
    expect(await screen.findByText(/Every plant here already has a Height value/)).toBeInTheDocument();
  });

  it("starting from a copy counts as using it (the 30 day clock restarts)", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    ageBundle(h.backend, A, "p1", 7, { savedDays: 20, usedDays: 20 });
    goOffline();
    show(h, { userId: A, token: "t" }, "/app/projects/p1/score?population=7");
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    await act(async () => { userEvent.click(screen.getByRole("button", { name: /^Start/ })); });
    await screen.findByText(/Plant 1 of 2/);
    const record = await (await h.openStore(A)).getBundle("p1", 7);
    expect(Date.now() - Date.parse(record.lastUsedAt)).toBeLessThan(60 * 1000);
  });

  it("a session in progress keeps its plants when the signal drops", async () => {
    const h = makeHarness();
    api.getPlants.mockResolvedValue(page([plant({ plantId: "a", tag: "P-001" }), plant({ plantId: "b", tag: "P-002" })], { pageSize: 100 }));
    show(h, { userId: A, token: "t" });
    userEvent.click(await screen.findByRole("button", { name: /^Start/ }));
    expect(await screen.findByText(/Plant 1 of 2/)).toBeInTheDocument();
    goOffline();
    expect(screen.getByText(/Plant 1 of 2/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Not ready for offline" })).not.toBeInTheDocument();
  });

  it("another account on this phone sees none of the first account's copies", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    goOffline();
    show(h, { userId: B, token: "t" });
    expect(await screen.findByRole("heading", { name: "Not ready for offline" })).toBeInTheDocument();
  });
});

describe("Score with a login that has run out", () => {
  it("makes no server call at all (not even a 401 that would wipe the offline session), and works from the copy", async () => {
    const h = makeHarness();
    mockNothingFromServer();
    await seedBundle(h.backend, A);
    show(h, { userId: A, expired: true, isAdmin: false }, "/app/projects/p1/score?population=7");
    expect(await screen.findByText(/Using the copy saved/)).toBeInTheDocument();
    await act(async () => { userEvent.click(screen.getByRole("button", { name: /^Start/ })); });
    expect(await screen.findByText(/Plant 1 of 2/)).toBeInTheDocument();
    await h.settle(50);
    Object.entries(api).forEach(([name, fn]) => {
      if (jest.isMockFunction(fn) && !/^(getPlantPhotos|getPhotoUrls)$/.test(name)) expect([name, fn.mock.calls.length]).toEqual([name, 0]);
    });
  });

  it("with no copy it shows Not ready for offline", async () => {
    const h = makeHarness();
    show(h, { userId: A, expired: true, isAdmin: false });
    expect(await screen.findByRole("heading", { name: "Not ready for offline" })).toBeInTheDocument();
    expect(api.getProjectOverview).not.toHaveBeenCalled();
  });
});

describe("Score setup online: Use offline", () => {
  it("keeps the scope picker, with one status line per population, and one card per population", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    show(h, { userId: A, token: "t" });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    userEvent.click(screen.getByRole("radio", { name: /One population/ }));
    expect(screen.getByRole("heading", { level: 2, name: "Use offline" })).toBeInTheDocument();
    const cards = within(screen.getByRole("list", { name: "Populations" })).getAllByRole("listitem");
    expect(cards.map((c) => within(c).getByRole("heading", { level: 3 }).textContent)).toEqual(["Spring F3", "Autumn F2"]);
    expect(await within(cards[0]).findByText("Ready offline")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Not available offline")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: /Population/ }));
    const options = await screen.findAllByRole("option");
    expect(within(options[0]).getByText(/Ready offline, saved \d\d:\d\d/)).toBeInTheDocument();
    expect(within(options[1]).getByText("Not available offline")).toBeInTheDocument();
  });

  it("preparing from the card saves a copy and the picker line follows", async () => {
    api.getOfflineBundle.mockResolvedValue({
      serverTime: "2026-12-20T10:00:00Z",
      projectId: "p1",
      population: { id: 8, label: "F2", name: "Autumn F2" },
      traits: [heightBundle],
      plants: { items: [{ plantId: "z", tag: "Z-1", traits: [] }], totalCount: 1, page: 1, pageSize: 500, totalPages: 1 },
    });
    const h = makeHarness();
    show(h, { userId: A, token: "t" });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    const card = await screen.findByRole("listitem", { name: "Autumn F2" });
    userEvent.click(within(card).getByRole("button", { name: "Make available offline" }));
    expect(await within(card).findByText("Ready offline")).toBeInTheDocument();
    expect((await (await h.openStore(A)).getBundle("p1", 8)).summary).toMatchObject({ lineName: "Roma", projectName: "Heirloom" });
  });

  it("the Score button on the offline Home preselects the population (?population=)", async () => {
    const h = makeHarness();
    show(h, { userId: A, token: "t" }, "/app/projects/p1/score?population=8");
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    expect(screen.getByRole("radio", { name: /One population/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: /Population/ })).toHaveTextContent("Roma · F2");
    await waitFor(() => expect(api.getProjectOverview).toHaveBeenCalledTimes(1));
  });

  it("cold offline start lists a population that was never prepared as not ready; choosing it does nothing; Start stays dimmed", async () => {
    const h = makeHarness();
    const populations = [
      { id: 7, name: "Spring F3", label: "F3", lineName: "Roma", plantCount: 2 },
      { id: 8, name: "Autumn F2", label: "F2", lineName: "Roma", plantCount: 5 },
    ];
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3", populations });
    goOffline();
    show(h, { userId: A, token: "t" });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    await waitFor(() => expect(screen.getByRole("button", { name: /Population/ })).toHaveTextContent("F3"));
    userEvent.click(screen.getByRole("button", { name: /Population/ }));
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(2);
    const autumn = options.find((o) => /F2/.test(o.textContent));
    expect(autumn).toHaveAttribute("aria-disabled", "true");
    expect(within(autumn).getByText("Not ready for offline.")).toBeInTheDocument();
    userEvent.click(autumn);
    expect(screen.getByRole("button", { name: /Population/ })).toHaveTextContent("F3");
    expect(api.getProjectOverview).not.toHaveBeenCalled();
  });

  it("a copy saved before the list existed still works (just its own population)", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    goOffline();
    show(h, { userId: A, token: "t" });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    userEvent.click(await screen.findByRole("button", { name: /Population/ }));
    expect(await screen.findAllByRole("option")).toHaveLength(1);
  });

  it("saved times keep the month's capital and show today as a time only", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn F2" });
    ageBundle(h.backend, A, "p1", 8, { savedDays: 3, usedDays: 3 });
    goOffline();
    show(h, { userId: A, token: "t" }, "/app/projects/p1/score?population=8");
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    expect(screen.getByText(/^Using the copy saved \d{1,2} [A-Z][a-z]{2}, \d\d:\d\d\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^Ready offline, saved \d{1,2} [A-Z][a-z]{2}, \d\d:\d\d$/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/saved \d{1,2} [a-z]{3},/);
  });

  it("a population that is not ready stays focusable with its full-contrast line, and choosing it does nothing", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn F2" });
    const lines = [{ ...overviewLines[0], populations: [...overviewLines[0].populations, population({ id: 9, label: "F1", name: "Third", plantCount: 1 })] }];
    goOffline();
    // The setup alone (the page itself would switch to the copies): the project was loaded, then signal went.
    h.show({ userId: A, token: "t" }, { extra: <ScoreSetup userId={A} projectId="p1" traits={[height]} lines={lines} backTo="/app" onStart={() => {}} /> });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    await h.settle(50);
    expect(screen.getByRole("radio", { name: /One population/ })).toHaveAttribute("aria-checked", "true");
    userEvent.click(screen.getByRole("button", { name: /Population/ }));
    const options = await screen.findAllByRole("option");
    const notReady = options.find((o) => /F1/.test(o.textContent));
    expect(notReady).toHaveAttribute("aria-disabled", "true");
    expect(notReady).toHaveAttribute("tabindex", "-1");
    expect(within(notReady).getByText("Not ready for offline.")).toBeInTheDocument();
    userEvent.click(notReady);
    expect(screen.getByRole("button", { name: /^Start/ })).toHaveAttribute("aria-disabled", "true");
  });

  it("with an expired login but signal, the dimmed choices and Start say Needs sign-in", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn F2" });
    show(h, { userId: A, expired: true, isAdmin: false });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    expect(screen.getAllByText("Needs sign-in").length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText("Needs signal")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Start/ })).toHaveAccessibleDescription("Needs sign-in");
  });

  it("offline with the project loaded, the scope defaults to the only prepared population", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    goOffline();
    h.show({ userId: A, token: "t" }, { extra: <ScoreSetup userId={A} projectId="p1" traits={[height]} lines={overviewLines} backTo="/app" onStart={() => {}} /> });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    expect(screen.getByRole("radio", { name: /One population/ })).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(screen.getByRole("button", { name: /Population/ })).toHaveTextContent("F3"));
  });

  const twoLines = [
    line({ id: 1, name: "Roma", plantCount: 2, populations: [population({ id: 7, label: "F3", name: "Spring F3", plantCount: 2 })] }),
    line({ id: 2, name: "Founders", plantCount: 5, populations: [population({ id: 9, label: "P", name: "Autumn 2026 · No field yet", plantCount: 5 })] }),
  ];
  const popList = twoLines.flatMap((l) => l.populations.map((p) => ({ id: p.id, name: p.name, label: p.label, lineName: l.name, plantCount: p.plantCount })));
  const optionTexts = async () => {
    userEvent.click(screen.getByRole("button", { name: /Population/ }));
    const options = await screen.findAllByRole("option");
    return options.map((o) => o.firstChild.textContent);
  };

  it("offline option text is the same as online, per population, with names and lines that differ", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3", lineName: "Roma", populations: popList });
    h.show({ userId: A, token: "t" }, { extra: <ScoreSetup userId={A} projectId="p1" traits={[height]} lines={twoLines} backTo="/app" onStart={() => {}} /> });
    await screen.findByRole("heading", { level: 1, name: "Score plants" });
    userEvent.click(screen.getByRole("radio", { name: /One population/ }));
    const online = await optionTexts();
    expect(online).toEqual(["Roma · F3 (2 plants)", "Founders · P (5 plants)"]);
    // The same project opened cold with no signal.
    const h2 = makeHarness();
    await seedBundle(h2.backend, A, { populationId: 7, name: "Spring F3", lineName: "Roma", populations: popList });
    goOffline();
    show(h2, { userId: A, token: "t" });
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Population/ }).length).toBeGreaterThan(0));
    const offline = await optionTexts();
    expect([...offline].sort()).toEqual([...online].sort());
  });

  it("the arrow keys reach the not-ready population, and Enter on it changes nothing", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3", lineName: "Roma", populations: popList });
    goOffline();
    show(h, { userId: A, token: "t" });
    await waitFor(() => expect(screen.getByRole("button", { name: /Population/ })).toHaveTextContent("Roma · F3"));
    userEvent.click(screen.getByRole("button", { name: /Population/ }));
    const options = await screen.findAllByRole("option");
    const ready = options.find((o) => /Roma/.test(o.textContent));
    const notReady = options.find((o) => /Founders/.test(o.textContent));
    await waitFor(() => expect(ready).toHaveFocus());
    fireEvent.keyDown(ready, { key: "ArrowDown" });
    expect(notReady).toHaveFocus();
    fireEvent.keyDown(notReady, { key: "ArrowUp" });
    expect(ready).toHaveFocus();
    fireEvent.keyDown(ready, { key: "ArrowDown" });
    fireEvent.keyDown(notReady, { key: "Enter" });
    fireEvent.click(notReady);
    expect(screen.getByRole("button", { name: /Population/ })).toHaveTextContent("Roma · F3");
    expect(notReady).toHaveAttribute("aria-disabled", "true");
    expect(notReady.firstChild).not.toHaveStyle("opacity: 0.6");
  });
});
