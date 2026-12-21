import React, { useState } from "react";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import ColorModeProvider from "../ColorModeProvider";
import authContext from "../../contexts/AuthContext";
import useOfflineData from "../../hooks/useOfflineData";
import { createMemoryBackend, openMemoryStoreForUser } from "../../test-utils/memoryOfflineStore";
import OfflineDataProvider from "./OfflineDataProvider";
import OfflineUiProvider from "./OfflineUiProvider";
import SignInToSendBanner from "./SignInToSendBanner";
import StatusSlot from "./StatusSlot";
import WaitingCard from "./WaitingCard";

// Shared by the OfflineDataProvider tests: the real provider over the in-memory
// store, with the signed-in user under the test's control (like AppShell it is
// keyed by user id, so another account gets its own provider).
export const A = "AAAAAAAAAAAAAAAAAAAAAA";
export const B = "BBBBBBBBBBBBBBBBBBBBBB";

export const obs = (id, extra = {}) => ({
  kind: "observation",
  id,
  projectId: "p1",
  plantId: "pl1",
  payload: { traitId: 1, value: 4, observedOn: "2026-12-17" },
  plantTag: "A-014",
  traitName: "Height",
  valueText: "4",
  ...extra,
});

export const okAnswer = (_u, _p, items) => Promise.resolve({ results: items.map((i) => ({ clientId: i.clientId, status: "created" })) });
export const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status, headers: {} } });

function Where() {
  const location = useLocation();
  return <div data-testid="where" data-from={location.state?.from?.pathname ?? ""}>{location.pathname}</div>;
}

export function makeHarness({ openStoreFor } = {}) {
  const backend = createMemoryBackend();
  const openStore = openStoreFor ? openStoreFor(backend) : (id) => openMemoryStoreForUser(backend, id);
  const latest = { data: null, setAuth: null, auth: null };

  function Probe() {
    latest.data = useOfflineData();
    return null;
  }

  function Harness({ initial, extra, route = "/app", settleMs = 0, sentMs = 5000 }) {
    const [auth, setAuth] = useState(initial);
    latest.setAuth = setAuth;
    latest.auth = auth;
    const value = { activeUser: auth, onLogin: jest.fn(), onLogout: jest.fn(), updateActiveUser: jest.fn(), expireSession: latest.expireSession };
    return (
      <MemoryRouter initialEntries={[route]}>
        <ColorModeProvider>
          <authContext.Provider value={value}>
            <OfflineUiProvider>
              <OfflineDataProvider key={auth?.userId ?? "none"} openStore={openStore} settleMs={settleMs} sentMs={sentMs}>
                <StatusSlot />
                <SignInToSendBanner />
                <WaitingCard />
                <Probe />
                <Where />
                {extra}
              </OfflineDataProvider>
            </OfflineUiProvider>
          </authContext.Provider>
        </ColorModeProvider>
      </MemoryRouter>
    );
  }

  // What AuthProvider does: keep the id, drop the token.
  latest.expireSession = jest.fn(() => {
    const user = latest.auth;
    latest.setAuth({ userId: user.userId, expired: true, isAdmin: false });
  });

  return {
    backend,
    openStore,
    latest,
    show(initial = { userId: A, token: "tok" }, props = {}) {
      return render(<Harness initial={initial} {...props} />);
    },
    signInAs: (user) => act(() => latest.setAuth(user)),
    enqueue: async (item) => {
      let result;
      await act(async () => {
        result = await latest.data.enqueue(item);
      });
      return result;
    },
    // Waits inside act, so state changes made by the provider's own async work are expected.
    settle: (ms = 100) =>
      act(async () => {
        await new Promise((r) => setTimeout(r, ms));
      }),
    live: () => screen.getByTestId("connection-live-region"),
  };
}

// A prepared population in a user's own store (what "Make available offline" saves).
export const bundleTraits = [
  { id: 1, name: "Height", type: "number", unit: "cm", min: 0, max: 300, displayOrder: 1, options: [] },
];
export async function seedBundle(backend, userId, { projectId = "p1", populationId = 7, name = "Spring F3", lineName = "Roma", projectName = "Heirloom", plants, traits = bundleTraits, populations } = {}) {
  const store = await openMemoryStoreForUser(backend, userId);
  const list = plants ?? [
    { plantId: "a", tag: "T-001", label: "L", version: 1, traits: [], photoCount: 0 },
    { plantId: "b", tag: "T-002", label: "L", version: 1, traits: [{ traitId: 1, value: 12 }], photoCount: 0 },
  ];
  await store.putBundle({
    projectId,
    populationId,
    serverTime: "2026-12-20T10:00:00Z",
    summary: { populationName: name, populationLabel: "F3", lineName, projectName, plantCount: list.length, traitCount: traits.length, traits, ...(populations ? { populations } : {}) },
    data: { population: { id: populationId, label: "F3", name }, traits, plants: list, lineName, projectName },
  });
  store.close();
}

// Makes a saved copy look older (the memory twin stamps "now" on every put).
export function ageBundle(backend, userId, projectId, populationId, { savedDays = 0, usedDays = 0 } = {}) {
  const bundles = backend.dbs.get(userId).bundles;
  const key = JSON.stringify([projectId, populationId]);
  const record = bundles.get(key);
  const ago = (days) => new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  bundles.set(key, { ...record, savedAt: ago(savedDays), lastUsedAt: ago(usedDays) });
}
