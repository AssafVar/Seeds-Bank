import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import ClimatePage from "./ClimatePage.jsx";

jest.mock("../../services/serverCalls", () => ({
  fetchCities: jest.fn().mockResolvedValue([]),
  getCoords: jest.fn(),
  getTempDataAPI: jest.fn(),
}));

describe("ClimatePage", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("renders the page headline and the location search UI", () => {
    renderWithProviders(<ClimatePage />);

    expect(screen.getByText("Climate")).toBeInTheDocument();
    expect(screen.getByText("Search a location to explore its climate")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Search for a place" })).toBeInTheDocument();
  });

  it("disables 'Get Location Info' until a city has been selected", () => {
    renderWithProviders(<ClimatePage />);

    expect(screen.getByRole("button", { name: "Get Location Info" })).toBeDisabled();
  });
});
