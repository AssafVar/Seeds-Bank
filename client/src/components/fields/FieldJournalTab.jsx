import React, { useState } from "react";
import Box from "@mui/material/Box";
import Fab from "@mui/material/Fab";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import useFieldJournal from "../../hooks/useFieldJournal";
import PlantSheet from "../projects/PlantSheet.jsx";
import FieldSideCard from "./FieldSideCard.jsx";
import WorkLogComposer from "./WorkLogComposer.jsx";
import WorkLogFeed from "./WorkLogFeed.jsx";

const cardSx = { border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper", p: 2, minWidth: 0 };

// Journal tab: a composer, the feed and a side card. On phones the composer
// opens in a bottom sheet from a "Log work" button.
export default function FieldJournalTab({ userId, projectId, field, subFields, selectedSubId, onSelectSub, onOpenTab }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const [sheetOpen, setSheetOpen] = useState(false);
  const journal = useFieldJournal({ userId, projectId, fieldId: field.id, includeSubFields: subFields.length > 0 });

  const composer = (onDone) => (
    <WorkLogComposer
      userId={userId}
      projectId={projectId}
      fieldId={field.id}
      subFields={subFields}
      selectedSubId={selectedSubId}
      onSelectSub={onSelectSub}
      onCreated={(log) => {
        journal.add(log);
        if (onDone) onDone();
      }}
    />
  );
  const side = (
    <FieldSideCard
      field={field}
      subFields={subFields}
      selectedSubId={selectedSubId}
      onSelectSub={onSelectSub}
      onOpenTab={onOpenTab}
      totalHours={journal.totalHours}
      totalCost={journal.totalCost}
    />
  );
  const feed = (
    <Box sx={cardSx}>
      <Typography variant="h2" component="h2" sx={{ mb: 0.5 }}>
        Journal
      </Typography>
      <WorkLogFeed journal={journal} showField={subFields.length > 0} />
    </Box>
  );

  if (phone) {
    return (
      <Box sx={{ display: "grid", gap: 1.5, pb: 9 }}>
        {side}
        {feed}
        <Fab
          color="primary"
          variant="extended"
          onClick={() => setSheetOpen(true)}
          aria-label="Log work"
          sx={{ position: "fixed", right: 16, bottom: 80, zIndex: (t) => t.zIndex.appBar - 1, minHeight: 48 }}
        >
          <AddIcon sx={{ mr: 1 }} />
          Log work
        </Fab>
        <PlantSheet open={sheetOpen} title="Log work" titleId="log-work-title" onClose={() => setSheetOpen(false)}>
          {sheetOpen && composer(() => setSheetOpen(false))}
        </PlantSheet>
      </Box>
    );
  }

  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 330px", gap: 2, alignItems: "start" }}>
      <Box sx={{ display: "grid", gap: 1.5, minWidth: 0 }}>
        <Box sx={cardSx}>{composer()}</Box>
        {feed}
      </Box>
      {side}
    </Box>
  );
}
