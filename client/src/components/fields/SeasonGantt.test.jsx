import React from "react";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import SeasonGantt from "./SeasonGantt.jsx";

const TODAY = new Date(2026, 5, 14);

const rows = [
  { id: "n2", label: "North-2", sub: "Growing", status: "growing", sowing: "2026-03-10", harvest: "2026-07-20", to: "/app/projects/5/fields/9" },
  { id: "n2a", label: "A Cherry", indent: true, status: "sown", sowing: "2026-04-01", harvest: "", overdue: false },
  { id: "s1", label: "South-1", status: "growing", sowing: "2026-02-01", harvest: "2026-06-01", overdue: true },
  { id: "p", label: "Pending", status: "planning" },
  { id: "h", label: "Group heading", headingOnly: true },
];

describe("SeasonGantt", () => {
  const renderGantt = (r = rows) => renderWithProviders(<SeasonGantt rows={r} today={TODAY} />);

  it("renders one row per input and describes each bar in words", () => {
    renderGantt();
    const list = screen.getByRole("list", { name: "Season board" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("img", { name: "North-2, growing, sown 10 Mar, harvest 20 Jul" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "A Cherry, sown, sown 1 Apr" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Pending, planning, no dates yet" })).toBeInTheDocument();
  });

  it("links a row to its field and leaves rows without a target as text", () => {
    renderGantt();
    expect(screen.getByRole("link", { name: "North-2" })).toHaveAttribute("href", "/app/projects/5/fields/9");
    expect(screen.queryByRole("link", { name: "A Cherry" })).not.toBeInTheDocument();
    expect(screen.getByText("A Cherry")).toBeInTheDocument();
  });

  it("says Overdue in text, not only in colour", () => {
    renderGantt();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /South-1.*overdue/ })).toBeInTheDocument();
  });

  it("shows a no-dates track and a heading row without a track", () => {
    renderGantt();
    expect(screen.getByText("No dates yet")).toBeInTheDocument();
    expect(screen.getByText("Group heading")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Group heading/ })).not.toBeInTheDocument();
  });

  it("prints the month ticks and the today legend", () => {
    renderGantt();
    expect(screen.getByText("Mar")).toBeInTheDocument();
    expect(screen.getByText("Jul")).toBeInTheDocument();
    expect(screen.getByText("Today 14 Jun, marked by the vertical line")).toBeInTheDocument();
  });

  it("repeats the dates as text in the row for narrow screens", () => {
    renderGantt();
    expect(screen.getByText("10 Mar to 20 Jul")).toBeInTheDocument();
    expect(screen.getByText("Sown 1 Apr")).toBeInTheDocument();
  });

  it("renders names as text, never as markup", () => {
    const { container } = renderGantt([{ id: "x", label: "<img src=x onerror=alert(1)>", status: "growing" }]);
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });
});
