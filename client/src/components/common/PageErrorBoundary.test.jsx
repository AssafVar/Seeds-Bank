import { render, screen } from "@testing-library/react";
import PageErrorBoundary from "./PageErrorBoundary";

function Boom() {
  throw new Error("boom");
}

describe("PageErrorBoundary", () => {
  let errorSpy;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  it("shows a recoverable error state instead of the crashed page, keeping siblings rendered", () => {
    render(
      <>
        <nav>Rail</nav>
        <PageErrorBoundary resetKey="/a">
          <Boom />
        </PageErrorBoundary>
      </>
    );
    expect(screen.getByText("Rail")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("clears the error when the path changes", () => {
    const { rerender } = render(
      <PageErrorBoundary resetKey="/a">
        <Boom />
      </PageErrorBoundary>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    rerender(
      <PageErrorBoundary resetKey="/b">
        <p>Fine page</p>
      </PageErrorBoundary>
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Fine page")).toBeInTheDocument();
  });

  it("renders children when nothing throws", () => {
    render(
      <PageErrorBoundary resetKey="/a">
        <p>Fine page</p>
      </PageErrorBoundary>
    );
    expect(screen.getByText("Fine page")).toBeInTheDocument();
  });
});
