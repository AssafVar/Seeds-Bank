const mockApi = {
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

const { connectivity } = require("../libs/connectivity");
require("./serverCalls");

const [onSuccess, onError] = mockApi.interceptors.response.use.mock.calls[0];

describe("response interceptor", () => {
  const originalLocation = window.location;
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.setItem("activeUser", JSON.stringify({ userId: "u", token: "t" }));
    delete window.location;
    window.location = { href: "/app" };
  });
  afterEach(() => {
    window.location = originalLocation;
  });

  it("a response reports the server reachable and passes through", () => {
    const response = { data: 1 };
    expect(onSuccess(response)).toBe(response);
    expect(connectivity.reportSuccess).toHaveBeenCalled();
  });

  it("an error with no response is suspicion, not a redirect", async () => {
    const err = Object.assign(new Error("Network Error"), { config: { url: "/x" } });
    await expect(onError(err)).rejects.toBe(err);
    expect(connectivity.report).toHaveBeenCalledWith("network");
    expect(window.location.href).toBe("/app");
    expect(localStorage.getItem("activeUser")).not.toBeNull();
  });

  it("a cancelled request says nothing about connectivity", async () => {
    const err = Object.assign(new Error("cancelled"), { code: "ERR_CANCELED", config: {} });
    await expect(onError(err)).rejects.toBe(err);
    expect(connectivity.report).not.toHaveBeenCalled();
    expect(connectivity.reportSuccess).not.toHaveBeenCalled();
  });

  it("a 4xx proves reachability; a 5xx is suspicion", async () => {
    await expect(onError({ response: { status: 404 }, config: {} })).rejects.toBeTruthy();
    expect(connectivity.reportSuccess).toHaveBeenCalledTimes(1);
    await expect(onError({ response: { status: 502 }, config: {} })).rejects.toBeTruthy();
    expect(connectivity.report).toHaveBeenCalledWith("network");
  });

  it("a normal 401 still clears the session and redirects", async () => {
    await expect(onError({ response: { status: 401 }, config: { url: "/projects/x" } })).rejects.toBeTruthy();
    expect(localStorage.getItem("activeUser")).toBeNull();
    expect(window.location.href).toBe("/");
  });

  it("a 401 on the login endpoint does not redirect", async () => {
    await expect(onError({ response: { status: 401 }, config: { url: "/users/login" } })).rejects.toBeTruthy();
    expect(window.location.href).toBe("/app");
  });

  it("a 401 with skipAuthRedirect leaves the session and the page alone", async () => {
    await expect(
      onError({ response: { status: 401 }, config: { url: "/sync", skipAuthRedirect: true } })
    ).rejects.toBeTruthy();
    expect(localStorage.getItem("activeUser")).not.toBeNull();
    expect(window.location.href).toBe("/app");
  });

  it("a 401 never touches IndexedDB (the unsent queue must survive)", async () => {
    require("../test-utils/idb");
    const deleteDatabase = jest.spyOn(window.indexedDB, "deleteDatabase");
    const clear = jest.spyOn(window.IDBObjectStore.prototype, "clear");
    await expect(onError({ response: { status: 401 }, config: { url: "/projects/x" } })).rejects.toBeTruthy();
    expect(localStorage.getItem("activeUser")).toBeNull();
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    deleteDatabase.mockRestore();
    clear.mockRestore();
  });
});
