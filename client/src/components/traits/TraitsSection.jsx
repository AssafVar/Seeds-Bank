import React, { createRef, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useOutletContext, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Table from "@mui/material/Table";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import UnarchiveOutlinedIcon from "@mui/icons-material/UnarchiveOutlined";
import Toast, { useToast } from "../common/Toast.jsx";
import useProjectTraits from "../../hooks/useProjectTraits";
import useTargetEditing from "../../hooks/useTargetEditing";
import { createTrait, deleteTrait, updateTrait } from "../../services/serverCalls";
import { directionText, errorDetails, reorderPlan, traitDetails, traitToUpdateBody, typeName } from "../../libs/traits";
import TargetEditor from "./TargetEditor.jsx";
import TargetsGrid from "./TargetsGrid.jsx";
import TargetsSummary from "./TargetsSummary.jsx";
import TraitFormSheet from "./TraitFormSheet.jsx";
import TraitRemoveDialog from "./TraitRemoveDialog.jsx";

const STARTERS = [
  { name: "Fruit weight", type: "number", unit: "g", min: 5, max: 600, direction: "higher" },
  { name: "Vigour", type: "scale", direction: "higher", optionLabels: ["Weak", "Poor", "Average", "Good", "Very strong"] },
  { name: "Fruit colour", type: "category", optionLabels: ["Red", "Pink", "Yellow", "Orange"] },
];

const obsText = (n) => `${n} ${n === 1 ? "observation" : "observations"}`;
const iconSx = { width: 44, height: 44 };

function Skeletons() {
  return (
    <Box role="status" aria-label="Loading traits" sx={{ display: "grid", gap: 1 }}>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} variant="rounded" height={56} />
      ))}
    </Box>
  );
}

function EmptyTraits({ onStarter, onNew }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 4 }, textAlign: "center", borderRadius: 4 }}>
      <ScienceOutlinedIcon color="primary" sx={{ fontSize: 40 }} aria-hidden="true" />
      <Typography variant="h5" component="h2" sx={{ mt: 1 }}>
        No traits yet
      </Typography>
      <Typography color="text.secondary" sx={{ maxWidth: 520, mx: "auto", my: 1 }}>
        A trait is something you record on a plant, like fruit weight, vigour or fruit colour. Each project defines its own. Start with a common one or make your own.
      </Typography>
      <Box sx={{ display: "flex", gap: 1, justifyContent: "center", flexWrap: "wrap", my: 2 }}>
        {STARTERS.map((s) => (
          <Chip key={s.name} label={s.name} onClick={() => onStarter(s)} variant="outlined" sx={{ height: 44 }} />
        ))}
      </Box>
      <Button variant="contained" startIcon={<AddIcon />} onClick={onNew} sx={{ minHeight: 48 }}>
        Add a trait
      </Button>
    </Paper>
  );
}

// The project's traits: what is recorded on each plant. Archive keeps the
// history; delete removes it. The server enforces every rule.
export default function TraitsSection() {
  const { userId, projectId } = useOutletContext();
  const location = useLocation();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const { traits, setTraits, status, reload, retry } = useProjectTraits({ userId, projectId, includeArchived: true });
  const { toast, showToast, closeToast } = useToast();
  const [sheet, setSheet] = useState(null); // { mode, trait?, preset? }
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState("");
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [params, setParams] = useSearchParams();
  const [openPanels, setOpenPanels] = useState({});
  const [focusRequest, setFocusRequest] = useState(null);
  const toggleRefs = useRef({});
  const toggleRefFor = (id) => {
    if (!toggleRefs.current[id]) toggleRefs.current[id] = createRef();
    return toggleRefs.current[id];
  };
  const view = !isPhone && params.get("view") === "targets" ? "targets" : "traits";
  const setView = (next) => {
    const copy = new URLSearchParams(params);
    if (next === "targets") copy.set("view", "targets");
    else copy.delete("view");
    setParams(copy, { replace: true });
  };

  const active = traits.filter((t) => !t.archived);
  const archived = traits.filter((t) => t.archived);
  const replace = (saved) => setTraits((list) => list.map((t) => (t.id === saved.id ? saved : t)));
  const editing = useTargetEditing({
    userId,
    projectId,
    traits,
    setTraits,
    reload,
    showToast,
    announce: setAnnouncement,
  });

  // A name in the summary: open that trait's editor (phone) or focus its row (desktop).
  const openTarget = (trait) => {
    if (isPhone) {
      setOpenPanels((o) => ({ ...o, [trait.id]: true }));
      toggleRefFor(trait.id).current?.focus();
    } else {
      setView("targets");
      setFocusRequest({ id: trait.id, n: Date.now() });
    }
  };

  // Failures outside a form: say what happened, and refresh when the trait is gone.
  const fail = (err, fallback) => {
    const info = errorDetails(err, fallback);
    if (info.status === 404) {
      showToast("That trait no longer exists. The list was refreshed.", "error");
      reload();
      return "That trait no longer exists.";
    }
    const message = info.status === 403 ? "You do not have permission to change traits in this project." : info.message;
    showToast(message, "error");
    return message;
  };

  const create = async (body) => {
    const saved = await createTrait(userId, projectId, body);
    setTraits((list) => [...list, saved]);
    setSheet(null);
    showToast(`Trait “${saved.name}” added. It is now a column.`);
  };

  const edit = async (body) => {
    const saved = await updateTrait(userId, projectId, sheet.trait.id, body);
    replace(saved);
    setSheet(null);
    showToast(`Trait “${saved.name}” updated.`);
  };

  const setArchived = async (trait, value) => {
    const saved = await updateTrait(userId, projectId, trait.id, traitToUpdateBody(trait, { archived: value }));
    replace(saved);
    return saved;
  };

  const archive = async (trait) => {
    try {
      const saved = await setArchived(trait, true);
      setRemoving(null);
      showToast(`“${saved.name}” archived. History is kept.`, "success", { label: "Undo", onClick: () => restore(saved, true) });
    } catch (err) {
      setRemoveError(fail(err, "Could not archive the trait. Nothing was changed."));
      throw err;
    }
  };

  const restore = async (trait, fromUndo = false) => {
    try {
      const saved = await setArchived(trait, false);
      showToast(fromUndo ? `“${saved.name}” restored.` : `“${saved.name}” restored with its history.`);
    } catch (err) {
      fail(err, "Could not restore the trait. Nothing was changed.");
    }
  };

  const remove = async (trait, confirm) => {
    try {
      const result = await deleteTrait(userId, projectId, trait.id, { confirm });
      setTraits((list) => list.filter((t) => t.id !== trait.id));
      setRemoving(null);
      const n = result?.observationsDeleted ?? 0;
      showToast(n > 0 ? `“${trait.name}” and ${obsText(n)} deleted.` : `“${trait.name}” deleted.`);
    } catch (err) {
      if (errorDetails(err, "").code === "has_observations") {
        // Observations arrived since the list loaded: show the real count and the choice.
        const count = err.response.data.observationCount ?? 1;
        const latest = { ...trait, observationCount: count };
        setTraits((list) => list.map((t) => (t.id === trait.id ? latest : t)));
        setRemoving(latest);
        setRemoveError("This trait now has observations. Archive it, or confirm to delete them too.");
      } else {
        setRemoveError(fail(err, "Could not delete the trait. Nothing was changed."));
      }
      throw err;
    }
  };

  const move = async (trait, dir) => {
    const changes = reorderPlan(active, trait.id, dir);
    if (!changes.length) return;
    try {
      for (const { trait: t, displayOrder } of changes) {
        replace(await updateTrait(userId, projectId, t.id, traitToUpdateBody(t, { displayOrder })));
      }
      setTraits((list) => [...list].sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id));
      const position = active.findIndex((x) => x.id === trait.id) + dir + 1;
      setAnnouncement(`${trait.name} moved to position ${position}`);
    } catch (err) {
      fail(err, "Could not change the order. Nothing was changed.");
      reload();
    }
  };

  const openRemove = (trait) => {
    setRemoveError("");
    setRemoving(trait);
  };

  const orderButtons = (t, i) => (
    <>
      <IconButton aria-label={`Move ${t.name} up`} disabled={i === 0} onClick={() => move(t, -1)} sx={iconSx}>
        <KeyboardArrowUpIcon />
      </IconButton>
      <IconButton aria-label={`Move ${t.name} down`} disabled={i === active.length - 1} onClick={() => move(t, 1)} sx={iconSx}>
        <KeyboardArrowDownIcon />
      </IconButton>
    </>
  );

  const rowActions = (t) => (
    <>
      <IconButton aria-label={`Edit ${t.name}`} onClick={() => setSheet({ mode: "edit", trait: t })} sx={iconSx}>
        <EditOutlinedIcon fontSize="small" />
      </IconButton>
      <IconButton aria-label={`Archive or delete ${t.name}`} onClick={() => openRemove(t)} sx={iconSx}>
        <ArchiveOutlinedIcon fontSize="small" />
      </IconButton>
    </>
  );

  const table = (
    <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 3 }}>
      <Table size="small" aria-label="Traits">
        <TableHead>
          <TableRow>
            <TableCell>Order</TableCell>
            <TableCell>Trait</TableCell>
            <TableCell>Type</TableCell>
            <TableCell>Details</TableCell>
            <TableCell>Direction</TableCell>
            <TableCell>Observations</TableCell>
            <TableCell>
              <Box component="span" sx={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Actions</Box>
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {active.map((t, i) => (
            <TableRow key={t.id} hover>
              <TableCell sx={{ whiteSpace: "nowrap", pr: 0 }}>{orderButtons(t, i)}</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>{t.name}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{typeName(t.type)}</TableCell>
              <TableCell sx={{ maxWidth: 300 }} title={traitDetails(t)}>
                <Typography variant="body2" noWrap>{traitDetails(t)}</Typography>
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{directionText(t) || "—"}</TableCell>
              <TableCell>{t.observationCount}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>{rowActions(t)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );

  const cards = (
    <Box sx={{ display: "grid", gap: 1.5 }} role="list" aria-label="Traits">
      {active.map((t, i) => (
        <Paper key={t.id} variant="outlined" role="listitem" sx={{ p: 1.5, borderRadius: 3 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            {reordering && <Box sx={{ display: "flex" }}>{orderButtons(t, i)}</Box>}
            <Typography sx={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{t.name}</Typography>
            <Chip size="small" color="primary" variant="outlined" label={typeName(t.type)} />
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {[traitDetails(t), directionText(t)].filter(Boolean).join(" · ")}
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", mt: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{obsText(t.observationCount)}</Typography>
            {rowActions(t)}
          </Box>
          {!reordering && (
            <TargetEditor
              trait={t}
              editing={editing}
              open={Boolean(openPanels[t.id])}
              onToggle={(value) => setOpenPanels((o) => ({ ...o, [t.id]: value }))}
              toggleRef={toggleRefFor(t.id)}
            />
          )}
        </Paper>
      ))}
    </Box>
  );

  const archivedBlock = archived.length > 0 && (
    <Box sx={{ mt: 2 }}>
      <Button
        onClick={() => setArchivedOpen((o) => !o)}
        aria-expanded={archivedOpen}
        aria-controls="archived-traits"
        startIcon={archivedOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
        sx={{ minHeight: 44 }}
      >
        {`Archived traits (${archived.length})`}
      </Button>
      {archivedOpen && (
        <Box id="archived-traits" sx={{ display: "grid", gap: 1, mt: 1 }}>
          <Typography variant="body2" color="text.secondary">Hidden from entry and columns. Their history is kept on each plant. Archived traits are left out of ranking. Restore one to use its target again.</Typography>
          {archived.map((t) => (
            <Paper key={t.id} variant="outlined" sx={{ p: 1.5, display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", borderRadius: 3 }}>
              <Box sx={{ flex: 1, minWidth: 140 }}>
                <b>{t.name}</b> <Chip size="small" label={typeName(t.type)} /> <Chip size="small" label="Archived" />
                <Typography variant="body2" color="text.secondary">{`${obsText(t.observationCount)} kept`}</Typography>
              </Box>
              <Button startIcon={<UnarchiveOutlinedIcon />} onClick={() => restore(t)} aria-label={`Restore ${t.name}`} sx={{ minHeight: 44 }}>
                Restore
              </Button>
              <Button color="error" onClick={() => openRemove(t)} aria-label={`Delete ${t.name}`} sx={{ minHeight: 44 }}>
                Delete…
              </Button>
            </Paper>
          ))}
        </Box>
      )}
    </Box>
  );

  let content;
  if (status === "loading") content = <Skeletons />;
  else if (status === "error") {
    content = (
      <Alert severity="error" action={<Button color="inherit" onClick={retry} sx={{ minHeight: 44 }}>Retry</Button>}>
        Could not load the traits. Check your connection and try again.
      </Alert>
    );
  } else if (active.length === 0) {
    content = (
      <>
        <EmptyTraits onStarter={(preset) => setSheet({ mode: "new", preset })} onNew={() => setSheet({ mode: "new" })} />
        {archivedBlock}
      </>
    );
  } else {
    content = (
      <>
        {!isPhone && (
          <ToggleButtonGroup exclusive size="small" value={view} onChange={(e, v) => v && setView(v)} aria-label="View" sx={{ mb: 1.5 }}>
            <ToggleButton value="traits" sx={{ minHeight: 44, px: 2 }}>Traits</ToggleButton>
            <ToggleButton value="targets" sx={{ minHeight: 44, px: 2 }}>Targets</ToggleButton>
          </ToggleButtonGroup>
        )}
        <TargetsSummary traits={active} onOpen={openTarget} />
        {isPhone ? cards : view === "targets" ? <TargetsGrid traits={active} editing={editing} focusRequest={focusRequest} /> : table}
        {archivedBlock}
      </>
    );
  }

  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5, flexWrap: "wrap" }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="h6" component="h2">Traits</Typography>
          <Typography variant="body2" color="text.secondary">What you record on each plant in this project. Order sets the column order.</Typography>
        </Box>
        {isPhone && active.length > 1 && (
          <Button variant="outlined" aria-pressed={reordering} onClick={() => setReordering((r) => !r)} sx={{ minHeight: 44 }}>
            {reordering ? "Done reordering" : "Reorder"}
          </Button>
        )}
        {status === "ready" && active.length > 0 && (
          <Button
            variant="outlined"
            component={RouterLink}
            to={`/app/projects/${projectId}/score`}
            state={{ from: `${location.pathname}${location.search}` }}
            startIcon={<FactCheckOutlinedIcon />}
            sx={{ minHeight: 44 }}
          >
            Score plants
          </Button>
        )}
        {status === "ready" && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setSheet({ mode: "new" })} sx={{ minHeight: 44 }}>
            Add trait
          </Button>
        )}
      </Box>
      <Box role="status" aria-live="polite" sx={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
        {announcement}
      </Box>
      {content}

      {sheet && (
        <TraitFormSheet key={sheet.trait?.id ?? sheet.preset?.name ?? "new"} mode={sheet.mode} trait={sheet.trait} preset={sheet.preset} onClose={() => setSheet(null)} onSubmit={sheet.mode === "edit" ? edit : create} />
      )}
      {removing && (
        <TraitRemoveDialog
          key={`${removing.id}-${removing.observationCount}`}
          trait={removing}
          errorMessage={removeError}
          onClose={() => setRemoving(null)}
          onArchive={() => archive(removing)}
          onDelete={(confirm) => remove(removing, confirm)}
        />
      )}
      <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}
