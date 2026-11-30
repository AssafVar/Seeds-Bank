import { screen } from "@testing-library/react";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import NotFoundPage from "./NotFoundPage.jsx";

describe("NotFoundPage", () => {
  it("sends a signed-out visitor to the home page and the public News and Climate", () => {
    renderWithProviders(<NotFoundPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Read the news" })).toHaveAttribute("href", "/news");
    expect(screen.getByRole("link", { name: "Climate explorer" })).toHaveAttribute("href", "/climate");
    expect(document.title).toBe("Page not found · Seeds Bank");
  });

  it("sends a signed-in visitor on a public URL back to the app", () => {
    renderWithProviders(<NotFoundPage />, { authValue: buildAuthValue({ activeUser: { userName: "Casey" } }) });

    expect(screen.getByRole("link", { name: "Back to the app" })).toHaveAttribute("href", "/app");
  });

  it("keeps the links inside the app shell for an unknown /app URL", () => {
    renderWithProviders(<NotFoundPage inApp />, { authValue: buildAuthValue({ activeUser: { userName: "Casey" } }) });

    expect(screen.getByRole("link", { name: "Back to the app" })).toHaveAttribute("href", "/app");
    expect(screen.getByRole("link", { name: "Read the news" })).toHaveAttribute("href", "/app/news");
    expect(screen.getByRole("link", { name: "Climate explorer" })).toHaveAttribute("href", "/app/climate");
  });
});
