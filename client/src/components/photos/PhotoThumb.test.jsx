import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { apiError, photo, photos, urlsAnswer } from "../../test-utils/photoFixtures.js";
import { rankedItem } from "../../test-utils/selectionFixtures.js";
import * as api from "../../services/serverCalls.js";
import PhotosProvider from "./PhotosProvider.jsx";
import PhotoThumb, { CoverThumb } from "./PhotoThumb.jsx";
import PlantCard from "../selection/PlantCard.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits"]);
});

// A stand-in for IntersectionObserver that lets a test decide what is on screen.
const observed = new Set();
let report = null;
class FakeObserver {
  constructor(callback) {
    report = callback;
  }
  observe(el) { observed.add(el); }
  unobserve(el) { observed.delete(el); }
  disconnect() {}
}
const show = (els, isIntersecting = true) => act(() => { report([...els].map((target) => ({ target, isIntersecting }))); });

beforeAll(() => { window.IntersectionObserver = FakeObserver; });
afterAll(() => { delete window.IntersectionObserver; });
beforeEach(() => {
  api.getPhotoUrls.mockImplementation(async (u, p, { photoIds }) => urlsAnswer(photoIds));
  api.getPlantPhotos.mockResolvedValue([]);
  api.getProjectTraits.mockResolvedValue([]);
});

const ids = photos(30).map((p) => p.photoId);
const withProvider = (ui, opts) =>
  renderWithProviders(<PhotosProvider>{ui}</PhotosProvider>, { authValue: buildAuthValue({ activeUser: { userId: "u1" } }), routePath: "/app/projects/:projectId/*", route: "/app/projects/p1/lines", ...opts });

describe("PhotoThumb", () => {
  it("asks for no link until it is near the screen, then one batched call for all that are", async () => {
    withProvider(
      <>
        {ids.map((id) => <PhotoThumb key={id} userId="u1" projectId="p1" photoId={id} size={40} />)}
      </>
    );
    await new Promise((r) => setTimeout(r, 250));
    expect(api.getPhotoUrls).not.toHaveBeenCalled();

    show([...observed].slice(0, 20));
    await waitFor(() => expect(api.getPhotoUrls).toHaveBeenCalledTimes(1));
    expect(api.getPhotoUrls).toHaveBeenCalledWith("u1", "p1", { photoIds: ids.slice(0, 20), size: "thumb" });
  });

  it("drops an id that scrolled away before the batch was sent", async () => {
    withProvider(ids.slice(0, 3).map((id) => <PhotoThumb key={id} userId="u1" projectId="p1" photoId={id} size={40} />));
    const els = [...observed];
    show(els);
    show([els[1]], false);
    await waitFor(() => expect(api.getPhotoUrls).toHaveBeenCalledTimes(1));
    expect(api.getPhotoUrls.mock.calls[0][2].photoIds).toEqual([ids[0], ids[2]]);
  });

  it("shows the picture once its link has come, and a broken tile when the server does not know it", async () => {
    api.getPhotoUrls.mockResolvedValue({ items: [{ photoId: ids[0], url: "https://store/a", expiresAt: new Date(Date.now() + 60000).toISOString() }] });
    const { container } = withProvider(
      <>
        <PhotoThumb userId="u1" projectId="p1" photoId={ids[0]} size={40} alt="first" />
        <PhotoThumb userId="u1" projectId="p1" photoId={ids[1]} size={40} alt="second" />
      </>
    );
    show([...observed]);
    expect(await screen.findByAltText("first")).toHaveAttribute("src", "https://store/a");
    await waitFor(() => expect(container.querySelector('[data-testid="BrokenImageOutlinedIcon"]')).toBeInTheDocument());
    expect(screen.queryByAltText("second")).not.toBeInTheDocument();
  });

  it("stays quiet when the batch fails: no error shown", async () => {
    api.getPhotoUrls.mockRejectedValue(apiError(500, {}));
    withProvider(<PhotoThumb userId="u1" projectId="p1" photoId={ids[0]} size={40} alt="x" />);
    show([...observed]);
    await waitFor(() => expect(api.getPhotoUrls).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders nothing without a cover id", () => {
    const { container } = withProvider(<PhotoThumb userId="u1" projectId="p1" photoId={null} size={40} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("CoverThumb", () => {
  it("renders nothing for a plant without photos", () => {
    const { container } = withProvider(<CoverThumb plant={{ plantId: "pl-1", tag: "A-014", photoCount: 0, coverPhotoId: null }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("is a named button with the count, and opens the viewer at the cover", async () => {
    api.getPlantPhotos.mockResolvedValue([photo(1), photo(2), photo(3)]);
    withProvider(<CoverThumb plant={{ plantId: "pl-1", tag: "A-014", photoCount: 3, coverPhotoId: photo(1).photoId }} />);
    const button = screen.getByRole("button", { name: "Open photos of A-014, 3 photos" });
    expect(within(button).getByText("3")).toBeInTheDocument();
    userEvent.click(button);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
  });

  it("says '1 photo' in the singular", () => {
    withProvider(<CoverThumb plant={{ plantId: "pl-1", tag: "A-014", photoCount: 1, coverPhotoId: photo(1).photoId }} />);
    expect(screen.getByRole("button", { name: "Open photos of A-014, 1 photo" })).toBeInTheDocument();
  });
});

describe("Select card", () => {
  const card = (item) => withProvider(
    <ul>
      <PlantCard item={item} ranking={{ traits: [] }} units={{}} manual={false} cutTab={false} state={null} onDecide={jest.fn()} onClear={jest.fn()} onSaveNote={jest.fn()} onReview={jest.fn()} onRetry={jest.fn()} onDismiss={jest.fn()} />
    </ul>
  );

  it("shows the cover with its count and a score on the same row", () => {
    card(rankedItem(1, { photoCount: 3, coverPhotoId: photo(1).photoId }));
    expect(screen.getByRole("button", { name: "Open photos of P-001, 3 photos" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "P-001" })).toBeInTheDocument();
    expect(screen.getByLabelText("Score 90 out of 100")).toBeInTheDocument();
  });

  it("is exactly as before for a plant without photos", () => {
    card(rankedItem(1));
    expect(screen.queryByRole("button", { name: /Open photos/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "P-001" })).toBeInTheDocument();
  });
});
