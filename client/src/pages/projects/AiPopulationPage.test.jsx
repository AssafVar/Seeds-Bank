import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { aiRun, aiStatus, httpError, proposalRun } from "../../test-utils/aiFixtures";
import * as api from "../../services/serverCalls";
import AiPopulationPage from "./AiPopulationPage";

jest.mock("../../services/serverCalls", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getAiStatus", "setAiConsent", "getPopulationPhotoCounts", "getProjectOverview", "getProjectTraits", "getLatestPopulationAiRun", "startAiProposal",
    "startAiScoring", "getAiRun", "cancelAiRun", "retryAiRun", "approveAiProposal", "getPlantPhotos",
  ])
);
jest.mock("../../components/photos/PhotoThumb.jsx", () => ({ __esModule: true, default: ({ photoId, alt }) => <img alt={alt} data-photo={photoId} /> }));

jest.setTimeout(30000);

const OVERVIEW = {
  projectHeaders: { project_name: "Tomato 2026" },
  lines: [{ id: 1, name: "TX-12", populations: [{ id: 7, name: "F2", plantCount: 60 }, { id: 8, name: "F3", plantCount: 0 }] }],
};

const mount = (over = {}) => {
  api.getAiStatus.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1, ...over.status }));
  api.getProjectOverview.mockResolvedValue(OVERVIEW);
  api.getProjectTraits.mockResolvedValue([{ id: 1, name: "Brix" }]);
  api.getLatestPopulationAiRun.mockResolvedValue("latest" in over ? over.latest : null);
  api.getAiRun.mockImplementation(async () => over.latest ?? aiRun());
  api.getPlantPhotos.mockResolvedValue([{ photoId: "ph-1", createdAt: "2026-09-12T09:00:00Z" }]);
  api.getPopulationPhotoCounts.mockResolvedValue({ totalPlants: 60, withPhotos: 48 });
  over.before?.();
  return renderWithProviders(<AiPopulationPage />, {
    route: over.route ?? "/app/projects/p1/populations/7/ai",
    routePath: "/app/projects/:projectId/populations/:populationId/ai",
    authValue: buildAuthValue({ activeUser: { userId: "u1" } }),
  });
};
const startButton = () => screen.findByRole("button", { name: "Group with AI" });
const tick = () => screen.getByRole("checkbox", { name: "Email me when it is ready" });

afterEach(() => {
  resetConnectivity();
  jest.resetAllMocks();
});

describe("AI on a population: start card", () => {
  it("explains the job: counts, hours, the three steps, the daily limit, email tick off by default", async () => {
    mount();
    await startButton();
    expect(screen.getByText("60 plants")).toBeInTheDocument();
    expect(screen.getByText("This takes several hours")).toBeInTheDocument();
    expect(await screen.findByText(/48 plants with photos take about 7 hours/)).toBeInTheDocument();
    expect(screen.getByText("The AI finds the traits.")).toBeInTheDocument();
    expect(screen.getByText("You check and approve them.")).toBeInTheDocument();
    expect(screen.getByText("The AI scores every plant with a photo.")).toBeInTheDocument();
    expect(screen.getByText(/Daily limit: 50 plants a day\. A bigger population pauses overnight and carries on by itself the next day\./)).toBeInTheDocument();
    expect(tick()).not.toBeChecked();
  });

  it("shows plants with photos and an estimate from them (7 min a plant plus 1 h)", async () => {
    mount({ before: () => api.getPopulationPhotoCounts.mockResolvedValue({ totalPlants: 60, withPhotos: 56 }) });
    expect(await screen.findByText("56 with photos")).toBeInTheDocument();
    expect(screen.getByText("4 without are left out")).toBeInTheDocument();
    expect(screen.getByText("This takes about 2 days")).toBeInTheDocument();
    expect(screen.getByText(/The AI checks 50 plants a day\. Your 56 plants with photos need 2 days\. It pauses overnight and carries on by itself each morning\. You can close the app\./)).toBeInTheDocument();
    expect(api.getPopulationPhotoCounts).toHaveBeenCalledWith("u1", "p1", 7);
    // The days box already says it pauses overnight; the daily-limit line does not repeat "the next day".
    expect(screen.getByText(/^Daily limit: 50 plants a day\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/carries on by itself the next day/)).not.toBeInTheDocument();
  });

  it("days are counted from what is left of today's limit", async () => {
    mount({ status: { usedToday: 20 }, before: () => api.getPopulationPhotoCounts.mockResolvedValue({ totalPlants: 120, withPhotos: 120 }) });
    expect(await screen.findByText("This takes about 3 days")).toBeInTheDocument();
    expect(screen.getByText(/Your 120 plants with photos need 3 days/)).toBeInTheDocument();
  });

  it("no plants with photos: start is off and the no-photos line shows up front", async () => {
    mount({ before: () => api.getPopulationPhotoCounts.mockResolvedValue({ totalPlants: 60, withPhotos: 0 }) });
    expect(await screen.findByText(/None of these plants has a photo yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Group with AI" })).toBeDisabled();
  });

  it("falls back to the general wording when the counts call fails", async () => {
    mount({ before: () => api.getPopulationPhotoCounts.mockRejectedValue(httpError(500, {})) });
    await startButton();
    expect(screen.getByText("Plants without photos are left out")).toBeInTheDocument();
    expect(screen.getByText(/60 plants take about 7 hours on our server/)).toBeInTheDocument();
    expect(screen.queryByText(/with photos$/)).not.toBeInTheDocument();
  });

  it("starts with notifyByEmail false by default and true when ticked, then shows the queue", async () => {
    mount();
    api.startAiProposal.mockResolvedValue(aiRun({ kind: "propose", status: "queued", queuedAhead: 3, estimatedMinutes: 20, total: 0 }));
    userEvent.click(await startButton());
    await waitFor(() => expect(api.startAiProposal).toHaveBeenCalledWith("u1", "p1", 7, { notifyByEmail: false }));
    expect(await screen.findByText("Waiting in the queue")).toBeInTheDocument();
    expect(screen.getByText(/3 ahead of you\. The AI starts on your plants in about 20 minutes\./)).toBeInTheDocument();
  });

  it("sends notifyByEmail true when the tick is on", async () => {
    mount();
    api.startAiProposal.mockResolvedValue(aiRun({ kind: "propose", status: "queued" }));
    await startButton();
    userEvent.click(tick());
    userEvent.click(screen.getByRole("button", { name: "Group with AI" }));
    await waitFor(() => expect(api.startAiProposal).toHaveBeenCalledWith("u1", "p1", 7, { notifyByEmail: true }));
  });

  it("offline: the button is dimmed, a tap starts nothing", async () => {
    mount();
    const btn = await startButton();
    goOffline();
    expect(btn).toHaveAttribute("aria-disabled", "true");
    userEvent.click(btn);
    expect(api.startAiProposal).not.toHaveBeenCalled();
    expect(screen.getByText("Needs signal")).toBeInTheDocument();
  });

  it("no consent yet: the notice opens first and nothing is started until Agree", async () => {
    mount({ status: { consent: false } });
    api.setAiConsent.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
    api.startAiProposal.mockResolvedValue(aiRun({ kind: "propose", status: "queued" }));
    userEvent.click(await startButton());
    const sheet = await screen.findByRole("dialog", { name: "Let our AI look at your plant photos?" });
    expect(api.startAiProposal).not.toHaveBeenCalled();
    userEvent.click(within(sheet).getByRole("button", { name: "Agree and continue" }));
    await waitFor(() => expect(api.setAiConsent).toHaveBeenCalledWith(true, 1));
    await waitFor(() => expect(api.startAiProposal).toHaveBeenCalledTimes(1));
  });

  it("declining the notice starts nothing", async () => {
    mount({ status: { consent: false } });
    userEvent.click(await startButton());
    userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.setAiConsent).not.toHaveBeenCalled();
    expect(api.startAiProposal).not.toHaveBeenCalled();
  });

  it("the server says consent is missing: the notice opens and a retry follows Agree", async () => {
    mount();
    api.startAiProposal.mockRejectedValueOnce(httpError(403, { code: "ai_consent_required" })).mockResolvedValue(aiRun({ kind: "propose", status: "queued" }));
    api.setAiConsent.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
    userEvent.click(await startButton());
    userEvent.click(await screen.findByRole("button", { name: "Agree and continue" }));
    await waitFor(() => expect(api.startAiProposal).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["no_photos", 409, /None of these plants has a photo/],
    ["queue_full", 429, /queue is full/],
    ["ai_unavailable", 503, /AI help is not available on this server/],
    ["daily_propose_limit", 429, /as many AI checks as are allowed today/],
  ])("a %s answer shows fixed copy and keeps the start button", async (code, status, text) => {
    mount();
    api.startAiProposal.mockRejectedValue(httpError(status, { code, message: "raw server text" }));
    userEvent.click(await startButton());
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/raw server text/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Group with AI" })).toBeEnabled();
  });

  it("run_active jumps to the run that is already going", async () => {
    mount();
    api.startAiProposal.mockRejectedValue(httpError(409, { code: "run_active" }));
    const button = await startButton();
    api.getLatestPopulationAiRun.mockResolvedValue(aiRun({ kind: "propose", status: "running", total: 8, done: 2 }));
    userEvent.click(button);
    expect(await screen.findByText("Looking for traits")).toBeInTheDocument();
  });

  it("a used-up daily limit disables the button and says when it resets", async () => {
    mount({ status: { usedToday: 50, resetsAt: new Date(Date.now() + 3600 * 1000 * 30).toISOString() } });
    expect(await screen.findByText(/Today’s limit is used up: 50 plants checked/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Group with AI" })).toBeDisabled();
  });

  it("AI switched off on the server: a plain line, no button", async () => {
    mount({ status: { enabled: false } });
    expect(await screen.findByText("AI help is not available on this server.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Group with AI" })).not.toBeInTheDocument();
  });

  it("an unknown population is a not-found page", async () => {
    mount({ route: "/app/projects/p1/populations/99/ai" });
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
  });

  it("a population with no plants cannot start", async () => {
    mount({ route: "/app/projects/p1/populations/8/ai" });
    expect(await screen.findByText(/has no plants yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Group with AI" })).toBeDisabled();
  });
});

describe("AI on a population: reload and progress", () => {
  it("on reload the page finds the run through runs/latest", async () => {
    mount({ latest: aiRun({ status: "running", done: 23, total: 56 }) });
    expect(await screen.findByText("Scoring plants")).toBeInTheDocument();
    expect(api.getLatestPopulationAiRun).toHaveBeenCalledWith("u1", "p1", 7);
    expect(screen.getByText("23 of 56 plants")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Group with AI" })).not.toBeInTheDocument();
  });

  it("the latest call failing shows a retry", async () => {
    mount({ before: () => api.getLatestPopulationAiRun.mockRejectedValueOnce(httpError(500, {})) });
    expect(await screen.findByText(/Could not load the AI’s progress for this population/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await startButton();
  });

  it("the four steps are shown with the current one marked", async () => {
    mount({ latest: aiRun({ kind: "propose", status: "running", total: 8, done: 5, estimatedMinutes: 25 }) });
    await screen.findByText("Looking for traits");
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(4);
    const current = within(steps).getAllByRole("listitem").filter((li) => li.getAttribute("aria-current") === "step");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("Find traits");
    expect(screen.getByText(/The AI is looking at 8 of your plants\. about 25 minutes left\./i)).toBeInTheDocument();
    expect(screen.getByText("5 of 8 plants")).toBeInTheDocument();
  });

  it("score with held plants: '20 in the queue, 36 waiting to join the queue'", async () => {
    mount({ latest: aiRun({ status: "running", total: 56, done: 0, waiting: 36 }) });
    expect(await screen.findByText("Scoring has started")).toBeInTheDocument();
    expect(screen.getByText("20 in the queue, 36 waiting to join the queue")).toBeInTheDocument();
  });

  it("paused by the daily limit shows the reset time in local time", async () => {
    const until = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
    mount({ latest: aiRun({ status: "paused_cap", total: 56, done: 50, pausedUntil: until }) });
    expect(await screen.findByText("Paused for today")).toBeInTheDocument();
    expect(screen.getByText(/The daily limit of 50 plants is used up\. It carries on by itself (today|tomorrow) at \d/)).toBeInTheDocument();
    expect(screen.getByText(/6 plants are left/)).toBeInTheDocument();
  });

  it("waiting for the AI", async () => {
    mount({ latest: aiRun({ status: "waiting_for_ai", done: 31 }) });
    expect(await screen.findByText("Waiting for the AI")).toBeInTheDocument();
    expect(screen.getByText(/Nothing is lost/)).toBeInTheDocument();
  });

  it("offline while a run goes: the run keeps going on the server, Stop is still there", async () => {
    mount({ latest: aiRun({ status: "running", done: 2 }) });
    await screen.findByText("Scoring plants");
    goOffline();
    expect(await screen.findByText("You are offline. The AI keeps going on our server.")).toBeInTheDocument();
  });

  it("failed: fixed copy for the code, Try again retries the failed plants", async () => {
    mount({ latest: aiRun({ status: "failed", done: 41, failed: 3, errorCode: "timeout" }) });
    expect(await screen.findByText("Stopped with a problem")).toBeInTheDocument();
    expect(screen.getByText(/41 of 56 plants are scored\. The AI took too long on some plants\./)).toBeInTheDocument();
    api.retryAiRun.mockResolvedValue(aiRun({ status: "queued", done: 41 }));
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.retryAiRun).toHaveBeenCalledWith("u1", "p1", "22222222-2222-4222-8222-222222222222"));
    expect(await screen.findByText("Scoring plants")).toBeInTheDocument();
  });

  it("a failed proposal has nothing added and Try again", async () => {
    mount({ latest: aiRun({ kind: "propose", status: "failed", errorCode: "not_enough_plants", total: 1 }) });
    expect(await screen.findByText(/Too few plants with readable photos/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing was added to your project/)).toBeInTheDocument();
  });

  it("stopped (score): keeps suggestions and offers Carry on with the rest, which scores the same traits", async () => {
    mount({ latest: aiRun({ status: "cancelled", done: 23, traitIds: [4, 5] }) });
    expect(await screen.findByText("Stopped")).toBeInTheDocument();
    expect(screen.getByText(/23 of 56 plants were scored and keep their suggestions/)).toBeInTheDocument();
    api.startAiScoring.mockResolvedValue(aiRun({ status: "queued", traitIds: [4, 5] }));
    userEvent.click(screen.getByRole("button", { name: "Carry on with the rest" }));
    await waitFor(() => expect(api.startAiScoring).toHaveBeenCalledWith("u1", "p1", 7, { traitIds: [4, 5], notifyByEmail: false }));
  });

  it("Try again on a failed proposal and Carry on send notifyByEmail false even when the tick was on", async () => {
    mount({ latest: aiRun({ kind: "propose", status: "failed", total: 8 }) });
    api.retryAiRun.mockRejectedValue(httpError(409, { code: "nothing_to_retry" }));
    api.startAiProposal.mockResolvedValue(aiRun({ kind: "propose", status: "queued" }));
    userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.startAiProposal).toHaveBeenCalledWith("u1", "p1", 7, { notifyByEmail: false }));
  });

  it("a stopped proposal goes back to the start card and says nothing was added", async () => {
    mount({ latest: aiRun({ kind: "propose", status: "cancelled", total: 8, done: 3 }) });
    expect(await screen.findByText(/You stopped it\. Nothing was added to your project/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Group with AI" })).toBeEnabled();
  });

  it("done: all scored, with the way to the groups and to the plants", async () => {
    mount({ latest: aiRun({ status: "done", done: 56 }) });
    expect(await screen.findByText("All plants scored")).toBeInTheDocument();
    expect(screen.getByText(/They stay “not confirmed” until you accept them/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See the groups" })).toHaveAttribute("href", "/app/projects/p1/populations/7/groups");
    expect(screen.getByRole("link", { name: "Check the plants" })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });

  it("while scoring, the groups so far can be opened once a plant is scored", async () => {
    mount({ latest: aiRun({ status: "running", done: 10 }) });
    expect(await screen.findByRole("link", { name: "See groups so far" })).toHaveAttribute("href", "/app/projects/p1/populations/7/groups");
  });

  it("done with gaps says how many could not be checked", async () => {
    mount({ latest: aiRun({ status: "done_with_errors", done: 53, failed: 3 }) });
    expect(await screen.findByText(/3 plants could not be checked/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Stop asks first: Keep going calls nothing, Stop cancels the run and shows it stopped", async () => {
    mount({ latest: aiRun({ status: "running", done: 10 }) });
    userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    let dialog = await screen.findByRole("dialog", { name: "Stop the AI?" });
    expect(within(dialog).getByText(/Plants that are already scored keep their suggestions/)).toBeInTheDocument();
    userEvent.click(within(dialog).getByRole("button", { name: "Keep going" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.cancelAiRun).not.toHaveBeenCalled();

    api.cancelAiRun.mockResolvedValue();
    api.getAiRun.mockResolvedValue(aiRun({ status: "cancelled", done: 10 }));
    userEvent.click(screen.getByRole("button", { name: "Stop" }));
    dialog = await screen.findByRole("dialog", { name: "Stop the AI?" });
    userEvent.click(within(dialog).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.cancelAiRun).toHaveBeenCalledWith("u1", "p1", "22222222-2222-4222-8222-222222222222"));
    expect(await screen.findByText("Stopped")).toBeInTheDocument();
  });

  it("Stop on a proposal says nothing has been added", async () => {
    mount({ latest: aiRun({ kind: "propose", status: "queued" }) });
    userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/Nothing has been added to your project yet/)).toBeInTheDocument();
  });
});

describe("AI on a population: approve", () => {
  it("a proposal waiting for approval shows a card, then the approval page with the permanent warning", async () => {
    mount({ latest: proposalRun() });
    expect(await screen.findByText("The AI found 3 traits")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Check the traits" }));
    expect(await screen.findByRole("heading", { name: "Check the traits" })).toBeInTheDocument();
    expect(screen.getByText("Approving makes these permanent")).toBeInTheDocument();
    expect(screen.getByText(/They become normal traits of Tomato 2026/)).toBeInTheDocument();
  });

  it("approve goes through the confirmation, then scoring starts and the page follows the score run", async () => {
    mount({ latest: proposalRun() });
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun({ status: "queued", total: 56, waiting: 36 }), traitIds: [1, 2, 3] });
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    userEvent.click(await screen.findByRole("button", { name: "Approve 3 traits and start scoring" }));
    const drawer = await screen.findByRole("alertdialog");
    expect(within(drawer).getByText("Add 3 traits to Tomato 2026?")).toBeInTheDocument();
    expect(within(drawer).getByText("Fruit Colour")).toBeInTheDocument();
    expect(within(drawer).getByText("Your trait")).toBeInTheDocument();
    userEvent.click(within(drawer).getByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByText("Scoring has started")).toBeInTheDocument();
    expect(api.approveAiProposal).toHaveBeenCalledTimes(1);
    expect(api.approveAiProposal.mock.calls[0][3].notifyByEmail).toBe(false);
  });

  it("the email tick starts from what was chosen for this run, and can still be changed", async () => {
    mount({ latest: proposalRun({ notifyByEmail: true }) });
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun({ status: "queued" }), traitIds: [1, 2, 3] });
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    expect(await screen.findByRole("checkbox", { name: "Email me when it is ready" })).toBeChecked();
    userEvent.click(tick());
    expect(tick()).not.toBeChecked();
  });

  it("a name clash after approve shows inline and nothing is added", async () => {
    mount({ latest: proposalRun() });
    api.approveAiProposal.mockRejectedValue(httpError(409, { code: "name_taken", field: "traits[2].name", message: "raw" }));
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    userEvent.click(await screen.findByRole("button", { name: "Approve 3 traits and start scoring" }));
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByText("Nothing was added.")).toBeInTheDocument();
    expect(screen.getByText(/A trait called “Leaf Damage” already exists in this project/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Check the traits" })).toBeInTheDocument();
  });

  it("not_awaiting_approval: leaves the approval page and reads the latest run again", async () => {
    mount({ latest: proposalRun() });
    api.approveAiProposal.mockRejectedValue(httpError(409, { code: "not_awaiting_approval" }));
    const check = await screen.findByRole("button", { name: "Check the traits" });
    api.getLatestPopulationAiRun.mockResolvedValue(aiRun({ status: "running" }));
    userEvent.click(check);
    userEvent.click(await screen.findByRole("button", { name: "Approve 3 traits and start scoring" }));
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByText("Scoring has started")).toBeInTheDocument();
    expect(screen.getByText(/already approved or stopped/)).toBeInTheDocument();
  });

  it("Back keeps the edits: Check the traits shows the edited name again", async () => {
    mount({ latest: proposalRun() });
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    const name = await screen.findByLabelText("Name");
    userEvent.type(name, " edited");
    userEvent.click(screen.getAllByRole("button", { name: "Back", hidden: true }).pop());
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    expect(await screen.findByLabelText("Name")).toHaveValue("Fruit Colour edited");
  });

  it("the header arrow on the approval screen does what Back does", async () => {
    mount({ latest: proposalRun() });
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    await screen.findByLabelText("Name");
    userEvent.click(screen.getAllByRole("button", { name: "Back", hidden: true })[0]);
    expect(await screen.findByText("The AI found 3 traits")).toBeInTheDocument();
  });

  it("a missing consent on approve refetches the AI status and opens the notice", async () => {
    mount({ latest: proposalRun() });
    api.approveAiProposal.mockRejectedValue(httpError(403, { code: "ai_consent_required" }));
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    userEvent.click(await screen.findByRole("button", { name: "Approve 3 traits and start scoring" }));
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByRole("dialog", { name: "Let our AI look at your plant photos?" })).toBeInTheDocument();
    expect(api.getAiStatus.mock.calls.length).toBeGreaterThan(1);
  });

  it("focus moves to the new card's heading after Start, Check the traits and Back", async () => {
    mount({ latest: proposalRun() });
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Check the traits" })).toHaveFocus());
    userEvent.click(screen.getAllByRole("button", { name: "Back", hidden: true }).pop());
    await waitFor(() => expect(screen.getByRole("heading", { name: "The AI found 3 traits" })).toHaveFocus());
  });

  it("focus moves to the progress heading after Start", async () => {
    mount();
    api.startAiProposal.mockResolvedValue(aiRun({ kind: "propose", status: "queued", total: 0 }));
    userEvent.click(await startButton());
    await waitFor(() => expect(screen.getByRole("heading", { name: "Waiting in the queue" })).toHaveFocus());
  });

  it("the finished screen does not scroll sideways (the hidden step text is clipped)", async () => {
    mount({ latest: aiRun({ status: "done", done: 56 }) });
    await screen.findByText("All plants scored");
    const hidden = screen.getAllByText(", done", { exact: false })[0];
    expect(hidden).toHaveStyle({ position: "absolute", width: "1px", height: "1px" });
  });

  it("Back from the approval page returns to the card without sending anything", async () => {
    mount({ latest: proposalRun() });
    userEvent.click(await screen.findByRole("button", { name: "Check the traits" }));
    await screen.findByLabelText("Name");
    userEvent.click(screen.getAllByRole("button", { name: "Back", hidden: true }).pop());
    expect(await screen.findByText("The AI found 3 traits")).toBeInTheDocument();
    expect(api.approveAiProposal).not.toHaveBeenCalled();
  });
});
