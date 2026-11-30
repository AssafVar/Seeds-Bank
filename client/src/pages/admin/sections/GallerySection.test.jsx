import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../../test-utils/renderWithProviders.jsx";
import { getSiteContent, uploadGalleryImage, deleteGalleryImage } from "../../../services/serverCalls";
import GallerySection from "./GallerySection.jsx";

jest.mock("../../../services/serverCalls", () => ({
  getSiteContent: jest.fn(),
  uploadGalleryImage: jest.fn(),
  deleteGalleryImage: jest.fn(),
}));

describe("GallerySection", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("shows empty-state copy when there are no photos", async () => {
    getSiteContent.mockResolvedValue({ images: [] });

    renderWithProviders(<GallerySection />);

    expect(await screen.findByText("No photos uploaded yet.")).toBeInTheDocument();
  });

  it("renders existing gallery images", async () => {
    getSiteContent.mockResolvedValue({ images: [{ id: 1, url: "/uploads/a.jpg", caption: "Garden" }] });

    renderWithProviders(<GallerySection />);

    expect(await screen.findByAltText("Garden")).toBeInTheDocument();
  });

  it("keeps Upload disabled until a file is selected", async () => {
    getSiteContent.mockResolvedValue({ images: [] });

    renderWithProviders(<GallerySection />);
    await screen.findByText("No photos uploaded yet.");

    userEvent.click(screen.getByRole("button", { name: "Upload photo" }));

    expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
  });

  it("uploads a selected file and prepends it to the gallery", async () => {
    getSiteContent.mockResolvedValue({ images: [] });
    uploadGalleryImage.mockResolvedValue({ id: 2, url: "/uploads/b.jpg", caption: "New photo" });

    renderWithProviders(<GallerySection />);
    await screen.findByText("No photos uploaded yet.");

    userEvent.click(screen.getByRole("button", { name: "Upload photo" }));
    const file = new File(["fake-bytes"], "photo.jpg", { type: "image/jpeg" });
    const fileInput = document.querySelector('input[type="file"]');
    userEvent.upload(fileInput, file);
    userEvent.type(screen.getByLabelText("Caption (optional)"), "New photo");
    userEvent.click(screen.getByRole("button", { name: "Upload" }));

    expect(await screen.findByText("Photo uploaded")).toBeInTheDocument();
    expect(uploadGalleryImage).toHaveBeenCalledWith(file, "New photo");
    expect(await screen.findByAltText("New photo")).toBeInTheDocument();
  });

  it("removes a photo after confirming its deletion", async () => {
    getSiteContent.mockResolvedValue({ images: [{ id: 1, url: "/uploads/a.jpg", caption: "Garden" }] });
    deleteGalleryImage.mockResolvedValue(true);

    renderWithProviders(<GallerySection />);
    await screen.findByAltText("Garden");

    userEvent.click(document.querySelector('[data-testid="DeleteIcon"]').closest("button"));
    userEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteGalleryImage).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByAltText("Garden")).not.toBeInTheDocument());
  });

  it("opens the upload panel from ?edit=new and ignores any other edit value", async () => {
    getSiteContent.mockResolvedValue({ images: [] });

    renderWithProviders(<GallerySection />, { route: "/app/admin/gallery?edit=new" });

    expect(await screen.findByRole("dialog", { name: "Upload photo" })).toBeInTheDocument();
  });

  it("drops an unknown ?edit value instead of opening a panel", async () => {
    getSiteContent.mockResolvedValue({ images: [] });

    renderWithProviders(<GallerySection />, { route: "/app/admin/gallery?edit=7" });
    await screen.findByText("No photos uploaded yet.");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes the panel without uploading when Cancel is clicked", async () => {
    getSiteContent.mockResolvedValue({ images: [] });

    renderWithProviders(<GallerySection />, { route: "/app/admin/gallery?edit=new" });
    await screen.findByRole("dialog", { name: "Upload photo" });

    userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(uploadGalleryImage).not.toHaveBeenCalled();
  });

  it("shows a failed upload and keeps the panel open", async () => {
    getSiteContent.mockResolvedValue({ images: [] });
    uploadGalleryImage.mockResolvedValue(undefined);

    renderWithProviders(<GallerySection />, { route: "/app/admin/gallery?edit=new" });
    await screen.findByRole("dialog", { name: "Upload photo" });
    userEvent.upload(document.querySelector('input[type="file"]'), new File(["x"], "p.jpg", { type: "image/jpeg" }));
    userEvent.click(screen.getByRole("button", { name: "Upload" }));

    expect(await screen.findByText("Couldn't upload. Check the file type and try again.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Upload photo" })).toBeInTheDocument();
  });
});
