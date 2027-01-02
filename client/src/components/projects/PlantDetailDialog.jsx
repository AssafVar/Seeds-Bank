import React, { useCallback, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import DialogModal from "../dialog/DialogModal.jsx";
import PhotoStrip from "../photos/PhotoStrip.jsx";
import PinnedPhotos from "../photos/PinnedPhotos.jsx";
import PlantTraitsSection from "../traits/PlantTraitsSection.jsx";
import PlantSheet from "./PlantSheet.jsx";
import { GenerationChip, ParentRemovedChip } from "./PedigreeChips.jsx";

// Plant sheet (right panel on desktop, bottom sheet on phones): pedigree
// read-only, then the project's traits to record and review. Changing a plant's
// parents or deleting it go through the page.
//
// `onNavigate(-1 | 1)` and `onSaveAndNext` move through the plants in the order
// of the table; `hasPrev` / `hasNext` say whether there is one that way. Without `onDelete` or `onEditParents`
// (a page that does not manage plants) those buttons are left out.
export default function PlantDetailDialog({
  plant,
  lineName,
  populationName,
  userId,
  projectId,
  traits = [],
  traitsStatus,
  onRetryTraits,
  traitsPath,
  resume,
  nextLabel,
  hasPrev,
  hasNext,
  onNavigate,
  onSaveAndNext,
  onRefresh,
  onStale,
  announce,
  showToast,
  onClose,
  onEditParents,
  onDelete,
}) {
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const onDirtyChange = useCallback((value) => setDirty(value), []);

  // Anything that would drop an unsaved entry asks first.
  const guarded = (action) => () => (dirty ? setLeaving(() => action) : action());
  const requestClose = guarded(onClose);

  const parentText = (parent) => (parent?.removed ? null : parent?.tag ?? "None");

  return (
    <>
      <PlantSheet
        open
        title={plant.tag}
        titleId="plant-detail-title"
        header={
          <>
            <GenerationChip label={plant.label} />
            <Box sx={{ flex: 1 }} />
            {onNavigate && (
              <>
                <IconButton onClick={guarded(() => onNavigate(-1))} disabled={!hasPrev} aria-label="Previous plant" sx={{ width: 44, height: 44 }}>
                  <ChevronLeftIcon />
                </IconButton>
                <IconButton onClick={guarded(() => onNavigate(1))} disabled={!hasNext} aria-label="Next plant" sx={{ width: 44, height: 44 }}>
                  <ChevronRightIcon />
                </IconButton>
              </>
            )}
          </>
        }
        onClose={requestClose}
        actions={onDelete &&
          <Button color="error" onClick={guarded(() => onDelete(plant))} sx={{ minHeight: 44 }}>
            Delete plant
          </Button>
        }
      >
        <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 2, rowGap: 1, alignItems: "center" }}>
          <Typography component="dt" color="text.secondary">Mother</Typography>
          <Typography component="dd" sx={{ m: 0 }}>
            {plant.mother?.removed ? <ParentRemovedChip onClick={onEditParents && guarded(() => onEditParents(plant))} /> : parentText(plant.mother)}
          </Typography>
          <Typography component="dt" color="text.secondary">Father</Typography>
          <Typography component="dd" sx={{ m: 0 }}>
            {plant.father?.removed ? <ParentRemovedChip onClick={onEditParents && guarded(() => onEditParents(plant))} /> : parentText(plant.father)}
          </Typography>
          <Typography component="dt" color="text.secondary">Line</Typography>
          <Typography component="dd" sx={{ m: 0 }}>{lineName}</Typography>
          <Typography component="dt" color="text.secondary">Population</Typography>
          <Typography component="dd" sx={{ m: 0 }}>{populationName}</Typography>
        </Box>
        {onEditParents && (plant.mother || plant.father) ? (
          <Box>
            <Button onClick={guarded(() => onEditParents(plant))} sx={{ minHeight: 44 }}>
              Edit parents
            </Button>
          </Box>
        ) : null}
        <PhotoStrip key={`photos-${plant.plantId}`} userId={userId} projectId={projectId} plant={plant} traits={traits} showToast={showToast} />
        {/* While AI suggestions wait for a decision a slim row of the photos stays pinned, so each one can be checked against them. */}
        {reviewing && (
          <Box sx={{ position: "sticky", top: -16, zIndex: 2, bgcolor: "background.paper", mx: -2, px: 2, borderBottom: 1, borderColor: "divider", order: -1 }}>
            <PinnedPhotos userId={userId} projectId={projectId} plant={plant} />
          </Box>
        )}
        <PlantTraitsSection
          key={plant.plantId}
          userId={userId}
          projectId={projectId}
          plant={plant}
          traits={traits}
          traitsStatus={traitsStatus}
          onRetryTraits={onRetryTraits}
          traitsPath={traitsPath}
          resume={resume}
          nextLabel={nextLabel}
          onSaveAndNext={onSaveAndNext}
          onDirtyChange={onDirtyChange}
          onRefresh={onRefresh}
          onStale={onStale}
          onReviewingChange={setReviewing}
          announce={announce}
          showToast={showToast}
        />
      </PlantSheet>
      <DialogModal
        isOpen={leaving !== null}
        title="Discard changes?"
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        destructive
        focusCancel
        onCancel={() => setLeaving(null)}
        onConfirm={() => {
          const action = leaving;
          setLeaving(null);
          action();
        }}
      >
        <Typography>The value you were entering for {plant.tag} will be lost.</Typography>
      </DialogModal>
    </>
  );
}
