import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { getSiteContent } from "../../services/serverCalls";
import HomePage from "./HomePage.jsx";

jest.mock("../../services/serverCalls", () => ({
  getSiteContent: jest.fn(),
}));

describe("HomePage", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("shows the product page to a signed-out visitor: hero, static lines preview, four features, four steps", async () => {
    getSiteContent.mockResolvedValue(null);

    renderWithProviders(<HomePage />);

    expect(screen.getByRole("heading", { level: 1, name: "Know which lines to keep." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("link", { name: "See what it does" })).toHaveAttribute("href", "/about");

    const table = screen.getByRole("table");
    expect(within(table).getByText("RM-114")).toBeInTheDocument();
    expect(within(table).getAllByText("Stable")).toHaveLength(2);
    expect(screen.getByText(/Example data/)).toBeInTheDocument();

    const features = screen.getByRole("region", { name: "What Seeds Bank does" });
    expect(within(features).getAllByRole("heading")).toHaveLength(4);
    expect(screen.getAllByRole("listitem").filter((li) => li.closest("ol"))).toHaveLength(4);

    expect(screen.getByRole("heading", { name: "Ready to organize your program?" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Create account" })[0]).toHaveAttribute("href", "/signup");
    expect(document.title).toBe("Seeds Bank · Know which lines to keep");
    await waitFor(() => expect(getSiteContent).toHaveBeenCalled());
  });

  it("shows Open the app and a welcome-back line, but no sign-up prompts, to a signed-in visitor", async () => {
    getSiteContent.mockResolvedValue(null);

    renderWithProviders(<HomePage />, { authValue: buildAuthValue({ activeUser: { userName: "Casey" } }) });

    expect(screen.getByRole("link", { name: /Open the app/ })).toHaveAttribute("href", "/app");
    expect(screen.getByText("Welcome back, Casey.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/app");
    expect(screen.queryByRole("link", { name: /create/i })).not.toBeInTheDocument();
    await waitFor(() => expect(getSiteContent).toHaveBeenCalled());
  });

  it("treats an expired session as signed out: no welcome-back line, sign-up offered", async () => {
    getSiteContent.mockResolvedValue(null);
    renderWithProviders(<HomePage />, {
      authValue: buildAuthValue({ activeUser: { userName: "Casey", expired: true, isAdmin: false } }),
    });
    expect(screen.queryByText(/Welcome back/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open the app/ })).not.toBeInTheDocument();
    await waitFor(() => expect(getSiteContent).toHaveBeenCalled());
  });

  it("shows a loading placeholder while the site content loads", async () => {
    getSiteContent.mockReturnValue(new Promise(() => {}));

    renderWithProviders(<HomePage />);

    expect(screen.getByLabelText("Loading")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Contact")).not.toBeInTheDocument();
  });

  it("renders the admin-edited slots with what SiteContent stores", async () => {
    getSiteContent.mockResolvedValue({
      description: "A community seed bank.",
      contactEmail: "hello@seedsbank.test",
      contactPhone: "+31 20 555 0142",
      images: [{ id: 1, url: "/uploads/a.jpg", caption: "Garden" }],
      videoUrl: "https://youtu.be/abc123",
    });

    renderWithProviders(<HomePage />);

    expect(await screen.findByText("A community seed bank.")).toBeInTheDocument();
    expect(screen.getByText("hello@seedsbank.test")).toBeInTheDocument();
    expect(screen.getByText("+31 20 555 0142")).toBeInTheDocument();
    expect(screen.queryByText(/Address/)).not.toBeInTheDocument();
    expect(screen.getByAltText("Garden")).toBeInTheDocument();
    expect(screen.getByTitle("Seeds Bank video")).toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/abc123");
  });

  it("falls back to empty-state copy, and hides the description and video, when site content has no data", async () => {
    getSiteContent.mockResolvedValue(null);

    renderWithProviders(<HomePage />);

    expect(await screen.findByText("Contact details are coming soon.")).toBeInTheDocument();
    expect(screen.getByText(/No photos yet/)).toBeInTheDocument();
    expect(screen.queryByText("From the team")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Seeds Bank video")).not.toBeInTheDocument();
  });
});
