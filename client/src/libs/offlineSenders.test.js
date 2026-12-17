import { SenderUserMismatchError, observationSender, toSyncItem } from "./offlineSenders";

jest.mock("../services/serverCalls", () => ({ syncObservations: jest.fn() }));

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";
const item = (id, extra = {}) => ({
  id,
  userId: A,
  projectId: "p1",
  plantId: `pl-${id}`,
  kind: "observation",
  createdAt: "2026-12-17T09:00:00.000Z",
  payload: { traitId: 3, value: 4, observedOn: "2026-12-17", note: "n", source: "score" },
  plantTag: "A-014",
  traitName: "Height",
  valueText: "4",
  ...extra,
});

describe("toSyncItem", () => {
  it("sends exactly the server's fields, with the item id as clientId and the tap time", () => {
    expect(toSyncItem(item("c1"))).toEqual({
      clientId: "c1",
      plantId: "pl-c1",
      recordedAt: "2026-12-17T09:00:00.000Z",
      traitId: 3,
      value: 4,
      observedOn: "2026-12-17",
      note: "n",
      source: "score",
    });
  });

  it("drops anything else found in the payload or on the record (whitelist)", () => {
    const body = toSyncItem(item("c1", { payload: { traitId: 1, value: 2, token: "secret", email: "a@b.c", userId: A, projectName: "x" } }));
    expect(Object.keys(body).sort()).toEqual(["clientId", "plantId", "recordedAt", "traitId", "value"]);
    expect(JSON.stringify(body)).not.toMatch(/secret|@|Bearer|A-014|Height/);
  });
});

describe("observationSender", () => {
  const session = { userId: A, hasToken: true };

  it("builds the call from the item's own user and project ids", async () => {
    const send = jest.fn().mockResolvedValue({ results: [] });
    await observationSender(() => session, send)([item("c1"), item("c2")]);
    expect(send).toHaveBeenCalledTimes(1);
    const [userId, projectId, body] = send.mock.calls[0];
    expect([userId, projectId]).toEqual([A, "p1"]);
    expect(body.map((i) => i.clientId)).toEqual(["c1", "c2"]);
  });

  it("refuses items of another user and sends nothing", async () => {
    const send = jest.fn();
    await expect(observationSender(() => ({ userId: B, hasToken: true }), send)([item("c1")])).rejects.toBeInstanceOf(SenderUserMismatchError);
    await expect(observationSender(() => ({ userId: null, hasToken: true }), send)([item("c1")])).rejects.toBeInstanceOf(SenderUserMismatchError);
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses a batch that mixes projects or owners", async () => {
    const send = jest.fn();
    await expect(observationSender(() => session, send)([item("c1"), item("c2", { projectId: "p2" })])).rejects.toThrow();
    await expect(observationSender(() => session, send)([item("c1"), item("c2", { userId: B })])).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it("without a token it answers like a 401 and sends nothing", async () => {
    const send = jest.fn();
    await expect(observationSender(() => ({ userId: A, hasToken: false }), send)([item("c1")])).rejects.toMatchObject({ response: { status: 401 } });
    expect(send).not.toHaveBeenCalled();
  });
});
