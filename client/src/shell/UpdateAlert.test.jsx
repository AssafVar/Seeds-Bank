import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { serviceWorkerUpdates } from "../serviceWorkerRegistration";
import { OfflineDataContext, defaultOfflineData } from "../components/offline/offlineDataContext";
import UpdateAlert from "./UpdateAlert";

const tree = (
  <Routes>
    <Route path="*" element={<UpdateAlert />} />
  </Routes>
);

// Drive the real singleton through a fake registration.
function offerUpdate() {
  const waiting = { postMessage: jest.fn() };
  const listeners = {};
  const swContainer = { controller: {}, addEventListener: (t, f) => { listeners[t] = f; } };
  Object.defineProperty(navigator, "serviceWorker", { value: swContainer, configurable: true });
  const reg = { waiting, update: jest.fn().mockResolvedValue(), addEventListener: jest.fn() };
  act(() => serviceWorkerUpdates.watch(reg));
  return { waiting, listeners };
}

describe("UpdateAlert", () => {
  afterEach(() => {
    delete navigator.serviceWorker;
  });

  it("shows nothing when there is no update", () => {
    renderWithProviders(tree, { route: "/app" });
    expect(screen.queryByText("A new version is ready.")).not.toBeInTheDocument();
  });

  // The singleton keeps state across tests, so the flow runs as one story.
  it("offers Reload and Later, hides in a Score session, applies on Reload, then reports a stuck takeover", () => {
    jest.useFakeTimers();
    const { waiting } = offerUpdate();

    const score = renderWithProviders(tree, { route: "/app/projects/p1/score" });
    expect(screen.queryByText("A new version is ready.")).not.toBeInTheDocument();
    score.unmount();
    // also hidden under any future sub-route of the session
    const sub = renderWithProviders(tree, { route: "/app/projects/p1/score/summary" });
    expect(screen.queryByText("A new version is ready.")).not.toBeInTheDocument();
    sub.unmount();

    renderWithProviders(tree, { route: "/app/projects/p1/lines" });
    expect(screen.getByText("A new version is ready.")).toBeInTheDocument();
    const reload = screen.getByRole("button", { name: "Reload" });
    expect(screen.getByRole("button", { name: "Later" })).toBeInTheDocument();
    expect(reload).not.toHaveFocus();
    // Polite, never the assertive "alert" role.
    expect(screen.getByRole("status")).toHaveTextContent("A new version is ready.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    userEvent.click(reload);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.getByText("Couldn't update. Close Seeds-Bank and open it again.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it("tells the person that items waiting on the phone stay through an update, and says nothing when none wait", () => {
    // the singleton above is still offering (stuck) an update
    const withItems = { ...defaultOfflineData, summary: { ...defaultOfflineData.summary, waiting: 2, attention: 1 } };
    const view = renderWithProviders(
      <OfflineDataContext.Provider value={withItems}>{tree}</OfflineDataContext.Provider>,
      { route: "/app/projects/p1/lines" }
    );
    expect(screen.getByText("3 items waiting on this phone will stay.")).toBeInTheDocument();
    view.unmount();
    renderWithProviders(tree, { route: "/app/projects/p1/lines" });
    expect(screen.queryByText(/waiting on this phone will stay/)).not.toBeInTheDocument();
  });
});
