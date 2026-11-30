import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { getNews } from "../../services/serverCalls";
import NewsPage from "./NewsPage.jsx";

jest.mock("../../services/serverCalls", () => ({
  getNews: jest.fn(),
}));

describe("NewsPage", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("shows a loading placeholder while the initial fetch is pending", () => {
    getNews.mockReturnValue(new Promise(() => {}));

    renderWithProviders(<NewsPage />);

    expect(screen.getByRole("heading", { level: 1, name: "What is new" })).toBeInTheDocument();
    expect(screen.getByLabelText("Loading news")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No news yet")).not.toBeInTheDocument();
    expect(document.title).toBe("News · Seeds Bank");
  });

  it("renders each post's title, date, and body once loaded", async () => {
    getNews.mockResolvedValue([
      { id: 1, title: "New season", body: "Spring planting is underway.", createdAt: "2026-03-01T00:00:00Z" },
    ]);

    renderWithProviders(<NewsPage />);

    expect(await screen.findByRole("heading", { name: "New season" })).toBeInTheDocument();
    expect(screen.getByText("Spring planting is underway.")).toBeInTheDocument();
    expect(screen.getByText("March 1, 2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /older|newer/i })).not.toBeInTheDocument();
  });

  it("shows empty-state copy when there are no posts", async () => {
    getNews.mockResolvedValue([]);

    renderWithProviders(<NewsPage />);

    expect(await screen.findByText("No news yet")).toBeInTheDocument();
  });

  it("shows an error with Try again when the request failed, and reloads on retry", async () => {
    getNews.mockResolvedValueOnce(undefined).mockResolvedValueOnce([
      { id: 2, title: "Back online", body: "Hello.", createdAt: "2026-03-02T00:00:00Z" },
    ]);

    renderWithProviders(<NewsPage />);

    expect(await screen.findByText("News did not load")).toBeInTheDocument();
    expect(screen.queryByText("No news yet")).not.toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Back online" })).toBeInTheDocument();
    expect(getNews).toHaveBeenCalledTimes(2);
  });
});
