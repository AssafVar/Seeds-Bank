import React from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { createFieldWorkLog, getWorkers } from "../../services/serverCalls.js";
import { makeLog, subA, subB, workers } from "../../test-utils/fieldFixtures";
import WorkLogComposer from "./WorkLogComposer.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["createFieldWorkLog", "getWorkers"])
);

beforeEach(() => {
  jest.resetAllMocks();
  getWorkers.mockResolvedValue(workers);
});

const setup = (props = {}) => {
  const onCreated = jest.fn();
  const onSelectSub = jest.fn();
  renderWithProviders(
    <WorkLogComposer userId="u1" projectId="5" fieldId={9} onCreated={onCreated} onSelectSub={onSelectSub} {...props} />
  );
  return { onCreated, onSelectSub };
};

const openWorkers = async () => {
  const select = await screen.findByLabelText("Worker");
  await waitFor(() => expect(select).not.toHaveAttribute("aria-disabled", "true"));
  fireEvent.mouseDown(select);
};
const pickWorker = async (name) => {
  await openWorkers();
  userEvent.click(await screen.findByRole("option", { name }));
};

describe("WorkLogComposer", () => {
  it("says workers are loading until they arrive", async () => {
    getWorkers.mockReturnValue(new Promise(() => {}));
    setup();
    expect(await screen.findByText("Loading workers...")).toBeInTheDocument();
  });

  it("lists workers by name only", async () => {
    setup();
    await openWorkers();
    expect(await screen.findByRole("option", { name: "Dana Levi" })).toBeInTheDocument();
    expect(screen.queryByText(/Foreman/)).not.toBeInTheDocument();
  });

  it("asks for a worker and valid hours before calling the server", async () => {
    setup();
    await screen.findByLabelText("Worker");
    userEvent.type(screen.getByLabelText("Hours"), "0");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    expect(await screen.findByText("Pick a worker.")).toBeInTheDocument();
    expect(screen.getByText("Enter hours above 0 and up to 24.")).toBeInTheDocument();
    expect(createFieldWorkLog).not.toHaveBeenCalled();
  });

  it("rejects more than 24 hours and sets matching input limits", async () => {
    setup();
    await pickWorker("Dana Levi");
    const hours = screen.getByLabelText("Hours");
    expect(hours).toHaveAttribute("max", "24");
    expect(hours).toHaveAttribute("min", "0.01");
    userEvent.type(hours, "25");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    expect(await screen.findByText("Enter hours above 0 and up to 24.")).toBeInTheDocument();
    expect(createFieldWorkLog).not.toHaveBeenCalled();
  });

  it("caps the note at 500 characters and shows a counter", async () => {
    setup();
    const note = screen.getByLabelText("What was done");
    expect(note).toHaveAttribute("maxlength", "500");
    userEvent.type(note, "Tied");
    expect(screen.getByText("4/500")).toBeInTheDocument();
  });

  it("sends the signed-in user's ids, the note and the field, then reports the new entry", async () => {
    createFieldWorkLog.mockResolvedValue(makeLog({ id: 5 }));
    const { onCreated } = setup();
    await pickWorker("Omar K");
    userEvent.type(screen.getByLabelText("Hours"), "3.5");
    userEvent.type(screen.getByLabelText("What was done"), "  Tied rows  ");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 5 })));
    expect(createFieldWorkLog).toHaveBeenCalledWith("u1", "5", 9, {
      workerId: 8,
      workDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      hoursWorked: 3.5,
      note: "Tied rows",
    });
    expect(screen.getByLabelText("Hours")).toHaveValue(null);
    expect(screen.getByLabelText("What was done")).toHaveValue("");
  });

  it("sends a blank note as null", async () => {
    createFieldWorkLog.mockResolvedValue(makeLog());
    setup();
    await pickWorker("Dana Levi");
    userEvent.type(screen.getByLabelText("Hours"), "1");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    await waitFor(() => expect(createFieldWorkLog).toHaveBeenCalled());
    expect(createFieldWorkLog.mock.calls[0][3].note).toBeNull();
  });

  it("logs on the sub-field picked with the chips", async () => {
    createFieldWorkLog.mockResolvedValue(makeLog());
    const { onSelectSub } = setup({ subFields: [subA, subB], selectedSubId: 92 });
    expect(screen.getByRole("button", { name: "B" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "A" })).toHaveAttribute("aria-pressed", "false");
    userEvent.click(screen.getByRole("button", { name: "A" }));
    expect(onSelectSub).toHaveBeenCalledWith(91);
    expect(screen.getByRole("button", { name: "A" })).toHaveStyle("min-height: 44px");
    await pickWorker("Dana Levi");
    userEvent.type(screen.getByLabelText("Hours"), "2");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    await waitFor(() => expect(createFieldWorkLog).toHaveBeenCalled());
    expect(createFieldWorkLog.mock.calls[0][2]).toBe(92);
  });

  it("shows the server's message when the entry is refused", async () => {
    createFieldWorkLog.mockRejectedValue({ response: { status: 400, data: { message: "Work date is out of range." } } });
    const { onCreated } = setup();
    await pickWorker("Dana Levi");
    userEvent.type(screen.getByLabelText("Hours"), "2");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    expect(await screen.findByText("Work date is out of range.")).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Hours")).toHaveValue(2);
  });

  it("says so when there are no workers", async () => {
    getWorkers.mockResolvedValue([]);
    setup();
    expect(await screen.findByText("No workers have been added yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to journal" })).toBeDisabled();
  });
});
