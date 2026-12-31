import { useCallback, useEffect, useRef, useState } from "react";
import { getAiStatus, setAiConsent } from "../services/serverCalls";
import { AI_NOT_AVAILABLE, AI_OFF_FAILED, AI_ON_FAILED, NOTICE_UNKNOWN_MESSAGE, getConsentNotice } from "../libs/aiNotice";
import useConnectivity from "./useConnectivity";

// The account's AI state from GET /api/ai/status. Kept in memory only: nothing goes to browser storage,
// the offline store or the offline bundle, and the call is never queued for later (AI is online only).
//   phase      "loading" | "ready" | "error"
//   status     the server's status object, or null
//   enabled    true when the server has AI on (when false or failed, hide the AI controls)
//   consent    true when this account has agreed to the current notice
//   setConsent(agreed) -> { ok, versionChanged?, message? }; on 409 consent_version it reads the status again
//              so the notice shows the new wording, and never records an agreement the person did not see.
//   refetch()
export default function useAiStatus() {
  const [state, setState] = useState({ phase: "loading", status: null });
  const token = useRef(0);
  const statusRef = useRef(null);
  const { status: connection } = useConnectivity();

  const load = useCallback(async () => {
    const mine = ++token.current;
    try {
      const data = await getAiStatus();
      if (mine !== token.current) return null;
      const status = data && typeof data === "object" ? data : null;
      statusRef.current = status;
      setState(status ? { phase: "ready", status } : { phase: "error", status: null });
      return status;
    } catch (e) {
      if (mine === token.current) {
        statusRef.current = null;
        setState({ phase: "error", status: null });
      }
      return null;
    }
  }, []);

  useEffect(() => {
    load();
    return () => {
      token.current += 1;
    };
  }, [load]);

  // The signal came back after a failed read: try once more.
  const failed = state.phase === "error";
  useEffect(() => {
    if (failed && connection === "online") load();
  }, [failed, connection, load]);

  const setConsent = useCallback(
    async (agreed) => {
      const version = statusRef.current?.requiredVersion;
      if (version === undefined || version === null) return { ok: false, message: agreed ? AI_ON_FAILED : AI_OFF_FAILED };
      // Never record an agreement against wording this app cannot show.
      if (agreed && !getConsentNotice(version)) return { ok: false, message: NOTICE_UNKNOWN_MESSAGE };
      const attempt = async (v) => {
        const next = await setAiConsent(agreed, v);
        token.current += 1;
        statusRef.current = next;
        setState({ phase: "ready", status: next });
        return { ok: true };
      };
      try {
        return await attempt(version);
      } catch (err) {
        if (err?.response?.status === 409 && err.response.data?.code === "consent_version") {
          const fresh = await load();
          if (!agreed && fresh) {
            // Withdrawing needs no reading: say it again with the new version.
            try {
              return await attempt(fresh.requiredVersion);
            } catch (e2) {
              return { ok: false, message: AI_OFF_FAILED };
            }
          }
          return { ok: false, versionChanged: true };
        }
        // Fixed client copy only: the server or a proxy body is never shown.
        if (err?.response?.data?.code === "ai_unavailable") return { ok: false, message: AI_NOT_AVAILABLE };
        return { ok: false, message: agreed ? AI_ON_FAILED : AI_OFF_FAILED };
      }
    },
    [load]
  );

  const status = state.status;
  return {
    phase: state.phase,
    status,
    enabled: Boolean(status?.enabled),
    consent: Boolean(status?.enabled && status?.consent),
    setConsent,
    refetch: load,
  };
}
