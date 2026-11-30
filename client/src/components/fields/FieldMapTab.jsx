import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import {
  createField,
  deleteField,
  updateFieldGeometry,
  updateFieldProperties,
} from "../../services/serverCalls";
import { hasMap, isContainerField } from "../../libs/fieldFormat.js";
import ManageSubFieldsMap from "../projects/ManageSubFieldsMap.jsx";
import ManageSubFieldsPanel from "../projects/ManageSubFieldsPanel.jsx";
import FieldWorkLogPanel from "./FieldWorkLogPanel.jsx";

// The Map (or Layout) tab: the sub-field editors, inline. The page mounts this
// tab only while it is active, so Leaflet measures a visible, sized box. The
// box has a fixed height from the medium breakpoint up; on phones the editor
// stacks (form, then map) and the page scrolls. Closing is the tab's job, so
// the editors get no Close button.
export default function FieldMapTab({ userId, projectId, field, subFields, replaceField, addSubField, removeSubField }) {
  if (!isContainerField(field)) {
    return (
      <Typography color="text.secondary">
        This field has no boundary to divide. Its planting data is on the Season &amp; data tab.
      </Typography>
    );
  }

  const handleCreate = async (payload) => {
    const created = await createField(userId, projectId, payload);
    if (created) addSubField(created);
    return created;
  };
  const handleGeometry = async (fieldId, body) => {
    const updated = await updateFieldGeometry(userId, projectId, fieldId, body);
    if (updated) replaceField(updated);
    return updated;
  };
  const handleProperties = async (fieldId, properties) => {
    const updated = await updateFieldProperties(userId, projectId, fieldId, properties);
    if (updated) replaceField(updated);
    return updated;
  };
  const handleDelete = async (fieldId) => {
    const ok = await deleteField(userId, projectId, fieldId);
    if (ok) removeSubField(fieldId);
    return ok;
  };

  const Editor = hasMap(field) ? ManageSubFieldsMap : ManageSubFieldsPanel;
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: { xs: "auto", md: "max(560px, calc(100vh - 280px))" },
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        bgcolor: "background.paper",
        overflow: { xs: "visible", md: "hidden" },
      }}
    >
      <Editor
        parentField={field}
        subFields={subFields}
        onCreate={handleCreate}
        onUpdateGeometry={handleGeometry}
        onUpdateProperties={handleProperties}
        onDelete={handleDelete}
        renderWorkLog={(id) => <FieldWorkLogPanel key={id} userId={userId} projectId={projectId} fieldId={id} />}
      />
    </Box>
  );
}
