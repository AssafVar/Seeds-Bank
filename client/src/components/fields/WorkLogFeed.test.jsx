import React from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { deleteFieldWorkLog, getFieldWorkLogs } from "../../services/serverCalls.js";
import { makeLog, makePage } from "../../test-utils/fieldFixtures";
import useFieldJournal from "../../hooks/useFieldJournal";
import WorkLogFeed from "./WorkLogFeed.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getFieldWorkLogs", "deleteFieldWorkLog"])
);

function Harness({ showField = true }) {
  const journal = useFieldJournal({ userId: "u1", projectId: "5", fieldId: 9, includeSubFields: true });
  return <WorkLogFeed journal={journal} showField={showField} />;
}
const setup = (props) => renderWithProviders(<Harness {...props} />);

beforeEach(() => jest.resetAllMocks());

describe("WorkLogFeed", () => {
  it("shows a loading state, then the entries with cost, note and field chip", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog()]));
    setup();
    expect(screen.getByRole("status", { name: "Loading journal" })).toBeInTheDocument();
    expect(await screen.findByText("Dana Levi")).toBeInTheDocument();
    expect(screen.getByText("Tied the second row")).toBeInTheDocument();
    expect(screen.getByText("3h × $20/h = $60.00")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.getByText("2 Jun", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("3h")).toBeInTheDocument();
  });

  it("shows an empty state", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([]));
    setup();
    expect(await screen.findByText("No work logged yet")).toBeInTheDocument();
  });

  it("shows an error with Retry", async () => {
    getFieldWorkLogs.mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(makePage([makeLog()]));
    setup();
    expect(await screen.findByText(/Could not load the journal/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Dana Levi")).toBeInTheDocument();
  });

  it("marks an entry without a note", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog({ note: null })]));
    setup();
    expect(await screen.findByText("No note")).toBeInTheDocument();
  });

  it("loads more entries", async () => {
    getFieldWorkLogs.mockResolvedValueOnce(makePage([makeLog({ id: 1 })], { totalPages: 2 }));
    setup();
    await screen.findByText("Dana Levi");
    getFieldWorkLogs.mockResolvedValueOnce(makePage([makeLog({ id: 2, workerName: "Omar K" })], { page: 2, totalPages: 2 }));
    userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Omar K")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("hides a deleted entry, offers Undo, and calls the server only after the window closes", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog()]));
    deleteFieldWorkLog.mockResolvedValue(true);
    setup();
    userEvent.click(await screen.findByRole("button", { name: "Delete entry by Dana Levi, 2 Jun 2026" }));
    expect(screen.queryByText("Tied the second row")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Deleted the entry by Dana Levi.");
    expect(deleteFieldWorkLog).not.toHaveBeenCalled();
    userEvent.keyboard("{Escape}");
    await waitFor(() => expect(deleteFieldWorkLog).toHaveBeenCalledWith("u1", "5", 91, 1));
  });

  it("brings the entry back on Undo without calling the server", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog()]));
    setup();
    userEvent.click(await screen.findByRole("button", { name: /Delete entry by Dana Levi/ }));
    userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Tied the second row")).toBeInTheDocument();
    expect(deleteFieldWorkLog).not.toHaveBeenCalled();
  });

  it("restores the entry and says so when the delete fails", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog()]));
    deleteFieldWorkLog.mockResolvedValue(false);
    setup();
    userEvent.click(await screen.findByRole("button", { name: /Delete entry by Dana Levi/ }));
    userEvent.keyboard("{Escape}");
    expect(await screen.findByText("Could not delete that entry. It was kept.")).toBeInTheDocument();
    expect(screen.getByText("Tied the second row")).toBeInTheDocument();
  });

  it("finishes the delete when the journal unmounts", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog()]));
    deleteFieldWorkLog.mockResolvedValue(true);
    const { unmount } = setup();
    userEvent.click(await screen.findByRole("button", { name: /Delete entry by Dana Levi/ }));
    unmount();
    expect(deleteFieldWorkLog).toHaveBeenCalledTimes(1);
  });

  it("ClientDoesNotRenderHtml for worker name, field name and note", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const script = "<script>alert(1)</script>";
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog({ workerName: evil, fieldName: "<b>bold</b>", note: script })]));
    const { container } = setup();
    expect(await screen.findByText(evil)).toBeInTheDocument();
    expect(screen.getByText("<b>bold</b>")).toBeInTheDocument();
    expect(screen.getByText(script)).toBeInTheDocument();
    expect(container.querySelector("img, script, i")).toBeNull();
    expect(Array.from(container.querySelectorAll("b")).filter((el) => el.textContent === "bold")).toHaveLength(0);
  });

  it("keeps a long unbroken note inside the row", async () => {
    getFieldWorkLogs.mockResolvedValue(makePage([makeLog({ note: "x".repeat(500) })]));
    setup();
    const note = await screen.findByText("x".repeat(500));
    expect(note).toHaveStyle("white-space: pre-wrap");
  });
});
