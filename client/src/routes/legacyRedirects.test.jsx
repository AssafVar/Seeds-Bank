import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import App from "../App";
import authContext from "../contexts/AuthContext";

jest.mock("../services/serverCalls", () => ({}));

// Every real destination is replaced by a probe that prints where we ended up,
// so this test only checks the redirect table, not the pages.
jest.mock("../shell/AppShell", () => {
  const { Outlet } = require("react-router-dom");
  return () => (<div>shell<Outlet /></div>);
});
jest.mock("../shell/PublicLayout", () => {
  const { Outlet } = require("react-router-dom");
  return () => (<div>public<Outlet /></div>);
});
jest.mock("./ProjectLayout", () => {
  const { Outlet } = require("react-router-dom");
  return () => <Outlet />;
});
jest.mock("../components/projects/ProjectItem", () => ({ section }) => <div>project-{section}</div>);
jest.mock("../pages/projects/FieldsPage", () => () => <div>project-fields</div>);
jest.mock("../pages/projects/FieldPage", () => () => <div>field-page</div>);
jest.mock("../pages/projects/UserProjectsPage", () => () => <div>projects-list</div>);
jest.mock("../pages/account/AccountPage", () => () => <div>account-page</div>);
jest.mock("../pages/admin/AdminOverviewPage", () => () => <div>admin-page</div>);
jest.mock("../pages/admin/AdminSectionPage", () => () => <div>admin-section-page</div>);
jest.mock("../pages/homePage/HomePage", () => () => <div>landing</div>);

function Where() {
  const { pathname, search } = useLocation();
  const type = useNavigationType();
  return <div data-testid="where" data-nav={type}>{pathname + search}</div>;
}

const signedIn = { activeUser: { userId: "u1", token: "t", isAdmin: true }, isReady: true };

function renderAt(route) {
  return render(
    <authContext.Provider value={signedIn}>
      <MemoryRouter initialEntries={[route]}>
        <App />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </authContext.Provider>
  );
}

describe("legacy URL redirects", () => {
  it.each([
    ["/projects", "/app/projects"],
    ["/projects/5", "/app/projects/5/lines"],
    ["/projects/5?tab=0", "/app/projects/5/lines"],
    ["/projects/5?tab=1", "/app/projects/5/fields"],
    ["/projects/5?tab=2", "/app/projects/5/varieties"],
    ["/projects/5?tab=banana", "/app/projects/5/lines"],
    ["/projects/5?tab=2&line=3&latest=1", "/app/projects/5/varieties"],
    ["/projects/5/fields", "/app/projects/5/fields"],
    ["/projects/5/fields?tab=2", "/app/projects/5/fields"],
    ["/account", "/app/account"],
    ["/admin", "/app/admin"],
    ["/functionality", "/about"],
  ])("%s goes to %s", (from, to) => {
    renderAt(from);
    expect(screen.getByTestId("where")).toHaveTextContent(new RegExp(`^${to}$`));
  });

  it("encodes an odd project id instead of passing it through", () => {
    renderAt("/projects/a%2Fb");
    expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/a%2Fb/lines");
  });

  it.each(["/projects", "/projects/5?tab=1", "/projects/5/fields", "/account", "/admin", "/functionality"])(
    "%s redirects with replace, so Back does not return to the old URL",
    (from) => {
      renderAt(from);
      expect(screen.getByTestId("where")).toHaveAttribute("data-nav", "REPLACE");
    }
  );

  it("keeps /app/admin/:section as a real page for an admin, with no redirect", () => {
    renderAt("/app/admin/news?edit=new");
    expect(screen.getByText("admin-section-page")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/app/admin/news?edit=new");
  });
});
