import { createContext } from "react";

// { mode: "light" | "dark", setMode, toggleMode } - see ColorModeProvider.
const ColorModeContext = createContext(null);

export default ColorModeContext;
