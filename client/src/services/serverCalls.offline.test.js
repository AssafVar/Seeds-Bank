const mockApi = {
  get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(),
  interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
};
jest.mock("axios", () => ({
  __esModule: true,
  default: { create: () => mockApi, get: jest.fn() },
}));
jest.mock("nanoid", () => ({ nanoid: () => "id" }));
jest.mock("../libs/connectivity", () => ({
  connectivity: { reportSuccess: jest.fn(), report: jest.fn() },
}));

const calls = require("./serverCalls");

const [onRequest] = mockApi.interceptors.request.use.mock.calls[0];
const [, onError] = mockApi.interceptors.response.use.mock.calls[0];
const { connectivity } = require("../libs/connectivity");

const USER = "AAAAAAAAAAAAAAAAAAAAAA";
const setSession = (session) => localStorage.setItem("activeUser", JSON.stringify(session));

describe("offline calls", () => {
  beforeEach(() => {
    Object.entries(mockApi).forEach(([k, f]) => k !== "interceptors" && f.mockReset().mockResolvedValue({ data: { ok: true } }));
  });

  it("syncObservations posts to the project's own route and skips the 401 redirect", async () => {
    const items = [{ clientId: "c1" }];
    await expect(calls.syncObservations("u/1", "p 1", items)).resolves.toEqual({ ok: true });
    expect(mockApi.post).toHaveBeenCalledWith("/projects/u%2F1/p%201/offline/observations/sync", { items }, { skipAuthRedirect: true, timeout: 30000 });
  });

  it("getOfflineBundle asks for one page of one population and skips the 401 redirect", async () => {
    await calls.getOfflineBundle("u1", "p1", 7, { page: 2, pageSize: 500 });
    expect(mockApi.get).toHaveBeenCalledWith("/projects/u1/p1/offline/populations/7/bundle", { params: { page: 2, pageSize: 500 }, skipAuthRedirect: true });
  });

  it("createObservations is unchanged for old callers and skips the redirect on request", async () => {
    await calls.createObservations("u1", "p1", "pl1", { items: [1] });
    expect(mockApi.post).toHaveBeenLastCalledWith("/projects/u1/p1/plants/pl1/observations", { items: [1] });
    await calls.createObservations("u1", "p1", "pl1", { items: [1] }, { skipAuthRedirect: true });
    expect(mockApi.post).toHaveBeenLastCalledWith("/projects/u1/p1/plants/pl1/observations", { items: [1] }, { skipAuthRedirect: true });
  });

  it("uploadPlantPhoto passes skipAuthRedirect only when asked", async () => {
    const file = new Blob(["x"]);
    await calls.uploadPlantPhoto("u1", "p1", "pl1", { photoId: "ph", file });
    expect(mockApi.post.mock.calls.at(-1)[2]).not.toHaveProperty("skipAuthRedirect");
    await calls.uploadPlantPhoto("u1", "p1", "pl1", { photoId: "ph", file }, { skipAuthRedirect: true });
    expect(mockApi.post.mock.calls.at(-1)[2]).toMatchObject({ skipAuthRedirect: true });
  });
});

describe("401 handling never wipes an expired (token-less) session", () => {
  const originalLocation = window.location;
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    delete window.location;
    window.location = { href: "/app", pathname: "/app" };
  });
  afterEach(() => {
    window.location = originalLocation;
  });

  it.each([
    ["an expired session", { userId: USER, expired: true, signedInAt: Date.now() }],
    ["a stored session without a token", { userId: USER }],
  ])("a plain 401 with %s clears nothing and redirects nowhere", async (_label, session) => {
    setSession(session);
    await expect(onError({ response: { status: 401 }, config: { url: "/projects/x" } })).rejects.toBeTruthy();
    expect(JSON.parse(localStorage.getItem("activeUser")).userId).toBe(USER);
    expect(window.location.href).toBe("/app");
  });

  it("a 401 for a session that had a token still signs out (unchanged)", async () => {
    setSession({ userId: USER, token: "t" });
    await expect(onError({ response: { status: 401 }, config: { url: "/projects/x" } })).rejects.toBeTruthy();
    expect(localStorage.getItem("activeUser")).toBeNull();
    expect(window.location.href).toBe("/");
  });

  it.each([
    ["sync", "/projects/u/p/offline/observations/sync"],
    ["bundle", "/projects/u/p/offline/populations/1/bundle"],
    ["photo upload", "/projects/u/p/plants/pl/photos"],
  ])("a 401 on the %s call (skipAuthRedirect) keeps the session and the page", async (_label, url) => {
    setSession({ userId: USER, token: "t" });
    await expect(onError({ response: { status: 401 }, config: { url, skipAuthRedirect: true } })).rejects.toBeTruthy();
    expect(JSON.parse(localStorage.getItem("activeUser")).token).toBe("t");
    expect(window.location.href).toBe("/app");
  });
});

describe("expired mode makes no API call in the signed-in area", () => {
  const originalLocation = window.location;
  const at = (pathname) => {
    delete window.location;
    window.location = { href: pathname, pathname };
  };
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    setSession({ userId: USER, expired: true, signedInAt: Date.now() });
  });
  afterEach(() => {
    window.location = originalLocation;
  });

  it.each(["/app", "/app/projects/p1/score", "/app/projects/p1/lines", "/app/admin/users", "/app/news"])("rejects a call from %s before it leaves the phone", async (path) => {
    at(path);
    const config = { url: "/projects/u/p/plants", headers: {} };
    await expect(onRequest(config)).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
    expect(config.headers.Authorization).toBeUndefined();
  });

  it("a refused call is not read as a lost connection", async () => {
    await expect(onError(Object.assign(new Error("x"), { code: calls.EXPIRED_SESSION_CODE, config: {} }))).rejects.toBeTruthy();
    expect(connectivity.report).not.toHaveBeenCalled();
  });

  it("still lets the login call through, and public pages keep working", async () => {
    at("/app/projects/p1/lines");
    expect(onRequest({ url: "/users/login", headers: {} })).toMatchObject({ url: "/users/login" });
    at("/about");
    expect(onRequest({ url: "/site-content", headers: {} })).toMatchObject({ url: "/site-content" });
  });

  it("refuses by the session alone, whatever page the call comes from (7d: not by pathname)", async () => {
    at("/about");
    await expect(onRequest({ url: "/projects/u/p/plants", headers: {} })).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
    at("/");
    await expect(onRequest({ url: "/users/profile", method: "put", headers: {} })).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
    at("/anything/at/all");
    await expect(onRequest({ url: "/news", method: "post", headers: {} })).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
  });

  it("only the plain public reads (site content, news) and the login go through, without a token", async () => {
    at("/about");
    const read = await onRequest({ url: "/site-content", method: "get", headers: {} });
    expect(read.headers.Authorization).toBeUndefined();
    expect(onRequest({ url: "/news", method: "get", headers: {} })).toMatchObject({ url: "/news" });
    await expect(onRequest({ url: "/site-content", method: "put", headers: {} })).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
    expect(onRequest({ url: "/users/signup", method: "post", headers: {} })).toMatchObject({ url: "/users/signup" });
  });

  it("an outside address (the map search) is not our server and is not touched", () => {
    at("/app/projects/p1/lines");
    const url = "https://nominatim.openstreetmap.org/search?q=x";
    expect(onRequest({ url, headers: {} })).toMatchObject({ url });
  });

  it("a normal session sends its token as before", async () => {
    at("/app/projects/p1/lines");
    setSession({ userId: USER, token: "tok" });
    const config = await onRequest({ url: "/projects/u/p/plants", headers: {} });
    expect(config.headers.Authorization).toBe("Bearer tok");
  });

  it("never sends the token to another origin", async () => {
    setSession({ userId: USER, token: "tok" });
    const config = await onRequest({ url: "https://api.open-meteo.com/x", headers: {} });
    expect(config.headers.Authorization).toBeUndefined();
  });
});

describe("who gets the token and who is an auth endpoint (7e)", () => {
  beforeEach(() => setSession({ userId: USER, token: "tok" }));
  it("a protocol-relative address is another server: no Bearer", () => {
    const out = onRequest({ url: "//evil.example/steal", headers: {} });
    expect(out.headers.Authorization).toBeUndefined();
    expect(onRequest({ url: "https://nominatim.openstreetmap.org/x", headers: {} }).headers.Authorization).toBeUndefined();
    expect(onRequest({ url: "/projects/u/p", headers: {} }).headers.Authorization).toBe("Bearer tok");
  });
  it("only the exact login and signup paths are auth endpoints (a lookalike is refused while expired)", async () => {
    setSession({ userId: USER, expired: true, signedInAt: Date.now() });
    expect(onRequest({ url: "/users/login", headers: {} })).toMatchObject({ url: "/users/login" });
    await expect(onRequest({ url: "/projects/x/users/login", headers: {} })).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
    await expect(onRequest({ url: "/x/users/signup", headers: {} })).rejects.toMatchObject({ code: calls.EXPIRED_SESSION_CODE });
  });
});
