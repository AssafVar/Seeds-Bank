import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import authContext from "../contexts/AuthContext";
import { RequireAuth } from "./guards";

const calls = jest.fn();
const Page = ({ name }) => {
  calls(name);
  return <div>{`page ${name}`}</div>;
};
const SignIn = () => {
  const location = useLocation();
  return <div>{`signin from:${location.state?.from?.pathname ?? "none"}`}</div>;
};

function renderAt(route, activeUser) {
  return render(
    <authContext.Provider value={{ activeUser, isReady: true }}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/signin" element={<SignIn />} />
          <Route path="/app" element={<RequireAuth />}>
            <Route index element={<Page name="home" />} />
            <Route path="projects" element={<Page name="projects" />} />
            <Route path="projects/:projectId/lines" element={<Page name="lines" />} />
            <Route path="projects/:projectId/score" element={<Page name="score" />} />
            <Route path="projects/:projectId/fields/:fieldId" element={<Page name="field" />} />
            <Route path="account" element={<Page name="account" />} />
            <Route path="admin" element={<Page name="admin" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </authContext.Provider>
  );
}

const expired = { userId: "u1", isAdmin: false, expired: true };

describe("RequireAuth with a login that has run out (3 day offline window)", () => {
  afterEach(() => jest.clearAllMocks());

  it.each([
    ["/app", "home"],
    ["/app/projects/p1/score", "score"],
  ])("%s opens (Home and Score are the only offline routes)", (route, name) => {
    renderAt(route, expired);
    expect(screen.getByText(`page ${name}`)).toBeInTheDocument();
  });

  it.each([
    "/app/projects",
    "/app/projects/p1/lines",
    "/app/projects/p1/fields/f1",
    "/app/account",
    "/app/admin",
  ])("%s sends the person to sign in and never mounts the page", (route) => {
    renderAt(route, expired);
    expect(screen.getByText(`signin from:${route}`)).toBeInTheDocument();
    expect(calls).not.toHaveBeenCalled();
  });

  it("a normal session still opens everything", () => {
    renderAt("/app/projects/p1/lines", { userId: "u1", token: "t" });
    expect(screen.getByText("page lines")).toBeInTheDocument();
  });

  it("with no session at all, Home and Score still go to sign in (an offline route is not a public route)", () => {
    renderAt("/app/projects/p1/score", null);
    expect(screen.getByText("signin from:/app/projects/p1/score")).toBeInTheDocument();
    expect(calls).not.toHaveBeenCalled();
  });
});
