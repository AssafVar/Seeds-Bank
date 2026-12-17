import React from "react";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { connectivity } from "../../libs/connectivity";
import NeedsSignalAlert from "./NeedsSignalAlert";

describe("NeedsSignalAlert", () => {
  afterEach(() => jest.restoreAllMocks());

  it("says what will work again and is not an urgent alert", () => {
    renderWithProviders(<NeedsSignalAlert what="News" />);
    expect(screen.getByText("Needs signal. News will work again when you are back online.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Try again rechecks the connection", () => {
    jest.spyOn(connectivity, "recheck").mockResolvedValue("offline");
    renderWithProviders(<NeedsSignalAlert what="Climate data" />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(connectivity.recheck).toHaveBeenCalledTimes(1);
  });
});
