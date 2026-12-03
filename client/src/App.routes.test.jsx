import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import authContext from "./contexts/AuthContext";
import ColorModeProvider from "./components/ColorModeProvider";
import * as api from "./services/serverCalls";
import { setViewport } from "./test-utils/mockMatchMedia";

// Pages have their own tests; stub them so this file checks the route table and frames.
jest.mock("./services/serverCalls", () => ({
  extractErrorMessage: () => "error",
  getHomeSummary: jest.fn(),
  getNews: jest.fn(),
}));
jest.mock("./pages/homePage/HomePage", () => () => <div>landing-page</div>);
jest.mock("./pages/about/AboutPage", () => () => <div>about-page</div>);
jest.mock("./pages/news/NewsPage", () => () => <div>news-page</div>);
jest.mock("./pages/climate/ClimatePage", () => () => <div>climate-page</div>);
jest.mock("./pages/projects/UserProjectsPage", () => () => <div>projects-page</div>);
jest.mock("./pages/account/AccountPage", () => () => <div>account-page</div>);
jest.mock("./pages/admin/AdminOverviewPage", () => () => <div>admin-page</div>);
jest.mock("./pages/admin/AdminSectionPage", () => () => <div>admin-section-page</div>);
jest.mock("./pages/projects/FieldsPage", () => () => <div>project-fields-page</div>);
jest.mock("./pages/projects/FieldPage", () => () => <div>field-notebook-page</div>);
jest.mock("./pages/projects/SelectPlantsPage", () => () => <div>select-plants-page</div>);
jest.mock("./pages/app/FieldsIndexPage", () => () => <div>all-fields-page</div>);
jest.mock("./routes/ProjectLayout", () => {
  const { Outlet } = require("react-router-dom");
  return () => <Outlet />;
});
jest.mock("./components/traits/TraitsSection", () => () => <div>project-traits-page</div>);
jest.mock("./components/projects/ProjectItem", () => ({ section }) => <div>project-{section}-page</div>);

const user = { userId: "u1", userName: "Casey", token: "t" };

function renderApp(route, activeUser = null) {
  return render(
    <ColorModeProvider>
      <authContext.Provider value={{ activeUser, isReady: true, onLogin: jest.fn(), onLogout: jest.fn() }}>
        <MemoryRouter initialEntries={[route]}>
          <App />
        </MemoryRouter>
      </authContext.Provider>
    </ColorModeProvider>
  );
}

describe("App routes", () => {
  beforeEach(() => {
    localStorage.clear();
    api.getHomeSummary.mockResolvedValue({ projectCount: 0, plantCount: 0, projects: [], recentActivity: [] });
    api.getNews.mockResolvedValue([]);
  });

  describe("public site", () => {
    it("shows the landing page to a signed-out visitor at /", () => {
      renderApp("/");
      expect(screen.getByText("landing-page")).toBeInTheDocument();
      const header = within(screen.getByRole("banner"));
      expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
      expect(header.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
    });

    it("sends a signed-in user from / to the app home", async () => {
      renderApp("/", user);
      expect(screen.queryByText("landing-page")).not.toBeInTheDocument();
      expect(await screen.findByRole("heading", { name: "Welcome, Casey" })).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    });

    it("always shows the landing page at /welcome, even signed in", () => {
      renderApp("/welcome", user);
      expect(screen.getByText("landing-page")).toBeInTheDocument();
      expect(within(screen.getByRole("banner")).getByRole("link", { name: "Open the app" })).toHaveAttribute("href", "/app");
    });

    it.each([
      ["/about", "about-page"],
      ["/news", "news-page"],
      ["/climate", "climate-page"],
    ])("serves %s in the public layout", (route, text) => {
      renderApp(route);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Site navigation" })).toBeInTheDocument();
    });

    it("shows Open the app instead of Sign in when signed in on a public page", () => {
      renderApp("/news", user);
      const header = within(screen.getByRole("banner"));
      expect(header.getByRole("link", { name: "Open the app" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    });

    it("serves /signin and /signup in the public layout to a signed-out visitor", () => {
      const first = renderApp("/signin");
      expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Site navigation" })).toBeInTheDocument();
      first.unmount();
      renderApp("/signup");
      expect(screen.getByRole("heading", { level: 1, name: "Create your account" })).toBeInTheDocument();
    });

    it("sends a signed-in visitor from /signin and /signup to the app home", async () => {
      const first = renderApp("/signin", user);
      expect(await screen.findByRole("heading", { name: "Welcome, Casey" })).toBeInTheDocument();
      first.unmount();
      renderApp("/signup", user);
      expect(await screen.findByRole("heading", { name: "Welcome, Casey" })).toBeInTheDocument();
    });

    it("redirects /functionality to the merged About page", () => {
      renderApp("/functionality");
      expect(screen.getByText("about-page")).toBeInTheDocument();
    });

    it("shows a not-found page for an unknown public URL", () => {
      renderApp("/nope");
      expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    });
  });

  describe("app", () => {
    it("opens a deep link inside the shell when signed in", () => {
      renderApp("/app/projects/5/fields", user);
      expect(screen.getByText("project-fields-page")).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    });

    it("serves a field notebook inside the shell, beside the project layout", () => {
      renderApp("/app/projects/5/fields/9", user);
      expect(screen.getByText("field-notebook-page")).toBeInTheDocument();
      expect(screen.queryByText("project-fields-page")).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    });

    it("serves the Select page inside the shell, beside the project layout", () => {
      renderApp("/app/projects/5/populations/9/select?show=keep", user);
      expect(screen.getByText("select-plants-page")).toBeInTheDocument();
      expect(screen.queryByText("project-lines-page")).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    });

    it("redirects /app/projects/5 to its lines section", () => {
      renderApp("/app/projects/5", user);
      expect(screen.getByText("project-lines-page")).toBeInTheDocument();
    });

    it.each([
      ["/app/news", "news-page"],
      ["/app/climate", "climate-page"],
    ])("serves %s inside the shell for a signed-in user", (route, text) => {
      renderApp(route, user);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Site navigation" })).not.toBeInTheDocument();
    });

    it("serves the varieties section", () => {
      renderApp("/app/projects/5/varieties", user);
      expect(screen.getByText("project-varieties-page")).toBeInTheDocument();
    });

    it("serves the traits section", () => {
      renderApp("/app/projects/5/traits", user);
      expect(screen.getByText("project-traits-page")).toBeInTheDocument();
    });

    it("serves projects, all fields and the account page", () => {
      const first = renderApp("/app/projects", user);
      expect(screen.getByText("projects-page")).toBeInTheDocument();
      first.unmount();
      const second = renderApp("/app/fields", user);
      expect(screen.getByText("all-fields-page")).toBeInTheDocument();
      second.unmount();
      renderApp("/app/account", user);
      expect(screen.getByText("account-page")).toBeInTheDocument();
    });

    it("keeps a signed-out visitor out of /app and sends them to the sign-in page", () => {
      renderApp("/app/projects/5/fields");
      expect(screen.queryByText("project-fields-page")).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
      // the guard says why they are here
      expect(screen.getByText("Sign in to continue to that page.")).toBeInTheDocument();
    });

    it("shows the real home (summary call, no placeholder) at /app", async () => {
      renderApp("/app", user);
      expect(await screen.findByRole("heading", { name: "Welcome, Casey" })).toBeInTheDocument();
      expect(api.getHomeSummary).toHaveBeenCalledWith("u1");
    });

    it("keeps a non-admin out of /app/admin", async () => {
      renderApp("/app/admin", user);
      expect(screen.queryByText("admin-page")).not.toBeInTheDocument();
      expect(await screen.findByRole("heading", { name: "Welcome, Casey" })).toBeInTheDocument();
    });

    it("lets an admin into /app/admin and shows the Admin item", () => {
      renderApp("/app/admin", { ...user, isAdmin: true });
      expect(screen.getByText("admin-page")).toBeInTheDocument();
      expect(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Admin" })).toBeInTheDocument();
    });

    it("keeps a non-admin out of /app/admin/:section", async () => {
      renderApp("/app/admin/news", user);
      expect(screen.queryByText("admin-section-page")).not.toBeInTheDocument();
      expect(await screen.findByRole("heading", { name: "Welcome, Casey" })).toBeInTheDocument();
    });

    it("lets an admin into /app/admin/:section", () => {
      renderApp("/app/admin/news", { ...user, isAdmin: true });
      expect(screen.getByText("admin-section-page")).toBeInTheDocument();
    });

    it("shows a not-found page inside the shell for an unknown /app URL", () => {
      renderApp("/app/nope", user);
      expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    });

    it("has a skip link that targets the main region", () => {
      renderApp("/app", user);
      expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
      expect(screen.getByRole("main")).toHaveAttribute("id", "main");
    });
  });

  describe("on a phone", () => {
    beforeEach(() => setViewport(390));

    it("uses the bottom bar instead of the rail", () => {
      renderApp("/app", user);
      const nav = screen.getByRole("navigation", { name: "Main navigation" });
      expect(within(nav).getByRole("button", { name: "More" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /sidebar/i })).not.toBeInTheDocument();
    });
  });
});
