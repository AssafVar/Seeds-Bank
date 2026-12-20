import React from "react";
import { render, screen } from "@testing-library/react";
import ClashNotice, { clashText } from "./ClashNotice";

describe("ClashNotice", () => {
  it("says both values are kept and which one is used", () => {
    render(<ClashNotice tag="A-014" count={2} time="14:12" />);
    expect(screen.getByTestId("clash-notice")).toHaveTextContent("2 values for A-014 today. Both are kept. The one tapped last, 14:12, is used.");
  });

  it("counts 3 or more and names another day", () => {
    expect(clashText({ tag: "A-1", count: 3, time: "09:00", when: "on 5 Sep" })).toBe("3 values for A-1 on 5 Sep. Both are kept. The one tapped last, 09:00, is used.");
  });

  it("shows nothing for a single value", () => {
    render(<ClashNotice tag="A-014" count={1} time="14:12" />);
    expect(screen.queryByTestId("clash-notice")).not.toBeInTheDocument();
  });

  it("renders a hostile tag as text", () => {
    render(<ClashNotice tag={'<img src=x onerror="1">'} count={2} time="14:12" />);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByTestId("clash-notice")).toHaveTextContent('<img src=x onerror="1">');
  });
});
