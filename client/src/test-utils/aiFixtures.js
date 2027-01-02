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

// A propose run waiting for approval, as the server sends it. The extra fields (url, secret, photoUrl) are what a
// hostile or buggy proposal could carry: the client must never send or render them.
export const proposalRun = (over = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  kind: "propose",
  status: "awaiting_approval",
  populationId: 7,
  total: 8,
  done: 8,
  failed: 0,
  skipped: 0,
  waiting: 0,
  queuedAhead: 0,
  traitIds: [],
  queuedAt: "2026-12-31T08:00:00Z",
  proposal: {
    sampleSize: 8,
    secret: "server-only",
    traits: [
      {
        key: "t1",
        name: "Fruit Colour",
        type: "category",
        kind: "fruit",
        howToJudge: "Look at the fruit.",
        lessReliable: false,
        existingTraitId: null,
        secret: "do-not-send",
        url: "https://evil.example/x.png",
        options: [
          { label: "Red", note: "", examplePlantIds: ["pl-1", "pl-2"], photoUrl: "https://evil.example/red.png" },
          { label: "Yellow", note: "Pale", examplePlantIds: ["pl-3"] },
        ],
      },
      {
        key: "t2",
        name: "Fruit Shape",
        type: "category",
        kind: "fruit",
        howToJudge: "Round or oval.",
        lessReliable: false,
        existingTraitId: 55,
        options: [
          { label: "Round", note: "", examplePlantIds: [] },
          { label: "Oval", note: "", examplePlantIds: [] },
        ],
      },
      {
        key: "t3",
        name: "Leaf Damage",
        type: "scale",
        kind: "leaf",
        howToJudge: "Count spots.",
        lessReliable: true,
        existingTraitId: null,
        options: [
          { label: "1", note: "Clean", examplePlantIds: [] },
          { label: "2", note: "", examplePlantIds: [] },
          { label: "3", note: "", examplePlantIds: [] },
        ],
      },
    ],
  },
  ...over,
});

// A run as the server sends it (no proposal).
export const aiRun = (over = {}) => ({
  id: "22222222-2222-4222-8222-222222222222",
  kind: "score",
  status: "running",
  populationId: 7,
  total: 56,
  done: 0,
  failed: 0,
  skipped: 0,
  waiting: 0,
  queuedAhead: 0,
  traitIds: [1, 2],
  queuedAt: "2026-12-31T08:00:00Z",
  ...over,
});
