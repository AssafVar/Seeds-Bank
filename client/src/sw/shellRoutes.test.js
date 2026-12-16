import { OFFLINE_URL, createNavigationHandler, isShellNavigation, isSkipWaitingMessage } from "./shellRoutes";

const ORIGIN = "https://seeds.example";
const nav = (path, { mode = "navigate", method = "GET", origin = ORIGIN } = {}) => [
  { mode, method },
  new URL(path, origin),
  ORIGIN,
];

describe("isShellNavigation", () => {
  it("serves the shell for same-origin GET page navigations", () => {
    ["/", "/app", "/app/projects/p1/score", "/welcome", "/app/projects/p1?tab=2"].forEach((p) =>
      expect(isShellNavigation(...nav(p))).toBe(true)
    );
  });

  it("never answers /api, even typed in the address bar", () => {
    ["/api", "/api/", "/api/health", "/api/projects/u/p", "/api/photos/1/file"].forEach((p) =>
      expect(isShellNavigation(...nav(p))).toBe(false)
    );
  });

  it("does not treat a lookalike as the API", () => {
    expect(isShellNavigation(...nav("/apiary"))).toBe(true);
  });

  it("never serves the shell for paths with a file extension (a missing asset is a 404)", () => {
    ["/static/js/main.abc.js", "/service-worker.js", "/manifest.json", "/x/y.png", "/robots.txt"].forEach((p) =>
      expect(isShellNavigation(...nav(p))).toBe(false)
    );
  });

  it("ignores cross-origin requests", () => {
    expect(isShellNavigation(...nav("/tiles/1/2/3", { origin: "https://tile.openstreetmap.org" }))).toBe(false);
    expect(isShellNavigation(...nav("/", { origin: "https://storage.example" }))).toBe(false);
  });

  it("ignores non-navigations and non-GET requests", () => {
    expect(isShellNavigation(...nav("/app", { mode: "cors" }))).toBe(false);
    expect(isShellNavigation(...nav("/app", { mode: "no-cors" }))).toBe(false);
    expect(isShellNavigation(...nav("/app", { method: "POST" }))).toBe(false);
  });

  it("is false for missing input", () => {
    expect(isShellNavigation(null, null, ORIGIN)).toBe(false);
  });
});

describe("isSkipWaitingMessage", () => {
  it("accepts exactly the fixed message and nothing else", () => {
    expect(isSkipWaitingMessage({ type: "SKIP_WAITING" })).toBe(true);
    expect(isSkipWaitingMessage({ type: "SKIP_WAITING", url: "https://evil.example" })).toBe(false);
    expect(isSkipWaitingMessage({ type: "CACHE_URLS", urls: ["/x"] })).toBe(false);
    expect(isSkipWaitingMessage("SKIP_WAITING")).toBe(false);
    expect(isSkipWaitingMessage(null)).toBe(false);
  });
});

describe("createNavigationHandler", () => {
  const fallbackResponse = () => "network-error";

  it("answers with the shell when it can", async () => {
    const handler = createNavigationHandler({ shell: async () => "shell", offline: async () => "offline", fallbackResponse });
    expect(await handler({})).toBe("shell");
  });

  it("falls back to the offline page when the shell cannot answer", async () => {
    const throwing = createNavigationHandler({ shell: async () => { throw new Error("no cache"); }, offline: async () => "offline", fallbackResponse });
    const empty = createNavigationHandler({ shell: async () => undefined, offline: async () => "offline", fallbackResponse });
    expect(await throwing({})).toBe("offline");
    expect(await empty({})).toBe("offline");
  });

  it("falls back to a plain network error when nothing is cached", async () => {
    const handler = createNavigationHandler({ shell: async () => undefined, offline: async () => undefined, fallbackResponse });
    expect(await handler({})).toBe("network-error");
    const broken = createNavigationHandler({ shell: async () => undefined, offline: async () => { throw new Error("x"); }, fallbackResponse });
    expect(await broken({})).toBe("network-error");
  });

  it("offline page lives at a fixed static path", () => {
    expect(OFFLINE_URL).toBe("/offline.html");
  });
});
