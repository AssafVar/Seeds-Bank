import { useCallback } from "react";
import { useOfflineUi } from "../components/offline/OfflineUiProvider";
import useConnectivity from "./useConnectivity";

export const NEEDS_SIGNAL_TAP = "Needs signal. Nothing was saved yet.";

// For an action that needs the network. While there is no signal the control
// stays in the tab order but is aria-disabled (not natively disabled), and a
// tap does nothing to the data: it shows a Toast and keeps everything typed.
//   offline      true while there is no signal
//   blockedTap   call from onClick: returns true when it blocked the action
export default function useNeedsSignalAction(message = NEEDS_SIGNAL_TAP) {
  const { status } = useConnectivity();
  const { notify } = useOfflineUi();
  const offline = status === "offline";
  const blockedTap = useCallback(
    (event) => {
      if (!offline) return false;
      event?.preventDefault?.();
      event?.stopPropagation?.();
      notify(message, "info", 4000);
      return true;
    },
    [offline, notify, message]
  );
  return { offline, blockedTap };
}
