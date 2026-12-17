import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { resetIndexedDb } from "../test-utils/idb";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setViewport } from "../test-utils/mockMatchMedia";
import { openForUser } from "../libs/offlineStore";
import AppShell from "./AppShell";
import useSignOut from "./useSignOut";

jest.mock("../services/serverCalls.js", () => require("../test-utils/serverCallsMock").mockServerCalls(["syncObservations"]));

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";

const seed = async (userId) => {
  const store = await openForUser(userId);
  await store.addItem({ id: "o1", kind: "observation", projectId: "p", plantId: "pl", payload: { traitId: 1, value: 4 }, createdAt: "2026-12-17T08:00:00.000Z", plantTag: "A-014", traitName: "Height", valueText: "4" });
  store.close();
};

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
function SignOutButton() {
  const signOut = useSignOut();
  return <button onClick={() => signOut()}>Out now</button>;
}

const tree = (
  <>
    <Routes>
      <Route path="/app" element={<AppShell />}>
        <Route index element={<SignOutButton />} />
        <Route path="projects/:projectId/score" element={<p>Scoring</p>} />
      </Route>
      <Route path="/" element={<p>Landing</p>} />
    </Routes>
    <Where />
  </>
);

describe("AppShell with the sync provider", () => {
  beforeEach(() => {
    resetIndexedDb();
    setViewport(1280);
  });

  it("an expired login with items waiting shows the Sign in to send bar at the top of the page", async () => {
    await seed(A);
    renderWithProviders(tree, { authValue: buildAuthValue({ activeUser: { userId: A, expired: true } }), route: "/app" });
    const banner = await screen.findByTestId("sign-in-banner");
    expect(banner).toHaveTextContent("Sign in to send your 1 waiting item.");
    expect(within(banner).getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("the bar is not shown inside a Score session", async () => {
    await seed(A);
    renderWithProviders(tree, { authValue: buildAuthValue({ activeUser: { userId: A, expired: true } }), route: "/app/projects/p1/score" });
    await screen.findByText("Scoring");
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId("sign-in-banner")).not.toBeInTheDocument();
  });

  it("another account sees no bar for the first account's items", async () => {
    await seed(A);
    renderWithProviders(tree, { authValue: buildAuthValue({ activeUser: { userId: B, expired: true } }), route: "/app" });
    await screen.findByRole("button", { name: "Out now" });
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId("sign-in-banner")).not.toBeInTheDocument();
  });

  it("signing out with items waiting asks first; Sign out anyway signs out and keeps the items", async () => {
    await seed(A);
    const authValue = buildAuthValue({ activeUser: { userId: A, token: "t" } });
    renderWithProviders(tree, { authValue, route: "/app" });
    await new Promise((r) => setTimeout(r, 150)); // let the provider open the store
    userEvent.click(screen.getByRole("button", { name: "Out now" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Sign out with items waiting?" });
    expect(authValue.onLogout).not.toHaveBeenCalled();
    userEvent.click(within(dialog).getByRole("button", { name: "Sign out anyway" }));
    await waitFor(() => expect(authValue.onLogout).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("where")).toHaveTextContent("/");
    const store = await openForUser(A);
    expect((await store.getItems()).items).toHaveLength(1);
    store.close();
  });

  it("signing out with nothing waiting is immediate", async () => {
    const authValue = buildAuthValue({ activeUser: { userId: A, token: "t" } });
    renderWithProviders(tree, { authValue, route: "/app" });
    await new Promise((r) => setTimeout(r, 150));
    userEvent.click(screen.getByRole("button", { name: "Out now" }));
    await waitFor(() => expect(authValue.onLogout).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
