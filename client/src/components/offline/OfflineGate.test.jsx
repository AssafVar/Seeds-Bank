import React, { useState } from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { connectivity } from "../../libs/connectivity";
import OfflineGate, { FRESH_PAGE_MS } from "./OfflineGate";
import OfflineUiProvider from "./OfflineUiProvider";

const mounted = jest.fn();

function Page({ name }) {
  const [text, setText] = useState("");
  React.useEffect(() => {
    mounted(name);
  }, [name]);
  return (
    <div>
      <h1>{name}</h1>
      <input aria-label="draft" value={text} onChange={(e) => setText(e.target.value)} />
    </div>
  );
}

function Nav() {
  const { pathname } = useLocation();
  return (
    <nav>
      <span data-testid="path">{pathname}</span>
      <Link to="/app/projects/p1/lines">to project</Link>
      <Link to="/app/news">to news</Link>
      <Link to="/welcome">to welcome</Link>
    </nav>
  );
}

function renderGate({ route, scope } = {}) {
  return renderWithProviders(
    <OfflineUiProvider>
      <Nav />
      <main id="main">
        <OfflineGate scope={scope}>
          <Routes>
            <Route path="*" element={<Page name="the page" />} />
          </Routes>
        </OfflineGate>
      </main>
    </OfflineUiProvider>,
    { route }
  );
}

describe("OfflineGate", () => {
  beforeEach(() => {
    mounted.mockClear();
    jest.useFakeTimers();
  });
  afterEach(() => {
    resetConnectivity();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("lets a page through online", () => {
    renderGate({ route: "/app/news" });
    expect(screen.getByRole("heading", { name: "the page" })).toBeInTheDocument();
    expect(screen.queryByText("Needs signal")).not.toBeInTheDocument();
  });

  it("shows Needs signal, and never mounts the page, when a network page is opened offline", () => {
    jest.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    connectivity.start();
    goOffline();
    renderGate({ route: "/app/news" });
    expect(screen.getByRole("heading", { name: "Needs signal" })).toBeInTheDocument();
    expect(screen.getByText("News needs signal.")).toBeInTheDocument();
    expect(mounted).not.toHaveBeenCalled();
  });

  it("opens a page when signal comes back, with one Back online Toast", () => {
    renderGate({ route: "/app/news" });
    goOffline();
    expect(screen.getByRole("heading", { name: "Needs signal" })).toBeInTheDocument();
    goOnline();
    expect(screen.getByRole("heading", { name: "the page" })).toBeInTheDocument();
    expect(screen.getByText("Back online")).toBeInTheDocument();
  });

  it("moves focus to the page area when the gate lifts", () => {
    renderGate({ route: "/app/news" });
    goOffline();
    expect(screen.getByRole("heading", { name: "Needs signal" })).toHaveFocus();
    goOnline();
    expect(screen.getByRole("heading", { name: "the page" })).toHaveFocus();
  });

  it("shows no Toast when the gate was never showing", () => {
    renderGate({ route: "/app/news" });
    act(() => { jest.advanceTimersByTime(FRESH_PAGE_MS + 1000); });
    goOffline();
    goOnline();
    expect(screen.queryByText("Back online")).not.toBeInTheDocument();
  });

  it("shows Not ready for offline for a project route reached offline", () => {
    renderGate({ route: "/app/projects/p1/lines" });
    goOffline();
    // The page was fresh and untouched, so it counts as one that never loaded.
    expect(screen.getByRole("heading", { name: "Not ready for offline" })).toBeInTheDocument();
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it("keeps a page that is in use, with its draft, when signal drops", () => {
    renderGate({ route: "/app/news" });
    fireEvent.change(screen.getByLabelText("draft"), { target: { value: "typed" } });
    goOffline();
    expect(screen.getByLabelText("draft")).toHaveValue("typed");
    expect(screen.queryByText("Needs signal")).not.toBeInTheDocument();
  });

  it("keeps a page that has been open a while when signal drops", () => {
    renderGate({ route: "/app/news" });
    act(() => { jest.advanceTimersByTime(FRESH_PAGE_MS + 1000); });
    goOffline();
    expect(screen.getByRole("heading", { name: "the page" })).toBeInTheDocument();
  });

  it("does not gate a static page offline", () => {
    renderGate({ route: "/welcome" });
    goOffline();
    expect(screen.getByRole("heading", { name: "the page" })).toBeInTheDocument();
  });

  it("gates a network page reached from a static page while offline", () => {
    renderGate({ route: "/welcome" });
    goOffline();
    act(() => { jest.advanceTimersByTime(FRESH_PAGE_MS + 1000); });
    fireEvent.click(screen.getByText("to news"));
    expect(screen.getByRole("heading", { name: "Needs signal" })).toBeInTheDocument();
  });

  it("the public scope gates only the pages it knows need the network", () => {
    renderGate({ route: "/something-unknown", scope: "public" });
    goOffline();
    expect(screen.getByRole("heading", { name: "the page" })).toBeInTheDocument();
  });

  it("the public scope gates News", () => {
    renderGate({ route: "/news", scope: "public" });
    goOffline();
    expect(screen.getByRole("heading", { name: "Needs signal" })).toBeInTheDocument();
  });
});
