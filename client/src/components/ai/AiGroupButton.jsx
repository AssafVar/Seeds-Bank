import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Button from "@mui/material/Button";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import useAiStatus from "../../hooks/useAiStatus";
import { plantedPopulations } from "../../libs/selection";
import PopulationMenu from "../selection/PopulationMenu.jsx";

export const aiPath = (projectId, populationId) =>
  `/app/projects/${encodeURIComponent(projectId)}/populations/${encodeURIComponent(populationId)}/ai`;

// "Group with AI" on the plants list: opens the AI page of a population (a menu when there are several).
// Hidden while the server's AI status is unknown or off, so nothing shows where AI is not available.
export default function AiGroupButton({ projectId, lines }) {
  const { enabled } = useAiStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const [anchor, setAnchor] = useState(null);
  const planted = plantedPopulations(lines);
  const count = planted.reduce((n, g) => n + g.items.length, 0);
  if (!enabled || count === 0) return null;
  const go = (id) => navigate(aiPath(projectId, id), { state: { from: `${location.pathname}${location.search}` } });
  const groups = planted.map((g) => ({ ...g, items: g.items.map((p) => ({ id: p.id, text: `${p.name} · ${p.plantCount} ${p.plantCount === 1 ? "plant" : "plants"}` })) }));
  return (
    <>
      <Button
        variant="outlined"
        startIcon={<AutoAwesomeOutlinedIcon />}
        aria-haspopup={count > 1 ? "menu" : undefined}
        onClick={(e) => (count === 1 ? go(planted[0].items[0].id) : setAnchor(e.currentTarget))}
        sx={{ minHeight: 44, width: { xs: "100%", md: "auto" } }}
      >
        Group with AI
      </Button>
      <PopulationMenu anchorEl={anchor} onClose={() => setAnchor(null)} groups={groups} onPick={(id) => { setAnchor(null); go(id); }} />
    </>
  );
}
