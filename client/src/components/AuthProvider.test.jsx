import { render, screen } from "@testing-library/react";
import useAuth from "../hooks/useAuth";
import AuthProvider from "./AuthProvider";

jest.mock("../services/serverCalls", () => ({ confirmUser: jest.fn() }));

function Probe() {
  const { activeUser, isReady } = useAuth();
  return <div>{isReady ? `ready:${activeUser ? activeUser.userId : "signed-out"}` : "loading"}</div>;
}

// Unsigned JWT-shaped token; only the payload is read client-side.
const makeToken = (claims) => {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64({ alg: "none" })}.${b64(claims)}.sig`;
};

const renderProvider = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  );

describe("AuthProvider stored session", () => {
  beforeEach(() => localStorage.clear());

  it("restores a valid session", () => {
    const token = makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 });
    localStorage.setItem("activeUser", JSON.stringify({ userId: "u1", token }));
    renderProvider();
    expect(screen.getByText("ready:u1")).toBeInTheDocument();
  });

  it("treats corrupt JSON as signed out without crashing, and clears it", () => {
    localStorage.setItem("activeUser", "{not json");
    renderProvider();
    expect(screen.getByText("ready:signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it.each([
    ["no token", { userId: "u1" }],
    ["no userId", { token: "abc" }],
    ["a non-string token", { userId: "u1", token: 7 }],
  ])("treats a stored user with %s as signed out", (_label, stored) => {
    localStorage.setItem("activeUser", JSON.stringify(stored));
    renderProvider();
    expect(screen.getByText("ready:signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it("treats a JSON value that is not an object as signed out", () => {
    localStorage.setItem("activeUser", "null");
    renderProvider();
    expect(screen.getByText("ready:signed-out")).toBeInTheDocument();
  });

  it("treats an expired JWT as signed out and clears it", () => {
    const token = makeToken({ exp: Math.floor(Date.now() / 1000) - 60 });
    localStorage.setItem("activeUser", JSON.stringify({ userId: "u1", token }));
    renderProvider();
    expect(screen.getByText("ready:signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it.each([
    ["true", true, "admin"],
    ["the string \"true\"", "true", "not-admin"],
    ["1", 1, "not-admin"],
    ["missing", undefined, "not-admin"],
  ])("treats a stored isAdmin of %s as admin only when it is exactly true", (_label, isAdmin, expected) => {
    function AdminProbe() {
      const { activeUser } = useAuth();
      // Truthiness, as the nav and guards check it.
      return <div>{activeUser?.isAdmin ? "admin" : "not-admin"}</div>;
    }
    const token = makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 });
    localStorage.setItem("activeUser", JSON.stringify({ userId: "u1", token, isAdmin }));
    render(
      <AuthProvider>
        <AdminProbe />
      </AuthProvider>
    );
    expect(screen.getByText(expected)).toBeInTheDocument();
  });
});
