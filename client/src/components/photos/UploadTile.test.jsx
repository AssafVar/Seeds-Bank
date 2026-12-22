import { render, screen } from "@testing-library/react";
import ColorModeProvider from "../ColorModeProvider";
import UploadTile from "./UploadTile.jsx";

const tile = (over = {}) => ({ id: "t1", status: "queued", progress: 0, preview: "data:image/jpeg;base64,AA", short: "", retry: false, ...over });
const show = (t) => render(<ColorModeProvider><UploadTile tile={t} onRetry={() => {}} onRemove={() => {}} /></ColorModeProvider>);

describe("UploadTile wording for pictures kept on the phone", () => {
  it("queued: says Waiting to upload, with no spinner and no error", () => {
    show(tile());
    expect(screen.getByRole("group")).toHaveAccessibleName("Waiting to upload");
    expect(screen.getByText("Waiting to upload")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("phone full: says Phone is full, offers Retry and Remove, and is not called an upload failure", () => {
    show(tile({ status: "failed", key: "phone_full", short: "Phone is full", retry: true }));
    expect(screen.getByRole("group", { name: "Phone is full. Retry. Remove." })).toBeInTheDocument();
    expect(screen.getByText("Phone is full")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry upload" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove failed photo" })).toBeInTheDocument();
  });

  it("another failure keeps the upload wording", () => {
    show(tile({ status: "failed", key: "file_too_large", short: "Too big", retry: false }));
    expect(screen.getByRole("group", { name: "Upload failed: Too big. Remove." })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry upload" })).not.toBeInTheDocument();
  });

  it("a picture kept on this phone and not yet sent is marked 'On this phone' (not an error), under its own name", () => {
    show(tile({ persisted: true }));
    expect(screen.getByRole("group")).toHaveAccessibleName("Waiting to upload");
    expect(screen.getByRole("img", { name: "Photo saved on this phone, not yet sent" })).toBeInTheDocument();
    expect(screen.getByText("On this phone")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("no marker for a picture that is only in memory, uploading, or failed", () => {
    const { unmount } = show(tile({ persisted: false }));
    expect(screen.queryByTestId("on-phone-marker")).not.toBeInTheDocument();
    unmount();
    const up = show(tile({ persisted: true, status: "uploading", progress: 40 }));
    expect(screen.queryByTestId("on-phone-marker")).not.toBeInTheDocument();
    up.unmount();
    show(tile({ persisted: true, status: "failed", key: "file_too_large", short: "Too big" }));
    expect(screen.queryByTestId("on-phone-marker")).not.toBeInTheDocument();
  });
});
