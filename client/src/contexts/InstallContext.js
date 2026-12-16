import { createContext } from "react";

// { canInstall, install(), isStandalone, isIos }
const InstallContext = createContext({
  canInstall: false,
  install: async () => "unavailable",
  isStandalone: false,
  isIos: false,
});

export default InstallContext;
