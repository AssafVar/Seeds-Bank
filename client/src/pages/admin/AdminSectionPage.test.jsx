import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import AdminSectionPage from "./AdminSectionPage.jsx";

jest.mock("../../services/serverCalls", () => ({
  getNews: jest.fn(),
  getSiteContent: jest.fn(),
  getVegetableVarieties: jest.fn(),
  getWorkers: jest.fn(),
}));
jest.mock("./sections/HomeContentSection.jsx", () => () => <div>home-content-section</div>);
jest.mock("./sections/GallerySection.jsx", () => () => <div>gallery-section</div>);
jest.mock("./sections/NewsSection.jsx", () => () => <div>news-section</div>);
jest.mock("./sections/VarietiesSection.jsx", () => () => <div>varieties-section</div>);
jest.mock("./sections/WorkersSection.jsx", () => () => <div>workers-section</div>);

function renderAt(route) {
  return renderWithProviders(
    <Routes>
      <Route path="/app/admin" element={<div>overview</div>} />
      <Route path="/app/admin/:section" element={<AdminSectionPage />} />
    </Routes>,
    { route }
  );
}

describe("AdminSectionPage", () => {
  it.each([
    ["content", "home-content-section", "Home page content"],
    ["gallery", "gallery-section", "Picture gallery"],
    ["news", "news-section", "News posts"],
    ["varieties", "varieties-section", "Vegetable varieties"],
    ["workers", "workers-section", "Workers"],
  ])("renders the %s section under a breadcrumb", (id, text, label) => {
    renderAt(`/app/admin/${id}`);

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(`Admin${label}`);
    expect(screen.getByText(label, { selector: "p" })).toHaveAttribute("aria-current", "page");
  });

  it("goes back to the overview from the breadcrumb", () => {
    renderAt("/app/admin/news");

    userEvent.click(screen.getByRole("link", { name: "Admin" }));

    expect(screen.getByText("overview")).toBeInTheDocument();
  });

  it.each(["nope", "%2e%2e", "News"])("sends an unknown section %s back to the overview", (id) => {
    renderAt(`/app/admin/${id}`);

    expect(screen.getByText("overview")).toBeInTheDocument();
  });
});
