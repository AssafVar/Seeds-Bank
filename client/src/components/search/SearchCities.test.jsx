import React from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { fetchCities } from "../../services/serverCalls";
import SearchCities, { SEARCH_DELAY_MS } from "./SearchCities.jsx";

jest.mock("../../services/serverCalls", () => ({ fetchCities: jest.fn() }));

// MUI resets an unfocused Autocomplete's text, so focus it as a user would.
const type = (value) => {
  const input = screen.getByRole("combobox");
  act(() => input.focus());
  fireEvent.change(input, { target: { value } });
};
const wait = async (ms) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

describe("SearchCities", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    fetchCities.mockReset().mockResolvedValue(["Paris, Ile-de-France, France"]);
  });
  afterEach(() => jest.useRealTimers());

  it("has an accessible name", () => {
    renderWithProviders(<SearchCities handleLocation={jest.fn()} />);
    expect(screen.getByRole("combobox", { name: "Search for a place" })).toBeInTheDocument();
  });

  it("asks the server once, after the user stops typing", async () => {
    renderWithProviders(<SearchCities handleLocation={jest.fn()} />);
    type("Pa");
    await wait(200);
    type("Par");
    await wait(200);
    type("Paris");
    expect(fetchCities).not.toHaveBeenCalled();

    await wait(SEARCH_DELAY_MS);
    expect(fetchCities).toHaveBeenCalledTimes(1);
    expect(fetchCities).toHaveBeenCalledWith("Paris");
  });

  it("does not search for fewer than two characters", async () => {
    renderWithProviders(<SearchCities handleLocation={jest.fn()} />);
    type("P");
    await wait(SEARCH_DELAY_MS * 2);
    expect(fetchCities).not.toHaveBeenCalled();
  });

  it("passes the picked place up as city, state and country", async () => {
    const handleLocation = jest.fn();
    renderWithProviders(<SearchCities handleLocation={handleLocation} />);
    type("Paris");
    await wait(SEARCH_DELAY_MS);
    fireEvent.click(await screen.findByRole("option", { name: "Paris, Ile-de-France, France" }));
    expect(handleLocation).toHaveBeenCalledWith({ city: "Paris", state: "Ile-de-France", country: "France" });
  });

  it("does not crash or report a place when the box is cleared", async () => {
    const handleLocation = jest.fn();
    renderWithProviders(<SearchCities handleLocation={handleLocation} />);
    type("Paris");
    await wait(SEARCH_DELAY_MS);
    fireEvent.click(await screen.findByRole("option", { name: "Paris, Ile-de-France, France" }));
    handleLocation.mockClear();

    // Emptying the text clears the value (onChange with null), as the Clear button does.
    type("");
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(handleLocation).not.toHaveBeenCalled();
  });
});
