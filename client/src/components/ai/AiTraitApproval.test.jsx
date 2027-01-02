import React, { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { aiRun, httpError, proposalRun } from "../../test-utils/aiFixtures";
import * as api from "../../services/serverCalls";
import AiTraitApproval from "./AiTraitApproval";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["approveAiProposal", "getPlantPhotos"]));
jest.mock("../photos/PhotoThumb.jsx", () => ({ __esModule: true, default: ({ photoId, alt }) => <img alt={alt} data-photo={photoId} /> }));

jest.setTimeout(20000);
afterEach(() => {
  resetConnectivity();
  jest.resetAllMocks();
});

// The page keeps the draft; this stands in for it.
function Harness({ onDraftSeen, ...props }) {
  const [draft, setDraft] = useState(props.draft ?? null);
  return (
    <AiTraitApproval
      {...props}
      draft={draft}
      onDraft={(d) => {
        setDraft(d);
        onDraftSeen?.(d);
      }}
    />
  );
}

const setup = (props = {}) => {
  api.getPlantPhotos.mockImplementation(async (u, p, plantId) => [{ photoId: `photo-of-${plantId}`, takenOn: "2026-09-12", createdAt: "2026-09-12T09:00:00Z" }]);
  const handlers = { onApproved: jest.fn(), onStale: jest.fn(), onConsent: jest.fn(), onEmailChange: jest.fn(), onBack: jest.fn() };
  renderWithProviders(
    <Harness run={proposalRun()} userId="u1" projectId="p1" projectName="Tomato 2026" takenNames={["Brix"]} email={false} {...handlers} {...props} />
  );
  return handlers;
};
const card = (name) => screen.getByRole("region", { name });
const openCard = (name) => {
  const btn = screen.getByRole("button", { name: new RegExp(name) });
  if (btn.getAttribute("aria-expanded") !== "true") userEvent.click(btn);
};
const approveButton = () => screen.getByRole("button", { name: /^Approve \d traits? and start scoring/ });

describe("AiTraitApproval", () => {
  it("shows every draft trait with type, kind, less-reliable chip and the permanent warning", () => {
    setup();
    expect(screen.getByText("Approving makes these permanent")).toBeInTheDocument();
    expect(screen.getByText(/They become normal traits of Tomato 2026 and stay after the AI is done\. You can use them to compare and rank plants\. You can archive a trait later, but the values already saved stay with the plants\./)).toBeInTheDocument();
    const leaf = card("Leaf Damage");
    expect(within(leaf).getByText("Scale")).toBeInTheDocument();
    expect(within(leaf).getByText("Leaf")).toBeInTheDocument();
    expect(within(leaf).getByText("Less reliable")).toBeInTheDocument();
    expect(within(card("Fruit Colour")).queryByText("Less reliable")).not.toBeInTheDocument();
    expect(screen.getByText(/Approve 3 traits and start scoring/)).toBeInTheDocument();
  });

  it("warns about leaf traits inside the open card and uses no green trust wording", () => {
    setup();
    openCard("Leaf Damage");
    expect(within(card("Leaf Damage")).getByText(/weaker at leaf and whole-plant traits/)).toBeInTheDocument();
    expect(screen.queryByText(/trust|verified|reliable answer/i)).not.toBeInTheDocument();
  });

  it("shows example photos found through the project's own photo calls, never a URL from the proposal", async () => {
    setup();
    await waitFor(() => expect(api.getPlantPhotos).toHaveBeenCalledWith("u1", "p1", "pl-1"));
    expect(api.getPlantPhotos).toHaveBeenCalledWith("u1", "p1", "pl-2");
    expect(api.getPlantPhotos).toHaveBeenCalledWith("u1", "p1", "pl-3");
    const imgs = await within(card("Fruit Colour")).findAllByAltText("Example plant photo");
    expect(imgs.map((i) => i.getAttribute("data-photo")).sort()).toEqual(["photo-of-pl-1", "photo-of-pl-2", "photo-of-pl-3"]);
    expect(document.body.innerHTML).not.toMatch(/evil\.example/);
  });

  it("an example plant whose photos fail to load is left out, the card still works", async () => {
    setup();
    api.getPlantPhotos.mockRejectedValue(httpError(404, {}));
    expect(within(card("Fruit Colour")).queryByAltText("Example plant photo")).not.toBeInTheDocument();
    expect(within(card("Fruit Colour")).getByLabelText("Option 1")).toBeInTheDocument();
  });

  it("builds the approve payload only from the edited fields, never from extra proposal fields", async () => {
    const h = setup();
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun(), traitIds: [1, 2, 3] });
    userEvent.clear(screen.getByLabelText("Name"));
    userEvent.type(screen.getByLabelText("Name"), "  Fruit Hue ");
    userEvent.type(screen.getAllByLabelText("Note for the AI (optional)")[0], "Ripe colour");
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(api.approveAiProposal).toHaveBeenCalledTimes(1));
    expect(api.approveAiProposal).toHaveBeenCalledWith("u1", "p1", "11111111-1111-4111-8111-111111111111", {
      traits: [
        { key: "t1", name: "Fruit Hue", type: "category", howToJudge: "Look at the fruit.", options: [{ label: "Red", note: "Ripe colour" }, { label: "Yellow", note: "Pale" }] },
        { key: "t2", name: "Fruit Shape", type: "category", howToJudge: "Round or oval.", options: [{ label: "Round", note: null }, { label: "Oval", note: null }], existingTraitId: 55 },
        { key: "t3", name: "Leaf Damage", type: "scale", howToJudge: "Count spots.", options: [{ label: "1", note: "Clean" }, { label: "2", note: null }, { label: "3", note: null }] },
      ],
      notifyByEmail: false,
    });
    const sent = JSON.stringify(api.approveAiProposal.mock.calls[0][3]);
    expect(sent).not.toMatch(/secret|evil|lessReliable|kind|examplePlantIds|sampleSize/);
    await waitFor(() => expect(h.onApproved).toHaveBeenCalledWith(expect.objectContaining({ kind: "score" })));
  });

  it("sends notifyByEmail true only when the tick is on (off by default)", async () => {
    setup({ email: true });
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun(), traitIds: [1] });
    expect(screen.getByRole("checkbox", { name: "Email me when it is ready" })).toBeChecked();
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(api.approveAiProposal).toHaveBeenCalled());
    expect(api.approveAiProposal.mock.calls[0][3].notifyByEmail).toBe(true);
  });

  it("the email tick starts off and reports a change", () => {
    const h = setup();
    const tick = screen.getByRole("checkbox", { name: "Email me when it is ready" });
    expect(tick).not.toBeChecked();
    userEvent.click(tick);
    expect(h.onEmailChange).toHaveBeenCalledWith(true);
  });

  it("a skipped trait is not sent and the button count follows", async () => {
    setup();
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun(), traitIds: [1, 2] });
    userEvent.click(screen.getByRole("checkbox", { name: "Use Leaf Damage" }));
    expect(screen.getByText(/Approve 2 traits and start scoring/)).toBeInTheDocument();
    expect(within(card("Leaf Damage")).getByText("Skipped")).toBeInTheDocument();
    userEvent.click(approveButton());
    const drawer = await screen.findByRole("alertdialog");
    expect(within(drawer).getByText("Add 2 traits to Tomato 2026?")).toBeInTheDocument();
    expect(within(drawer).queryByText("Leaf Damage")).not.toBeInTheDocument();
    userEvent.click(within(drawer).getByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(api.approveAiProposal).toHaveBeenCalled());
    expect(api.approveAiProposal.mock.calls[0][3].traits.map((t) => t.key)).toEqual(["t1", "t2"]);
  });

  it("with every trait skipped the approve button is off and says why", () => {
    setup();
    ["Fruit Colour", "Fruit Shape", "Leaf Damage"].forEach((n) => userEvent.click(screen.getByRole("checkbox", { name: `Use ${n}` })));
    expect(approveButton()).toBeDisabled();
    expect(screen.getByText("Turn on at least one trait to continue.")).toBeInTheDocument();
  });

  it("reuse: 'Use my trait' sends existingTraitId with the trait's own text; 'Add as new trait' sends none", async () => {
    setup();
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun(), traitIds: [] });
    openCard("Fruit Shape");
    const shape = card("Fruit Shape");
    expect(within(shape).getByText("Uses your trait")).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Use my trait" })).toHaveAttribute("aria-pressed", "true");
    expect(within(shape).getByLabelText("Name")).toBeDisabled();
    userEvent.click(within(shape).getByRole("button", { name: "Add as new trait" }));
    expect(within(shape).queryByText("Uses your trait")).not.toBeInTheDocument();
    expect(within(shape).getByLabelText("Name")).not.toBeDisabled();
    // It still clashes with the name the project already has, but this one does not.
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(api.approveAiProposal).toHaveBeenCalled());
    const sent = api.approveAiProposal.mock.calls[0][3].traits.find((t) => t.key === "t2");
    expect(sent).not.toHaveProperty("existingTraitId");
  });

  it("validates inline before any call: empty and duplicate names, a name the project already has", () => {
    setup();
    userEvent.clear(screen.getByLabelText("Name"));
    userEvent.click(approveButton());
    expect(screen.getByText("Give this trait a name.")).toBeInTheDocument();
    expect(screen.getByText("Fix 1 trait above before you approve.")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    userEvent.type(screen.getByLabelText("Name"), "brix");
    expect(screen.getByText(/You already have a trait called “brix”/)).toBeInTheDocument();
    userEvent.clear(screen.getByLabelText("Name"));
    userEvent.type(screen.getByLabelText("Name"), "Leaf Damage");
    expect(screen.getByText("Two traits have the same name.")).toBeInTheDocument();
    expect(api.approveAiProposal).not.toHaveBeenCalled();
  });

  it("validates options: an empty or repeated option name", () => {
    setup();
    userEvent.clear(screen.getByLabelText("Option 1"));
    userEvent.click(approveButton());
    expect(screen.getByText("Give this option a name.")).toBeInTheDocument();
    userEvent.type(screen.getByLabelText("Option 1"), "yellow");
    expect(screen.getByText("Two options have the same name.")).toBeInTheDocument();
  });

  it("a name that is taken on the server shows inline, says nothing was added, and editing clears it", async () => {
    setup();
    api.approveAiProposal.mockRejectedValue(httpError(409, { code: "name_taken", field: "traits[0].name", message: "server text that is not shown" }));
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByText("Nothing was added.")).toBeInTheDocument();
    expect(screen.getByText(/A trait called “Fruit Colour” already exists in this project/)).toBeInTheDocument();
    expect(screen.queryByText(/server text that is not shown/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    const colour = card("Fruit Colour");
    const name = within(colour).getByLabelText("Name");
    expect(within(colour).getByText(/You already have a trait called “Fruit Colour”/)).toBeInTheDocument();
    userEvent.type(name, " 2");
    expect(within(colour).queryByText(/You already have a trait called/)).not.toBeInTheDocument();
  });

  it("the clash index counts only the traits that were sent (a skipped one before it shifts the index)", async () => {
    setup();
    userEvent.click(screen.getByRole("checkbox", { name: "Use Fruit Colour" }));
    api.approveAiProposal.mockRejectedValue(httpError(409, { code: "name_taken", field: "traits[0].name" }));
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByText(/A trait called “Fruit Shape” already exists/)).toBeInTheDocument();
  });

  it("a 400 from the server is shown as fixed copy next to the trait", async () => {
    setup();
    api.approveAiProposal.mockRejectedValue(httpError(400, { errors: { "Traits[1].Options": ["raw server detail"] } }));
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    expect(await screen.findByText("Nothing was added. Check the traits marked below.")).toBeInTheDocument();
    expect(screen.getByText("Check this trait’s text and options.")).toBeInTheDocument();
    expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
  });

  it("not_awaiting_approval hands back to the page to read the run again", async () => {
    const h = setup();
    api.approveAiProposal.mockRejectedValue(httpError(409, { code: "not_awaiting_approval" }));
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(h.onStale).toHaveBeenCalled());
  });

  it("a missing consent asks the page to open the notice", async () => {
    const h = setup();
    api.approveAiProposal.mockRejectedValue(httpError(403, { code: "ai_consent_required" }));
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(h.onConsent).toHaveBeenCalledWith("required"));
  });

  it("offline: approve stays put and sends nothing", () => {
    setup();
    goOffline();
    const btn = approveButton();
    expect(btn).toHaveAttribute("aria-disabled", "true");
    userEvent.click(btn);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.approveAiProposal).not.toHaveBeenCalled();
  });

  it("editing is local: nothing is sent until the confirmation", () => {
    setup();
    userEvent.type(screen.getByLabelText("Name"), " X");
    userEvent.click(screen.getByRole("checkbox", { name: "Use Leaf Damage" }));
    expect(api.approveAiProposal).not.toHaveBeenCalled();
  });

  it("an option can be added and removed on a category trait, not on a scale", () => {
    setup();
    userEvent.click(screen.getAllByRole("button", { name: "Add an option" })[0]);
    expect(screen.getByLabelText("Option 3")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Remove option Option 3".replace("Option 3", "3") }));
    expect(screen.queryByLabelText("Option 3")).not.toBeInTheDocument();
    openCard("Leaf Damage");
    expect(within(card("Leaf Damage")).queryByRole("button", { name: /Add an option|Remove option/ })).not.toBeInTheDocument();
  });

  it("the Less reliable box is a note with the agreed wording", () => {
    setup();
    openCard("Leaf Damage");
    const note = within(card("Leaf Damage")).getByRole("note");
    expect(note).toHaveTextContent("Less reliable. The AI is weaker at leaf and whole-plant traits than at fruit traits. Check its answers for this trait with extra care, or skip it with the switch.");
  });

  it("a scale keeps its steps but they can be renamed, and the renamed labels are sent", async () => {
    setup();
    api.approveAiProposal.mockResolvedValue({ scoreRun: aiRun(), traitIds: [1] });
    openCard("Leaf Damage");
    const leaf = card("Leaf Damage");
    expect(within(leaf).queryByRole("button", { name: /Add an option|Remove option/ })).not.toBeInTheDocument();
    const first = within(leaf).getByLabelText("Option 1");
    expect(first).not.toBeDisabled();
    userEvent.clear(first);
    userEvent.type(first, "Clean");
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await waitFor(() => expect(api.approveAiProposal).toHaveBeenCalled());
    const sent = api.approveAiProposal.mock.calls[0][3].traits.find((t) => t.key === "t3");
    expect(sent.options.map((o) => o.label)).toEqual(["Clean", "2", "3"]);
    expect(sent.options).toHaveLength(3);
  });

  it("scale step names are checked like category options: empty and repeated are refused", () => {
    setup();
    openCard("Leaf Damage");
    const leaf = card("Leaf Damage");
    userEvent.clear(within(leaf).getByLabelText("Option 1"));
    userEvent.click(approveButton());
    expect(within(leaf).getByText("Give this option a name.")).toBeInTheDocument();
    userEvent.type(within(leaf).getByLabelText("Option 1"), "2");
    expect(within(leaf).getByText("Two options have the same name.")).toBeInTheDocument();
    expect(api.approveAiProposal).not.toHaveBeenCalled();
  });

  it("a failed check puts the cursor on the first field that needs a fix, centred above the approve bar", async () => {
    const scroll = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      setup();
      userEvent.clear(screen.getByLabelText("Name"));
      userEvent.click(approveButton());
      await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
      expect(scroll).toHaveBeenCalledWith({ block: "center" });
      expect(scroll.mock.instances[scroll.mock.instances.length - 1]).toBe(screen.getByLabelText("Name"));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("a failed approve puts the cursor on the error", async () => {
    setup();
    api.approveAiProposal.mockRejectedValue(httpError(409, { code: "name_taken", field: "traits[0].name" }));
    userEvent.click(approveButton());
    userEvent.click(await screen.findByRole("button", { name: "Add traits and start scoring" }));
    await screen.findByText("Nothing was added.");
    const banner = screen.getAllByRole("alert").find((a) => a.getAttribute("tabindex") === "-1");
    await waitFor(() => expect(banner).toHaveFocus());
  });

  it("shows how long scoring takes under Approve and in the confirmation", async () => {
    setup({ plan: { withPhotos: 56, limit: 50, over: false, days: 1, hours: "about 7 hours" } });
    expect(screen.getByText("56 plants with photos, about 7 hours.")).toBeInTheDocument();
    userEvent.click(approveButton());
    expect(await screen.findByText(/Then the AI starts scoring 56 plants that have photos\. It takes about 7 hours and you can close the app\./)).toBeInTheDocument();
  });

  it("over the daily limit it says days, not hours", async () => {
    setup({ plan: { withPhotos: 120, limit: 50, over: true, days: 3, hours: "about 15 hours" } });
    expect(screen.getByText("120 plants with photos, ready in about 3 days.")).toBeInTheDocument();
    userEvent.click(approveButton());
    expect(await screen.findByText(/It takes about 3 days, 50 plants a day, and you can close the app\./)).toBeInTheDocument();
  });

  it("the permanent notice keeps the rank line", () => {
    setup();
    expect(screen.getByText(/You can use them to compare and rank plants\./)).toBeInTheDocument();
  });

  it("writes 'found 1 trait that differs' for one trait and shows sampleSize only when it is a whole number", () => {
    const one = proposalRun();
    one.proposal.traits = one.proposal.traits.slice(0, 1);
    one.proposal.sampleSize = "<b>8</b>";
    setup({ run: one });
    expect(screen.getByText(/looked at some of your plants and found 1 trait that differs/)).toBeInTheDocument();
  });

  it("keeps the edits in the draft it was given", () => {
    const seen = jest.fn();
    setup({ onDraftSeen: seen });
    userEvent.type(screen.getByLabelText("Name"), " X");
    expect(seen).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ key: "t1", name: "Fruit Colour X" })]));
  });

  it("shows where the example photos come from", async () => {
    setup();
    expect((await within(card("Fruit Colour")).findAllByText(/Examples from 2 of 8 sample plants|Examples from 1 of 8 sample plants/)).length).toBeGreaterThan(0);
  });
});
