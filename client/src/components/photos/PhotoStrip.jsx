import React, { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LinkOutlinedIcon from "@mui/icons-material/LinkOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import usePlantPhotos from "../../hooks/usePlantPhotos";
import { MAX_PHOTOS_PER_PLANT, photoAlt } from "../../libs/photos";
import { overlayChipSx, stripSx, thumbButtonSx, TILE } from "../../styles/photoStyle";
import { srOnlySx } from "../../styles/selectionStyle";
import PhotosNeedSignalNote from "./PhotosNeedSignalNote";
import PhotoAddButton from "./PhotoAddButton.jsx";
import PhotoThumb from "./PhotoThumb.jsx";
import UploadTile from "./UploadTile.jsx";
import { usePhotos } from "./photosContext";

const failedMessage = (n) => `${n} photos did not upload. Retry them or remove them.`;

// The "Photos" section of the plant sheet: a strip of 96 px tiles (add, saved photos, pictures
// on their way), the counter, and every upload message. Tapping a photo opens the viewer.
// Outside a PhotosProvider it renders nothing.
export default function PhotoStrip(props) {
  return usePhotos() ? <PhotoStripInner {...props} /> : null;
}

function PhotoStripInner({ userId, projectId, plant, traits = [], showToast }) {
  const shared = usePhotos();
  const coarse = useMediaQuery("(pointer: coarse)");
  // Offline is not an error: no red Alert next to the neutral Offline chip.
  const offline = useConnectivity().status === "offline";
  const p = usePlantPhotos({ userId, projectId, plantId: plant.plantId, tag: plant.tag });
  const [announcement, setAnnouncement] = useState("");
  const addTile = useRef(null);
  const failedBefore = useRef(0);

  const saved = p.photos;
  const ready = p.status === "ready";
  // Pictures on their way hold a slot, so the breeder is never surprised by "plant is full".
  const count = (ready ? saved.length : plant.photoCount ?? 0) + p.tiles.length;
  const full = ready && count >= MAX_PHOTOS_PER_PLANT;
  const failed = p.tiles.filter((t) => t.status === "failed");
  const waiting = p.tiles.filter((t) => t.status === "waiting");

  // Links that came with the list are fresh: the thumbnails need no request.
  useEffect(() => {
    saved.forEach((photo) => shared?.urls.seed({ userId, projectId }, "thumb", photo.photoId, photo.thumbUrl, photo.urlExpiresAt));
  }, [saved, shared, userId, projectId]);

  useEffect(() => {
    if (p.added) setAnnouncement(`Photo added to ${plant.tag}`);
  }, [p.added, plant.tag]);
  useEffect(() => {
    if (failed.length > failedBefore.current) setAnnouncement(`Upload failed: ${failed[failed.length - 1].short}`);
    failedBefore.current = failed.length;
  }, [failed]);

  if (p.status === "gone") {
    return (
      <Box component="section" aria-labelledby="photos-heading">
        <Typography id="photos-heading" component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>Photos</Typography>
        <Alert severity="info" sx={{ mt: 1 }}>This plant is no longer available.</Alert>
      </Box>
    );
  }

  const left = Math.max(0, MAX_PHOTOS_PER_PLANT - count);
  const onFiles = (files) => {
    if (left === 0) return;
    if (files.length > left) showToast?.(`Only ${left} more ${left === 1 ? "photo fits" : "photos fit"}. Added the first ${left}.`, "info");
    p.addFiles(files.slice(0, left));
    addTile.current?.focus();
  };

  const openViewer = (photo, e) => shared.openViewer({ userId, projectId, plantId: plant.plantId, tag: plant.tag, photoId: photo.photoId, photos: saved, opener: e.currentTarget });
  const traitName = (id) => traits.find((t) => t.id === id)?.name ?? "Trait";

  const empty = ready && saved.length === 0 && p.tiles.length === 0;
  const message = failed.length > 1 ? failedMessage(failed.length) : failed[0]?.message ?? waiting[waiting.length - 1]?.message ?? "";
  const messageSeverity = failed.length > 0 ? "error" : "info";
  const counter = full ? `${MAX_PHOTOS_PER_PLANT} of ${MAX_PHOTOS_PER_PLANT}, full` : `${ready ? count : "..."} of ${MAX_PHOTOS_PER_PLANT}`;

  return (
    <Box component="section" aria-labelledby="photos-heading" sx={{ display: "grid", gap: 1, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <Typography id="photos-heading" component="h3" variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }}>Photos</Typography>
        <Box aria-live="polite">
          <Chip
            size="small"
            label={counter}
            aria-label={`${ready ? count : "Unknown number"} of ${MAX_PHOTOS_PER_PLANT} photos`}
            variant={full ? "filled" : "outlined"}
            color={full ? "primary" : "default"}
          />
        </Box>
      </Box>
      <Box role="status" sx={srOnlySx}>{announcement}</Box>

      {empty ? (
        <Box sx={{ display: "grid", gap: 1, justifyItems: "stretch", textAlign: "center", border: 1, borderColor: "divider", borderRadius: 3, p: 2 }}>
          <ImageOutlinedIcon aria-hidden="true" sx={{ fontSize: 32, mx: "auto", color: "text.secondary" }} />
          <Typography>No photos yet</Typography>
          {coarse ? (
            <>
              <PhotoAddButton variant="primary" ref={addTile} label="Take a photo" ariaLabel={`Add photo to ${plant.tag}`} capture multiple={false} onFiles={onFiles} inputTestId="photo-input" />
              <PhotoAddButton variant="text" label="Choose from library" onFiles={onFiles} inputTestId="photo-library-input" />
            </>
          ) : (
            <Box sx={{ display: "flex", justifyContent: "center" }}>
              <PhotoAddButton variant="outlined" ref={addTile} label="Add a photo" ariaLabel={`Add photo to ${plant.tag}`} onFiles={onFiles} inputTestId="photo-input" />
            </Box>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 12 }}>Up to 5 photos per plant.</Typography>
        </Box>
      ) : (
        <>
          <Box sx={stripSx} role="list" aria-label="Photos">
            <Box role="listitem">
              <PhotoAddButton
                ref={addTile}
                label={full ? `${MAX_PHOTOS_PER_PLANT} of ${MAX_PHOTOS_PER_PLANT}` : "Add photo"}
                ariaLabel={full ? `${MAX_PHOTOS_PER_PLANT} of ${MAX_PHOTOS_PER_PLANT} photos, this plant is full` : `Add photo to ${plant.tag}`}
                capture={coarse}
                multiple={!coarse}
                disabled={full}
                onFiles={onFiles}
                inputTestId="photo-input"
              />
            </Box>
            {p.status === "loading" && [0, 1, 2].map((i) => (
              <Box role="listitem" key={i}><Skeleton variant="rounded" width={TILE} height={TILE} sx={{ borderRadius: 3 }} /></Box>
            ))}
            {saved.map((photo, i) => (
              <Box role="listitem" key={photo.photoId}>
                <Box component="button" type="button" aria-label={photoAlt(plant.tag, i, saved.length, photo)} onClick={(e) => openViewer(photo, e)} sx={{ ...thumbButtonSx, width: TILE, height: TILE, borderRadius: 3, "&::after": { display: "none" } }}>
                  <PhotoThumb userId={userId} projectId={projectId} photoId={photo.photoId} size={TILE} radius={3} alt={photoAlt(plant.tag, i, saved.length, photo)} preview={p.previews[photo.photoId]} />
                  {i === 0 && <Box sx={{ ...overlayChipSx, position: "absolute", top: 4, left: 4 }}>Cover</Box>}
                  {photo.traitId != null && (
                    <Box sx={{ ...overlayChipSx, position: "absolute", left: 4, bottom: 4, right: 4, maxHeight: 30, overflow: "hidden", fontWeight: 600, alignItems: "flex-start" }}>
                      <LinkOutlinedIcon sx={{ fontSize: 12, mt: "1px" }} aria-hidden="true" />
                      <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", textAlign: "left", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{traitName(photo.traitId)}</Box>
                    </Box>
                  )}
                </Box>
              </Box>
            ))}
            {p.tiles.map((tile) => (
              <Box role="listitem" key={tile.id}><UploadTile tile={tile} onRetry={p.retry} onRemove={p.remove} /></Box>
            ))}
          </Box>
          {coarse && !full && (
            <Box>
              <PhotoAddButton variant="text" label="Choose from library" onFiles={onFiles} inputTestId="photo-library-input" />
            </Box>
          )}
        </>
      )}

      {full && (
        <Typography variant="body2" color="text.secondary" sx={{ display: "flex", gap: 0.75, alignItems: "flex-start" }}>
          <InfoOutlinedIcon fontSize="small" aria-hidden="true" />
          {saved.length >= MAX_PHOTOS_PER_PLANT
            ? "This plant has 5 photos, the most it can hold. Delete one to add another."
            : failed.length > 0
              ? "Remove the failed photo to add another."
              : "A photo is still waiting to send. Add another once it is saved."}
        </Typography>
      )}
      {p.status === "error" && (offline || p.needsSignal) && <PhotosNeedSignalNote offline={offline} onRetry={p.reload} />}
      {p.status === "error" && !offline && !p.needsSignal && (
        <Alert severity="error" action={<Button color="inherit" onClick={p.reload} sx={{ minHeight: 44 }}>Try again</Button>}>Could not load photos.</Alert>
      )}
      {message && <Alert severity={messageSeverity}>{message}</Alert>}
    </Box>
  );
}
