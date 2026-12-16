import { act, renderHook } from "@testing-library/react";
import useConnectivity from "./useConnectivity";
import { connectivity } from "../libs/connectivity";

describe("useConnectivity", () => {
  afterEach(() => connectivity.stop());

  it("follows the connectivity store", () => {
    const { result } = renderHook(() => useConnectivity());
    expect(result.current.status).toBe("online");
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(result.current.status).toBe("offline");
    act(() => connectivity.reportSuccess());
    expect(result.current.status).toBe("online");
    expect(typeof result.current.recheck).toBe("function");
  });
});
