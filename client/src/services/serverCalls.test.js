const mockApi = {
  get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(),
  interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
};
const mockCreateConfigs = [];
jest.mock("axios", () => ({
  __esModule: true,
  default: { create: (config) => { mockCreateConfigs.push(config); return mockApi; }, get: jest.fn() },
}));
jest.mock("nanoid", () => ({ nanoid: () => "id" }));

const calls = require("./serverCalls");

const base = "/projects/u%2F1/p%201";
beforeEach(() => {
  Object.values(mockApi).forEach((f) => typeof f?.mockReset === "function" && f.mockReset());
  mockApi.get.mockResolvedValue({ data: { ok: true } });
  mockApi.post.mockResolvedValue({ data: { ok: true } });
  mockApi.put.mockResolvedValue({ data: { ok: true } });
  mockApi.delete.mockResolvedValue({ data: { ok: true } });
});

describe("breeding serverCalls", () => {
  it("getProjectOverview encodes the path ids and returns data", async () => {
    await expect(calls.getProjectOverview("u/1", "p 1")).resolves.toEqual({ ok: true });
    expect(mockApi.get).toHaveBeenCalledWith(base);
  });

  it("getHomeSummary encodes the user id and returns data", async () => {
    await expect(calls.getHomeSummary("u/1")).resolves.toEqual({ ok: true });
    expect(mockApi.get).toHaveBeenCalledWith("/home/u%2F1");
  });

  it("getHomeSummary rethrows a failure", async () => {
    const err = new Error("down");
    mockApi.get.mockRejectedValue(err);
    await expect(calls.getHomeSummary("u")).rejects.toBe(err);
  });

  it("getFieldBoard encodes the user id and sends the project, page and size as params", async () => {
    await expect(calls.getFieldBoard("u/1", { projectId: "p 1", page: 2, pageSize: 20 })).resolves.toEqual({ ok: true });
    expect(mockApi.get).toHaveBeenCalledWith("/users/u%2F1/fields", { params: { projectId: "p 1", page: 2, pageSize: 20 } });
    await calls.getFieldBoard("u");
    expect(mockApi.get).toHaveBeenLastCalledWith("/users/u/fields", { params: { projectId: undefined, page: 1, pageSize: 20 } });
  });

  it("getRecentWorkLogs sends the limit and rethrows a failure", async () => {
    await calls.getRecentWorkLogs("u/1", { projectId: "p", limit: 5 });
    expect(mockApi.get).toHaveBeenCalledWith("/users/u%2F1/work-logs", { params: { projectId: "p", limit: 5 } });
    const err = new Error("down");
    mockApi.get.mockRejectedValue(err);
    await expect(calls.getRecentWorkLogs("u")).rejects.toBe(err);
  });

  it("getPlants sends filters as params and drops empty values", async () => {
    await calls.getPlants("u/1", "p 1", { lineId: 3, q: "", parentId: undefined, populationId: 4, page: 2, pageSize: 25 });
    expect(mockApi.get).toHaveBeenCalledWith(`${base}/plants`, { params: { lineId: 3, populationId: 4, page: 2, pageSize: 25 } });
  });

  it("keeps hostile q out of the URL", async () => {
    await calls.getPlants("u", "p", { q: "a&lineId=9#x" });
    expect(mockApi.get.mock.calls[0][0]).toBe("/projects/u/p/plants");
    expect(mockApi.get.mock.calls[0][1].params.q).toBe("a&lineId=9#x");
  });

  it("counts, get, preview use the right routes", async () => {
    await calls.getPlantCounts("u", "p", { q: "x", latestOnly: true });
    expect(mockApi.get).toHaveBeenLastCalledWith("/projects/u/p/plants/counts", { params: { q: "x", latestOnly: true } });
    await calls.getPlant("u", "p", "a/b");
    expect(mockApi.get).toHaveBeenLastCalledWith("/projects/u/p/plants/a%2Fb");
    await calls.previewPlacement("u", "p", { motherPlantId: "m", year: 2026 });
    expect(mockApi.get).toHaveBeenLastCalledWith("/projects/u/p/plants/preview", { params: { motherPlantId: "m", year: 2026 } });
  });

  it("writes use the right verb, route and body", async () => {
    await calls.createPlants("u", "p", { count: 1 });
    expect(mockApi.post).toHaveBeenLastCalledWith("/projects/u/p/plants", { count: 1 });
    await calls.updatePlantParents("u", "p", "x", { version: 1 });
    expect(mockApi.put).toHaveBeenLastCalledWith("/projects/u/p/plants/x/parents", { version: 1 });
    await calls.createLine("u", "p", { name: "A" });
    expect(mockApi.post).toHaveBeenLastCalledWith("/projects/u/p/lines", { name: "A" });
    await calls.renameLine("u", "p", 3, { newName: "B" });
    expect(mockApi.post).toHaveBeenLastCalledWith("/projects/u/p/lines/3/rename", { newName: "B" });
    await calls.setLineStable("u", "p", 3, true);
    expect(mockApi.put).toHaveBeenLastCalledWith("/projects/u/p/lines/3/stable", { isStable: true });
    await calls.createPopulation("u", "p", { lineId: 1 });
    expect(mockApi.post).toHaveBeenLastCalledWith("/projects/u/p/populations", { lineId: 1 });
  });

  it("deletes pass confirm only when asked", async () => {
    await calls.deleteProjectPlant("u", "p", "x");
    expect(mockApi.delete).toHaveBeenLastCalledWith("/projects/u/p/plants/x", { params: undefined });
    await calls.deleteProjectPlant("u", "p", "x", true);
    expect(mockApi.delete).toHaveBeenLastCalledWith("/projects/u/p/plants/x", { params: { confirm: true } });
    await calls.deleteLine("u", "p", 3);
    expect(mockApi.delete).toHaveBeenLastCalledWith("/projects/u/p/lines/3");
    await calls.deletePopulation("u", "p", 4);
    expect(mockApi.delete).toHaveBeenLastCalledWith("/projects/u/p/populations/4");
  });

  it.each([
    ["getProjectOverview", ["u", "p"], "get"],
    ["getPlants", ["u", "p"], "get"],
    ["createPlants", ["u", "p", {}], "post"],
    ["updatePlantParents", ["u", "p", "x", {}], "put"],
    ["deleteProjectPlant", ["u", "p", "x"], "delete"],
    ["createLine", ["u", "p", {}], "post"],
    ["renameLine", ["u", "p", 1, {}], "post"],
    ["deleteLine", ["u", "p", 1], "delete"],
    ["createPopulation", ["u", "p", {}], "post"],
    ["deletePopulation", ["u", "p", 1], "delete"],
  ])("%s rethrows errors and does not log", async (name, args, verb) => {
    const err = { response: { status: 409, data: { message: "m", code: "has_children" } } };
    mockApi[verb].mockRejectedValue(err);
    const spy = jest.spyOn(console, "log").mockImplementation(() => {});
    await expect(calls[name](...args)).rejects.toBe(err);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("account serverCalls", () => {
  it("confirmUser sends only email and password: the server makes the user id", async () => {
    await calls.confirmUser("a@b.com", "password1", "signup");
    expect(mockApi.post).toHaveBeenLastCalledWith("/users/signup", { email: "a@b.com", password: "password1" });
  });

  it("changePassword posts both passwords and returns the fresh session", async () => {
    mockApi.post.mockResolvedValue({ data: { token: "new" } });
    await expect(calls.changePassword("old-pass", "new-pass-1")).resolves.toEqual({ token: "new" });
    expect(mockApi.post).toHaveBeenLastCalledWith("/users/password", { currentPassword: "old-pass", newPassword: "new-pass-1" });
  });

  it("changePassword rethrows a failure", async () => {
    const err = new Error("bad");
    mockApi.post.mockRejectedValue(err);
    await expect(calls.changePassword("a", "b")).rejects.toBe(err);
  });

  it("deleteAccount sends the password as the DELETE body and rethrows a failure", async () => {
    await calls.deleteAccount("pw");
    expect(mockApi.delete).toHaveBeenLastCalledWith("/users/me", { data: { password: "pw" } });
    const err = new Error("conflict");
    mockApi.delete.mockRejectedValue(err);
    await expect(calls.deleteAccount("pw")).rejects.toBe(err);
  });
});

describe("seeds serverCalls", () => {
  it("selfBatch posts the body and returns data (201 and replayed 200 alike)", async () => {
    mockApi.post.mockResolvedValue({ status: 200, data: { batchId: "b1", replayed: true, pollinations: [] } });
    const body = { plantIds: ["a"], pollinatedOn: "2026-12-03", clientBatchId: "g", allowRepeat: false, expectKeepInPopulationId: 10 };
    await expect(calls.selfBatch("u/1", "p 1", body)).resolves.toEqual({ batchId: "b1", replayed: true, pollinations: [] });
    expect(mockApi.post).toHaveBeenCalledWith(`${base}/pollinations/self-batch`, body);
  });

  it("crossBatch and crossPreview post the body and father candidates send cleaned params", async () => {
    mockApi.post.mockResolvedValue({ status: 201, data: { batchId: "b1", replayed: false, pollinations: [] } });
    const body = { fatherPlantId: "f", motherPlantIds: ["m"], alsoReverse: true, clientBatchId: "g", expectKeepInPopulationId: 10 };
    await expect(calls.crossBatch("u/1", "p 1", body)).resolves.toEqual({ batchId: "b1", replayed: false, pollinations: [] });
    expect(mockApi.post).toHaveBeenCalledWith(`${base}/pollinations/cross-batch`, body);

    mockApi.post.mockResolvedValue({ data: { items: [] } });
    await expect(calls.crossPreview("u/1", "p 1", { fatherPlantId: "f", motherPlantIds: ["m"] })).resolves.toEqual({ items: [] });
    expect(mockApi.post).toHaveBeenLastCalledWith(`${base}/pollinations/cross-preview`, { fatherPlantId: "f", motherPlantIds: ["m"] });

    mockApi.get.mockResolvedValue({ data: { items: [], totalCount: 0 } });
    await calls.getFatherCandidates("u/1", "p 1", { q: "roma", populationId: 4 });
    expect(mockApi.get).toHaveBeenLastCalledWith(`${base}/pollinations/father-candidates`, {
      params: { q: "roma", populationId: 4, page: 1, pageSize: 25 },
    });
  });

  it("undoSelfBatch deletes the batch and rethrows a 409", async () => {
    await calls.undoSelfBatch("u/1", "p 1", "b/1");
    expect(mockApi.delete).toHaveBeenCalledWith(`${base}/pollinations/batches/b%2F1`);
    const err = { response: { status: 409 } };
    mockApi.delete.mockRejectedValue(err);
    await expect(calls.undoSelfBatch("u", "p", "b")).rejects.toBe(err);
  });

  it("getSeedLots sends only the filled params", async () => {
    await calls.getSeedLots("u/1", "p 1", { page: 2, pageSize: 25, q: "", status: "hasSeed", sort: "remaining", plantId: undefined });
    expect(mockApi.get).toHaveBeenCalledWith(`${base}/seed-lots`, { params: { page: 2, pageSize: 25, status: "hasSeed", sort: "remaining" } });
  });

  it("getSeedLot, addSeedLot, updateSeedLot and deleteSeedLot hit the lot paths", async () => {
    await calls.getSeedLot("u/1", "p 1", 5);
    expect(mockApi.get).toHaveBeenLastCalledWith(`${base}/seed-lots/5`);
    await expect(calls.addSeedLot("u/1", "p 1", 7, { seedCount: 3 })).resolves.toEqual({ ok: true });
    expect(mockApi.post).toHaveBeenLastCalledWith(`${base}/pollinations/7/lots`, { seedCount: 3 });
    await calls.updateSeedLot("u/1", "p 1", 5, { seedCount: 4, version: 2 });
    expect(mockApi.put).toHaveBeenLastCalledWith(`${base}/seed-lots/5`, { seedCount: 4, version: 2 });
    await calls.deleteSeedLot("u/1", "p 1", 5);
    expect(mockApi.delete).toHaveBeenLastCalledWith(`${base}/seed-lots/5`);
  });

  it("updatePollination and deletePollination hit the pollination path with no query string", async () => {
    await calls.updatePollination("u/1", "p 1", 7, { pollinatedOn: "2026-05-12", note: null, version: 1 });
    expect(mockApi.put).toHaveBeenLastCalledWith(`${base}/pollinations/7`, { pollinatedOn: "2026-05-12", note: null, version: 1 });
    await calls.deletePollination("u/1", "p 1", 7);
    expect(mockApi.delete).toHaveBeenLastCalledWith(`${base}/pollinations/7`);
  });

  it("rethrows a failure from addSeedLot", async () => {
    const err = new Error("down");
    mockApi.post.mockRejectedValue(err);
    await expect(calls.addSeedLot("u", "p", 1, {})).rejects.toBe(err);
  });
});

describe("api instance", () => {
  it("is created same-origin under /api/", () => {
    expect(mockCreateConfigs).toHaveLength(1);
    expect(mockCreateConfigs[0].baseURL).toBe("/api/");
  });
});

describe("extractErrorMessage", () => {
  it("shows the too-many-attempts message on a 429, whatever the body", () => {
    const message = "Too many attempts, try again in a minute.";
    expect(calls.extractErrorMessage({ response: { status: 429, data: { message } } })).toBe(message);
    expect(calls.extractErrorMessage({ response: { status: 429, data: "<html>Too Many Requests</html>" } })).toBe(message);
  });

  it("still reads the usual error shapes", () => {
    expect(calls.extractErrorMessage({ response: { status: 409, data: { message: "taken" } } })).toBe("taken");
  });

  it("uploadPlantPhoto sends photoId, takenOn and traitId in the multipart form, and no caption when none is given", async () => {
    const file = new Blob(["x"], { type: "image/jpeg" });
    await calls.uploadPlantPhoto("u1", "p1", "pl-1", { photoId: "ph-1", file, takenOn: "2026-09-12", traitId: 7 });
    const form = mockApi.post.mock.calls[0][1];
    expect(form.get("photoId")).toBe("ph-1");
    expect(form.get("takenOn")).toBe("2026-09-12");
    expect(form.get("traitId")).toBe("7");
    expect(form.has("caption")).toBe(false);
    expect(form.get("file").name).toBe("photo.jpg");
  });

  it("uploadPlantPhoto leaves traitId out when the photo is not linked", async () => {
    await calls.uploadPlantPhoto("u1", "p1", "pl-1", { photoId: "ph-1", file: new Blob(["x"]), takenOn: "2026-09-12", traitId: null });
    expect(mockApi.post.mock.calls[0][1].has("traitId")).toBe(false);
  });
});
