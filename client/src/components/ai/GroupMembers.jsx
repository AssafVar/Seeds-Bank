import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";
import CheckIcon from "@mui/icons-material/Check";
import usePagedList from "../../hooks/usePagedList";
import { bulkDecisions, getGroupPlants } from "../../services/serverCalls";
import { plantState, valueText } from "../../libs/aiGroups";
import { plantsWord } from "../../libs/aiPopulation";
import { bulkItems, bulkUndoItems, decisionLabel, describeBulkError } from "../../libs/selection";
import { focusRing } from "../../styles/offlineStyle";
import { decisionEdgeSx } from "../../styles/selectionStyle";
import PhotoThumb from "../photos/PhotoThumb.jsx";
import BulkBar from "../selection/BulkBar.jsx";
import { DecisionChip } from "../selection/parts.jsx";
import AiTag from "./AiTag.jsx";

const SERVER_PAGE = 100;
const UNDO_MS = 8000;

// One plant: its newest photo (opens the plant), a tick, its values, and whether they are confirmed.
function PlantTile({ plant, traits, userId, projectId, selected, onSelect, onOpen }) {
  const state = plantState(plant);
  const values = plant.values.map((v) => valueText(traits.find((t) => t.id === v.traitId), v.label)).join(" · ");
  return (
    <Box
      component="li"
      sx={[
        { position: "relative", minWidth: 0, p: 1, display: "flex", flexDirection: "column", gap: 0.75, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper" },
        Boolean(plant.decision) && decisionEdgeSx(plant.decision),
        selected && { outline: 2, outlineStyle: "solid", outlineColor: "primary.main" },
      ]}
    >
      <ButtonBase aria-label={`Open plant ${plant.tag}`} onClick={() => onOpen(plant.plantId)} sx={{ width: "100%", borderRadius: 1, ...focusRing }}>
        {plant.thumbPhotoId ? (
          <PhotoThumb userId={userId} projectId={projectId} photoId={plant.thumbPhotoId} size={120} radius={1} alt="" sx={{ width: "100%", height: "auto", aspectRatio: "1 / 1" }} />
        ) : (
          <Box component="span" sx={{ width: "100%", aspectRatio: "1 / 1", display: "grid", placeItems: "center", borderRadius: 1, bgcolor: "action.hover", color: "text.secondary", fontSize: "0.875rem" }}>No photo</Box>
        )}
      </ButtonBase>
      <Checkbox
        checked={selected}
        onChange={() => onSelect(plant)}
        inputProps={{ "aria-label": `Select plant ${plant.tag}` }}
        sx={{ position: "absolute", top: 4, left: 4, width: 44, height: 44, "& .MuiSvgIcon-root": { bgcolor: "background.paper", borderRadius: 0.5 } }}
      />
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, alignItems: "center" }}>
        <Typography sx={{ fontWeight: 700, fontFamily: "monospace", overflowWrap: "anywhere" }}>{plant.tag}</Typography>
        {plant.decision && <DecisionChip decision={{ decision: plant.decision }} />}
      </Box>
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{values}</Typography>
      <Box>
        {state === "ai" && <AiTag />}
        {state === "confirmed" && <Chip size="small" variant="outlined" icon={<CheckIcon />} label="Confirmed" />}
      </Box>
    </Box>
  );
}

// The plants of one group: tick some and mark them Keep, Maybe or Discard, or open one to see why.
//   traitIds   the traits the group key belongs to (sent back with it)
//   barHost    the element the bar of the ticked plants is put in, outside the table so it can stick to the screen
//   version    a new number reads the plants again (something changed in the plant sheet)
//   onOpenPlant(plantId, plantIds)   plantIds: the plants shown, in order, for Previous and Next
//   onChanged()                      decisions were saved: the counts on the groups changed
//   onUndone()                       they were taken back, perhaps after this group was closed: read everything again
export default function GroupMembers({ userId, projectId, populationId, traitIds, traits, groupKey, barHost, version, onOpenPlant, onChanged, onUndone, showToast, announce }) {
  const [selected, setSelected] = useState(() => new Set()); // plant ids
  const [bulk, setBulk] = useState({ busy: false, error: "", last: null });
  const busy = useRef(false);
  const live = useRef(true);
  const selectAllRef = useRef(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const read = (page, pageSize) => getGroupPlants(userId, projectId, populationId, { traitIds, key: groupKey, page, pageSize });
  const list = usePagedList({
    identity: `${projectId}|${populationId}|${traitIds.join(",")}|${groupKey}`,
    paramsKey: "",
    append: true,
    // A reload asks for everything that is open at once; the server gives at most 100 plants per page.
    fetchPage: async (page, size) => {
      if (size <= SERVER_PAGE) {
        const res = await read(page, size);
        return { items: res.items, total: res.totalCount };
      }
      const pages = await Promise.all(Array.from({ length: Math.ceil(size / SERVER_PAGE) }, (_, i) => read(i + 1, SERVER_PAGE)));
      return { items: pages.flatMap((p) => p.items ?? []).slice(0, size), total: pages[0].totalCount };
    },
  });
  const { reload, items, total } = list;

  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    reload();
  }, [version, reload]);

  // Only plants that are on screen can be ticked: one that left the group is let go.
  const chosen = items.filter((p) => selected.has(p.plantId));
  const allChosen = items.length > 0 && chosen.length === items.length;

  const toggle = (plant) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(plant.plantId)) next.add(plant.plantId);
      return next;
    });
  const clear = () => {
    setSelected(new Set());
    setBulk({ busy: false, error: "", last: null });
  };
  // The bar goes away with the selection, so focus moves to the button above the plants once it is enabled again.
  const [focusAsked, setFocusAsked] = useState(0);
  useEffect(() => {
    if (focusAsked) selectAllRef.current?.focus();
  }, [focusAsked]);
  const clearAndFocus = () => {
    clear();
    setFocusAsked((n) => n + 1);
  };

  const undo = async (changes) => {
    try {
      await bulkDecisions(userId, projectId, populationId, { items: bulkUndoItems(changes) });
      onUndone();
      showToast("Undone.", "success");
    } catch (err) {
      showToast("Could not undo. Nothing was changed. Try again from the group.", "error");
    }
  };

  const decide = async (decision) => {
    if (busy.current || chosen.length === 0) return;
    busy.current = true;
    const changes = chosen.map((p) => ({ plantId: p.plantId, prev: p.decision ?? null }));
    setBulk({ busy: true, error: "", last: decision });
    try {
      await bulkDecisions(userId, projectId, populationId, { items: bulkItems(changes.map((c) => c.plantId), decision) });
      const text = `${plantsWord(changes.length)} marked ${decisionLabel(decision)}.`;
      if (live.current) {
        clearAndFocus();
        reload();
      }
      onChanged();
      announce(`${text} Undo is available.`);
      showToast(text, "success", { label: "Undo", onClick: () => undo(changes) }, UNDO_MS);
    } catch (err) {
      if (live.current) setBulk({ busy: false, error: describeBulkError(err), last: decision });
    } finally {
      busy.current = false;
    }
  };

  if (list.status === "loading") return <LinearProgress aria-label="Loading plants" />;
  if (list.status === "error" && items.length === 0) {
    return (
      <Alert severity="error" action={<Button color="inherit" onClick={list.retry} sx={{ minHeight: 44 }}>Try again</Button>}>
        Could not load the plants of this group. Check your connection and try again.
      </Alert>
    );
  }
  if (items.length === 0) return <Alert severity="info">No plants are in this group any more.</Alert>;

  return (
    <>
    <Box sx={{ display: "grid", gap: 1.5, minWidth: 0 }}>
      {list.status === "error" && (
        <Alert severity="warning" action={<Button color="inherit" onClick={reload} sx={{ minHeight: 44 }}>Try again</Button>}>Could not refresh these plants. They may be out of date.</Alert>
      )}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
        <Button
          ref={selectAllRef}
          variant="outlined"
          disabled={bulk.busy}
          onClick={() => (allChosen ? clear() : setSelected(new Set(items.map((p) => p.plantId))))}
          sx={{ minHeight: 44, ...focusRing }}
        >
          {allChosen ? "Clear selection" : items.length < total ? `Select the ${items.length} shown` : `Select all ${items.length}`}
        </Button>
        <Typography variant="body2" color="text.secondary">Tick plants to mark them. Tap a photo to open the plant and see why.</Typography>
      </Box>
      <Box component="ul" aria-label="Plants in this group" aria-busy={list.refreshing} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.25, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))", lg: "repeat(4, minmax(0, 1fr))" } }}>
        {items.map((p) => (
          <PlantTile
            key={p.plantId}
            plant={p}
            traits={traits}
            userId={userId}
            projectId={projectId}
            selected={selected.has(p.plantId)}
            onSelect={toggle}
            onOpen={(id) => onOpenPlant(id, items.map((x) => x.plantId))}
          />
        ))}
      </Box>
      {list.moreError && <Alert severity="error">Could not load more plants. Try again.</Alert>}
      {items.length < total && (
        <Button onClick={list.loadMore} disabled={list.loadingMore} sx={{ minHeight: 44, justifySelf: "center" }}>
          {list.loadingMore ? "Loading…" : `Show more plants (${total - items.length} left)`}
        </Button>
      )}
    </Box>
      {chosen.length > 0 && barHost && createPortal(
        <BulkBar count={chosen.length} busy={bulk.busy} error={bulk.error} onDecide={decide} onClear={clearAndFocus} onRetry={() => decide(bulk.last)} aboveTabBar />,
        barHost
      )}
    </>
  );
}
