import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../../test-utils/renderWithProviders.jsx";
import { getWorkers, createWorker, updateWorker, deleteWorker, extractErrorMessage } from "../../../services/serverCalls";
import WorkersSection from "./WorkersSection.jsx";

jest.mock("../../../services/serverCalls", () => ({
  getWorkers: jest.fn(),
  createWorker: jest.fn(),
  updateWorker: jest.fn(),
  deleteWorker: jest.fn(),
  extractErrorMessage: jest.fn((err, fallback) => err?.response?.data?.message || fallback),
}));

describe("WorkersSection", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("renders the roster once loaded", async () => {
    getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);

    renderWithProviders(<WorkersSection />);

    expect(await screen.findByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("$15/h")).toBeInTheDocument();
  });

  it("shows a validation message instead of creating a worker with an invalid rate", async () => {
    getWorkers.mockResolvedValue([]);

    renderWithProviders(<WorkersSection />);
    await screen.findByText("No workers yet.");

    userEvent.click(screen.getByRole("button", { name: "New worker" }));
    userEvent.type(screen.getByLabelText("Name"), "Bob");
    userEvent.type(screen.getByLabelText("Hourly rate"), "-5");
    userEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Please fill in a name and a non-negative rate")).toBeInTheDocument();
    expect(createWorker).not.toHaveBeenCalled();
  });

  it("creates a new worker and inserts it into the sorted roster", async () => {
    getWorkers.mockResolvedValue([]);
    createWorker.mockResolvedValue({ id: 2, name: "Bob", role: "Packer", hourlyRate: 18 });

    renderWithProviders(<WorkersSection />);
    await screen.findByText("No workers yet.");

    userEvent.click(screen.getByRole("button", { name: "New worker" }));
    userEvent.type(screen.getByLabelText("Name"), "Bob");
    userEvent.type(screen.getByLabelText("Hourly rate"), "18");
    userEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Bob")).toBeInTheDocument();
    expect(createWorker).toHaveBeenCalledWith({ name: "Bob", role: null, hourlyRate: 18 });
  });

  it("edits an existing worker", async () => {
    getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);
    updateWorker.mockResolvedValue(true);

    renderWithProviders(<WorkersSection />);
    await screen.findByText("Alice");

    userEvent.click(document.querySelector('[data-testid="EditIcon"]').closest("button"));
    const nameInput = screen.getByLabelText("Name");
    userEvent.clear(nameInput);
    userEvent.type(nameInput, "Alicia");
    userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(updateWorker).toHaveBeenCalledWith(1, { name: "Alicia", role: "Picker", hourlyRate: 15 }));
  });

  it("keeps the worker in the roster when the delete request fails (e.g. logged hours block it)", async () => {
    getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);
    deleteWorker.mockRejectedValue({ response: { data: { message: "Worker has logged hours" } } });
    extractErrorMessage.mockImplementation((err) => err.response.data.message);

    renderWithProviders(<WorkersSection />);
    await screen.findByText("Alice");

    userEvent.click(document.querySelector('[data-testid="DeleteIcon"]').closest("button"));
    userEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteWorker).toHaveBeenCalledWith(1));
    expect(screen.getByText("Alice")).toBeInTheDocument();
    // The delete came from the table, with no panel open: the reason shows in a toast.
    expect(await screen.findByRole("alert")).toHaveTextContent("Worker has logged hours");
    // let the catch handler's own setDeletingId(null) settle before the test ends
    await waitFor(() => expect(document.querySelector('[data-testid="DeleteIcon"]')).toBeInTheDocument());
  });

  describe("URL-driven edit panel", () => {
    it("opens the add form from ?edit=new", async () => {
      getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);

      renderWithProviders(<WorkersSection />, { route: "/app/admin/workers?edit=new" });

      expect(await screen.findByRole("dialog", { name: "New worker" })).toBeInTheDocument();
    });

    it("opens a prefilled edit form from ?edit=<id>", async () => {
      getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);

      renderWithProviders(<WorkersSection />, { route: "/app/admin/workers?edit=1" });

      expect(await screen.findByRole("dialog", { name: "Edit worker" })).toBeInTheDocument();
      expect(screen.getByLabelText("Name")).toHaveValue("Alice");
    });

    it.each(["999", "abc", "1e3", "-1", "0x1", "1;2", "../x"])("drops an ?edit=%s that matches no row", async (value) => {
      getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);

      renderWithProviders(<WorkersSection />, { route: `/app/admin/workers?edit=${encodeURIComponent(value)}` });
      await screen.findByText("Alice");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("closes the panel when Cancel is clicked", async () => {
      getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);

      renderWithProviders(<WorkersSection />, { route: "/app/admin/workers?edit=1" });
      await screen.findByRole("dialog", { name: "Edit worker" });

      userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("deletes from the panel after confirming", async () => {
      getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);
      deleteWorker.mockResolvedValue(true);

      renderWithProviders(<WorkersSection />, { route: "/app/admin/workers?edit=1" });
      await screen.findByRole("dialog", { name: "Edit worker" });

      userEvent.click(within(screen.getByRole("dialog", { name: "Edit worker" })).getByRole("button", { name: "Delete" }));
      userEvent.click(screen.getAllByRole("button", { name: "Delete" }).pop());

      await waitFor(() => expect(deleteWorker).toHaveBeenCalledWith(1));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit worker" })).not.toBeInTheDocument());
    });

    it("opens the panel when a row is clicked", async () => {
      getWorkers.mockResolvedValue([{ id: 1, name: "Alice", role: "Picker", hourlyRate: 15 }]);

      renderWithProviders(<WorkersSection />);
      userEvent.click(await screen.findByText("Alice"));

      expect(await screen.findByRole("dialog", { name: "Edit worker" })).toBeInTheDocument();
    });
  });
});
