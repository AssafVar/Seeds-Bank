import React from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { aiStatus } from "../../test-utils/aiFixtures";
import { trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls";
import TraitFormSheet from "./TraitFormSheet.jsx";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["getAiStatus"]));

jest.setTimeout(20000);
afterEach(() => jest.resetAllMocks());

const tick = () => screen.findByRole("checkbox", { name: "AI can suggest this trait from photos" });
const open = (props) => {
  const onSubmit = jest.fn().mockResolvedValue();
  renderWithProviders(<TraitFormSheet onClose={() => {}} onSubmit={onSubmit} {...props} />);
  return onSubmit;
};

describe("Trait form: AI can suggest", () => {
  it("is not shown when the server has AI off", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ enabled: false }));
    open({ mode: "new", preset: { type: "scale", name: "Vigour" } });
    await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(api.getAiStatus).toHaveBeenCalled());
    expect(screen.queryByRole("checkbox", { name: /AI can suggest/ })).not.toBeInTheDocument();
  });

  it.each(["number", "text"])("disables the tick for a %s trait and says why", async (type) => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    open({ mode: "new", preset: { type, name: "X" } });
    const box = await tick();
    expect(box).toHaveAttribute("aria-disabled", "true");
    expect(box).not.toBeChecked();
    userEvent.click(box); // ignored: it stays unticked and no AI fields appear
    expect(box).not.toBeChecked();
    expect(screen.queryByLabelText("How to judge this from a photo (optional)")).not.toBeInTheDocument();
    expect(box).toHaveAccessibleDescription("Only scale, category and yes/no traits can be suggested by the AI.");
    expect(screen.getByText("Only scale, category and yes/no traits can be suggested by the AI.")).toBeInTheDocument();
  });

  it("create: sends the tick, how-to-judge, parallel option notes and the less-reliable flag", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    const onSubmit = open({ mode: "new", preset: { type: "category", name: "Fruit colour", optionLabels: ["Red", "Purple"] } });
    userEvent.click(await tick());
    expect(screen.getByText("Photos cannot judge disease type. Use damage-level scales instead.")).toBeInTheDocument();
    userEvent.type(screen.getByLabelText("How to judge this from a photo (optional)"), "Look at the ripe fruit");
    userEvent.type(screen.getByLabelText("Note for Purple"), "dusky red-brown");
    userEvent.click(screen.getByRole("checkbox", { name: "The AI judges this less reliably" }));
    userEvent.click(screen.getByRole("button", { name: "Add trait" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: "Fruit colour",
      type: "category",
      options: ["Red", "Purple"],
      aiSuggest: true,
      aiLessReliable: true,
      aiHowToJudge: "Look at the ripe fruit",
      aiOptionNotes: [null, "dusky red-brown"],
    });
  });

  it("create: a boolean can be suggested and has no option notes", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    const onSubmit = open({ mode: "new", preset: { type: "boolean", name: "Cracking" } });
    userEvent.click(await tick());
    expect(screen.queryByLabelText(/^Note for/)).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Add trait" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const body = onSubmit.mock.calls[0][0];
    expect(body.aiSuggest).toBe(true);
    expect(body).not.toHaveProperty("aiOptionNotes");
  });

  it("a note over 300 characters blocks the save", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    const onSubmit = open({ mode: "new", preset: { type: "category", name: "Colour", optionLabels: ["Red"] } });
    userEvent.click(await tick());
    userEvent.paste(screen.getByLabelText("Note for Red"), "x".repeat(301));
    userEvent.click(screen.getByRole("button", { name: "Add trait" }));
    expect(await screen.findByText("Each note can have up to 300 characters.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("edit: shows saved notes and sends option objects with aiNote", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    const t = trait({
      id: 5,
      name: "Colour",
      type: "category",
      aiSuggest: true,
      aiHowToJudge: "ripe fruit",
      options: [
        { id: 1, label: "Red", position: 1, aiNote: "bright" },
        { id: 2, label: "Purple", position: 2, aiNote: null },
      ],
    });
    const onSubmit = open({ mode: "edit", trait: t });
    expect(await tick()).toBeChecked();
    expect(screen.getByLabelText("Note for Red")).toHaveValue("bright");
    userEvent.clear(screen.getByLabelText("Note for Red"));
    userEvent.type(screen.getByLabelText("Note for Purple"), "dark");
    userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      aiSuggest: true,
      aiHowToJudge: "ripe fruit",
      options: [
        { id: 1, label: "Red", aiNote: "" },
        { id: 2, label: "Purple", aiNote: "dark" },
      ],
    });
  });

  it("edit with AI off on the server leaves the AI fields out of the body (they keep their values)", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ enabled: false }));
    const t = trait({ id: 5, name: "Colour", type: "category", aiSuggest: true, options: [{ id: 1, label: "Red", position: 1, aiNote: "bright" }] });
    const onSubmit = open({ mode: "edit", trait: t });
    await waitFor(() => expect(api.getAiStatus).toHaveBeenCalled());
    userEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const body = onSubmit.mock.calls[0][0];
    expect(body).not.toHaveProperty("aiSuggest");
    expect(body.options).toEqual([{ id: 1, label: "Red" }]);
  });

  it("create: ticking AI on a scale, then changing the type to number, sends no AI fields", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    const onSubmit = open({ mode: "new", preset: { type: "scale", name: "Vigour" } });
    userEvent.click(await tick());
    userEvent.type(screen.getByLabelText("How to judge this from a photo (optional)"), "Look at the whole plant");
    userEvent.click(screen.getByRole("button", { name: "Change type" }));
    userEvent.click(screen.getByRole("radio", { name: /Number/ }));
    expect(await tick()).not.toBeChecked();
    userEvent.click(screen.getByRole("button", { name: "Add trait" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const body = onSubmit.mock.calls[0][0];
    expect(body.type).toBe("number");
    expect(Object.keys(body).filter((k) => k.startsWith("ai"))).toEqual([]);
  });

  it("edit: a non-AI trait that still carries aiSuggest=true from the server sends no AI fields", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    const t = trait({ id: 9, name: "Notes", type: "text", aiSuggest: true, aiHowToJudge: "x", aiLessReliable: true });
    const onSubmit = open({ mode: "edit", trait: t });
    const box = await tick();
    expect(box).not.toBeChecked();
    userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const body = onSubmit.mock.calls[0][0];
    expect(Object.keys(body).filter((k) => k.startsWith("ai"))).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/"aiSuggest":true/);
  });
});
