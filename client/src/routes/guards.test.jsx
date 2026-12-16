import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import authContext from "../contexts/AuthContext";
import { RequireAdmin, RequireAuth, SignedOutOnly } from "./guards";

const mockProtectedApi = jest.fn();
const mockAdminApi = jest.fn();

function ProtectedPage() {
  mockProtectedApi();
  return <div>protected page</div>;
}

function AdminPage() {
  mockAdminApi();
  return <div>admin page</div>;
}

function SignIn() {
  const location = useLocation();
  return <div>signin from:{location.state?.from?.pathname ?? "none"}</div>;
}

function Landing() {
  const location = useLocation();
  return <div>landing from:{location.state?.from?.pathname ?? "none"}</div>;
}

function renderAt(route, activeUser, state) {
  return render(
    <authContext.Provider value={{ activeUser, isReady: true }}>
      <MemoryRouter initialEntries={[state ? { pathname: route, state } : route]}>
        <Routes>
          <Route element={<SignedOutOnly />}>
            <Route path="/" element={<Landing />} />
          </Route>
          <Route element={<SignedOutOnly />}>
            <Route path="/signin" element={<SignIn />} />
          </Route>
          <Route path="/app" element={<div>app home</div>} />
          <Route path="/app/projects/:id" element={<div>deep project</div>} />
          <Route element={<RequireAuth />}>
            <Route path="/secret" element={<ProtectedPage />} />
            <Route element={<RequireAdmin />}>
              <Route path="/app/admin" element={<AdminPage />} />
              <Route path="/app/admin/:section" element={<AdminPage />} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>
    </authContext.Provider>
  );
}

describe("route guards", () => {
  afterEach(() => jest.clearAllMocks());

  it("RequireAuth renders the page for a signed-in user", () => {
    renderAt("/secret", { userId: "u1", token: "t" });
    expect(screen.getByText("protected page")).toBeInTheDocument();
  });

  it("RequireAuth sends a signed-out user to /signin with the denied location, never mounting the page", () => {
    renderAt("/secret", null);
    expect(screen.getByText("signin from:/secret")).toBeInTheDocument();
    expect(screen.queryByText("protected page")).not.toBeInTheDocument();
    expect(mockProtectedApi).not.toHaveBeenCalled();
  });

  it("RequireAdmin sends a non-admin to /app and never mounts the admin page or calls its API", () => {
    renderAt("/app/admin", { userId: "u1", token: "t", isAdmin: false });
    expect(screen.getByText("app home")).toBeInTheDocument();
    expect(screen.queryByText("admin page")).not.toBeInTheDocument();
    expect(mockAdminApi).not.toHaveBeenCalled();
  });

  it("RequireAdmin also guards /app/admin/:section, with or without ?edit=", () => {
    renderAt("/app/admin/news?edit=new", { userId: "u1", token: "t", isAdmin: false });
    expect(screen.getByText("app home")).toBeInTheDocument();
    expect(screen.queryByText("admin page")).not.toBeInTheDocument();
    expect(mockAdminApi).not.toHaveBeenCalled();
  });

  it("RequireAdmin lets an admin through", () => {
    renderAt("/app/admin", { userId: "u1", token: "t", isAdmin: true });
    expect(screen.getByText("admin page")).toBeInTheDocument();
  });

  it("a signed-out visitor to /app/admin lands on the sign-in page, not the admin page", () => {
    renderAt("/app/admin", null);
    expect(screen.getByText("signin from:/app/admin")).toBeInTheDocument();
    expect(mockAdminApi).not.toHaveBeenCalled();
  });

  it("SignedOutOnly shows the landing page to a signed-out user", () => {
    renderAt("/", null);
    expect(screen.getByText("landing from:none")).toBeInTheDocument();
  });

  it("SignedOutOnly shows /signin to a signed-out user and sends a signed-in one to their return-to", () => {
    const { unmount } = renderAt("/signin", null);
    expect(screen.getByText("signin from:none")).toBeInTheDocument();
    unmount();
    renderAt("/signin", { userId: "u1", token: "t" }, { from: { pathname: "/app/projects/5" } });
    expect(screen.getByText("deep project")).toBeInTheDocument();
  });

  it("SignedOutOnly sends a signed-in user to /app", () => {
    renderAt("/", { userId: "u1", token: "t" });
    expect(screen.getByText("app home")).toBeInTheDocument();
  });

  it("SignedOutOnly honours a valid /app return-to and ignores an unsafe one", () => {
    const { unmount } = renderAt("/", { userId: "u1", token: "t" }, { from: { pathname: "/app/projects/5" } });
    expect(screen.getByText("deep project")).toBeInTheDocument();
    unmount();
    renderAt("/", { userId: "u1", token: "t" }, { from: { pathname: "//evil.com" } });
    expect(screen.getByText("app home")).toBeInTheDocument();
  });

  it("RequireAuth keeps an expired-session user out of every network page and sends them to sign in", () => {
    renderAt("/secret", { userId: "u1", isAdmin: false, expired: true });
    expect(screen.getByText("signin from:/secret")).toBeInTheDocument();
    expect(screen.queryByText("protected page")).not.toBeInTheDocument();
    expect(mockProtectedApi).not.toHaveBeenCalled();
  });

  it("an expired-session user reaches the sign-in page (no redirect loop) and never the admin page", () => {
    renderAt("/signin", { userId: "u1", isAdmin: false, expired: true });
    expect(screen.getByText("signin from:none")).toBeInTheDocument();
    renderAt("/app/admin", { userId: "u1", isAdmin: true, expired: true });
    expect(screen.queryByText("admin page")).not.toBeInTheDocument();
    expect(mockAdminApi).not.toHaveBeenCalled();
  });

  it("SignedOutOnly shows the landing page to an expired-session user", () => {
    renderAt("/", { userId: "u1", isAdmin: false, expired: true });
    expect(screen.getByText("landing from:none")).toBeInTheDocument();
  });
});
