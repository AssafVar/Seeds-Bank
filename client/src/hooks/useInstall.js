import { useContext } from "react";
import InstallContext from "../contexts/InstallContext";

export default function useInstall() {
  return useContext(InstallContext);
}
