import React, { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import Pagination from "@mui/material/Pagination";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { createField, getFields } from "../../services/serverCalls";
import { STATUS_CHIP_COLOR, statusLabel } from "../../libs/fieldStatus.js";
import FieldDrawingCanvas from "./FieldDrawingCanvas.jsx";
import FieldMapDrawing from "./FieldMapDrawing.jsx";
import ModalCloseButton from "../common/ModalCloseButton.jsx";
import { InlineSpinner } from "../common/Spinner.jsx";

const PAGE_SIZE = 12;

function FullScreenDialogHeader({ title, onClose }) {
  return (
    <Box
      sx={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        px: 3,
        py: 2,
        borderBottom: "1px solid",
        borderColor: "divider",
      }}
    >
      <ModalCloseButton onClick={onClose} floating={false} />
      <Typography variant="h6" sx={{ pl: 5 }}>
        {title}
      </Typography>
    </Box>
  );
}

// One top-level field. The whole card opens the field's notebook page, where
// renaming, deleting, the map, the journal and the season data live.
function TopLevelFieldCard({ field, subFields, projectId }) {
  const isContainer = field.plantSpacing == null;

  // Containers carry no planting data of their own - this is the only
  // summary of their sub-fields' progress visible from the list.
  const subFieldStatusCounts = isContainer
    ? subFields.reduce((acc, f) => {
        const status = f.status || "planning";
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {})
    : {};
  const subFieldTotalCapacity = isContainer ? subFields.reduce((sum, f) => sum + (f.totalCapacity || 0), 0) : 0;

  return (
    <Card variant="outlined">
      <CardActionArea
        component={RouterLink}
        to={`/app/projects/${encodeURIComponent(projectId)}/fields/${encodeURIComponent(field.id)}`}
        sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", p: 2, minHeight: 44 }}
      >
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle1" fontWeight="bold" sx={{ wordBreak: "break-word" }}>
            {field.name}
          </Typography>
          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap", mt: 0.5, mb: 0.5 }}>
            {isContainer ? (
              <Chip label="Container" size="small" />
            ) : (
              <Chip
                label={statusLabel(field.status)}
                size="small"
                color={STATUS_CHIP_COLOR[field.status] || "default"}
                variant={field.status && field.status !== "planning" ? "filled" : "outlined"}
              />
            )}
            {field.variety && <Chip label={field.variety} size="small" color="success" />}
          </Box>
          <Typography variant="body2" color="text.secondary">
            {isContainer
              ? `${field.area.toFixed(0)}m² boundary · ${subFields.length} sub-field${subFields.length === 1 ? "" : "s"}`
              : `${field.area.toFixed(1)}m² · ${field.totalCapacity} plants`}
          </Typography>
          {isContainer && subFields.length > 0 && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap", mt: 0.5 }}>
              <Typography variant="body2" color="text.secondary">
                {subFieldTotalCapacity} plants total
              </Typography>
              {Object.entries(subFieldStatusCounts).map(([status, count]) => (
                <Chip
                  key={status}
                  label={`${count} ${statusLabel(status).toLowerCase()}`}
                  size="small"
                  color={STATUS_CHIP_COLOR[status] || "default"}
                  variant="outlined"
                />
              ))}
            </Box>
          )}
        </Box>
        <ChevronRightIcon aria-hidden="true" color="action" />
      </CardActionArea>
    </Card>
  );
}

function FieldsListSkeleton() {
  return (
    <Stack spacing={2}>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} variant="rounded" height={92} />
      ))}
    </Stack>
  );
}

function FieldsList({ userId, projectId }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const [fields, setFields] = useState([]);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoadingFields, setIsLoadingFields] = useState(true);
  const [isAddingField, setIsAddingField] = useState(false);
  const [fieldName, setFieldName] = useState("");
  const [fieldVertices, setFieldVertices] = useState(null);
  const [fieldError, setFieldError] = useState("");
  // "map" draws a real-world GPS boundary; "canvas" draws the same
  // container concept locally, with no map at all - both submit through
  // handleCreateField, just with a different payload key.
  const [boundaryMode, setBoundaryMode] = useState("map");
  const [isCreatingField, setIsCreatingField] = useState(false);

  const goToPage = useCallback(
    (targetPage) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("page", String(targetPage));
        return next;
      });
    },
    [setSearchParams]
  );

  const loadFields = useCallback(async () => {
    setIsLoadingFields(true);
    const data = await getFields(userId, projectId, page, PAGE_SIZE);
    if (data) {
      setFields(data.items || []);
      setTotalPages(Math.max(1, data.totalPages || 1));
    }
    setIsLoadingFields(false);
  }, [userId, projectId, page]);

  useEffect(() => {
    loadFields();
  }, [loadFields]);

  const closeAddFieldDialog = () => {
    setIsAddingField(false);
    setFieldName("");
    setFieldVertices(null);
    setFieldError("");
    setBoundaryMode("map");
  };

  const handleCreateField = async () => {
    if (!fieldName) {
      setFieldError("Please enter a name");
      return;
    }
    if (!fieldVertices || fieldVertices.length < 3) {
      setFieldError("Draw and close a boundary with at least 3 points");
      return;
    }

    setIsCreatingField(true);
    const created = await createField(userId, projectId, {
      name: fieldName,
      shapeType: "polygon",
      ...(boundaryMode === "map" ? { geoVertices: fieldVertices } : { vertices: fieldVertices }),
    });
    setIsCreatingField(false);
    if (created) {
      closeAddFieldDialog();
      // New fields sort first (CreatedAt desc) - jump to page 1 so it's
      // immediately visible instead of landing wherever the current page
      // happens to be.
      if (page !== 1) {
        goToPage(1);
      } else {
        await loadFields();
      }
    } else {
      setFieldError("Failed to create field");
    }
  };

  // Every top-level field is a container - a boundary only, with sub-fields
  // (each carrying their own spacing/variety) added afterward via Manage
  // Sub-Fields. standaloneFields is kept only to still display fields
  // created before this model existed (they have their own spacing).
  const containerFields = fields.filter((f) => f.parentFieldId == null && f.plantSpacing == null);
  const standaloneFields = fields.filter((f) => f.parentFieldId == null && f.plantSpacing != null);
  const subFieldsByParent = fields.reduce((acc, f) => {
    if (f.parentFieldId != null) {
      (acc[f.parentFieldId] = acc[f.parentFieldId] || []).push(f);
    }
    return acc;
  }, {});
  const topLevelFields = [...containerFields, ...standaloneFields];

  const addFieldDialog = (
    <Dialog
      fullScreen
      open={isAddingField}
      onClose={closeAddFieldDialog}
      PaperProps={{ sx: { display: "flex", flexDirection: "column" } }}
    >
      <FullScreenDialogHeader title="Add Field" onClose={closeAddFieldDialog} />
      <Box sx={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
        <Box
          sx={{
            width: 360,
            flexShrink: 0,
            p: 3,
            overflowY: "auto",
            borderRight: "1px solid",
            borderColor: "divider",
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          <Typography variant="body2" color="text.secondary">
            Draw the outer boundary of the field{boundaryMode === "map" ? " on the map" : ""}. You'll be
            able to divide it into smaller sub-fields for planting afterward.
          </Typography>
          <ToggleButtonGroup
            exclusive
            value={boundaryMode}
            onChange={(e, value) => {
              if (!value) return;
              setBoundaryMode(value);
              setFieldVertices(null);
            }}
            size="small"
          >
            <ToggleButton value="map">Position on a map</ToggleButton>
            <ToggleButton value="canvas">Draw without a map</ToggleButton>
          </ToggleButtonGroup>
          <TextField
            label="Field name"
            fullWidth
            inputProps={{ maxLength: 100 }}
            value={fieldName}
            onChange={(e) => setFieldName(e.target.value)}
          />
          {fieldError && (
            <Typography variant="body2" color="error">
              {fieldError}
            </Typography>
          )}
          <Box sx={{ display: "flex", gap: 1 }}>
            <Button onClick={closeAddFieldDialog}>Cancel</Button>
            <Button variant="contained" onClick={handleCreateField} disabled={isCreatingField}>
              {isCreatingField ? <InlineSpinner size={20} /> : "Create"}
            </Button>
          </Box>
        </Box>
        <Box sx={{ flex: 1, minHeight: 0, display: "flex", p: 3 }}>
          {boundaryMode === "map" ? (
            <FieldMapDrawing onFinish={setFieldVertices} />
          ) : (
            <FieldDrawingCanvas onFinish={setFieldVertices} />
          )}
        </Box>
      </Box>
    </Dialog>
  );

  return (
    <Box sx={{ mt: 4 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 2 }}>
        <Typography variant="h5">Fields</Typography>
        <Button variant="contained" onClick={() => setIsAddingField(true)}>
          Add Field
        </Button>
      </Box>

      {isLoadingFields ? (
        <FieldsListSkeleton />
      ) : topLevelFields.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No fields yet. Add one to plan a planting layout.
        </Typography>
      ) : (
        <Stack spacing={2}>
          {topLevelFields.map((field) => (
            <TopLevelFieldCard key={field.id} field={field} subFields={subFieldsByParent[field.id] || []} projectId={projectId} />
          ))}
        </Stack>
      )}

      {!isLoadingFields && totalPages > 1 && (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 3 }}>
          <Pagination count={totalPages} page={page} onChange={(e, value) => goToPage(value)} color="primary" />
        </Box>
      )}

      {addFieldDialog}
    </Box>
  );
}

export default FieldsList;
