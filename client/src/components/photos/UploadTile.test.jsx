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
});
