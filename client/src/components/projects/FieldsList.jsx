import React, { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";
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
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import ViewListOutlinedIcon from "@mui/icons-material/ViewListOutlined";
import MapOutlinedIcon from "@mui/icons-material/MapOutlined";
import { createField, getFields } from "../../services/serverCalls";
import { STATUS_CHIP_COLOR, statusLabel } from "../../libs/fieldStatus.js";
import FieldDrawingCanvas from "./FieldDrawingCanvas.jsx";
import FieldMapDrawing from "./FieldMapDrawing.jsx";
import ModalCloseButton from "../common/ModalCloseButton.jsx";
import { InlineSpinner } from "../common/Spinner.jsx";
import FieldBoardView from "../fields/board/FieldBoardView.jsx";
import useFieldBoard from "../../hooks/useFieldBoard";
import { fieldPagePath, projectBoardRows } from "../../libs/fieldBoard.js";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const PAGE_SIZE = 12;
const BOARD_PAGE_SIZE = 20;
const EMPTY_TEXT = "No fields yet. Add one to plan a planting layout.";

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

// A project's fields: a season board (the default) or the card list, then
// Add Field, which opens the new field's page once it is created.
function FieldsList({ userId, projectId }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const view = searchParams.get("view") === "list" ? "list" : "season";
  const [today] = useState(() => new Date());
  const boardState = useFieldBoard({ userId, projectId, page, pageSize: BOARD_PAGE_SIZE, logLimit: 5, enabled: view === "season" });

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

  const changeView = (next) => {
    if (!next || next === view) return;
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      params.delete("page");
      if (next === "list") params.set("view", "list");
      else params.delete("view");
      return params;
    });
  };

  const loadFields = useCallback(async () => {
    if (view !== "list") return;
    setIsLoadingFields(true);
    const data = await getFields(userId, projectId, page, PAGE_SIZE);
    if (data) {
      setFields(data.items || []);
      setTotalPages(Math.max(1, data.totalPages || 1));
    }
    setIsLoadingFields(false);
  }, [userId, projectId, page, view]);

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
      // Straight to the new field, where its sub-fields are drawn.
      navigate(fieldPagePath(projectId, created.id, { tab: "map" }), {
        state: { notice: `${created.name || "Field"} created. Draw its sub-fields on the map.` },
      });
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
      {/* Phones stack the form above a tall map and the whole dialog scrolls;
          from md up the form is a 360px column beside the map. */}
      <Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: { xs: "column", md: "row" }, overflowY: { xs: "auto", md: "hidden" } }}>
        <Box
          sx={{
            width: { xs: "auto", md: 360 },
            flexShrink: 0,
            p: { xs: 2, md: 3 },
            overflowY: { md: "auto" },
            borderRight: { md: "1px solid" },
            borderBottom: { xs: "1px solid", md: "none" },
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
            aria-label="How to draw the boundary"
          >
            <ToggleButton value="map" sx={{ minHeight: 44 }}>Position on a map</ToggleButton>
            <ToggleButton value="canvas" sx={{ minHeight: 44 }}>Draw without a map</ToggleButton>
          </ToggleButtonGroup>
          <TextField
            label="Field name"
            fullWidth
            inputProps={{ maxLength: 100 }}
            value={fieldName}
            onChange={(e) => setFieldName(e.target.value)}
          />
          {fieldError && (
            <Typography variant="body2" color="error" role="alert">
              {fieldError}
            </Typography>
          )}
          <Box sx={{ display: "flex", gap: 1 }}>
            <Button onClick={closeAddFieldDialog} sx={{ minHeight: 44 }}>Cancel</Button>
            <NeedsSignalButton variant="contained" onClick={handleCreateField} disabled={isCreatingField} sx={{ minHeight: 44 }}>
              {isCreatingField ? <InlineSpinner size={20} /> : "Create"}
            </NeedsSignalButton>
          </Box>
        </Box>
        {/* A definite height on phones, so the map's height: 100% has something to fill. */}
        <Box sx={{ flex: { xs: "none", md: 1 }, height: { xs: "75vh", md: "auto" }, minHeight: { xs: 420, md: 0 }, display: "flex", p: { xs: 1.5, md: 3 } }}>
          {boundaryMode === "map" ? (
            <FieldMapDrawing onFinish={setFieldVertices} />
          ) : (
            <FieldDrawingCanvas onFinish={setFieldVertices} />
          )}
        </Box>
      </Box>
    </Dialog>
  );

  const emptyText = (
    <Typography variant="body2" color="text.secondary">
      {EMPTY_TEXT}
    </Typography>
  );

  return (
    <Box sx={{ mt: 3 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", mb: 2 }}>
        <Typography variant="h5" component="h2">
          Fields
        </Typography>
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(e, next) => changeView(next)} aria-label="Fields view">
          <ToggleButton value="season" sx={{ minHeight: 44, gap: 0.75, px: 1.5 }}>
            <CalendarMonthOutlinedIcon fontSize="small" aria-hidden="true" />
            Season
          </ToggleButton>
          <ToggleButton value="list" sx={{ minHeight: 44, gap: 0.75, px: 1.5 }}>
            <ViewListOutlinedIcon fontSize="small" aria-hidden="true" />
            List
          </ToggleButton>
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" onClick={() => setIsAddingField(true)} sx={{ minHeight: 44 }}>
          Add Field
        </Button>
      </Box>

      {view === "season" ? (
        <FieldBoardView
          state={boardState}
          rows={boardState.board ? projectBoardRows(boardState.board.items) : []}
          boardTitle="Season"
          boardLabel="Season board"
          workTitle="Recent work"
          page={page}
          onPageChange={goToPage}
          empty={
            <Box sx={{ textAlign: "center", py: 5, px: 2, border: 1, borderStyle: "dashed", borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}>
              <MapOutlinedIcon aria-hidden="true" color="primary" sx={{ fontSize: 40, mb: 1 }} />
              {emptyText}
            </Box>
          }
          today={today}
        />
      ) : isLoadingFields ? (
        <FieldsListSkeleton />
      ) : topLevelFields.length === 0 ? (
        emptyText
      ) : (
        <Stack spacing={2}>
          {topLevelFields.map((field) => (
            <TopLevelFieldCard key={field.id} field={field} subFields={subFieldsByParent[field.id] || []} projectId={projectId} />
          ))}
        </Stack>
      )}

      {view === "list" && !isLoadingFields && totalPages > 1 && (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 3 }}>
          <Pagination count={totalPages} page={page} onChange={(e, value) => goToPage(value)} color="primary" />
        </Box>
      )}

      {addFieldDialog}
    </Box>
  );
}

export default FieldsList;
