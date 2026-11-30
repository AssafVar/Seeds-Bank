import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import UserProjectsPage from "./UserProjectsPage.jsx";

// ProjectList has its own dedicated test coverage; here it is a stub that
// shows whether the page asked for the New project dialog.
jest.mock("../../components/projects/ProjectList", () => ({ newProjectOpen }) => (
  <div>{newProjectOpen ? "dialog-open" : "project-list"}</div>
));

describe("UserProjectsPage", () => {
  it("renders the Projects heading and the project list", () => {
    renderWithProviders(<UserProjectsPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(screen.getByText("project-list")).toBeInTheDocument();
  });

  it("asks the list to open the New project dialog", () => {
    renderWithProviders(<UserProjectsPage />);

    userEvent.click(screen.getByRole("button", { name: "New project" }));

    expect(screen.getByText("dialog-open")).toBeInTheDocument();
  });
});
