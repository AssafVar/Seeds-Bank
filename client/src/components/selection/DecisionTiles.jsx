import React from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import HighlightOffIcon from "@mui/icons-material/HighlightOff";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import UpdateIcon from "@mui/icons-material/Update";
import ViewListIcon from "@mui/icons-material/ViewList";
import { decidedCount, tileCounts } from "../../libs/selection";

const ICONS = { any: ViewListIcon, keep: CheckCircleOutlineIcon, maybe: HelpOutlineIcon, discard: HighlightOffIcon, undecided: RadioButtonUncheckedIcon, review: UpdateIcon };

// The decision summary and the filter in one: six toggle buttons, exactly one pressed.
export default function DecisionTiles({ ranking, show, onShow, isMobile }) {
  const tiles = tileCounts(ranking);
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography variant="body2" role="status" aria-live="off">
        {`${decidedCount(ranking.decisionCounts)} of ${ranking.plantCount} plants decided.`}
      </Typography>
      <Box role="group" aria-label="Show plants" sx={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(3, minmax(104px, 1fr))" : "repeat(6, auto)", justifyContent: isMobile ? "stretch" : "start", gap: 1 }}>
        {tiles.map((t) => {
          const Icon = ICONS[t.id];
          const pressed = show === t.id;
          const quiet = t.id === "review" && t.count === 0 && !pressed;
          return (
            <ButtonBase
              key={t.id}
              aria-pressed={pressed}
              onClick={() => !pressed && onShow(t.id)}
              sx={{
                minHeight: isMobile ? 56 : 44,
                minWidth: isMobile ? 104 : 0,
                px: 1.5,
                borderRadius: 2,
                border: 2,
                borderColor: pressed ? "primary.main" : "divider",
                bgcolor: pressed ? "primary.main" : "transparent",
                color: pressed ? "primary.contrastText" : quiet ? "text.secondary" : "text.primary",
                fontWeight: pressed ? 700 : 500,
                flexDirection: isMobile ? "column" : "row",
                gap: isMobile ? 0 : 1,
              }}
            >
              <Box component="span" sx={{ fontWeight: 700, fontSize: isMobile ? 18 : 15 }}>{t.count}</Box>
              <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 0.5, fontSize: isMobile ? 12 : 14 }}>
                <Icon sx={{ fontSize: 16 }} aria-hidden="true" />
                {t.label}
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
      {show === "review" && (
        <Typography variant="body2" color="text.secondary">
          Seeds-Bank notices new measurements, changed targets and new plants after you decided. It does not notice measurements that were edited or deleted.
        </Typography>
      )}
    </Box>
  );
}
