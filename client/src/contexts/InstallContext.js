import { createContext } from "react";

// { canInstall, install(), isStandalone, isIos, hintHidden, hideHint() }
//   hintHidden  the Home install card was dismissed ("Not now") less than 30 days ago on this device
const InstallContext = createContext({
  canInstall: false,
  install: async () => "unavailable",
  isStandalone: false,
  isIos: false,
  hintHidden: false,
  hideHint: () => {},
});

export default InstallContext;
