import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../../test-utils/renderWithProviders.jsx";
import { getNews, createNewsPost, updateNewsPost, deleteNewsPost } from "../../../services/serverCalls";
import NewsSection from "./NewsSection.jsx";

jest.mock("../../../services/serverCalls", () => ({
  getNews: jest.fn(),
  createNewsPost: jest.fn(),
  updateNewsPost: jest.fn(),
  deleteNewsPost: jest.fn(),
}));

describe("NewsSection", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("renders published posts", async () => {
    getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);

    renderWithProviders(<NewsSection />);

    expect(await screen.findByText("New season")).toBeInTheDocument();
  });

  it("disables Publish until both title and body are filled in", async () => {
    getNews.mockResolvedValue([]);

    renderWithProviders(<NewsSection />);
    await screen.findByText("No posts yet.");

    userEvent.click(screen.getByRole("button", { name: "New post" }));

    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();

    userEvent.type(screen.getByLabelText("Title"), "Hello");
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();

    userEvent.type(screen.getByLabelText("Body"), "World");
    expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled();
  });

  it("publishes a new post and prepends it to the list", async () => {
    getNews.mockResolvedValue([]);
    createNewsPost.mockResolvedValue({ id: 2, title: "Update", body: "Details here" });

    renderWithProviders(<NewsSection />);
    await screen.findByText("No posts yet.");

    userEvent.click(screen.getByRole("button", { name: "New post" }));
    userEvent.type(screen.getByLabelText("Title"), "Update");
    userEvent.type(screen.getByLabelText("Body"), "Details here");
    userEvent.click(screen.getByRole("button", { name: "Publish" }));

    expect(await screen.findByText("Update")).toBeInTheDocument();
    expect(createNewsPost).toHaveBeenCalledWith("Update", "Details here");
    expect(await screen.findByRole("status")).toHaveTextContent("Post published");
  });

  it("edits an existing post", async () => {
    getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);
    updateNewsPost.mockResolvedValue(true);

    renderWithProviders(<NewsSection />);
    await screen.findByText("New season");

    userEvent.click(document.querySelector('[data-testid="EditIcon"]').closest("button"));
    const titleInput = screen.getByLabelText("Title");
    userEvent.clear(titleInput);
    userEvent.type(titleInput, "Season update");
    userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(updateNewsPost).toHaveBeenCalledWith(1, "Season update", "Spring planting is underway.")
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Post saved");
  });

  it("keeps the panel open with an error when saving fails", async () => {
    getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);
    updateNewsPost.mockResolvedValue(false);

    renderWithProviders(<NewsSection />);
    await screen.findByText("New season");

    userEvent.click(document.querySelector('[data-testid="EditIcon"]').closest("button"));
    userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save. Try again.");
    expect(screen.getByRole("dialog", { name: "Edit post" })).toBeInTheDocument();
  });

  it("removes a post once deleted", async () => {
    getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);
    deleteNewsPost.mockResolvedValue(true);

    renderWithProviders(<NewsSection />);
    await screen.findByText("New season");

    userEvent.click(document.querySelector('[data-testid="DeleteIcon"]').closest("button"));
    userEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("New season")).not.toBeInTheDocument());
    expect(deleteNewsPost).toHaveBeenCalledWith(1);
    expect(await screen.findByRole("status")).toHaveTextContent("Post deleted");
  });

  describe("URL-driven edit panel", () => {
    it("opens the add form from ?edit=new", async () => {
      getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);

      renderWithProviders(<NewsSection />, { route: "/app/admin/news?edit=new" });

      expect(await screen.findByRole("dialog", { name: "New post" })).toBeInTheDocument();
    });

    it("opens a prefilled edit form from ?edit=<id>", async () => {
      getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);

      renderWithProviders(<NewsSection />, { route: "/app/admin/news?edit=1" });

      expect(await screen.findByRole("dialog", { name: "Edit post" })).toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("New season");
    });

    it.each(["999", "abc", "1e3", "-1", "0x1", "1;2", "../x"])("drops an ?edit=%s that matches no row", async (value) => {
      getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);

      renderWithProviders(<NewsSection />, { route: `/app/admin/news?edit=${encodeURIComponent(value)}` });
      await screen.findByText("New season");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("closes the panel when Cancel is clicked", async () => {
      getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);

      renderWithProviders(<NewsSection />, { route: "/app/admin/news?edit=1" });
      await screen.findByRole("dialog", { name: "Edit post" });

      userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("deletes from the panel after confirming", async () => {
      getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);
      deleteNewsPost.mockResolvedValue(true);

      renderWithProviders(<NewsSection />, { route: "/app/admin/news?edit=1" });
      await screen.findByRole("dialog", { name: "Edit post" });

      userEvent.click(within(screen.getByRole("dialog", { name: "Edit post" })).getByRole("button", { name: "Delete" }));
      userEvent.click(screen.getAllByRole("button", { name: "Delete" }).pop());

      await waitFor(() => expect(deleteNewsPost).toHaveBeenCalledWith(1));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit post" })).not.toBeInTheDocument());
    });

    it("opens the panel when a row is clicked", async () => {
      getNews.mockResolvedValue([{ id: 1, title: "New season", body: "Spring planting is underway." }]);

      renderWithProviders(<NewsSection />);
      userEvent.click(await screen.findByText("New season"));

      expect(await screen.findByRole("dialog", { name: "Edit post" })).toBeInTheDocument();
    });
  });
});
