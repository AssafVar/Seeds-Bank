import { useContext } from "react";
import { OfflineDataContext } from "../components/offline/offlineDataContext";

// The signed-in user's offline data and sending, from OfflineDataProvider:
//   ready, counts, summary, items, chip, needsSignIn, running, retryAt, sheetOpen
//   enqueue(item)        phone first: write to the queue (throws OfflineStorageFullError)
//   cancel(id)           take back a value that still waits
//   onResult(fn)         hear each item's outcome (sent, needs attention); returns unsubscribe
//   sendNow(), retryItem(id), discardItem(id), openSheet(), closeSheet()
//   confirmSignOut(proceed, { skipWarning })   asks first when items wait
//   removeOwnData and hasData   (the first only after the server deleted the account)
// Without a provider it is an inert default (nothing ready, nothing waiting).
export default function useOfflineData() {
  return useContext(OfflineDataContext);
}
