import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { latestValue, observation, plant, trait } from "../../test-utils/pedigreeFixtures.js";
import { localToday } from "../../libs/observations";
import * as api from "../../services/serverCalls.js";
import PlantTraitsSection from "./PlantTraitsSection.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getObservations", "createObservations", "updateObservation", "deleteObservation"])
);

jest.setTimeout(20000);

const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600 });
const vigour = trait({
  id: 2,
  name: "Vigour",
  type: "scale",
  unit: null,
  displayOrder: 20,
  options: [
    { id: 11, label: "Weak", position: 1 },
    { id: 12, label: "Average", position: 2 },
    { id: 13, label: "Strong", position: 3 },
  ],
});
const colour = trait({
  id: 3,
  name: "Fruit colour",
  type: "category",
  unit: null,
  displayOrder: 30,
  options: [
    { id: 21, label: "Red", position: 1 },
    { id: 22, label: "Pink", position: 2 },
  ],
});
const cracking = trait({ id: 4, name: "Cracking", type: "boolean", unit: null, displayOrder: 40 });
const remark = trait({ id: 5, name: "Remark", type: "text", unit: null, displayOrder: 50 });
const allTraits = [weight, vigour, colour, cracking, remark];

const page = (items, over = {}) => ({ items, page: 1, pageSize: 10, totalCount: items.length, ...over });
const httpError = (status, data) => ({ response: { status, data } });

const setup = (over = {}) => {
  const props = {
    userId: "u1",
    projectId: "p1",
    plant: plant({ traits: [latestValue({ value: 88, observedOn: "2026-09-01" })] }),
    traits: allTraits,
    onRefresh: jest.fn().mockResolvedValue(undefined),
    onStale: jest.fn(),
    onDirtyChange: jest.fn(),
    announce: jest.fn(),
    showToast: jest.fn(),
    onSaveAndNext: jest.fn(),
    ...over,
  };
  const view = renderWithProviders(<PlantTraitsSection {...props} />);
  return { props, ...view };
};

const openTrait = async (name) => {
  userEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  const add = await screen.findByRole("button", { name: "Add observation" });
  await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument());
  return add;
};
const startNew = async (name) => {
  userEvent.click(await openTrait(name));
  return screen.findByRole("form", { name: `New ${name} observation` });
};

beforeEach(() => {
  setViewport(1280);
  api.getObservations.mockResolvedValue(page([]));
  api.createObservations.mockImplementation(async (u, p, id, { items }) => items.map((it, i) => observation({ id: 100 + i, ...it })));
});

describe("PlantTraitsSection", () => {
  it("lists each trait with its latest value and says when nothing is recorded", () => {
    setup();

    const header = screen.getByRole("button", { name: /^Fruit weight/ });
    expect(header).toHaveTextContent("88 g");
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /^Vigour/ })).toHaveTextContent("No observations yet");
  });

  it("shows the empty state with a link to the Traits tab when the project has no traits", () => {
    setup({ traits: [], traitsPath: "/app/projects/p1/traits" });

    expect(screen.getByText("No traits yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Traits" })).toHaveAttribute("href", "/app/projects/p1/traits");
  });

  it("shows loading and a retry when the traits failed to load", () => {
    const onRetryTraits = jest.fn();
    const { rerender } = setup({ traits: [], traitsStatus: "loading" });
    expect(screen.getByRole("progressbar", { name: "Loading traits" })).toBeInTheDocument();
    rerender(<PlantTraitsSection {...{ userId: "u1", projectId: "p1", plant: plant(), traits: [], traitsStatus: "error", onRetryTraits }} />);

    userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryTraits).toHaveBeenCalledTimes(1);
  });

  describe("number trait", () => {
    it("has a decimal keypad, the unit and a range hint, and sends a real JSON number dated today as typed", async () => {
      api.getObservations.mockResolvedValue(page([observation({ id: 3, value: 80 })]));
      const { props } = setup();
      const form = await startNew("Fruit weight");

      const input = within(form).getByLabelText("Value");
      expect(input).toHaveAttribute("inputmode", "decimal");
      expect(within(form).getByText("g")).toBeInTheDocument();
      expect(within(form).getByText(/5–600 g/)).toBeInTheDocument();
      expect(within(form).getByLabelText("Date")).toHaveValue(localToday());
      userEvent.type(input, "192,5");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      // One wait for the whole outcome: the history reloads after a save, and
      // its update must land while we are still waiting.
      await waitFor(() => {
        expect(api.createObservations).toHaveBeenCalledTimes(1);
        expect(props.onRefresh).toHaveBeenCalled();
        expect(screen.queryByRole("form")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Add observation" })).toHaveFocus();
        expect(api.getObservations).toHaveBeenCalledTimes(2);
        expect(screen.getByRole("list", { name: /History of Fruit weight/ }).closest("[aria-busy]")).toHaveAttribute("aria-busy", "false");
      });
      expect(api.createObservations).toHaveBeenCalledWith("u1", "p1", "pl-1", {
        items: [{ traitId: 1, value: 192.5, observedOn: localToday(), source: "typed", clientId: expect.any(String) }],
      }, { skipAuthRedirect: true });
      expect(typeof api.createObservations.mock.calls[0][3].items[0].value).toBe("number");
      expect(props.announce).not.toHaveBeenCalled();
      expect(props.showToast).toHaveBeenCalledWith("Fruit weight saved for RA-F3-001", "success", expect.objectContaining({ label: "Undo" }));
    });

    it("refuses an empty value, a non-number and a value outside the range without calling the server", async () => {
      setup();
      const form = await startNew("Fruit weight");
      const input = within(form).getByLabelText("Value");

      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText("Enter a number.")).toBeInTheDocument();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveFocus();

      userEvent.type(input, "abc");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText("Enter a number.")).toBeInTheDocument();

      userEvent.clear(input);
      userEvent.type(input, "700");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText("Fruit weight must be between 5 and 600 g.")).toBeInTheDocument();
      expect(api.createObservations).not.toHaveBeenCalled();
    });

    it("refuses a future date, and the date input cannot go past today", async () => {
      setup();
      const form = await startNew("Fruit weight");
      const date = within(form).getByLabelText("Date");
      expect(date).toHaveAttribute("max", localToday());

      userEvent.type(within(form).getByLabelText("Value"), "50");
      fireEvent.change(date, { target: { value: "2999-01-01" } });
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      expect(await within(form).findByText("The date cannot be in the future.")).toBeInTheDocument();
      expect(api.createObservations).not.toHaveBeenCalled();
    });

    it("sends an optional note, up to 500 characters, only when written", async () => {
      setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "40");
      userEvent.click(within(form).getByRole("button", { name: "Add a note" }));
      const note = within(form).getByLabelText("Note (optional)");
      expect(note).toHaveAttribute("maxlength", "500");
      userEvent.type(note, "third fruit");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(api.createObservations).toHaveBeenCalled());
      expect(api.createObservations.mock.calls[0][3].items[0]).toMatchObject({ value: 40, note: "third fruit" });
    });
  });

  describe("other types", () => {
    it("scale: level buttons send the option id", async () => {
      setup();
      const form = await startNew("Vigour");

      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText("Pick a level.")).toBeInTheDocument();

      const strong = within(form).getByRole("button", { name: "3, Strong" });
      userEvent.click(strong);
      expect(strong).toHaveAttribute("aria-pressed", "true");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(api.createObservations).toHaveBeenCalled());
      expect(api.createObservations.mock.calls[0][3].items[0]).toMatchObject({ traitId: 2, optionId: 13, source: "typed" });
      expect(api.createObservations.mock.calls[0][3].items[0]).not.toHaveProperty("value");
    });

    it("category: option chips send the option id", async () => {
      setup();
      const form = await startNew("Fruit colour");

      userEvent.click(within(form).getByRole("button", { name: "Pink" }));
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(api.createObservations).toHaveBeenCalled());
      expect(api.createObservations.mock.calls[0][3].items[0]).toMatchObject({ traitId: 3, optionId: 22 });
    });

    it("yes / no: two buttons send a real boolean", async () => {
      setup();
      const form = await startNew("Cracking");

      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText("Choose Yes or No.")).toBeInTheDocument();
      userEvent.click(within(form).getByRole("button", { name: "No" }));
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(api.createObservations).toHaveBeenCalled());
      expect(api.createObservations.mock.calls[0][3].items[0]).toMatchObject({ traitId: 4, value: false });
    });

    it("text: trims, refuses blank, and caps the length at 500", async () => {
      setup();
      const form = await startNew("Remark");
      const input = within(form).getByLabelText("Text");
      expect(input).toHaveAttribute("maxlength", "500");

      userEvent.type(input, "   ");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText("Write a few words.")).toBeInTheDocument();

      userEvent.clear(input);
      userEvent.type(input, "  cracked near the calyx ");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(api.createObservations).toHaveBeenCalled());
      expect(api.createObservations.mock.calls[0][3].items[0]).toMatchObject({ traitId: 5, value: "cracked near the calyx" });
    });
  });

  describe("server errors", () => {
    it.each([
      ["out_of_range", "items[0].value", "Fruit weight must be between 5 and 600 g.", "Value"],
      ["invalid_input", "items[0].value", "Enter a number.", "Value"],
      ["future_date", "items[0].observedOn", "The date cannot be in the future.", "Date"],
      ["invalid_input", "items[0].note", "A note is up to 500 characters of plain text.", "Note (optional)"],
    ])("puts a %s error on %s next to its input", async (code, field, message, label) => {
      api.createObservations.mockRejectedValue(httpError(400, { message, field, code }));
      setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "50");
      if (label.startsWith("Note")) userEvent.click(within(form).getByRole("button", { name: "Add a note" }));
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      const input = await within(form).findByLabelText(label);
      await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
      expect(within(form).getByText(message)).toBeInTheDocument();
      expect(within(form).getByLabelText("Value")).toHaveValue("50");
    });

    it("maps an invalid_option error to the choices", async () => {
      api.createObservations.mockRejectedValue(httpError(400, { message: "Pick one of the options of this trait.", field: "items[0].optionId", code: "invalid_option" }));
      setup();
      const form = await startNew("Vigour");
      userEvent.click(within(form).getByRole("button", { name: "1, Weak" }));
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      expect(await within(form).findByText("Pick one of the options of this trait.")).toBeInTheDocument();
    });

    it("reads ASP.NET validation errors too", async () => {
      api.createObservations.mockRejectedValue(httpError(400, { title: "One or more validation errors occurred.", errors: { "Items[0].Note": ["Too long."] } }));
      setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "50");
      userEvent.click(within(form).getByRole("button", { name: "Add a note" }));
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      expect(await within(form).findByText("Too long.")).toBeInTheDocument();
    });

    it("says the plant or trait no longer exists on a body-less 404 and refreshes", async () => {
      api.createObservations.mockRejectedValue(httpError(404, ""));
      const { props } = setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "50");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(props.onStale).toHaveBeenCalledTimes(1));
      expect(props.showToast).toHaveBeenCalledWith("This plant or trait no longer exists. The list has been refreshed.", "error");
    });

    it("reports an archived trait as such and refreshes", async () => {
      api.createObservations.mockRejectedValue(httpError(409, { message: "This trait is archived. Restore it to record values.", field: "items[0].traitId", code: "trait_archived" }));
      const { props } = setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "50");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(props.onStale).toHaveBeenCalled());
      expect(props.showToast).toHaveBeenCalledWith("This trait is archived. Restore it to record values.", "error");
    });

    it("keeps the entry and offers Retry when the network fails", async () => {
      api.createObservations.mockRejectedValueOnce(new Error("Network Error"));
      const { props } = setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "77");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));

      expect(await within(form).findByRole("alert")).toHaveTextContent("Could not save. Your entry is kept. Check the connection and try again.");
      expect(within(form).getByLabelText("Value")).toHaveValue("77");

      userEvent.click(within(form).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(api.createObservations).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
      expect(props.showToast).toHaveBeenCalledWith("Fruit weight saved for RA-F3-001", "success", expect.objectContaining({ label: "Undo" }));
    });
  });

  describe("save and next plant", () => {
    it("saves, then hands the trait and date on", async () => {
      const { props } = setup();
      const form = await startNew("Vigour");
      userEvent.click(within(form).getByRole("button", { name: "2, Average" }));
      userEvent.click(within(form).getByRole("button", { name: "Save and next plant" }));

      await waitFor(() => expect(props.onSaveAndNext).toHaveBeenCalledWith(2, localToday()));
      expect(api.createObservations).toHaveBeenCalledTimes(1);
    });

    it("does not move on when the save fails", async () => {
      api.createObservations.mockRejectedValue(httpError(400, { message: "Out.", field: "items[0].value", code: "out_of_range" }));
      const { props } = setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "50");
      userEvent.click(within(form).getByRole("button", { name: "Save and next plant" }));

      await within(form).findByText("Out.");
      expect(props.onSaveAndNext).not.toHaveBeenCalled();
    });

    it("is not offered when there is no next plant, and not when editing", async () => {
      setup({ onSaveAndNext: undefined });
      const form = await startNew("Fruit weight");
      expect(within(form).queryByRole("button", { name: "Save and next plant" })).not.toBeInTheDocument();
    });

    it("opens the next plant with the same trait ready to fill and the same date", async () => {
      setup({ resume: { traitId: 2, date: "2026-08-30" } });

      const form = await screen.findByRole("form", { name: "New Vigour observation" });
      expect(within(form).getByLabelText("Date")).toHaveValue("2026-08-30");
      await waitFor(() => expect(within(form).getAllByRole("button", { pressed: false })[0]).toHaveFocus());
    });
  });

  describe("history", () => {
    const rows = (n, from = 0) => Array.from({ length: n }, (_, i) => observation({ id: from + i + 1, value: 100 + from + i, observedOn: "2026-09-01" }));

    it("lists newest first with the source, and pages with Show more", async () => {
      api.getObservations
        .mockResolvedValueOnce(page(rows(10), { totalCount: 12 }))
        .mockResolvedValueOnce(page(rows(2, 10), { page: 2, totalCount: 12 }));
      setup();
      await openTrait("Fruit weight");

      const list = await screen.findByRole("list", { name: "History of Fruit weight, newest first" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(10);
      expect(api.getObservations).toHaveBeenCalledWith("u1", "p1", "pl-1", { traitId: 1, page: 1, pageSize: 10 });

      userEvent.click(screen.getByRole("button", { name: /Show 2 more/ }));
      await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(12));
      expect(api.getObservations).toHaveBeenLastCalledWith("u1", "p1", "pl-1", { traitId: 1, page: 2, pageSize: 10 });
      expect(screen.queryByRole("button", { name: /Show .* more/ })).not.toBeInTheDocument();
    });

    it("shows a measured source, an unconfirmed tag and the note", async () => {
      api.getObservations.mockResolvedValue(page([observation({ source: "measured", confirmed: false, note: "lower truss" })]));
      setup();
      await openTrait("Fruit weight");

      const item = await screen.findByRole("listitem");
      expect(within(item).getByText("Measured")).toBeInTheDocument();
      expect(within(item).getByText("Unconfirmed")).toBeInTheDocument();
      expect(within(item).getByText("lower truss")).toBeInTheDocument();
    });

    it("shows the empty line, and a retry when the history cannot load", async () => {
      // Deliberate change (PR 7e QA): a no-response failure is now the neutral Needs signal note (covered in
      // ObservationHistoryUnsent.test.jsx); a real server answer keeps the red alert with Retry.
      api.getObservations.mockRejectedValueOnce(Object.assign(new Error("bad"), { response: { status: 400 } })).mockResolvedValueOnce(page([]));
      setup();
      await openTrait("Fruit weight");

      userEvent.click(await screen.findByRole("button", { name: "Retry" }));
      expect(await screen.findByText("Nothing recorded for this plant yet.")).toBeInTheDocument();
    });

    it("edits value, date and note, and Undo puts the earlier values back", async () => {
      const old = observation({ id: 7, value: 88, observedOn: "2026-09-01", note: "first" });
      api.getObservations.mockResolvedValue(page([old]));
      api.updateObservation.mockResolvedValue({ ...old, value: 90 });
      const { props } = setup();
      await openTrait("Fruit weight");

      userEvent.click(await screen.findByRole("button", { name: /^Edit Fruit weight of/ }));
      const form = await screen.findByRole("form", { name: "Edit Fruit weight observation" });
      const input = within(form).getByLabelText("Value");
      expect(input).toHaveValue("88");
      expect(within(form).getByLabelText("Note (optional)")).toHaveValue("first");
      expect(within(form).queryByRole("button", { name: "Save and next plant" })).not.toBeInTheDocument();
      userEvent.clear(input);
      userEvent.type(input, "90");
      userEvent.clear(within(form).getByLabelText("Note (optional)"));
      userEvent.click(within(form).getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(api.updateObservation).toHaveBeenCalledTimes(1));
      expect(api.updateObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 7, { value: 90, observedOn: "2026-09-01", note: null });
      await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
      const undo = props.showToast.mock.calls.at(-1)[2];
      await act(async () => {
        await undo.onClick();
      });
      expect(api.updateObservation).toHaveBeenLastCalledWith("u1", "p1", "pl-1", 7, { value: 88, observedOn: "2026-09-01", note: "first" });
    });

    it("asks before deleting, deletes, and Undo creates it again", async () => {
      const old = observation({ id: 9, value: 120, observedOn: "2026-08-20", note: "x" });
      api.getObservations.mockResolvedValue(page([old]));
      api.deleteObservation.mockResolvedValue(undefined);
      const { props } = setup();
      await openTrait("Fruit weight");

      userEvent.click(await screen.findByRole("button", { name: /^Delete Fruit weight of/ }));
      expect(await screen.findByText("Delete this observation?")).toBeInTheDocument();
      userEvent.click(screen.getByRole("button", { name: "Keep" }));
      expect(api.deleteObservation).not.toHaveBeenCalled();

      userEvent.click(screen.getByRole("button", { name: /^Delete Fruit weight of/ }));
      userEvent.click(await screen.findByRole("button", { name: "Delete" }));

      await waitFor(() => expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 9));
      await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
      expect(props.announce).not.toHaveBeenCalled();
      const undo = props.showToast.mock.calls.at(-1)[2];
      expect(props.showToast).toHaveBeenLastCalledWith("Observation deleted", "success", expect.objectContaining({ label: "Undo" }));
      await act(async () => {
        await undo.onClick();
      });
      expect(api.createObservations).toHaveBeenCalledWith("u1", "p1", "pl-1", {
        items: [{ traitId: 1, value: 120, observedOn: "2026-08-20", note: "x", source: "typed" }],
      });
    });

    it("tells the user when a delete fails, and keeps the row", async () => {
      api.getObservations.mockResolvedValue(page([observation({ id: 9 })]));
      api.deleteObservation.mockRejectedValue(new Error("down"));
      const { props } = setup();
      await openTrait("Fruit weight");
      userEvent.click(await screen.findByRole("button", { name: /^Delete Fruit weight of/ }));
      userEvent.click(await screen.findByRole("button", { name: "Delete" }));

      await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.stringContaining("Check the connection"), "error"));
      expect(props.onRefresh).not.toHaveBeenCalled();
    });

    it("Undo of a new value removes that observation again", async () => {
      const { props } = setup();
      const form = await startNew("Fruit weight");
      userEvent.type(within(form).getByLabelText("Value"), "50");
      userEvent.click(within(form).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(props.showToast).toHaveBeenCalled());

      await act(async () => {
        await props.showToast.mock.calls[0][2].onClick();
      });
      expect(api.deleteObservation).toHaveBeenCalledWith("u1", "p1", "pl-1", 100);
      // no toast is showing after an Undo, so this one is announced
      expect(props.announce).toHaveBeenCalledWith("Removed the Fruit weight value for RA-F3-001.");
    });

    it("hides the row being edited from the list under the form", async () => {
      api.getObservations.mockResolvedValue(page([observation({ id: 1, value: 10 }), observation({ id: 2, value: 20 })]));
      setup();
      await openTrait("Fruit weight");
      const list = await screen.findByRole("list", { name: /History of Fruit weight/ });
      expect(within(list).getAllByRole("listitem")).toHaveLength(2);

      userEvent.click(within(list).getAllByRole("button", { name: /^Edit Fruit weight of/ })[0]);

      await screen.findByRole("form", { name: "Edit Fruit weight observation" });
      expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(1);
      expect(within(screen.getByRole("list")).getByText("20 g")).toBeInTheDocument();
    });

    it("keeps the day label for the rows of a day while one of them asks to be deleted", async () => {
      api.getObservations.mockResolvedValue(
        page([observation({ id: 1, value: 10, observedOn: "2026-09-01" }), observation({ id: 2, value: 20, observedOn: "2026-09-01" })])
      );
      setup();
      await openTrait("Fruit weight");
      const list = await screen.findByRole("list", { name: /History of Fruit weight/ });

      userEvent.click(within(list).getAllByRole("button", { name: /^Delete Fruit weight of/ })[0]);

      const items = within(list).getAllByRole("listitem");
      // The fixture dates are in 2026, a past year from 2027 on, so the label keeps the year.
      expect(within(items[0]).getByText("1 Sep 2026")).toBeInTheDocument();
    });
  });

  it("reports unsaved entries so the sheet can ask before closing", async () => {
    const { props } = setup();
    const form = await startNew("Fruit weight");
    expect(props.onDirtyChange).toHaveBeenLastCalledWith(false);

    userEvent.type(within(form).getByLabelText("Value"), "5");
    await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(true));
    userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(false));
  });
});
