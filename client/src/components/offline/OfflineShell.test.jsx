import React from "react";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import AppShell from "../../shell/AppShell";
import PublicLayout from "../../shell/PublicLayout";
import ReferenceTeasers from "../home/ReferenceTeasers";
import ProjectHeader from "../projects/ProjectHeader";
import PlantSheet from "../projects/PlantSheet";
import DialogModal from "../dialog/DialogModal";
import RegisterForm from "../forms/RegisterForm";
import * as api from "../../services/serverCalls.js";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getNews", "confirmUser", "getPlantPhotos", "getPhotoUrls"])
);

let mockAvail = { available: true, blocked: false, warningDismissed: false, dismissWarning: jest.fn() };
jest.mock("../../hooks/useOfflineAvailable", () => ({ __esModule: true, default: () => mockAvail }));

const authValue = buildAuthValue({ activeUser: { userId: "u1", token: "t" } });

describe("signed-in shell offline", () => {
  afterEach(resetConnectivity);

  const appTree = (
    <Routes>
      <Route path="/app" element={<AppShell />}>
        <Route path="projects/:projectId/lines" element={<p>Plants page</p>} />
        <Route path="news" element={<p>News page</p>} />
        <Route path="account" element={<p>Account page</p>} />
      </Route>
    </Routes>
  );

  it("shows Not ready for offline for a project route, keeps the navigation, and loads when signal returns", () => {
    renderWithProviders(appTree, { authValue, route: "/app/projects/p1/lines" });
    expect(screen.getByText("Plants page")).toBeInTheDocument();
    goOffline();
    expect(screen.queryByText("Plants page")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Not ready for offline" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Home/ }).length).toBeGreaterThan(0);
    goOnline();
    expect(screen.getByText("Plants page")).toBeInTheDocument();
    expect(screen.getByText("Back online")).toBeInTheDocument();
  });

  it("shows Needs signal for News", () => {
    renderWithProviders(appTree, { authValue, route: "/app/news" });
    goOffline();
    expect(screen.getByRole("heading", { name: "Needs signal" })).toBeInTheDocument();
    expect(screen.queryByText("News page")).not.toBeInTheDocument();
  });

  it("has exactly one connection live region", () => {
    renderWithProviders(appTree, { authValue, route: "/app/news" });
    expect(screen.getAllByTestId("connection-live-region")).toHaveLength(1);
  });
});

describe("public layout offline", () => {
  afterEach(resetConnectivity);
  const publicTree = (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/news" element={<p>Public news</p>} />
        <Route path="/about" element={<p>About page</p>} />
      </Route>
    </Routes>
  );

  it("gates News but not About", () => {
    const { unmount } = renderWithProviders(publicTree, { route: "/news" });
    goOffline();
    expect(screen.getByRole("heading", { name: "Needs signal" })).toBeInTheDocument();
    unmount();
    renderWithProviders(publicTree, { route: "/about" });
    goOffline();
    expect(screen.getByText("About page")).toBeInTheDocument();
  });
});

describe("Home reference cards", () => {
  afterEach(resetConnectivity);
  beforeEach(() => api.getNews.mockResolvedValue([{ title: "Seed day", createdAt: "2026-09-01" }]));

  it("turn into Needs signal notes offline and back when signal returns", async () => {
    renderWithProviders(<ReferenceTeasers />);
    expect(await screen.findByText("Seed day")).toBeInTheDocument();
    goOffline();
    expect(screen.getByText("Needs signal. News will work again when you are back online.")).toBeInTheDocument();
    expect(screen.getByText("Needs signal. Climate data will work again when you are back online.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /News/ })).not.toBeInTheDocument();
    goOnline();
    expect(screen.getByRole("link", { name: /News/ })).toBeInTheDocument();
  });
});

describe("storage warning and chips on screens", () => {
  afterEach(() => {
    resetConnectivity();
    mockAvail = { available: true, blocked: false, warningDismissed: false, dismissWarning: jest.fn() };
  });

  it("the project header warns once when storage is blocked", () => {
    mockAvail = { available: false, blocked: true, warningDismissed: false, dismissWarning: jest.fn() };
    renderWithProviders(<ProjectHeader name="Tomatoes" lines={[]} isPhone={false} />);
    expect(screen.getByText("This browser can't keep data for offline use.")).toBeInTheDocument();
  });

  it("the plant sheet header shows the Offline chip with no signal", () => {
    renderWithProviders(<PlantSheet open title="A-014" titleId="t" onClose={() => {}}>body</PlantSheet>);
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
    goOffline();
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});

describe("the aria-disabled sweep", () => {
  afterEach(resetConnectivity);

  it("a server action in DialogModal is dimmed offline; a local discard is not", () => {
    const onConfirm = jest.fn();
    const { rerender } = renderWithProviders(
      <DialogModal isOpen title="Delete?" confirmLabel="Delete" needsSignal onCancel={() => {}} onConfirm={onConfirm}>x</DialogModal>
    );
    goOffline();
    const del = screen.getByRole("button", { name: "Delete" });
    expect(del).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(del);
    expect(onConfirm).not.toHaveBeenCalled();
    rerender(<DialogModal isOpen title="Discard?" confirmLabel="Discard" onCancel={() => {}} onConfirm={onConfirm}>x</DialogModal>);
    const discard = screen.getByRole("button", { name: "Discard" });
    expect(discard).not.toHaveAttribute("aria-disabled");
    fireEvent.click(discard);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("the sign in form says Needs signal, keeps what was typed and calls no server function", () => {
    renderWithProviders(<RegisterForm isSignup={false} />, { authValue: buildAuthValue() });
    userEvent.type(screen.getByLabelText(/Email/), "me@example.com");
    goOffline();
    expect(screen.getByText("Needs signal to sign in.")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Log In" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    userEvent.click(submit);
    expect(api.confirmUser).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Email/)).toHaveValue("me@example.com");
    goOnline();
    expect(screen.queryByText("Needs signal to sign in.")).not.toBeInTheDocument();
  });
});
