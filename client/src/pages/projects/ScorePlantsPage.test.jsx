import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { latestValue, line, observation, page, plant, population, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import ScorePlantsPage from "./ScorePlantsPage.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getProjectOverview",
    "getProjectTraits",
    "getPlants",
    "createObservations",
    "deleteObservation",
  ])
);

jest.setTimeout(30000);

const SelectProbe = () => {
  const { populationId } = useParams();
  const { state } = useLocation();
  return <p>{`Select page ${populationId} from ${state?.from}`}</p>;
};

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const renderPage = (route = "/app/projects/p1/score") =>
  renderWithProviders(
    <Routes>
      <Route path="/app/projects/:projectId/score" element={<ScorePlantsPage />} />
      <Route path="/app/projects/:projectId/lines" element={<p>Plants page</p>} />
      <Route path="/app/projects/:projectId/populations/:populationId/select" element={<SelectProbe />} />
    </Routes>,
    { authValue, route }
  );

const vigour = trait({
  id: 2,
  name: "Vigour",
  type: "scale",
  unit: null,
  direction: "higher",
  options: [
    { id: 11, label: "Weak", position: 1 },
    { id: 12, label: "Average", position: 2 },
    { id: 13, label: "Strong", position: 3 },
  ],
});
const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600 });
const plants = [
  plant({ plantId: "a", tag: "P-001" }),
  plant({ plantId: "b", tag: "P-002", traits: [latestValue({ traitId: 2, optionId: 12, optionLabel: "Average", value: null })] }),
  plant({ plantId: "c", tag: "P-003" }),
];

// user-event 13 is synchronous: act lets the saves it starts settle.
const click = (el) => act(async () => { userEvent.click(el); });
const type = (el, text) => act(async () => { userEvent.type(el, text); });

let nextId;
beforeEach(() => {
  jest.resetAllMocks();
  nextId = 100;
  api.getProjectOverview.mockResolvedValue({ projectHeaders: { project_name: "Heirloom" }, lines: [line({ plantCount: 3 })] });
  api.getProjectTraits.mockResolvedValue([weight, vigour]);
  api.getPlants.mockResolvedValue(page(plants, { pageSize: 100 }));
  api.createObservations.mockImplementation(async (u, p, plantId, { items }) => {
    const item = items[0];
    const opt = vigour.options.find((o) => o.id === item.optionId);
    return [observation({ id: nextId++, plantId, traitId: item.traitId, value: item.value ?? null, optionId: item.optionId ?? null, optionLabel: opt?.label ?? null, observedOn: item.observedOn })];
  });
  api.deleteObservation.mockResolvedValue(undefined);
});

const pickTrait = (name) => click(screen.getByRole("radio", { name: new RegExp(name) }));
const start = async () => {
  await click(screen.getByRole("button", { name: /^Start/ }));
  await screen.findByText(/Plant 1 of/);
};
const setupAndStart = async (name = "Vigour") => {
  renderPage();
  await screen.findByRole("radiogroup", { name: "Trait to score" });
  await pickTrait(name);
  await start();
};
const heading = (tag) => screen.getByRole("heading", { name: tag });

describe("Score plants setup", () => {
  it("shows the traits and the plant count, and starts a session", async () => {
    renderPage();
    expect(await screen.findByRole("radio", { name: /Fruit weight/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start with 3 plants" })).toBeInTheDocument();
    await pickTrait("Vigour");
    await start();
    expect(api.getPlants).toHaveBeenCalledWith("u1", "p1", { page: 1, pageSize: 100 });
    expect(heading("P-001")).toBeInTheDocument();
  });

  it("validates the date and the line before starting", async () => {
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await click(screen.getByRole("radio", { name: /One line/ }));
    await click(screen.getByRole("button", { name: /^Start/ }));
    expect(await screen.findByText("Pick a line.")).toBeInTheDocument();
    const date = screen.getByLabelText(/3\. Date/);
    await userEvent.clear(date);
    await click(screen.getByRole("button", { name: /^Start/ }));
    expect(await screen.findByText("Pick a date.")).toBeInTheDocument();
    expect(api.getPlants).not.toHaveBeenCalled();
  });

  it("pages through every plant of a big set", async () => {
    const first = Array.from({ length: 100 }, (_, i) => plant({ plantId: `x${i}`, tag: `X-${i}` }));
    const second = Array.from({ length: 20 }, (_, i) => plant({ plantId: `y${i}`, tag: `Y-${i}` }));
    api.getPlants.mockResolvedValueOnce(page(first, { totalCount: 120, pageSize: 100 })).mockResolvedValueOnce(page(second, { page: 2, totalCount: 120, pageSize: 100 }));
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await start();
    expect(api.getPlants).toHaveBeenCalledTimes(2);
    expect(api.getPlants).toHaveBeenLastCalledWith("u1", "p1", { page: 2, pageSize: 100 });
    expect(screen.getByText("Plant 1 of 120")).toBeInTheDocument();
    // No strip above 30 plants.
    expect(screen.queryByRole("group", { name: "Plants in this session" })).not.toBeInTheDocument();
  });

  it("can score only plants with no value yet", async () => {
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await pickTrait("Vigour");
    await click(screen.getByRole("checkbox", { name: /Only plants with no value yet/ }));
    await start();
    expect(screen.getByText("Plant 1 of 2")).toBeInTheDocument();
  });

  it("explains when every plant already has a value", async () => {
    api.getPlants.mockResolvedValue(page([plants[1]]));
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await pickTrait("Vigour");
    await click(screen.getByRole("checkbox", { name: /Only plants with no value yet/ }));
    await click(screen.getByRole("button", { name: /^Start/ }));
    expect(await screen.findByText(/already has a Vigour value/)).toBeInTheDocument();
  });

  it("shows an empty state when the project has no traits", async () => {
    api.getProjectTraits.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/No traits yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Start/ })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Open Traits" })).toHaveAttribute("href", "/app/projects/p1/traits");
  });

  it("with no answer at all (no signal) the plants note is calm, not a red alert, and Retry still works", async () => {
    api.getPlants.mockRejectedValueOnce(new Error("Network Error")); // no `response`
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await click(screen.getByRole("button", { name: /^Start/ }));
    expect(await screen.findByText("Needs signal. These plants are not on this phone yet. Make this population available offline when you have signal.")).toBeInTheDocument();
    expect(screen.queryByText(/Could not load the plants/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await click(screen.getByRole("button", { name: /^Start/ }));
    await screen.findByText(/Plant 1 of/);
  });

  // PR 7e: a server answer (500) keeps the red alert; only "no answer" became the neutral note above.
  it("shows an error with retry when the plants cannot be loaded", async () => {
    api.getPlants.mockRejectedValueOnce({ response: { status: 500 } });
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await click(screen.getByRole("button", { name: /^Start/ }));
    expect(await screen.findByText(/Could not load the plants/)).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText(/Plant 1 of/);
  });

  it("no answer at all while loading the project or its traits is a calm note, a server answer stays red", async () => {
    api.getProjectOverview.mockRejectedValueOnce(new Error("Network Error"));
    const first = renderPage();
    expect(await screen.findByText(/Needs signal\. This project will work again/)).toBeInTheDocument();
    expect(screen.queryByText(/Could not load this project/)).not.toBeInTheDocument();
    first.unmount();
    api.getProjectTraits.mockRejectedValueOnce(new Error("Network Error"));
    const second = renderPage();
    expect(await screen.findByText("Needs signal. The traits for this project are not on this phone yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Could not load the traits/)).not.toBeInTheDocument();
    second.unmount();
    api.getProjectTraits.mockRejectedValueOnce({ response: { status: 500 } });
    renderPage();
    expect(await screen.findByText(/Could not load the traits/)).toBeInTheDocument();
  });

  it("shows no access for a project the user cannot open", async () => {
    api.getProjectOverview.mockRejectedValue({ response: { status: 404 } });
    renderPage();
    expect(await screen.findByText("You do not have access to this project.")).toBeInTheDocument();
  });
});

describe("Scoring session", () => {
  it("saves a tapped level and moves to the next plant", async () => {
    await setupAndStart();
    expect(screen.getByText("No earlier value")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "3, Strong" }));
    await waitFor(() => expect(heading("P-002")).toBeInTheDocument());
    expect(api.createObservations).toHaveBeenCalledWith("u1", "p1", "a", {
      items: [expect.objectContaining({ traitId: 2, optionId: 13, source: "typed", clientId: expect.any(String) })],
    }, { skipAuthRedirect: true });
    expect(screen.getByRole("status")).toHaveTextContent("Saved 3 Strong for P-001, next P-002");
    expect(screen.getByText("Plant 2 of 3")).toBeInTheDocument();
    expect(screen.getByText(/Last 2 Average/)).toBeInTheDocument();
    expect(heading("P-002")).toHaveFocus();
  });

  it("waits for Save and next when one-tap is turned off", async () => {
    renderPage();
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await pickTrait("Vigour");
    await click(screen.getByRole("checkbox", { name: /Tap a value to save it/ }));
    await start();
    await click(screen.getByRole("button", { name: "2, Average" }));
    expect(api.createObservations).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "2, Average" })).toHaveAttribute("aria-pressed", "true");
    await click(screen.getByRole("button", { name: "Save and next" }));
    await waitFor(() => expect(heading("P-002")).toBeInTheDocument());
    expect(api.createObservations).toHaveBeenCalledTimes(1);
  });

  it("saves a number with Enter, and several values for one plant with Add another", async () => {
    await setupAndStart("Fruit weight");
    const input = screen.getByLabelText("Value for P-001");
    expect(input).toHaveAttribute("inputmode", "decimal");
    await type(input, "190");
    await click(screen.getByRole("button", { name: "Add another" }));
    await waitFor(() => expect(screen.getByLabelText("Value for P-001")).toHaveValue(""));
    expect(heading("P-001")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Saved for this plant" })).toHaveTextContent("190 g");
    await type(screen.getByLabelText("Value for P-001"), "205{Enter}");
    await waitFor(() => expect(heading("P-002")).toBeInTheDocument());
    expect(api.createObservations).toHaveBeenNthCalledWith(1, "u1", "p1", "a", { items: [expect.objectContaining({ traitId: 1, value: 190 })] }, { skipAuthRedirect: true });
    expect(api.createObservations).toHaveBeenNthCalledWith(2, "u1", "p1", "a", { items: [expect.objectContaining({ traitId: 1, value: 205 })] }, { skipAuthRedirect: true });
  });

  it("rejects a number outside the range without calling the server", async () => {
    await setupAndStart("Fruit weight");
    await type(screen.getByLabelText("Value for P-001"), "9000{Enter}");
    expect(await screen.findByText(/must be between 5 and 600 g/)).toBeInTheDocument();
    expect(api.createObservations).not.toHaveBeenCalled();
  });

  it("skips, goes back and jumps with the strip", async () => {
    await setupAndStart();
    await click(screen.getByRole("button", { name: "Skip plant" }));
    await waitFor(() => expect(heading("P-002")).toBeInTheDocument());
    const strip = screen.getByRole("group", { name: "Plants in this session" });
    expect(within(strip).getByRole("button", { name: "P-001, skipped" })).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "P-002, not yet" })).toHaveAttribute("aria-current", "step");
    await click(screen.getByRole("button", { name: "Back" }));
    expect(heading("P-001")).toBeInTheDocument();
    await click(within(strip).getByRole("button", { name: "P-003, not yet" }));
    expect(heading("P-003")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Session progress" })).toHaveAttribute("aria-valuenow", "67");
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
  });

  it("keeps the value and offers Retry when a save fails, without advancing", async () => {
    await setupAndStart();
    api.createObservations.mockRejectedValueOnce(new Error("offline"));
    await click(screen.getByRole("button", { name: "2, Average" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not save/);
    expect(heading("P-001")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2, Average" })).toHaveAttribute("aria-pressed", "true");
    await click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(heading("P-002")).toBeInTheDocument());
    expect(api.createObservations).toHaveBeenCalledTimes(2);
  });

  it("shows a server message on the value without advancing", async () => {
    await setupAndStart("Fruit weight");
    api.createObservations.mockRejectedValueOnce({ response: { status: 400, data: { message: "Fruit weight must be at least 5.", field: "items[0].value", code: "out_of_range" } } });
    await type(screen.getByLabelText("Value for P-001"), "50{Enter}");
    expect(await screen.findByText("Fruit weight must be at least 5.")).toBeInTheDocument();
    expect(heading("P-001")).toBeInTheDocument();
  });

  it("removes a value saved in this session", async () => {
    await setupAndStart("Fruit weight");
    await type(screen.getByLabelText("Value for P-001"), "190");
    await click(screen.getByRole("button", { name: "Add another" }));
    await click(await screen.findByRole("button", { name: "Remove 190 g" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Saved for this plant" })).not.toBeInTheDocument());
    expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "a", 100);
  });

  const runThrough = async () => {
    await setupAndStart();
    await click(screen.getByRole("button", { name: "3, Strong" }));
    await waitFor(() => heading("P-002"));
    await click(screen.getByRole("button", { name: "Skip plant" }));
    await waitFor(() => heading("P-003"));
    await click(screen.getByRole("button", { name: "1, Weak" }));
    await screen.findByText("Vigour: session finished");
  };

  it("finishes with counts, reviews the skipped plants and undoes the session", async () => {
    await runThrough();
    expect(screen.getByText("2 of 3 plants scored · 2 observations saved · 1 skipped")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Review 1 skipped" }));
    expect(await screen.findByText("Plant 1 of 1")).toBeInTheDocument();
    expect(heading("P-002")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "2, Average" }));
    await screen.findByText("Vigour: session finished");
    expect(screen.getByText("3 of 3 plants scored · 3 observations saved · 0 skipped")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Review/ })).not.toBeInTheDocument();

    await click(screen.getByRole("button", { name: "Undo session" }));
    expect(screen.getByText("Remove all 3 observations from this session?")).toBeInTheDocument();
    expect(api.deleteObservation).not.toHaveBeenCalled();
    await click(screen.getByRole("button", { name: "Remove" }));
    await screen.findByText("Session removed. Earlier history is untouched.");
    expect(api.deleteObservation).toHaveBeenCalledTimes(3);
    expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "a", 100);
    expect(screen.getByText(/0 of 3 plants scored · 0 observations saved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo session" })).toBeDisabled();
  });

  it("keeps what could not be removed when undoing a session", async () => {
    await runThrough();
    api.deleteObservation.mockRejectedValueOnce({ response: { status: 500 } });
    await click(screen.getByRole("button", { name: "Undo session" }));
    await click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("1 observation could not be removed. Try again.")).toBeInTheDocument();
    expect(screen.getByText(/1 observation saved/)).toBeInTheDocument();
  });

  describe("Ready to choose?", () => {
    it("offers to rank the scored plants and goes to their population's Select page", async () => {
      await runThrough();
      expect(screen.getByRole("heading", { name: "Ready to choose?" })).toBeInTheDocument();
      expect(screen.getByText("Rank these plants against your targets, then keep, maybe or discard each one.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
      await click(screen.getByRole("button", { name: "Rank these plants" }));
      expect(await screen.findByText("Select page 10 from /app/projects/p1/lines")).toBeInTheDocument();
    });

    it("lets the user pick a population when the session covered several, most scored first", async () => {
      const mixed = [
        plant({ plantId: "a", tag: "P-001", populationId: 11 }),
        plant({ plantId: "b", tag: "P-002", populationId: 11 }),
        plant({ plantId: "c", tag: "P-003", populationId: 10 }),
      ];
      api.getPlants.mockResolvedValue(page(mixed, { pageSize: 100 }));
      api.getProjectOverview.mockResolvedValue({
        projectHeaders: { project_name: "Heirloom" },
        lines: [line({ plantCount: 3, populations: [population({ id: 10, name: "Spring plot" }), population({ id: 11, name: "Autumn plot" })] })],
      });
      await setupAndStart();
      await click(screen.getByRole("button", { name: "3, Strong" }));
      await waitFor(() => heading("P-002"));
      await click(screen.getByRole("button", { name: "3, Strong" }));
      await waitFor(() => heading("P-003"));
      await click(screen.getByRole("button", { name: "1, Weak" }));
      await screen.findByText("Vigour: session finished");
      await click(screen.getByRole("button", { name: "Rank these plants" }));
      const menu = await screen.findByRole("menu", { name: "Pick a population" });
      const items = within(menu).getAllByRole("menuitem").map((i) => i.textContent);
      expect(items).toEqual(["Autumn plot · 2 scored", "Spring plot · 1 scored"]);
      await click(within(menu).getByRole("menuitem", { name: "Autumn plot · 2 scored" }));
      expect(await screen.findByText(/^Select page 11/)).toBeInTheDocument();
    });

    it("is not shown when no plant was scored", async () => {
      await setupAndStart();
      await click(screen.getByRole("button", { name: "Skip plant" }));
      await waitFor(() => heading("P-002"));
      await click(screen.getByRole("button", { name: "Skip plant" }));
      await waitFor(() => heading("P-003"));
      await click(screen.getByRole("button", { name: "Skip plant" }));
      await screen.findByText("Vigour: session finished");
      expect(screen.getByText(/0 of 3 plants scored/)).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Ready to choose?" })).not.toBeInTheDocument();
    });
  });

  it("goes back to the plants with Done", async () => {
    await runThrough();
    await click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Plants page")).toBeInTheDocument();
  });

  it("asks before leaving a running session and leaves on confirm", async () => {
    await setupAndStart();
    await click(screen.getByRole("button", { name: "3, Strong" }));
    await waitFor(() => heading("P-002"));
    await click(screen.getByRole("button", { name: "Close scoring session" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave this session?" });
    expect(dialog).toHaveTextContent("The 1 value already saved stays saved.");
    await click(within(dialog).getByRole("button", { name: "Keep scoring" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(heading("P-002")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Close scoring session" }));
    await click(await screen.findByRole("button", { name: "Leave session" }));
    expect(await screen.findByText("Plants page")).toBeInTheDocument();
  });

  it("does not carry a running session over to another project's score route", async () => {
    const Switch = () => {
      const navigate = useNavigate();
      return <button type="button" onClick={() => navigate("/app/projects/p2/score")}>Go to p2</button>;
    };
    renderWithProviders(
      <>
        <Switch />
        <Routes>
          <Route path="/app/projects/:projectId/score" element={<ScorePlantsPage />} />
        </Routes>
      </>,
      { authValue, route: "/app/projects/p1/score" }
    );
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    await pickTrait("Vigour");
    await start();
    await click(screen.getByRole("button", { name: "Go to p2" }));
    expect(await screen.findByRole("radiogroup", { name: "Trait to score" })).toBeInTheDocument();
    expect(screen.queryByText(/Plant 1 of/)).not.toBeInTheDocument();
  });

  it("opens with a line from the link already chosen", async () => {
    renderPage("/app/projects/p1/score?line=1");
    await screen.findByRole("radiogroup", { name: "Trait to score" });
    expect(screen.getByRole("radio", { name: /One line/ })).toHaveAttribute("aria-checked", "true");
    await start();
    expect(api.getPlants).toHaveBeenCalledWith("u1", "p1", { lineId: 1, page: 1, pageSize: 100 });
  });
});
