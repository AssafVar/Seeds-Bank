import React, { useRef, useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import { DECISIONS, decisionLabel } from "../../libs/selection";
import { decisionTone } from "../../styles/selectionStyle";
import { DECISION_ICONS } from "./decisionMeta.jsx";

// Keep / Maybe / Discard. Real buttons with aria-pressed (not radios: arrow keys
// must never save). `roving` (desktop rows) makes the group one tab stop, with
// Left and Right moving between the three. `current` is what the server holds;
// `saving` is the decision being sent, shown with a spinner.
export default function DecisionButtons({ tag, current, saving = null, disabled = false, roving = false, compact = false, onPick }) {
  const refs = useRef([]);
  const [active, setActive] = useState(Math.max(0, DECISIONS.indexOf(current)));
  const busy = Boolean(saving);

  const move = (e, i) => {
    if (!roving || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
    e.preventDefault();
    const next = (i + (e.key === "ArrowRight" ? 1 : DECISIONS.length - 1)) % DECISIONS.length;
    setActive(next);
    refs.current[next]?.focus();
  };

  return (
    <Box
      role="group"
      aria-label={`Decision for ${tag}`}
      sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, ...(compact ? { width: 240, "& .MuiSvgIcon-root": { display: { xs: "none", xl: "block" } } } : {}) }}
    >
      {DECISIONS.map((d, i) => {
        const pressed = current === d;
        return (
          <ButtonBase
            key={d}
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-pressed={pressed}
            tabIndex={roving ? (active === i ? 0 : -1) : undefined}
            aria-disabled={disabled || (busy && saving !== d) ? "true" : undefined}
            onFocus={() => roving && setActive(i)}
            onKeyDown={(e) => move(e, i)}
            onClick={() => !pressed && !busy && !disabled && onPick(d)}
            sx={(theme) => {
              const tone = decisionTone(theme, d);
              return {
                minHeight: compact ? 44 : 48,
                minWidth: 0,
                px: compact ? 0.5 : 1,
                gap: 0.5,
                borderRadius: 2,
                border: 1,
                borderColor: pressed ? tone.bg : "divider",
                bgcolor: pressed ? tone.bg : "transparent",
                color: pressed ? tone.fg : "text.primary",
                fontWeight: pressed ? 700 : 500,
                fontSize: "0.875rem",
                flexDirection: compact ? "row" : { xs: "column", sm: "row" },
                "&[aria-disabled=\"true\"]": { opacity: 0.55, cursor: "default" },
              };
            }}
          >
            {saving === d ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : DECISION_ICONS[d]}
            {decisionLabel(d)}
          </ButtonBase>
        );
      })}
    </Box>
  );
}
