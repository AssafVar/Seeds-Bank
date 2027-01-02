import React from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import { UNSURE, groupTitle, missingLine } from "../../libs/aiGroups";
import { plantsWord } from "../../libs/aiPopulation";
import { focusRing } from "../../styles/offlineStyle";
import { DecisionCounts, GroupPhotos } from "./GroupParts.jsx";

// The groups as cards (mockup A): what the plants share, how many, a few photos, and the decisions so far.
// The unsure plants come last, in a dashed card.
function GroupCard({ group, traits, userId, projectId, note, onOpen }) {
  const unsure = group.key === UNSURE;
  return (
    <ButtonBase
      data-group={group.key}
      onClick={() => onOpen(group.key)}
      sx={{
        display: "flex", flexDirection: "column", alignItems: "stretch", justifyContent: "flex-start", gap: 1.25, p: 1.75, width: "100%", textAlign: "left",
        border: 1, borderStyle: unsure ? "dashed" : "solid", borderColor: "divider", borderRadius: 2, bgcolor: "background.paper",
        "&:hover": { borderColor: "primary.main" }, ...focusRing,
      }}
    >
      <Box component="span" sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
        {unsure && <HelpOutlineIcon aria-hidden="true" fontSize="small" sx={{ mt: 0.25 }} />}
        <Typography component="span" sx={{ flex: 1, minWidth: 0, fontWeight: 700, overflowWrap: "anywhere" }}>{groupTitle(group, traits)}</Typography>
        <Typography component="span" color="primary" sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>{plantsWord(group.plantCount)}</Typography>
      </Box>
      {note && <Typography component="span" variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{note}</Typography>}
      <GroupPhotos userId={userId} projectId={projectId} photoIds={group.previewPhotoIds} plantCount={group.plantCount} />
      <DecisionCounts counts={group.decisionCounts} />
    </ButtonBase>
  );
}

export default function GroupCards({ data, shown, userId, projectId, onOpen }) {
  const common = { traits: data.traits, userId, projectId, onOpen };
  return (
    <Box component="ul" aria-label="Groups" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" } }}>
      {shown.map((g) => (
        <Box component="li" key={g.key} sx={{ display: "flex" }}>
          <GroupCard group={g} note={g.confirmedCount > 0 ? `${g.confirmedCount} of ${g.plantCount} confirmed by you` : ""} {...common} />
        </Box>
      ))}
      {data.unsure.plantCount > 0 && (
        <Box component="li" sx={{ display: "flex" }}>
          <GroupCard group={{ ...data.unsure, key: UNSURE }} note={`No value yet for: ${missingLine(data.unsure, data.traits)}.`} {...common} />
        </Box>
      )}
    </Box>
  );
}
