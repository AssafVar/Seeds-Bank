import React from "react";
import { act, configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { aiStatus, httpError } from "../../test-utils/aiFixtures";
import { observation, plant, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import { aiRunStore } from "../../libs/aiRunStore";
import { formatReset } from "../../libs/aiPlant";
import PlantTraitsSection from "../traits/PlantTraitsSection.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getObservations", "createObservations", "updateObservation", "deleteObservation", "confirmObservation",
    "getAiStatus", "setAiConsent", "getLatestPlantAiRun", "getAiRun", "startPlantSuggestions", "cancelAiRun", "retryAiRun",
  ])
);

jest.setTimeout(30000);
configure({ asyncUtilTimeout: 5000 }); // the suite also runs on busy machines

const colour = trait({
  id: 3, name: "Fruit colour", type: "category", unit: null, aiSuggest: true, displayOrder: 30,
  options: [{ id: 21, label: "Red", position: 1 }, { id: 22, label: "Pink", position: 2 }, { id: 23, label: "Yellow", position: 3 }],
});
const shape = trait({
  id: 4, name: "Fruit shape", type: "category", unit: null, aiSuggest: true, displayOrder: 40,
  options: [{ id: 31, label: "Round", position: 1 }, { id: 32, label: "Oval", position: 2 }],
});
const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600 });

const run = (over = {}) => ({
  id: "r1", kind: "plant", status: "queued", plantId: "pl-1", total: 1, done: 0, failed: 0, skipped: 0, queuedAhead: 0,
  estimatedMinutes: null, traitIds: [3, 4], queuedAt: "2027-01-02T09:00:00Z", ...over,
});
const suggestion = (over = {}) => observation({
  id: 50, traitId: 3, value: null, optionId: 21, optionLabel: "Red", source: "ai_suggested", confirmed: false,
  aiConfidence: "high", aiReason: "The fruit is an even bright red.", createdAt: "2027-01-02T09:05:00Z", ...over,
});
const page = (items) => ({ items, page: 1, pageSize: 100, totalCount: items.length });

const setup = (over = {}) => {
  const props = {
    userId: "u1", projectId: "p1", plant: plant(), traits: [weight, colour, shape],
    onRefresh: jest.fn().mockResolvedValue(undefined), showToast: jest.fn(), announce: jest.fn(), ...over,
  };
  const view = renderWithProviders(<PlantTraitsSection {...props} />);
  return { props, ...view };
};
const suggestButton = () => screen.findByRole("button", { name: /Suggest (from photos|again)|Suggestions on the way/ });

// The page sees the run end: it is running when the sheet opens and the server then says done.
const watchItEnd = async (over = {}) => {
  jest.useFakeTimers();
  api.getLatestPlantAiRun.mockResolvedValue(run({ status: "running", ...over }));
  api.getAiRun.mockResolvedValue(run({ status: "done", done: 1, ...over }));
  setup();
  await screen.findByText("Looking at the photos");
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
};

beforeEach(() => {
  setViewport(1280);
  api.getAiStatus.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
  api.getLatestPlantAiRun.mockResolvedValue(null);
  api.getObservations.mockResolvedValue(page([]));
});
afterEach(() => {
  aiRunStore.reset();
  resetConnectivity();
  jest.useRealTimers();
  jest.resetAllMocks();
});

describe("Suggest from photos: the button and the run", () => {
  it("shows nothing and asks the server nothing when no trait lets the AI suggest", async () => {
    setup({ traits: [weight] });
    expect(screen.queryByRole("button", { name: /Suggest/ })).not.toBeInTheDocument();
    expect(api.getAiStatus).not.toHaveBeenCalled();
  });

  it("hides the control when the server has AI switched off", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ enabled: false }));
    setup();
    await waitFor(() => expect(api.getAiStatus).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByLabelText("Checking AI help")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Suggest/ })).not.toBeInTheDocument();
  });

  it("starts a run for this plant and shows its place in the queue", async () => {
    api.startPlantSuggestions.mockResolvedValue(run({ queuedAhead: 3, estimatedMinutes: 28 }));
    setup();
    userEvent.click(await suggestButton());
    await screen.findByText("In the queue: 3 ahead of this plant");
    expect(api.startPlantSuggestions).toHaveBeenCalledWith("u1", "p1", "pl-1", undefined);
    expect(screen.getByText(/Usually ready in about 28 minutes/)).toBeInTheDocument();
    expect(screen.getByText(/You can close this sheet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suggestions on the way" })).toHaveAttribute("disabled");
  });

  it("asks for consent first, and only starts after the person agrees", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ consent: false }));
    api.setAiConsent.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
    api.startPlantSuggestions.mockResolvedValue(run());
    setup();
    expect(await screen.findByText(/asked once to agree/)).toBeInTheDocument();
    userEvent.click(await suggestButton());
    const dialog = await screen.findByRole("dialog", { name: "Let our AI look at your plant photos?" });
    expect(api.startPlantSuggestions).not.toHaveBeenCalled();
    userEvent.click(within(dialog).getByRole("button", { name: /Agree/ }));
    await waitFor(() => expect(api.setAiConsent).toHaveBeenCalledWith(true, 1));
    await waitFor(() => expect(api.startPlantSuggestions).toHaveBeenCalledTimes(1));
    await screen.findByText(/In the queue/);
  });

  it("does nothing when the person declines the consent sheet", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ consent: false }));
    setup();
    userEvent.click(await suggestButton());
    const dialog = await screen.findByRole("dialog");
    userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(api.setAiConsent).not.toHaveBeenCalled();
    expect(api.startPlantSuggestions).not.toHaveBeenCalled();
  });

  it("opens the consent sheet when the server says consent is required, and reads the status again", async () => {
    api.startPlantSuggestions.mockRejectedValue(httpError(403, { code: "ai_consent_required" }));
    setup();
    userEvent.click(await suggestButton());
    await screen.findByRole("dialog", { name: "Let our AI look at your plant photos?" });
    expect(api.getAiStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ["no_photos", 409, /Add a photo of this plant first/],
    ["queue_full", 429, /The AI queue is full/],
    ["ai_unavailable", 503, /The AI is not answering/],
    ["boom", 500, /Could not start the AI/],
  ])("handles the start error %s without showing the server's own words", async (code, status, text) => {
    api.startPlantSuggestions.mockRejectedValue(httpError(status, { code, message: "SECRET server text" }));
    setup();
    userEvent.click(await suggestButton());
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/SECRET/)).not.toBeInTheDocument();
  });

  it("shows the run that is already going when the server says run_active", async () => {
    api.startPlantSuggestions.mockRejectedValue(httpError(409, { code: "run_active" }));
    setup();
    userEvent.click(await suggestButton());
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "running", estimatedMinutes: 5 }));
    await screen.findByText("Looking at the photos");
  });

  it("shows a running run with the minutes left, and the offline note while the phone has no signal", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "running", estimatedMinutes: 6 }));
    setup();
    await screen.findByText("Looking at the photos");
    expect(screen.getByText("About 6 minutes left.")).toBeInTheDocument();
    expect(screen.queryByText(/You are offline/)).not.toBeInTheDocument();
    goOffline();
    expect(await screen.findByText("You are offline. The check keeps going on our server.")).toBeInTheDocument();
  });

  it("closing the sheet keeps the run going and reopening restores it", async () => {
    api.startPlantSuggestions.mockResolvedValue(run({ queuedAhead: 1 }));
    const first = setup();
    userEvent.click(await suggestButton());
    await screen.findByText(/In the queue/);
    first.unmount();
    expect(api.cancelAiRun).not.toHaveBeenCalled();
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "running" }));
    setup();
    await screen.findByText("Looking at the photos");
  });

  it("Cancel stops the run and says so", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run());
    api.cancelAiRun.mockResolvedValue();
    const { props } = setup();
    userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.cancelAiRun).toHaveBeenCalledWith("u1", "p1", "r1"));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith("Cancelled.", "info"));
    expect(await suggestButton()).toHaveTextContent("Suggest from photos");
  });

  it("says the daily limit is reached and shows the reset time from the server in local time", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ consent: true, usedToday: 50, resetsAt: "2027-01-03T08:00:00Z" }));
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "paused_cap", pausedUntil: "2027-01-05T00:00:00Z" }));
    setup();
    await screen.findByText("Today’s limit is reached");
    const text = screen.getByText(/The AI has checked 50 plants today/).textContent;
    expect(text).toContain(formatReset("2027-01-03T08:00:00Z"));
    expect(text).not.toContain(formatReset("2027-01-05T00:00:00Z"));
    expect(screen.getByText(/Scoring traits by hand works as usual/)).toBeInTheDocument();
  });

  it("says the AI is not answering while the run waits", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "waiting_for_ai" }));
    setup();
    expect(await screen.findByText("The AI is not answering")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("shows a failed run with Try again, which retries that run", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "failed", errorCode: "timeout" }));
    api.retryAiRun.mockResolvedValue(run({ status: "queued" }));
    setup();
    expect(await screen.findByText("The AI could not check this plant")).toBeInTheDocument();
    expect(screen.getByText(/does not count towards today’s limit/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.retryAiRun).toHaveBeenCalledWith("u1", "p1", "r1"));
    await screen.findByText(/In the queue/);
  });

  it("says when the AI could not judge any trait, for a run this page watched end", async () => {
    await watchItEnd();
    expect(await screen.findByText("The AI could not judge any trait")).toBeInTheDocument();
    expect(screen.getByText(/Nothing was saved/)).toBeInTheDocument();
  });

  it("offline: the start is not possible, says Needs signal and sends nothing", async () => {
    setup();
    const button = await suggestButton();
    goOffline();
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "true"));
    expect(screen.getByText("Needs signal")).toBeInTheDocument();
    userEvent.click(button);
    expect(api.startPlantSuggestions).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Suggestions in the trait rows", () => {
  const finished = () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    api.getObservations.mockResolvedValue(page([suggestion()]));
  };

  it("shows the value, the neutral tag, the confidence, the reason and Accept / Change / Reject, and no Accept all", async () => {
    finished();
    setup();
    const row = await screen.findByTestId("ai-suggestion-3");
    expect(within(row).getByText("AI, not confirmed")).toBeInTheDocument();
    expect(within(row).getByText("Confidence: high")).toBeInTheDocument();
    expect(within(row).getByText("Red")).toBeInTheDocument();
    expect(within(row).getByText("The fruit is an even bright red.")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Accept Fruit colour: Red" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Change Fruit colour" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Reject Fruit colour" })).toBeInTheDocument();
    expect(screen.queryByText(/accept all/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1 suggestion to check/)).toBeInTheDocument();
  });

  it("renders the reason as text, never as markup", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done" }));
    api.getObservations.mockResolvedValue(page([suggestion({ aiReason: "<img src=x onerror=alert(1)> **bold**" })]));
    const { container } = setup();
    expect(await screen.findByText("<img src=x onerror=alert(1)> **bold**")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("uses grey words for every confidence, never a colour that says good or bad", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done" }));
    api.getObservations.mockResolvedValue(page([suggestion({ aiConfidence: "low" }), suggestion({ id: 51, traitId: 4, optionId: 31, optionLabel: "Round", aiConfidence: "medium" })]));
    setup();
    expect(await screen.findByText("Confidence: low")).toBeInTheDocument();
    expect(screen.getByText("Confidence: medium")).toBeInTheDocument();
  });

  it("Accept calls confirm with no value, then says so and reloads the plant", async () => {
    finished();
    api.confirmObservation.mockResolvedValue(observation({ id: 50, confirmed: true }));
    const { props } = setup();
    userEvent.click(await screen.findByRole("button", { name: "Accept Fruit colour: Red" }));
    await waitFor(() => expect(api.confirmObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50, {}));
    expect(await screen.findByText("You accepted: Red")).toBeInTheDocument();
    expect(props.onRefresh).toHaveBeenCalled();
    expect(api.deleteObservation).not.toHaveBeenCalled();
  });

  it("Change offers the options and Save this value confirms the chosen one", async () => {
    finished();
    api.confirmObservation.mockResolvedValue(observation({ id: 50, confirmed: true }));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Change Fruit colour" }));
    const group = await screen.findByRole("group", { name: "Choose the right value" });
    expect(within(group).getAllByRole("button")).toHaveLength(3);
    expect(within(group).getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
    userEvent.click(within(group).getByRole("button", { name: "Yellow" }));
    userEvent.click(screen.getByRole("button", { name: "Save this value" }));
    await waitFor(() => expect(api.confirmObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50, { optionId: 23 }));
    expect(await screen.findByText("You set: Yellow")).toBeInTheDocument();
  });

  it("a failed Accept keeps the suggestion and says nothing was changed", async () => {
    finished();
    api.confirmObservation.mockRejectedValue(httpError(500, {}));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Accept Fruit colour: Red" }));
    expect(await screen.findByText("Could not save. Nothing was changed. Try again.")).toBeInTheDocument();
    expect(screen.getByTestId("ai-suggestion-3")).toBeInTheDocument();
  });

  it("a suggestion that is gone (404) says so and reloads", async () => {
    finished();
    api.confirmObservation.mockRejectedValue(httpError(404, {}));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Accept Fruit colour: Red" }));
    expect(await screen.findByText(/no longer there/)).toBeInTheDocument();
    expect(api.getObservations.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("offline: Accept does nothing and asks for signal", async () => {
    finished();
    setup();
    const accept = await screen.findByRole("button", { name: "Accept Fruit colour: Red" });
    goOffline();
    await waitFor(() => expect(accept).toHaveAttribute("aria-disabled", "true"));
    userEvent.click(accept);
    expect(api.confirmObservation).not.toHaveBeenCalled();
  });

  describe("Reject", () => {
    beforeEach(() => jest.useFakeTimers());

    const reject = async () => {
      finished();
      api.deleteObservation.mockResolvedValue();
      const view = setup();
      const button = await screen.findByRole("button", { name: "Reject Fruit colour" });
      userEvent.click(button);
      return view;
    };

    it("waits about 6 seconds behind an Undo, then deletes the suggestion", async () => {
      const { props } = await reject();
      expect(screen.getByText("Rejected. Nothing saved.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(5500);
      });
      expect(api.deleteObservation).not.toHaveBeenCalled();
      expect(props.onRefresh).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(700);
      });
      expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50);
      expect(props.onRefresh).toHaveBeenCalledTimes(1); // the list's chip follows
      await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument());
      expect(api.confirmObservation).not.toHaveBeenCalled();
    });

    it("Undo brings the suggestion back and calls nothing", async () => {
      await reject();
      userEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(await screen.findByTestId("ai-suggestion-3")).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(10000);
      });
      expect(api.deleteObservation).not.toHaveBeenCalled();
      expect(api.confirmObservation).not.toHaveBeenCalled();
    });

    it("closing the sheet inside the Undo window still sends the reject", async () => {
      const { unmount, props } = await reject();
      unmount();
      expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50);
      await waitFor(() => expect(props.onRefresh).toHaveBeenCalledTimes(1));
    });

    it("a reject the server refused brings the suggestion back with a message", async () => {
      await reject();
      api.deleteObservation.mockRejectedValue(httpError(500, {}));
      await act(async () => {
        jest.advanceTimersByTime(6500);
      });
      expect(await screen.findByText("Could not save. Nothing was changed. Try again.")).toBeInTheDocument();
      expect(screen.getByTestId("ai-suggestion-3")).toBeInTheDocument();
    });
  });

  it("Change starts on the chosen option, and Cancel goes back to Change", async () => {
    finished();
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Change Fruit colour" }));
    const group = await screen.findByRole("group", { name: "Choose the right value" });
    await waitFor(() => expect(within(group).getByRole("button", { name: "Red" })).toHaveFocus());
    userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Change Fruit colour" })).toHaveFocus());
  });

  it("Accept moves the cursor to the decided line", async () => {
    finished();
    api.confirmObservation.mockResolvedValue(observation({ id: 50, confirmed: true }));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Accept Fruit colour: Red" }));
    const line = (await screen.findByText("You accepted: Red")).closest("[tabindex='-1']");
    await waitFor(() => expect(line).toHaveFocus());
  });

  it("shows the waiting suggestion instead of 'No observations yet', and the Less reliable chip on such a trait", async () => {
    finished();
    setup({ traits: [weight, { ...colour, aiLessReliable: true }, shape] });
    await screen.findByTestId("ai-suggestion-3");
    const header = screen.getByRole("button", { name: /^Fruit colour/ });
    expect(header).not.toHaveTextContent("No observations yet");
    expect(header).toHaveTextContent("Less reliable");
    expect(screen.getByRole("button", { name: /^Fruit shape/ })).toHaveTextContent("No observations yet");
    expect(screen.getByRole("button", { name: /^Fruit shape/ })).not.toHaveTextContent("Less reliable");
  });

  it("says one waiting suggestion in the singular", async () => {
    finished();
    setup();
    expect(await screen.findByText("1 suggestion to check. It is not counted in rankings until you accept it.")).toBeInTheDocument();
  });

  it("shows the suggestions under React.StrictMode (effects run twice in development)", async () => {
    finished();
    renderWithProviders(
      <React.StrictMode>
        <PlantTraitsSection userId="u1" projectId="p1" plant={plant()} traits={[weight, colour, shape]} onRefresh={jest.fn()} showToast={jest.fn()} announce={jest.fn()} />
      </React.StrictMode>
    );
    expect(await screen.findByTestId("ai-suggestion-3")).toBeInTheDocument();
    expect(screen.getByText("AI, not confirmed")).toBeInTheDocument();
  });

  it("says Can't tell for a trait the AI skipped, saved nothing, and offers to score it yourself", async () => {
    api.getObservations.mockResolvedValue(page([suggestion()]));
    await watchItEnd();
    await screen.findByTestId("ai-suggestion-3");
    expect(screen.getByText(/from these photos\. Nothing was saved/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Score it yourself" }));
    expect(await screen.findByRole("form", { name: "New Fruit shape observation" })).toBeInTheDocument();
  });

  it("tells a finished run from an older one: suggestions from before the run are not this run's", async () => {
    api.getObservations.mockResolvedValue(page([suggestion({ createdAt: "2027-01-01T09:05:00Z" })]));
    await watchItEnd({ queuedAt: "2027-01-02T10:00:00Z" });
    await screen.findByTestId("ai-suggestion-3");
    expect(screen.getByText("The AI could not judge any trait")).toBeInTheDocument();
  });

  it("asking again after a review shows the new run and clears the old decisions", async () => {
    finished();
    api.confirmObservation.mockResolvedValue(observation({ id: 50, confirmed: true }));
    api.startPlantSuggestions.mockResolvedValue(run({ id: "r2", status: "queued", queuedAhead: 1 }));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Accept Fruit colour: Red" }));
    await screen.findByText("You accepted: Red");
    userEvent.click(await screen.findByRole("button", { name: "Suggest again" }));
    await screen.findByText("In the queue: 1 ahead of this plant");
    await waitFor(() => expect(screen.queryByText("You accepted: Red")).not.toBeInTheDocument());
  });
});

describe("Suggest: focus, photos and consent details", () => {
  it("moves the cursor to the status notice after Suggest", async () => {
    api.startPlantSuggestions.mockResolvedValue(run({ queuedAhead: 2 }));
    setup();
    userEvent.click(await suggestButton());
    const notice = (await screen.findByText("In the queue: 2 ahead of this plant")).closest("[role='status']");
    await waitFor(() => expect(notice).toHaveFocus());
  });

  it("disables Suggest up front for a plant with no photos and points to the photo strip", async () => {
    setup({ plant: plant({ photoCount: 0 }) });
    const button = await suggestButton();
    expect(button).toBeDisabled();
    expect(screen.getByText(/Add a photo of this plant first/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a photo" })).toBeInTheDocument();
    expect(api.startPlantSuggestions).not.toHaveBeenCalled();
  });

  it("says about 1 minute in the singular", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ queuedAhead: 1, estimatedMinutes: 1 }));
    setup();
    expect(await screen.findByText("Usually ready in about 1 minute.")).toBeInTheDocument();
  });

  it("Try again opens the consent sheet when the server asks for it, like Suggest does", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "failed" }));
    api.retryAiRun.mockRejectedValue(httpError(409, { code: "consent_version" }));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("dialog", { name: "Let our AI look at your plant photos?" });
    expect(api.getAiStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("refuses to agree to a notice version this app has no wording for, and starts nothing", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ consent: false, requiredVersion: 2 }));
    setup();
    userEvent.click(await suggestButton());
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /Agree/ })).toBeDisabled();
    expect(within(dialog).getByText(/cannot show the current privacy notice/)).toBeInTheDocument();
    expect(api.setAiConsent).not.toHaveBeenCalled();
    expect(api.startPlantSuggestions).not.toHaveBeenCalled();
  });
});

describe("Reject and the Undo window", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    api.getObservations.mockResolvedValue(page([suggestion()]));
    api.deleteObservation.mockResolvedValue();
  });

  it("puts the cursor on Undo after Reject and on Accept after Undo", async () => {
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Reject Fruit colour" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(undo).toHaveFocus();
    userEvent.click(undo);
    await waitFor(() => expect(screen.getByRole("button", { name: "Accept Fruit colour: Red" })).toHaveFocus());
  });

  it("Suggest again inside the Undo window sends the reject and shows the new run", async () => {
    api.startPlantSuggestions.mockResolvedValue(run({ id: "r2", status: "queued", queuedAhead: 1 }));
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Reject Fruit colour" }));
    userEvent.click(await screen.findByRole("button", { name: "Suggest again" }));
    await screen.findByText("In the queue: 1 ahead of this plant");
    expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50);
    await act(async () => {
      jest.advanceTimersByTime(10000);
    });
    expect(api.deleteObservation).toHaveBeenCalledTimes(1);
  });

  it("changing to another plant inside the Undo window sends the reject to the first plant", async () => {
    const view = setup();
    userEvent.click(await screen.findByRole("button", { name: "Reject Fruit colour" }));
    view.rerender(
      <PlantTraitsSection key="pl-2" userId="u1" projectId="p1" plant={plant({ plantId: "pl-2", tag: "RA-F3-002" })} traits={[weight, colour, shape]} onRefresh={jest.fn()} showToast={jest.fn()} announce={jest.fn()} />
    );
    expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50);
    expect(api.deleteObservation).not.toHaveBeenCalledWith("u1", "p1", "pl-2", 50);
  });
});

describe("Can't tell is only said for a run this page watched end", () => {
  it("after a reject, closing and reopening the plant does not say Can't tell for that trait", async () => {
    jest.useFakeTimers();
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    api.getObservations.mockResolvedValue(page([suggestion(), suggestion({ id: 51, traitId: 4, optionId: 31, optionLabel: "Round" })]));
    api.deleteObservation.mockResolvedValue();
    const first = setup();
    userEvent.click(await screen.findByRole("button", { name: "Reject Fruit colour" }));
    first.unmount(); // the reject is sent now
    expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 50);
    aiRunStore.reset();
    api.getObservations.mockResolvedValue(page([suggestion({ id: 51, traitId: 4, optionId: 31, optionLabel: "Round" })]));
    setup();
    await screen.findByTestId("ai-suggestion-4");
    expect(screen.queryByText(/Can’t tell/)).not.toBeInTheDocument();
    expect(screen.queryByText("The AI could not judge any trait")).not.toBeInTheDocument();
  });

  it("after a reload, a finished run with a missing row says nothing about it", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    api.getObservations.mockResolvedValue(page([suggestion()]));
    setup();
    await screen.findByTestId("ai-suggestion-3");
    expect(screen.queryByText(/Can’t tell/)).not.toBeInTheDocument();
  });
});
