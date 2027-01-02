import fs from "fs";
import { ITEM_KINDS, classifyItemRecord } from "../libs/offlineStorage";
import { observationSender } from "../libs/offlineSenders";
import path from "path";
import { getRouteMode } from "../offline/routeModes";
import { isShellNavigation } from "./shellRoutes";

// Real serverCalls, but every request is answered 401 by a stub adapter, so the real interceptors run.
jest.mock("nanoid", () => ({ nanoid: () => "id" }));
jest.mock("axios", () => {
  const actual = jest.requireActual("axios/dist/node/axios.cjs");
  const make = (cfg) =>
    actual.create({
      ...cfg,
      adapter: (config) => Promise.reject(Object.assign(new Error("401"), { config, response: { status: 401, data: {}, config } })),
    });
  return { __esModule: true, default: { ...actual, create: make } };
});

// AI help is online only (step 9, R-C1-2 and R-C1-3): its calls are never cached by the service worker, never
// queued for later, never stored on the phone, and never part of the offline bundle.
const SRC = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(SRC, rel), "utf8");
const AI_FILES = [
  "hooks/useAiStatus.js",
  "libs/aiNotice.js",
  "components/ai/AiConsentSheet.jsx",
  "components/account/AccountAi.jsx",
  "components/traits/TraitAiFields.jsx",
  "hooks/useAiRun.js",
  "libs/aiRunStore.js",
  "libs/aiPlant.js",
  "components/ai/PlantAiProvider.jsx",
  "components/ai/AiSuggestPanel.jsx",
  "components/ai/AiSuggestionRow.jsx",
  "components/ai/AiConfidence.jsx",
  "components/ai/AiPlantChip.jsx",
  "components/ai/AiTag.jsx",
  "components/photos/PinnedPhotos.jsx",
];

describe("AI calls and the offline machinery", () => {
  it("the service worker has no runtime caching and mentions no AI route", () => {
    const sw = read("service-worker.js");
    expect(sw).not.toMatch(/StaleWhileRevalidate|CacheFirst|NetworkFirst|NetworkOnly|workbox-strategies|workbox-expiration|runtimeCaching/);
    expect(sw).not.toMatch(/\/ai\/|\/groups|ai-consent|\/api\//);
  });

  it("never serves the app shell for AI API paths", () => {
    const ORIGIN = "https://seeds.example";
    ["/api/ai/status", "/api/users/ai-consent", "/api/projects/u/p/populations/1/ai/proposals", "/api/projects/u/p/populations/1/groups"].forEach((p) =>
      expect(isShellNavigation({ mode: "navigate", method: "GET" }, new URL(p, ORIGIN), ORIGIN)).toBe(false)
    );
  });

  it("the precache list holds no AI or API URL", () => {
    const list = read("sw/precacheRevisions.js");
    expect(list).not.toMatch(/\/ai\/|\/groups|\/api\//);
  });

  it("the offline queue and senders know no AI call", () => {
    ["libs/offlineSenders.js", "libs/offlineQueue.js", "libs/offlineStore.js", "libs/syncLoop.js", "libs/saveObservation.js", "libs/offlineAccountData.js"].forEach((rel) => {
      expect(read(rel)).not.toMatch(/getAiStatus|setAiConsent|ai-consent|\/ai\/|ConfirmObservation|confirmObservation|startPlantSuggestions|getLatestPlantAiRun|getAiRun|cancelAiRun|retryAiRun/);
    });
  });

  it("the AI files keep nothing on the phone and write no HTML from data", () => {
    AI_FILES.forEach((rel) => {
      const text = read(rel);
      expect(text).not.toMatch(/(local|session)Storage|indexedDB|openDB|caches\./);
      expect(text).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML|insertAdjacentHTML/);
      expect(text).not.toMatch(/\bconsole\./);
    });
  });

  it("the serverCalls AI functions go through the shared api instance and skip the offline sender", () => {
    const calls = read("services/serverCalls.js");
    expect(calls).toMatch(/export const getAiStatus = async \(\) => \{\s*const response = await api\.get\("\/ai\/status"\)/);
    expect(calls).toMatch(/export const setAiConsent = async \(agreed, version\) => \{\s*const response = await api\.put\("\/users\/ai-consent", \{ agreed, version \}\)/);
  });

  it("the plant suggestion calls use the shared api instance, never the offline sender, and keep the 401 handling", () => {
    const calls = read("services/serverCalls.js");
    const block = calls.slice(calls.indexOf("// ---- AI help: suggestions for one plant"), calls.indexOf("// ---- Breeding: selection"));
    ["startPlantSuggestions", "getLatestPlantAiRun", "getAiRun", "cancelAiRun", "retryAiRun", "confirmObservation"].forEach((name) =>
      expect(block).toMatch(new RegExp(`export const ${name} = async`))
    );
    expect(block).toMatch(/api\.post\(`\$\{plantAiPath\(userId, projectId, plantId\)\}\/suggestions`/);
    expect(block).not.toMatch(/skipAuthRedirect|enqueue|axios\./);
  });

  it("only the provider writes observations, and only with confirm and DELETE", () => {
    const text = read("components/ai/PlantAiProvider.jsx");
    expect(text).toContain('import { confirmObservation, deleteObservation, getObservations } from "../../services/serverCalls";');
    ["components/ai/AiSuggestionRow.jsx", "components/ai/AiSuggestPanel.jsx", "components/ai/AiPlantChip.jsx", "hooks/useAiRun.js", "libs/aiRunStore.js"].forEach((rel) =>
      expect(read(rel)).not.toMatch(/confirmObservation|deleteObservation|createObservations|updateObservation|syncObservations/)
    );
  });

  it("the plant sheet calls confirm and DELETE only, and never auto-accepts", () => {
    const text = read("components/ai/PlantAiProvider.jsx");
    expect(text).toMatch(/confirmObservation\(/);
    expect(text).not.toMatch(/createObservations|updateObservation|acceptAll|Accept all/i);
    expect(read("components/ai/AiSuggestionRow.jsx")).not.toMatch(/Accept all/i);
  });

  it("the offline bundle (OfflineTraitDto consumers) has no AI property on the client side", () => {
    expect(read("libs/offlineAccountData.js")).not.toMatch(/aiSuggest|aiNote|aiHowToJudge|aiLessReliable/);
  });

  it("AI routes are not offline-capable pages", () => {
    expect(getRouteMode("/app/account").mode).not.toBe("offline");
  });

  it("a 401 on an AI call still clears the session (the shared interceptor handles it)", () => {
    const calls = read("services/serverCalls.js");
    expect(calls).toMatch(/401/);
    // getAiStatus and setAiConsent use `api`, so they get that interceptor; none of them sets skipAuthRedirect.
    const block = calls.slice(calls.indexOf("// ---- AI help (step 9) ----"), calls.indexOf("// ---- Breeding: traits ----"));
    expect(block).not.toMatch(/skipAuthRedirect/);
  });

  it("behaviour: a 401 on getAiStatus clears the stored session and sends the person to the landing page", async () => {
    const { getAiStatus } = require("../services/serverCalls");
    const original = window.location;
    delete window.location;
    window.location = { href: "/app/account" };
    localStorage.setItem("activeUser", JSON.stringify({ userId: "u", token: "t" }));
    try {
      await expect(getAiStatus()).rejects.toBeTruthy();
      expect(localStorage.getItem("activeUser")).toBeNull();
      expect(window.location.href).toBe("/");
    } finally {
      window.location = original;
    }
  });

  it("behaviour: the offline store has no kind for an AI call, so such a record is corrupt and never sent", () => {
    expect(ITEM_KINDS).toEqual(["observation", "photo"]);
    const record = { id: "x", userId: "u", v: 1, kind: "ai-status", status: "pending", seq: 1, url: "/api/ai/status" };
    expect(classifyItemRecord(record, "u")).toBe("corrupt");
  });

  it("behaviour: the offline sender only ever calls syncObservations, whatever a record carries", async () => {
    const sync = jest.fn().mockResolvedValue({ results: [] });
    const send = observationSender(() => ({ userId: "u", hasToken: true }), sync);
    const item = { id: "c1", userId: "u", projectId: "p1", plantId: "pl", kind: "observation", createdAt: "2026-12-30T00:00:00Z", payload: { traitId: 1, value: 2, url: "/api/ai/status", path: "/ai/proposals" } };
    await send([item]);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sync.mock.calls[0][2])).not.toMatch(/\/ai\//);
  });
});
