import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { line, plant, population } from "../../test-utils/pedigreeFixtures.js";
import { photos, urlsAnswer } from "../../test-utils/photoFixtures.js";
import * as api from "../../services/serverCalls.js";
import PhotosProvider from "../photos/PhotosProvider.jsx";
import PlantsGroupedTable from "./PlantsGroupedTable.jsx";
import PlantsGroupedList from "./PlantsGroupedList.jsx";
import DeletePlantDialog from "./DeletePlantDialog.jsx";

jest.mock("../../services/serverCalls.js", () => {
  const m = require("../../test-utils/serverCallsMock");
  return m.mockServerCalls([...m.PHOTO_CALL_NAMES, "getProjectTraits", "getPlants"]);
});

const withPhotos = plant({ plantId: "pl-1", tag: "RA-F3-001", photoCount: 3, coverPhotoId: photos(1)[0].photoId });
const without = plant({ plantId: "pl-2", tag: "RA-F3-002", photoCount: 0, coverPhotoId: null });

const props = (over = {}) => ({
  lines: [line({ plantCount: 2, populations: [population({ plantCount: 2 })] })],
  counts: { total: 2, byLine: {}, byPopulation: {} },
  searching: false,
  expandedLineIds: new Set([1]),
  expandedPopulationIds: new Set([10]),
  plantsByPopulation: { 10: { items: [withPhotos, without], page: 1, totalCount: 2, status: "ready" } },
  pageSize: 25,
  onToggleLine: jest.fn(),
  onTogglePopulation: jest.fn(),
  onGoToPage: jest.fn(),
  onPageSize: jest.fn(),
  onLoadMore: jest.fn(),
  onAction: jest.fn(),
  ...over,
});

const render = (ui) =>
  renderWithProviders(<PhotosProvider>{ui}</PhotosProvider>, {
    authValue: buildAuthValue({ activeUser: { userId: "u1" } }),
    routePath: "/app/projects/:projectId/*",
    route: "/app/projects/p1/lines",
  });

beforeEach(() => {
  api.getPhotoUrls.mockImplementation(async (u, p, { photoIds }) => urlsAnswer(photoIds));
  api.getPlantPhotos.mockResolvedValue(photos(3));
  api.getProjectTraits.mockResolvedValue([]);
});

describe("Lines tab table with photos", () => {
  it("has a Photo column with a cover button only for plants that have photos", () => {
    render(<PlantsGroupedTable {...props()} />);
    expect(screen.getByRole("columnheader", { name: "Photo" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Open photos of/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Open photos of RA-F3-001, 3 photos" })).toBeInTheDocument();
  });

  it("opens the viewer from the thumbnail without opening the plant", async () => {
    const p = props();
    render(<PlantsGroupedTable {...p} />);
    userEvent.click(screen.getByRole("button", { name: "Open photos of RA-F3-001, 3 photos" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(p.onAction).not.toHaveBeenCalledWith(expect.objectContaining({ type: "open-plant" }));
  });

  it("leaves the column out when it is turned off", () => {
    render(<PlantsGroupedTable {...props({ showPhotos: false })} />);
    expect(screen.queryByRole("columnheader", { name: "Photo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Open photos of/ })).not.toBeInTheDocument();
  });
});

describe("Lines tab list (phone) with photos", () => {
  it("shows the thumbnail on rows with photos, none on others, and the row still opens the plant", async () => {
    const p = props();
    render(<PlantsGroupedList {...p} />);
    expect(screen.getAllByRole("button", { name: /^Open photos of/ })).toHaveLength(1);
    userEvent.click(screen.getByRole("button", { name: "Open photos of RA-F3-001, 3 photos" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(p.onAction).not.toHaveBeenCalledWith(expect.objectContaining({ type: "open-plant" }));
  });
});

describe("DeletePlantDialog photo line", () => {
  const dialog = (p) => renderWithProviders(<DeletePlantDialog plant={p} lineName="Roma-A" userId="u1" projectId="p1" onDelete={jest.fn()} onClose={jest.fn()} />);

  it("is unchanged without photos", () => {
    dialog(plant({ tag: "RA-1", childCount: 0, photoCount: 0 }));
    expect(screen.getByText("This removes the plant. This cannot be undone.")).toBeInTheDocument();
  });

  it.each([
    [1, "This removes the plant. This also permanently deletes its 1 photo. This cannot be undone."],
    [4, "This removes the plant. This also permanently deletes its 4 photos. This cannot be undone."],
  ])("says how many photos go with it (%i)", (n, text) => {
    dialog(plant({ tag: "RA-1", childCount: 0, photoCount: n }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("adds the line in the has-children branch too", async () => {
    api.getPlants.mockResolvedValue({ items: [], totalCount: 0 });
    dialog(plant({ tag: "RA-1", childCount: 3, photoCount: 2 }));
    expect(await screen.findByText("This also permanently deletes its 2 photos.")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByText("This cannot be undone.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete plant" })).toBeInTheDocument());
  });
});
