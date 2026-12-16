import { screen } from "@testing-library/react";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import AboutPage from "./AboutPage.jsx";

describe("AboutPage", () => {
  it("shows the merged About and Functionality content, with Trait selection as coming soon", () => {
    renderWithProviders(<AboutPage />);

    expect(screen.getByRole("heading", { level: 1, name: /One place for a breeding program/ })).toBeInTheDocument();
    for (const title of [
      "Pedigree and trait tracking",
      "Purity detection",
      "Crossing tool",
      "Climate explorer",
      "Works on any device",
      "Health and performance records",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByRole("heading", { name: "Trait selection" })).toBeInTheDocument();
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
  });

  it("sets the document title", () => {
    renderWithProviders(<AboutPage />);
    expect(document.title).toBe("About · Seeds Bank");
  });

  it("offers Create account to a signed-out visitor", () => {
    renderWithProviders(<AboutPage />);
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
  });

  it("offers Create account, not Open the app, to an expired session", () => {
    renderWithProviders(<AboutPage />, { authValue: buildAuthValue({ activeUser: { userName: "Casey", expired: true } }) });
    expect(screen.queryByRole("link", { name: "Open the app" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create account" })).toBeInTheDocument();
  });

  it("offers Open the app to a signed-in visitor", () => {
    renderWithProviders(<AboutPage />, { authValue: buildAuthValue({ activeUser: { userName: "Casey" } }) });
    expect(screen.getByRole("link", { name: "Open the app" })).toHaveAttribute("href", "/app");
    expect(screen.queryByRole("link", { name: "Create account" })).not.toBeInTheDocument();
  });
});
