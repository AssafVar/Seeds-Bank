import React, { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LinkOutlinedIcon from "@mui/icons-material/LinkOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import usePlantPhotos from "../../hooks/usePlantPhotos";
import { MAX_PHOTOS_PER_PLANT, dayMonth, photoAlt, scorePhotoDate } from "../../libs/photos";
import { overlayChipSx, stripSx, thumbButtonSx } from "../../styles/photoStyle";
import { srOnlySx } from "../../styles/selectionStyle";
import NeedsSignalAlert from "../offline/NeedsSignalAlert.jsx";
import PhotoAddButton from "./PhotoAddButton.jsx";
import PhotoThumb from "./PhotoThumb.jsx";
import UploadTile from "./UploadTile.jsx";
import { usePhotos } from "./photosContext";

export const SCORE_TILE = 56;
const MAX = MAX_PHOTOS_PER_PLANT;

// The photo block of the running Score session: one camera button, the line saying what the picture
// will be linked to, and the row of this plant's photos. It never touches scoring: no save, no
// advance. Outside a PhotosProvider it renders nothing.
export default function ScorePhotoBlock(props) {
  return usePhotos() ? <ScorePhotoBlockInner {...props} /> : null;
}

// plant: the plant being scored; photoCount: how many saved photos the session knows it has;
// session: the id that marks this session's pictures in the queue; notice: info text for this plant;
// onPicked(): after files were chosen, returns true when it moved focus itself (typed traits).
function ScorePhotoBlockInner({ userId, projectId, plant, trait, date, photoCount = 0, session, notice = "", onPicked }) {
  const shared = usePhotos();
  const coarse = useMediaQuery("(pointer: coarse)");
  const offline = useConnectivity().status === "offline";
  const takenOn = scorePhotoDate(date);
  const p = usePlantPhotos({ userId, projectId, plantId: plant.plantId, tag: plant.tag, traitId: trait.id, takenOn, session, lazy: true, expected: photoCount });
  const button = useRef(null);
  // The plant whose button was tapped (and the room it had): a camera that returns after the session
  // moved on still files the picture under that plant.
  const target = useRef(null);
  const [tooMany, setTooMany] = useState("");
  const [fullTap, setFullTap] = useState("");

  const saved = p.photos;
  const ready = p.status === "ready";
  const count = Math.max(photoCount, ready ? saved.length : 0) + p.tiles.length;
  const full = count >= MAX;
  const failed = p.tiles.filter((t) => t.status === "failed");
  const waiting = p.tiles.filter((t) => t.status === "waiting");

  useEffect(() => {
    setTooMany("");
    setFullTap("");
  }, [plant.plantId]);

  useEffect(() => {
    saved.forEach((photo) => shared?.urls.seed({ userId, projectId }, "thumb", photo.photoId, photo.thumbUrl, photo.urlExpiresAt));
  }, [saved, shared, userId, projectId]);

  if (p.status === "gone") return <Alert severity="info">This plant is no longer available.</Alert>;

  const verb = coarse ? "Take" : "Add";
  const fullLine = saved.length >= MAX
    ? "This plant is full. Open a photo to delete one and make room."
    : failed.length > 0
      ? "Remove the failed photo to add another."
      : p.tiles.length > 0
        ? "A photo is still sending. Add another once it is saved."
        : "This plant is full. Open a photo to delete one and make room.";
  const label = full ? `${plant.tag} has ${MAX} of ${MAX} photos` : `${verb} photo of ${plant.tag}`;
  const name = full
    ? `${plant.tag} has ${MAX} of ${MAX} photos. This plant is full.`
    : `${verb} photo of ${plant.tag}. ${count} of ${MAX} photos. You stay on this plant.`;

  const onOpen = () => {
    target.current = { plantId: plant.plantId, tag: plant.tag, left: Math.max(0, MAX - count) };
    setTooMany("");
  };
  const onFiles = (files) => {
    const t = target.current ?? { plantId: plant.plantId, tag: plant.tag, left: Math.max(0, MAX - count) };
    if (t.left === 0) return;
    if (files.length > t.left) setTooMany(`Only ${t.left} more ${t.left === 1 ? "photo fits" : "photos fit"}. Added the first ${t.left}.`);
    p.addFiles(files.slice(0, t.left), { plantId: t.plantId, tag: t.tag });
    if (!onPicked?.()) button.current?.focus();
  };

  const openViewer = (photo, e) => shared.openViewer({ userId, projectId, plantId: plant.plantId, tag: plant.tag, photoId: photo.photoId, photos: saved, opener: e.currentTarget });
  const linkedName = (photo) => (photo.traitId === trait.id ? trait.name : "another trait");

  const skeletons = p.status === "loading" ? Math.min(3, photoCount) : 0;
  const showRow = saved.length > 0 || p.tiles.length > 0 || skeletons > 0;
  // While a picture retries by itself the words say so; the "No connection" text is for the final failure.
  const waitingMessage = (t) => (t?.key === "network" ? "Waiting for signal. Retrying…" : t?.message);
  const message = failed.length > 1 ? `${failed.length} photos did not upload. Retry them or remove them.` : failed[0]?.message ?? waitingMessage(waiting[waiting.length - 1]) ?? "";
  const retryable = failed.filter((t) => t.retry);

  return (
    <Box component="section" aria-label={`Photos of ${plant.tag}`} sx={{ display: "grid", gap: 1, minWidth: 0 }}>
      <PhotoAddButton
        ref={button}
        variant="outlined"
        capture={coarse}
        multiple={!coarse}
        disabled={full}
        ariaLabel={name}
        onOpen={onOpen}
        onDisabledTap={() => setFullTap(fullLine)}
        onFiles={onFiles}
        inputTestId="score-photo-input"
        fullWidth
        aria-describedby={full ? "score-photo-full" : undefined}
        sx={{
          minHeight: 56,
          justifyContent: "flex-start",
          textTransform: "none",
          fontWeight: 600,
          textAlign: "left",
          borderWidth: 2,
          borderStyle: full ? "dashed" : "solid",
          borderColor: full ? "divider" : "primary.main",
          color: full ? "text.secondary" : "primary.main",
          "&:hover": { borderWidth: 2, borderColor: full ? "divider" : "primary.main" },
          "&:focus-visible, &.Mui-focusVisible, &[aria-disabled=true]:focus-visible": { outline: "2px solid", outlineColor: (t) => t.palette.primary.main, outlineOffset: 2 },
        }}
        label={
          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1, flex: 1, minWidth: 0 }}>
            <Box component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{label}</Box>
            {(count > 0 || full) && <Chip aria-hidden="true" size="small" variant="outlined" label={`${count} of ${MAX}`} sx={{ flexShrink: 0 }} />}
          </Box>
        }
      />
      <Typography variant="caption" color="text.secondary" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        {`Photos are linked to ${trait.name}, ${dayMonth(takenOn)}.`}
      </Typography>
      <Box role="status" sx={srOnlySx}>{fullTap}</Box>

      {full && (
        <Typography id="score-photo-full" variant="body2" color="text.secondary" sx={{ display: "flex", gap: 0.75, alignItems: "flex-start" }}>
          <InfoOutlinedIcon fontSize="small" aria-hidden="true" />
          {fullLine}
        </Typography>
      )}

      {showRow && (
        <Box sx={{ ...stripSx, pb: 0.5, pr: 0 }} role="list" aria-label={`Photos of ${plant.tag}`}>
          {Array.from({ length: skeletons }, (_, i) => (
            <Box role="listitem" key={`s${i}`}><Skeleton variant="rounded" width={SCORE_TILE} height={SCORE_TILE} sx={{ borderRadius: 2 }} /></Box>
          ))}
          {saved.map((photo, i) => {
            const alt = photoAlt(plant.tag, i, saved.length, photo);
            return (
              <Box role="listitem" key={photo.photoId}>
                <Box
                  component="button"
                  type="button"
                  aria-label={photo.traitId != null ? `${alt}, linked to ${linkedName(photo)}` : alt}
                  onClick={(e) => openViewer(photo, e)}
                  sx={{ ...thumbButtonSx, width: SCORE_TILE, height: SCORE_TILE, borderRadius: 2, "&::after": { display: "none" } }}
                >
                  <PhotoThumb userId={userId} projectId={projectId} photoId={photo.photoId} size={SCORE_TILE} radius={2} alt={alt} preview={p.previews[photo.photoId]} />
                  {photo.traitId != null && (
                    <Box aria-hidden="true" data-testid="score-photo-link" sx={{ ...overlayChipSx, position: "absolute", left: 2, bottom: 2, minHeight: 16, px: 0.25 }}>
                      <LinkOutlinedIcon sx={{ fontSize: 12 }} />
                    </Box>
                  )}
                </Box>
              </Box>
            );
          })}
          {p.tiles.map((tile) => (
            <Box role="listitem" key={tile.id}><UploadTile tile={tile} size={SCORE_TILE} onRetry={p.retry} onRemove={p.remove} /></Box>
          ))}
        </Box>
      )}

      {p.status === "error" && offline && (
        <>
          <NeedsSignalAlert what="Photos" />
          <Typography variant="caption" color="text.secondary">Photos you take now are saved on this phone.</Typography>
        </>
      )}
      {p.status === "error" && !offline && (
        <Alert severity="error" action={<Button color="inherit" onClick={p.reload} sx={{ minHeight: 44 }}>Try again</Button>}>Could not load photos.</Alert>
      )}
      {message && (
        <Alert
          severity={failed.length > 0 ? "error" : "info"}
          action={
            failed.length > 0 ? (
              <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap", justifyContent: "flex-end" }}>
                {retryable.length > 0 && (
                  <Button color="inherit" onClick={() => retryable.forEach((t) => p.retry(t.id))} sx={{ minHeight: 44, fontWeight: 700 }}>{failed.length > 1 ? "Retry all" : "Retry"}</Button>
                )}
                <Button color="inherit" onClick={() => failed.forEach((t) => p.remove(t.id))} sx={{ minHeight: 44, fontWeight: 700 }}>{failed.length > 1 ? "Remove all" : "Remove"}</Button>
              </Box>
            ) : undefined
          }
        >
          {message}
        </Alert>
      )}
      {tooMany && <Alert severity="info" role="status">{tooMany}</Alert>}
      {notice && <Alert severity="info" role="status">{notice}</Alert>}
    </Box>
  );
}
