import React from "react";
import Box from "@mui/material/Box";
import useFieldJournal from "../../hooks/useFieldJournal";
import WorkLogComposer from "./WorkLogComposer.jsx";
import WorkLogFeed from "./WorkLogFeed.jsx";

// The "Work log" tab of the map editors: the same composer and feed as the
// journal, scoped to one field (the selected sub-field).
export default function FieldWorkLogPanel({ userId, projectId, fieldId }) {
  const journal = useFieldJournal({ userId, projectId, fieldId, includeSubFields: false });
  return (
    <Box sx={{ display: "grid", gap: 2, p: 2 }}>
      <WorkLogComposer userId={userId} projectId={projectId} fieldId={fieldId} title="Log work" onCreated={journal.add} />
      <WorkLogFeed journal={journal} showField={false} emptyHint="Log hours to see labour cost for this sub-field." />
    </Box>
  );
}
