import { planConfirmText, planSummary, scorePlan, buildApprovePayload, estimateLabel, draftFromProposal, durationLabel, parseApproveError, pollDelay, startErrorCopy, validateDraft, whenLabel } from "./aiPopulation";
import { proposalRun } from "../test-utils/aiFixtures";

const err = (status, data, headers = {}) => ({ response: { status, data, headers } });

describe("polling delay", () => {
  it("5 s while active, 30 s when waiting for the AI or paused, none on a terminal status", () => {
    expect(pollDelay("queued")).toBe(5000);
    expect(pollDelay("running")).toBe(5000);
    expect(pollDelay("waiting_for_ai")).toBe(30000);
    expect(pollDelay("paused_cap")).toBe(30000);
    ["awaiting_approval", "approved", "done", "done_with_errors", "cancelled", "failed"].forEach((s) => expect(pollDelay(s)).toBeNull());
  });
});

describe("labels", () => {
  it("durations", () => {
    expect(durationLabel(25)).toBe("about 25 minutes");
    expect(durationLabel(420)).toBe("about 7 hours");
    expect(durationLabel(390)).toBe("about 6½ hours");
    expect(durationLabel(null)).toBeNull();
  });
  it("reset time in local words", () => {
    const now = new Date(2026, 11, 31, 20, 0);
    expect(whenLabel(new Date(2026, 11, 31, 22, 0), now)).toMatch(/^today at/);
    expect(whenLabel(new Date(2027, 0, 1, 8, 0), now)).toMatch(/^tomorrow at/);
    expect(whenLabel(new Date(2027, 0, 5, 8, 0), now)).toMatch(/ at /);
    expect(whenLabel("not a date", now)).toBeNull();
    expect(whenLabel(null, now)).toBeNull();
  });
  it("start errors are fixed copy chosen by code; the server text never shows", () => {
    expect(startErrorCopy(err(409, { code: "no_photos", message: "raw" }))).toMatch(/None of these plants has a photo/);
    expect(startErrorCopy(err(429, { code: "queue_full", message: "raw" }))).toMatch(/queue is full/);
    expect(startErrorCopy(err(429, {}))).toMatch(/Too many tries in a short time/);
    expect(startErrorCopy(err(503, { code: "ai_unavailable", message: "raw" }))).toBe("AI help is not available on this server.");
    expect(startErrorCopy(err(500, { message: "raw db error" }))).toBe("Could not start the AI. Try again.");
    expect(startErrorCopy({})).toMatch(/No signal/);
    const now = new Date(2026, 11, 31, 20, 0);
    expect(startErrorCopy(err(429, { code: "daily_propose_limit" }, { "retry-after": "43200" }), now)).toMatch(/You can start again tomorrow at/);
    expect(startErrorCopy(err(429, { code: "daily_propose_limit" }), now)).toMatch(/Try again tomorrow/);
  });
});

describe("draft and payload", () => {
  it("copies field by field and drops everything else", () => {
    const draft = draftFromProposal(proposalRun().proposal);
    expect(Object.keys(draft[0]).sort()).toEqual(["existingTraitId", "howToJudge", "key", "kind", "lessReliable", "name", "on", "options", "reuse", "type"]);
    expect(Object.keys(draft[0].options[0]).sort()).toEqual(["examplePlantIds", "label", "note"]);
    expect(draft[1]).toMatchObject({ existingTraitId: 55, reuse: true });
    expect(draft[0]).toMatchObject({ existingTraitId: null, reuse: false });
  });
  it("survives a malformed proposal", () => {
    expect(draftFromProposal(null)).toEqual([]);
    const bad = draftFromProposal({ traits: [null, { options: "x", existingTraitId: "5", examplePlantIds: 3 }] });
    expect(bad).toHaveLength(2);
    expect(bad[1].existingTraitId).toBeNull();
    expect(bad[1].reuse).toBe(false);
  });
  it("payload: only switched-on traits, trimmed, empty note null, existingTraitId only on reuse, flag strictly boolean", () => {
    const draft = draftFromProposal(proposalRun().proposal);
    draft[0].name = "  Hue  ";
    draft[2].on = false;
    draft[1].reuse = false;
    const payload = buildApprovePayload(draft, "yes");
    expect(payload.notifyByEmail).toBe(false);
    expect(payload.traits.map((t) => t.key)).toEqual(["t1", "t2"]);
    expect(payload.traits[0].name).toBe("Hue");
    expect(payload.traits[1]).not.toHaveProperty("existingTraitId");
    expect(buildApprovePayload(draftFromProposal(proposalRun().proposal), true).traits[1].existingTraitId).toBe(55);
  });
  it("validation only looks at switched-on traits that are not reused", () => {
    const draft = draftFromProposal(proposalRun().proposal);
    draft[0].name = "";
    draft[1].name = "";
    draft[2].on = false;
    const errors = validateDraft(draft, []);
    expect(Object.keys(errors)).toEqual(["0"]);
  });
});

describe("example plant ids", () => {
  it("keeps only ids that look like plant ids", () => {
    const draft = draftFromProposal({ traits: [{ options: [{ label: "A", examplePlantIds: ["pl-1", "..", "a/b", "x?y", "ok_2", 7, "a".repeat(65)] }] }] });
    expect(draft[0].options[0].examplePlantIds).toEqual(["pl-1", "ok_2"]);
  });
});

describe("score plan", () => {
  it("fits today: hours; over: days from what is left today", () => {
    expect(scorePlan({ withPhotos: 48, dailyLimit: 50, usedToday: 0 })).toMatchObject({ over: false, days: 1, hours: "about 7 hours" });
    expect(scorePlan({ withPhotos: 120, dailyLimit: 50, usedToday: 0 })).toMatchObject({ over: true, days: 3 });
    expect(scorePlan({ withPhotos: 56, dailyLimit: 50, usedToday: 0 })).toMatchObject({ over: true, days: 2 });
    expect(scorePlan({ withPhotos: 40, dailyLimit: 50, usedToday: 20 })).toMatchObject({ over: true, days: 2 });
    expect(scorePlan({ withPhotos: null, dailyLimit: 50, usedToday: 0 })).toBeNull();
  });
  it("wording", () => {
    expect(planSummary(scorePlan({ withPhotos: 56, dailyLimit: 100, usedToday: 0 }))).toBe("56 plants with photos, about 8 hours.");
    expect(planSummary(scorePlan({ withPhotos: 120, dailyLimit: 50, usedToday: 0 }))).toBe("120 plants with photos, ready in about 3 days.");
    expect(planConfirmText(null)).toMatch(/several hours/);
  });
  it("singular minute", () => {
    expect(durationLabel(1)).toBe("about 1 minute");
  });
});

describe("scale labels", () => {
  it("are checked like category options", () => {
    const d = draftFromProposal(proposalRun().proposal);
    d[2].options[0].label = "2";
    expect(validateDraft(d, [])[2].options[1]).toBe("Two options have the same name.");
    d[2].options[0].label = "";
    expect(validateDraft(d, [])[2].options[0]).toBe("Give this option a name.");
    d[2].options[0].label = "a\u0000b";
    expect(validateDraft(d, [])[2].options[0]).toBe("Use plain text only.");
    d[2].options[0].label = "Clean";
    expect(validateDraft(d, [])[2]).toBeUndefined();
  });
});

describe("approve errors", () => {
  const draft = () => draftFromProposal(proposalRun().proposal);
  it("name_taken maps the server index to the draft (skipped traits do not count)", () => {
    const d = draft();
    d[0].on = false;
    const out = parseApproveError(err(409, { code: "name_taken", field: "traits[1].name" }), d);
    expect(out.clash).toEqual({ index: 2, name: "Leaf Damage" });
    expect(out.perTrait[2].name).toMatch(/You already have a trait called “Leaf Damage”/);
  });
  it("consent codes", () => {
    expect(parseApproveError(err(403, { code: "ai_consent_required" }), draft()).consent).toBe("required");
    expect(parseApproveError(err(409, { code: "consent_version" }), draft()).consent).toBe("version");
  });
  it("not_awaiting_approval asks for a refresh", () => {
    expect(parseApproveError(err(409, { code: "not_awaiting_approval" }), draft()).refresh).toBe(true);
  });
  it("ai_trait_type / invalid_input with a field marks that trait", () => {
    const out = parseApproveError(err(400, { code: "ai_trait_type", field: "traits[0].type" }), draft());
    expect(out.perTrait[0].general).toBeTruthy();
  });
  it("anything else is fixed copy", () => {
    expect(parseApproveError(err(500, { message: "boom" }), draft()).banner).toBe("Could not start the AI. Try again.");
  });
});

describe("estimate", () => {
  it("1 hour plus 7 minutes a plant, in whole hours", () => {
    expect(estimateLabel(48)).toBe("about 7 hours");
    expect(estimateLabel(0)).toBe("about 1 hour");
    expect(estimateLabel(null)).toBeNull();
  });
});
