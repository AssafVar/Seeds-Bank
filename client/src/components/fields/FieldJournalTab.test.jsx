import React from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { installMatchMedia, resetMatchMedia, setViewport } from "../../test-utils/mockMatchMedia";
import { createFieldWorkLog, getFieldWorkLogs, getWorkers } from "../../services/serverCalls.js";
import { containerField, makeLog, makePage, subA, subB, workers } from "../../test-utils/fieldFixtures";
import FieldJournalTab from "./FieldJournalTab.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getFieldWorkLogs", "createFieldWorkLog", "deleteFieldWorkLog", "getWorkers"])
);

beforeEach(() => {
  jest.resetAllMocks();
  installMatchMedia();
  getWorkers.mockResolvedValue(workers);
  getFieldWorkLogs.mockResolvedValue(makePage([makeLog()]));
});
afterEach(() => resetMatchMedia());

const setup = () =>
  renderWithProviders(
    <FieldJournalTab
      userId="u1"
      projectId="5"
      field={containerField}
      subFields={[subA, subB]}
      selectedSubId={null}
      onSelectSub={jest.fn()}
      onOpenTab={jest.fn()}
    />
  );

describe("FieldJournalTab", () => {
  it("shows the composer, the feed and the side card on a desktop", async () => {
    setViewport(1280);
    setup();
    expect(await screen.findByText("Tied the second row")).toBeInTheDocument();
    expect(getFieldWorkLogs).toHaveBeenCalledWith("u1", "5", 9, { includeSubFields: true, page: 1, pageSize: 20 });
    expect(screen.getByRole("form", { name: "New entry" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Sub-fields" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Log work" })).not.toBeInTheDocument();
  });

  it("updates the side totals when an entry is added", async () => {
    setViewport(1280);
    createFieldWorkLog.mockResolvedValue(makeLog({ id: 2, hoursWorked: 2, cost: 40, note: "Watered", workerName: "Omar K" }));
    setup();
    await screen.findByText("Tied the second row");
    expect(screen.getByText("3h", { selector: "dd" })).toBeInTheDocument();
    const select = screen.getByLabelText("Worker");
    await waitFor(() => expect(select).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.mouseDown(select);
    userEvent.click(await screen.findByRole("option", { name: "Omar K" }));
    userEvent.type(screen.getByLabelText("Hours"), "2");
    userEvent.click(screen.getByRole("button", { name: "Add to journal" }));
    expect(await screen.findByText("Watered")).toBeInTheDocument();
    expect(screen.getByText("5h", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("$100.00", { selector: "dd" })).toBeInTheDocument();
  });

  it("on a phone shows a Log work button that opens the composer in a sheet", async () => {
    setViewport(390);
    setup();
    await screen.findByText("Tied the second row");
    expect(screen.queryByRole("form", { name: "New entry" })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Log work" }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toHaveAttribute("data-anchor", "bottom");
    expect(within(sheet).getByRole("form", { name: "New entry" })).toBeInTheDocument();
  });

  it("uses one column with the composer inline between phone and desktop widths", async () => {
    setViewport(700);
    setup();
    expect(await screen.findByText("Tied the second row")).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "New entry" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Log work" })).not.toBeInTheDocument();
  });

  it("keeps a single heading in the phone sheet", async () => {
    setViewport(390);
    setup();
    await screen.findByText("Tied the second row");
    userEvent.click(screen.getByRole("button", { name: "Log work" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getAllByRole("heading")).toHaveLength(1);
    expect(within(sheet).getByRole("heading", { name: "Log work" })).toBeInTheDocument();
  });

  it("shows the empty state for a field with no entries", async () => {
    setViewport(1280);
    getFieldWorkLogs.mockResolvedValue(makePage([]));
    setup();
    expect(await screen.findByText("No work logged yet")).toBeInTheDocument();
  });
});
