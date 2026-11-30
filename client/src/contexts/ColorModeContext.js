import { createContext } from "react";

// { mode, preference, setMode, toggleMode } - see ColorModeProvider.
// mode is the resolved "light" | "dark"; preference is what the user chose
// ("light" | "dark" | "system"); setMode accepts any of the three.
const ColorModeContext = createContext(null);

export default ColorModeContext;
