import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { getNews, getSiteContent, getVegetableVarieties, getWorkers } from "../../services/serverCalls";
import AdminOverviewPage from "./AdminOverviewPage.jsx";

jest.mock("../../services/serverCalls", () => ({
  getNews: jest.fn(),
  getSiteContent: jest.fn(),
  getVegetableVarieties: jest.fn(),
  getWorkers: jest.fn(),
}));
// The section screens are not rendered here; stubbing keeps the imports light.
jest.mock("./sections/HomeContentSection.jsx", () => () => null);
jest.mock("./sections/GallerySection.jsx", () => () => null);
jest.mock("./sections/NewsSection.jsx", () => () => null);
jest.mock("./sections/VarietiesSection.jsx", () => () => null);
jest.mock("./sections/WorkersSection.jsx", () => () => null);

const card = (name) => screen.getByRole("article", { name });

describe("AdminOverviewPage", () => {
  beforeEach(() => {
    getNews.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    getSiteContent.mockResolvedValue({ images: [{ id: 1 }] });
    getVegetableVarieties.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    getWorkers.mockResolvedValue([]);
  });
  afterEach(() => jest.clearAllMocks());

  it("shows a count on each card and an Add link that opens the panel", async () => {
    renderWithProviders(<AdminOverviewPage />);

    expect(await within(card("News posts")).findByText("3")).toBeInTheDocument();
    expect(within(card("News posts")).getByText("posts")).toBeInTheDocument();
    expect(within(card("Picture gallery")).getByText("1")).toBeInTheDocument();
    expect(within(card("Picture gallery")).getByText("photo")).toBeInTheDocument();
    expect(within(card("Vegetable varieties")).getByText("2")).toBeInTheDocument();
    expect(within(card("Home page content")).getByText("Landing page text")).toBeInTheDocument();

    expect(within(card("News posts")).getByRole("link", { name: "Add post" })).toHaveAttribute("href", "/app/admin/news?edit=new");
    expect(within(card("News posts")).getByRole("link", { name: "Open" })).toHaveAttribute("href", "/app/admin/news");
    expect(within(card("Home page content")).getByRole("link", { name: "Edit content" })).toHaveAttribute("href", "/app/admin/content");
    expect(within(card("Home page content")).queryByRole("link", { name: /^Add/ })).not.toBeInTheDocument();
  });

  it("invites the first item when a list is empty", async () => {
    renderWithProviders(<AdminOverviewPage />);

    expect(await within(card("Workers")).findByText("No workers yet. Add the first one.")).toBeInTheDocument();
    expect(within(card("Workers")).getByText("0")).toBeInTheDocument();
  });

  it("shows a loading placeholder before the counts arrive", () => {
    getNews.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<AdminOverviewPage />);

    expect(within(card("News posts")).getByLabelText("Loading posts")).toBeInTheDocument();
  });

  it("fails one card on its own and retries it", async () => {
    getNews.mockResolvedValueOnce(undefined);
    renderWithProviders(<AdminOverviewPage />);

    expect(await within(card("News posts")).findByText("Couldn't load posts")).toBeInTheDocument();
    expect(await within(card("Workers")).findByText("0")).toBeInTheDocument();
    expect(within(card("Vegetable varieties")).getByText("2")).toBeInTheDocument();

    userEvent.click(within(card("News posts")).getByRole("button", { name: "Retry loading posts" }));

    expect(await within(card("News posts")).findByText("3")).toBeInTheDocument();
    expect(getNews).toHaveBeenCalledTimes(2);
  });

  it("treats a thrown getter as a failed card", async () => {
    getWorkers.mockRejectedValue(new Error("down"));
    renderWithProviders(<AdminOverviewPage />);

    expect(await within(card("Workers")).findByText("Couldn't load workers")).toBeInTheDocument();
  });
});
