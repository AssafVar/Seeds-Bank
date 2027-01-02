import React, { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import CloseIcon from "@mui/icons-material/Close";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import RuleOutlinedIcon from "@mui/icons-material/RuleOutlined";
import { HOME_AI_ROWS, aiHomeRows } from "../../libs/aiHome";
import { markSeen, readSeen, unmarkSeen } from "../../libs/aiSeen";
import { panelSx, sectionTitleSx } from "../../styles/appHomeStyle";
import { focusRing } from "../../styles/offlineStyle";
import Toast, { useToast } from "../common/Toast.jsx";

const ICONS = {
  approval: [FactCheckOutlinedIcon, "primary"],
  failed: [ErrorOutlineIcon, "error"],
  gaps: [RuleOutlinedIcon, "warning"],
  ready: [CheckCircleOutlineIcon, "primary"],
};

function ResultRow({ row, onOpen, onHide }) {
  const [Icon, color] = ICONS[row.kind];
  const approval = row.kind === "approval";
  return (
    <Box
      component="li"
      sx={{ display: "flex", alignItems: "center", borderBottom: 1, borderColor: "divider", "&:last-child": { borderBottom: 0 }, bgcolor: approval ? (t) => alpha(t.palette.primary.main, 0.12) : "transparent" }}
    >
      <Box
        component={RouterLink}
        to={row.to}
        onClick={onOpen}
        data-ai-result={row.id}
        sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 1.5, minHeight: 64, py: 1.25, pl: 2, pr: 0.5, color: "text.primary", textDecoration: "none", "&:hover": { bgcolor: "action.hover" }, ...focusRing }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
            <Icon fontSize="small" color={color} aria-hidden="true" />
            <Typography sx={{ fontWeight: 700 }}>{row.title}</Typography>
          </Box>
          <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{row.population}</Typography>
          <Typography variant="body2" color={approval ? "text.primary" : "text.secondary"} sx={{ overflowWrap: "anywhere" }}>
            {row.projectName} · {row.detail}
          </Typography>
          {approval && (
            <Box
              component="span"
              aria-hidden="true"
              sx={{ display: "inline-flex", alignItems: "center", mt: 1, minHeight: 36, px: 1.5, borderRadius: 1, bgcolor: "primary.main", color: "primary.contrastText", fontWeight: 600 }}
            >
              Check the traits
            </Box>
          )}
        </Box>
        <ChevronRightIcon fontSize="small" aria-hidden="true" />
      </Box>
      <IconButton aria-label={`Hide: ${row.title}, ${row.population}, ${row.projectName}`} onClick={onHide} sx={{ width: 44, height: 44, mr: 0.5, flexShrink: 0 }}>
        <CloseIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

// "From the AI" on Home: runs that wait for the breeder or have ended. A result leaves when it is opened or hidden
// (on this device only); a run waiting for approval leaves when it is answered or hidden. Nothing to show: no box.
export default function AiResults({ runs }) {
  const [seen, setSeen] = useState(readSeen);
  const [all, setAll] = useState(false);
  const { toast, showToast, closeToast } = useToast();
  const boxRef = useRef(null);
  // Where focus goes after the row under it went away: a run id, or "next" for whatever is there now.
  const wantFocus = useRef(null);

  const rows = aiHomeRows(runs, seen);
  useEffect(() => {
    const want = wantFocus.current;
    if (want === null) return;
    wantFocus.current = null;
    const box = boxRef.current;
    const links = [...(box?.querySelectorAll("[data-ai-result]") ?? [])];
    (links.find((l) => l.getAttribute("data-ai-result") === want) ?? box?.querySelector("h2"))?.focus();
  }, [seen]);

  const hide = (row) => {
    markSeen(row.id);
    wantFocus.current = "next";
    setSeen(readSeen());
    showToast("Hidden.", "success", {
      label: "Undo",
      onClick: () => {
        unmarkSeen(row.id);
        wantFocus.current = row.id;
        setSeen(readSeen());
      },
    });
  };

  const shown = all ? rows : rows.slice(0, HOME_AI_ROWS);
  return (
    <>
      {rows.length > 0 && (
        <Box component="section" ref={boxRef} aria-labelledby="home-ai" sx={{ ...panelSx, mt: 2.5, overflow: "hidden" }}>
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, px: 2, py: 1.25, borderBottom: 1, borderColor: "divider" }}>
            <Typography id="home-ai" variant="h2" tabIndex={-1} sx={sectionTitleSx}>From the AI</Typography>
            <Typography variant="body2" color="text.secondary">{rows.length} to look at</Typography>
          </Box>
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {shown.map((row) => (
              <ResultRow key={row.id} row={row} onOpen={row.kind === "approval" ? undefined : () => markSeen(row.id)} onHide={() => hide(row)} />
            ))}
          </Box>
          {rows.length > HOME_AI_ROWS && (
            <Button fullWidth onClick={() => setAll((v) => !v)} aria-expanded={all} sx={{ minHeight: 44, borderTop: 1, borderColor: "divider", borderRadius: 0 }}>
              {all ? "Show fewer" : `Show all ${rows.length}`}
            </Button>
          )}
        </Box>
      )}
      <Toast toast={toast} onClose={closeToast} />
    </>
  );
}
