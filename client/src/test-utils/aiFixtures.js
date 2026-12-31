// A status the way GET /api/ai/status answers it.
export const aiStatus = (over = {}) => ({
  enabled: true,
  reachable: true,
  consent: false,
  consentVersion: null,
  requiredVersion: 1,
  dailyLimit: 50,
  usedToday: 0,
  resetsAt: "2026-12-31T00:00:00Z",
  ...over,
});

export const httpError = (status, data) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } });
