import { render, screen } from "@testing-library/react";
import VarietiesSection from "./VarietiesSection";
import { getFields } from "../../services/serverCalls";

jest.mock("../../services/serverCalls", () => ({ getFields: jest.fn() }));

const field = (name, variety, totalCapacity) => ({ name, variety, totalCapacity });
const page = (items, pageNo, totalPages) => ({ items, page: pageNo, pageSize: 50, totalCount: 0, totalPages });

describe("VarietiesSection", () => {
  beforeEach(() => getFields.mockReset());

  it("groups fields from every page of the paged fields API", async () => {
    getFields
      .mockResolvedValueOnce(page([field("North", "Roma", 10), field("South", "Cherry", 5)], 1, 2))
      .mockResolvedValueOnce(page([field("East", "Roma", 7)], 2, 2));

    render(<VarietiesSection userId="u1" projectId="p1" />);

    expect(await screen.findByText("Roma")).toBeInTheDocument();
    expect(screen.getByText("Cherry")).toBeInTheDocument();
    expect(screen.getByText("North, East")).toBeInTheDocument();
    expect(screen.getByText("17 plants")).toBeInTheDocument();
    expect(getFields).toHaveBeenCalledTimes(2);
    expect(getFields).toHaveBeenNthCalledWith(1, "u1", "p1", 1, 50);
    expect(getFields).toHaveBeenNthCalledWith(2, "u1", "p1", 2, 50);
  });

  it("shows the empty state when the project has no fields", async () => {
    getFields.mockResolvedValueOnce(page([], 1, 0));
    render(<VarietiesSection userId="u1" projectId="p1" />);
    expect(await screen.findByText(/No fields yet/)).toBeInTheDocument();
  });

  it("shows an error instead of crashing when the fields can't be loaded", async () => {
    getFields.mockResolvedValueOnce(undefined);
    render(<VarietiesSection userId="u1" projectId="p1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn't load/);
  });
});
