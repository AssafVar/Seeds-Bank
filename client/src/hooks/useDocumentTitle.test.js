import { renderHook } from "@testing-library/react";
import useDocumentTitle from "./useDocumentTitle";

describe("useDocumentTitle", () => {
  it("sets the title and restores the previous one on unmount", () => {
    document.title = "Before";
    const { unmount } = renderHook(() => useDocumentTitle("About · Seeds Bank"));
    expect(document.title).toBe("About · Seeds Bank");
    unmount();
    expect(document.title).toBe("Before");
  });
});
