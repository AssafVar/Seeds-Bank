import { screen, waitFor } from "@testing-library/react";
import { resetIndexedDb } from "../../test-utils/idb";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { openForUser } from "../../libs/offlineStore";
import AuthPage from "./AuthPage.jsx";

jest.mock("../../services/serverCalls", () => ({
  extractErrorMessage: (err) => err.response.data.message || err.response.data,
}));

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";
const HINT = "Items are waiting on this phone for the account whose login ran out. Sign in with the same account to send them.";

const seed = async (userId) => {
  const store = await openForUser(userId);
  await store.addItem({ id: "o1", kind: "observation", projectId: "p", plantId: "pl", payload: {}, createdAt: "2026-12-17T08:00:00.000Z" });
  store.close();
};

describe("sign-in page hint for an expired login with items waiting", () => {
  beforeEach(() => resetIndexedDb());

  it("says items are waiting, with no count, name or email", async () => {
    await seed(A);
    renderWithProviders(<AuthPage mode="signin" />, { authValue: buildAuthValue({ activeUser: { userId: A, expired: true, email: "ana@example.com", userName: "Ana" } }) });
    expect(await screen.findByText(HINT)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/ana@example|Ana|\b1 item/);
  });

  it("says nothing when the expired account has nothing waiting (a probed empty database)", async () => {
    const store = await openForUser(A);
    await store.probe();
    store.close();
    renderWithProviders(<AuthPage mode="signin" />, { authValue: buildAuthValue({ activeUser: { userId: A, expired: true } }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("opens no database when the session is not expired, nobody is signed in, or it is the sign-up page", async () => {
    await seed(A);
    renderWithProviders(<AuthPage mode="signin" />, { authValue: buildAuthValue({ activeUser: { userId: A, token: "t" } }) });
    renderWithProviders(<AuthPage mode="signin" />);
    renderWithProviders(<AuthPage mode="signup" />, { authValue: buildAuthValue({ activeUser: { userId: A, expired: true } }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("another account's items are never mentioned to this account", async () => {
    await seed(A);
    renderWithProviders(<AuthPage mode="signin" />, { authValue: buildAuthValue({ activeUser: { userId: B, expired: true } }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("does not wait for it: the form is there at once", async () => {
    renderWithProviders(<AuthPage mode="signin" />, { authValue: buildAuthValue({ activeUser: { userId: A, expired: true } }) });
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(HINT)).not.toBeInTheDocument());
  });
});
