import { act, render, screen } from "@testing-library/react";
import "../test-utils/idb";
import { confirmUser } from "../services/serverCalls";
import useAuth from "../hooks/useAuth";
import AuthProvider, { EXPIRED_SESSION_MAX_MS } from "./AuthProvider";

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


describe("AuthProvider expired session (offline-only mode, 3 days)", () => {
  const USER_ID = "AAAAAAAAAAAAAAAAAAAAAA";
  const DAY = 24 * 60 * 60 * 1000;
  const expiredToken = () => makeToken({ exp: Math.floor(Date.now() / 1000) - 60 });
  const stored = (overrides = {}) =>
    localStorage.setItem(
      "activeUser",
      JSON.stringify({ userId: USER_ID, token: expiredToken(), isAdmin: true, userName: "Ann", signedInAt: Date.now() - DAY, ...overrides })
    );
  function Full() {
    const { activeUser, onLogout, onLogin } = useAuth();
    return (
      <div>
        <div>{activeUser ? `user:${activeUser.userId} expired:${String(activeUser.expired)} admin:${String(activeUser.isAdmin)} token:${String(activeUser.token)}` : "signed-out"}</div>
        <button onClick={() => onLogout()}>logout</button>
        <button onClick={() => onLogin("a@b.c", "pw", "login")}>login</button>
      </div>
    );
  }
  const renderFull = () => render(<AuthProvider><Full /></AuthProvider>);

  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
  });

  it("names the window as a constant of 3 days", () => {
    expect(EXPIRED_SESSION_MAX_MS).toBe(3 * DAY);
  });

  it("keeps the user id, drops the token and the admin flag, and rewrites storage without the token", () => {
    stored();
    renderFull();
    expect(screen.getByText(`user:${USER_ID} expired:true admin:false token:undefined`)).toBeInTheDocument();
    const saved = JSON.parse(localStorage.getItem("activeUser"));
    expect(saved).toMatchObject({ userId: USER_ID, expired: true, isAdmin: false, userName: "Ann" });
    expect(saved.token).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain(".sig");
  });

  it("an already-reduced expired session is restored on the next load", () => {
    stored();
    renderFull().unmount();
    renderFull();
    expect(screen.getByText(/expired:true/)).toBeInTheDocument();
  });

  it("is signed out once 3 days have passed since the last sign-in", () => {
    stored({ signedInAt: Date.now() - EXPIRED_SESSION_MAX_MS - 1000 });
    renderFull();
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it.each([
    ["no sign-in time", { signedInAt: undefined }],
    ["a sign-in time in the future", { signedInAt: Date.now() + DAY }],
    ["a non-numeric sign-in time", { signedInAt: "yesterday" }],
    ["a user id that is not 22 url-safe characters", { userId: "../../x" }],
  ])("is signed out with %s", (_label, overrides) => {
    stored(overrides);
    renderFull();
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it("a tokenless record is not a session unless it is a marked expired one inside the window", () => {
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, signedInAt: Date.now() }));
    renderFull();
    expect(screen.getByText("signed-out")).toBeInTheDocument();
  });

  it("a valid token still gives a normal session (and nothing is marked expired)", () => {
    stored({ token: makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 }), isAdmin: true });
    renderFull();
    expect(screen.getByText(/expired:undefined admin:true/)).toBeInTheDocument();
  });

  it("signing in records the sign-in time and replaces an expired session", async () => {
    stored();
    confirmUser.mockResolvedValue({ data: { userId: USER_ID, token: makeToken({ exp: Math.floor(Date.now() / 1000) + 7200 }), isAdmin: false } });
    renderFull();
    await act(async () => {
      screen.getByText("login").click();
    });
    const saved = JSON.parse(localStorage.getItem("activeUser"));
    expect(saved.signedInAt).toBeGreaterThan(Date.now() - 5000);
    expect(saved.expired).toBeUndefined();
    expect(screen.getByText(/expired:undefined/)).toBeInTheDocument();
  });

  it("sign-out never touches IndexedDB", async () => {
    const deleteDatabase = jest.spyOn(window.indexedDB, "deleteDatabase");
    const clear = jest.spyOn(window.IDBObjectStore.prototype, "clear");
    stored();
    renderFull();
    await act(async () => {
      screen.getByText("logout").click();
    });
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    deleteDatabase.mockRestore();
    clear.mockRestore();
  });

  it("follows a sign-out and a different sign-in made in another tab", () => {
    stored({ token: makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 }) });
    renderFull();
    expect(screen.getByText(new RegExp(`user:${USER_ID}`))).toBeInTheDocument();
    // another tab signs out
    localStorage.removeItem("activeUser");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "activeUser", newValue: null }));
    });
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    // another tab signs in as someone else
    const OTHER = "BBBBBBBBBBBBBBBBBBBBBB";
    localStorage.setItem("activeUser", JSON.stringify({ userId: OTHER, token: makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 }) }));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "activeUser" }));
    });
    expect(screen.getByText(new RegExp(`user:${OTHER}`))).toBeInTheDocument();
  });

  it("ignores storage changes to other keys", () => {
    stored({ token: makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 }) });
    renderFull();
    localStorage.removeItem("activeUser");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "sb-color-mode" }));
    });
    expect(screen.getByText(new RegExp(`user:${USER_ID}`))).toBeInTheDocument();
  });
});

describe("AuthProvider expireSession (a 401 or 403 while sending)", () => {
  const USER_ID = "AAAAAAAAAAAAAAAAAAAAAA";
  const goodToken = () => makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 });
  function Expirer() {
    const { activeUser, expireSession } = useAuth();
    return (
      <div>
        <div>{activeUser ? `user:${activeUser.userId} expired:${String(activeUser.expired)} admin:${String(activeUser.isAdmin)} token:${String(activeUser.token)}` : "signed-out"}</div>
        <button onClick={() => expireSession()}>expire</button>
      </div>
    );
  }

  beforeEach(() => localStorage.clear());

  it("keeps the id and display fields, drops the token and the admin flag, never signs out", () => {
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: goodToken(), isAdmin: true, userName: "Ann", signedInAt: Date.now() }));
    render(<AuthProvider><Expirer /></AuthProvider>);
    act(() => screen.getByText("expire").click());
    expect(screen.getByText(`user:${USER_ID} expired:true admin:false token:undefined`)).toBeInTheDocument();
    const saved = JSON.parse(localStorage.getItem("activeUser"));
    expect(saved).toMatchObject({ userId: USER_ID, expired: true, userName: "Ann", isAdmin: false });
    expect(saved.token).toBeUndefined();
  });

  it("does nothing when nobody is signed in or the session is already expired", () => {
    render(<AuthProvider><Expirer /></AuthProvider>);
    act(() => screen.getByText("expire").click());
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it("an expired session survives the next load inside the window (the offline queue stays reachable)", () => {
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: goodToken(), signedInAt: Date.now() }));
    const view = render(<AuthProvider><Expirer /></AuthProvider>);
    act(() => screen.getByText("expire").click());
    view.unmount();
    render(<AuthProvider><Expirer /></AuthProvider>);
    expect(screen.getByText(new RegExp(`user:${USER_ID} expired:true`))).toBeInTheDocument();
  });

  it("a stale tab never overwrites a newer sign-in by someone else (it follows storage instead)", () => {
    const OTHER = "BBBBBBBBBBBBBBBBBBBBBB";
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: goodToken(), signedInAt: Date.now() }));
    render(<AuthProvider><Expirer /></AuthProvider>);
    const fresh = { userId: OTHER, token: goodToken(), signedInAt: Date.now() };
    localStorage.setItem("activeUser", JSON.stringify(fresh)); // another tab signed in as B; no storage event reached us
    act(() => screen.getByText("expire").click());
    expect(JSON.parse(localStorage.getItem("activeUser"))).toEqual(fresh);
    expect(screen.getByText(new RegExp(`user:${OTHER} expired:undefined`))).toBeInTheDocument();
  });

  it("a stale tab whose session was signed out elsewhere ends signed out and writes nothing", () => {
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: goodToken(), signedInAt: Date.now() }));
    render(<AuthProvider><Expirer /></AuthProvider>);
    localStorage.removeItem("activeUser");
    act(() => screen.getByText("expire").click());
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it("a same-user session with a newer token is not expired by a stale tab", () => {
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: goodToken(), signedInAt: Date.now() }));
    render(<AuthProvider><Expirer /></AuthProvider>);
    const newer = { userId: USER_ID, token: goodToken() + "x", signedInAt: Date.now() };
    localStorage.setItem("activeUser", JSON.stringify(newer));
    act(() => screen.getByText("expire").click());
    expect(JSON.parse(localStorage.getItem("activeUser")).token).toBe(newer.token);
  });

  it("outside the 3 day window the session is signed out instead of kept", () => {
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: goodToken(), signedInAt: Date.now() - 4 * 24 * 3600 * 1000 }));
    render(<AuthProvider><Expirer /></AuthProvider>);
    act(() => screen.getByText("expire").click());
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });
});

describe("AuthProvider expired window while the page stays open (7d)", () => {
  const USER_ID = "AAAAAAAAAAAAAAAAAAAAAA";
  const DAY = 24 * 60 * 60 * 1000;
  function Who() {
    const { activeUser } = useAuth();
    return <div>{activeUser ? `user:${activeUser.userId} expired:${String(activeUser.expired)}` : "signed-out"}</div>;
  }
  const storedExpired = (signedInAt) => localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, expired: true, isAdmin: false, signedInAt }));

  beforeEach(() => {
    localStorage.clear();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it("stays signed in (expired) inside the 3 days, however often it looks", () => {
    storedExpired(Date.now() - 2 * DAY);
    render(<AuthProvider><Who /></AuthProvider>);
    act(() => {
      jest.advanceTimersByTime(5 * 60000);
    });
    expect(screen.getByText(`user:${USER_ID} expired:true`)).toBeInTheDocument();
  });

  it("ends the session when the 3 days pass while the page is open, and keeps nothing but what the phone holds", () => {
    storedExpired(Date.now() - 3 * DAY + 90000);
    render(<AuthProvider><Who /></AuthProvider>);
    expect(screen.getByText(`user:${USER_ID} expired:true`)).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(3 * 60000);
    });
    expect(screen.getByText("signed-out")).toBeInTheDocument();
    expect(localStorage.getItem("activeUser")).toBeNull();
  });

  it("follows a newer sign-in made in another tab instead of signing it out", () => {
    storedExpired(Date.now() - 3 * DAY + 90000);
    render(<AuthProvider><Who /></AuthProvider>);
    localStorage.setItem("activeUser", JSON.stringify({ userId: USER_ID, token: makeToken({ exp: Math.floor(Date.now() / 1000) + 3600 }), signedInAt: Date.now() }));
    act(() => {
      jest.advanceTimersByTime(3 * 60000);
    });
    expect(screen.getByText(`user:${USER_ID} expired:undefined`)).toBeInTheDocument();
  });
});
