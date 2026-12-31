import { act, renderHook, waitFor } from "@testing-library/react";
import { aiStatus, httpError } from "../test-utils/aiFixtures";
import * as api from "../services/serverCalls";
import useAiStatus from "./useAiStatus";

jest.mock("../services/serverCalls", () => require("../test-utils/serverCallsMock").mockServerCalls(["getAiStatus", "setAiConsent"]));

afterEach(() => jest.resetAllMocks());

describe("useAiStatus", () => {
  it("refuses to agree when the app has no wording for the required version, and sends nothing", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ requiredVersion: 2 }));
    const { result } = renderHook(() => useAiStatus());
    await waitFor(() => expect(result.current.phase).toBe("ready"));
    let out;
    await act(async () => {
      out = await result.current.setConsent(true);
    });
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/This app cannot show the current privacy notice/);
    expect(api.setAiConsent).not.toHaveBeenCalled();
  });

  it("can still withdraw under a version it has no wording for", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ requiredVersion: 2, consent: true, consentVersion: 2 }));
    api.setAiConsent.mockResolvedValue(aiStatus({ requiredVersion: 2 }));
    const { result } = renderHook(() => useAiStatus());
    await waitFor(() => expect(result.current.phase).toBe("ready"));
    await act(async () => {
      await result.current.setConsent(false);
    });
    expect(api.setAiConsent).toHaveBeenCalledWith(false, 2);
  });

  it("answers failures with fixed copy, never the server body", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    api.setAiConsent.mockRejectedValue(httpError(502, { message: "upstream host db-3 refused" }));
    const { result } = renderHook(() => useAiStatus());
    await waitFor(() => expect(result.current.phase).toBe("ready"));
    let out;
    await act(async () => {
      out = await result.current.setConsent(true);
    });
    expect(out).toEqual({ ok: false, message: "Could not switch AI help on. Try again." });
    api.setAiConsent.mockRejectedValue(httpError(503, { code: "ai_unavailable", message: "Ollama at 10.0.0.5 down" }));
    await act(async () => {
      out = await result.current.setConsent(true);
    });
    expect(out).toEqual({ ok: false, message: "AI help is not available on this server." });
  });
});
