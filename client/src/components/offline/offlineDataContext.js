import { createContext } from "react";

// The shape every consumer can rely on, also when no provider is mounted (most
// existing tests): nothing is ready, nothing waits, every action is a no-op, and
// confirmSignOut lets the sign-out go straight through.
export const EMPTY_COUNTS = Object.freeze({ pending: 0, sending: 0, attention: 0, needsUpdate: 0, corrupt: 0, total: 0 });

export const defaultOfflineData = Object.freeze({
  ready: false,
  userId: null,
  counts: EMPTY_COUNTS,
  summary: Object.freeze({ waiting: 0, attention: 0, values: 0, photos: 0, valuesWaiting: 0, photosWaiting: 0 }),
  items: Object.freeze([]),
  chip: null,
  needsSignIn: false,
  offline: false,
  running: false,
  retryAt: null,
  recentResults: Object.freeze([]),
  enqueue: async () => {
    throw new Error("Offline storage is not available.");
  },
  cancel: async () => ({ cancelled: false, reason: "unavailable" }),
  onResult: () => () => {},
  sendNow: async () => {},
  retryItem: async () => false,
  discardItem: async () => false,
  openSheet: () => {},
  closeSheet: () => {},
  sheetOpen: false,
  confirmSignOut: (proceed) => proceed(),
  removeOwnData: async () => true,
  hasData: async () => false,
  photoStore: null,
  bundleManager: null,
  signalSignIn: () => {},
  registerPhotoActions: () => () => {},
});

export const OfflineDataContext = createContext(defaultOfflineData);
