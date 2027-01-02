import React from "react";
import Box from "@mui/material/Box";
import usePlantPhotos from "../../hooks/usePlantPhotos";
import { photoAlt } from "../../libs/photos";
import { thumbButtonSx } from "../../styles/photoStyle";
import PhotoThumb from "./PhotoThumb.jsx";
import { usePhotos } from "./photosContext";

const SIZE = 64;

// A slim row of the plant's saved photos (about 64 px, no heading, no add tile, no library link) that stays
// pinned at the top of the plant sheet while AI suggestions are being checked. Tapping one opens the viewer.
// Outside a PhotosProvider, or for a plant with no saved photo, it renders nothing.
export default function PinnedPhotos(props) {
  return usePhotos() ? <PinnedInner {...props} /> : null;
}

function PinnedInner({ userId, projectId, plant }) {
  const shared = usePhotos();
  const p = usePlantPhotos({ userId, projectId, plantId: plant.plantId, tag: plant.tag });
  const saved = p.photos;
  if (p.status !== "ready" || saved.length === 0) return null;
  return (
    <Box role="list" aria-label="Photos of this plant, pinned" sx={{ display: "flex", gap: 1, overflowX: "auto", py: 1 }}>
      {saved.map((photo, i) => (
        <Box role="listitem" key={photo.photoId} sx={{ flexShrink: 0 }}>
          <Box
            component="button"
            type="button"
            aria-label={photoAlt(plant.tag, i, saved.length, photo)}
            onClick={(e) => shared.openViewer({ userId, projectId, plantId: plant.plantId, tag: plant.tag, photoId: photo.photoId, photos: saved, opener: e.currentTarget })}
            sx={{ ...thumbButtonSx, width: SIZE, height: SIZE, borderRadius: 2, "&::after": { display: "none" } }}
          >
            <PhotoThumb userId={userId} projectId={projectId} photoId={photo.photoId} size={SIZE} radius={2} alt={photoAlt(plant.tag, i, saved.length, photo)} preview={p.previews[photo.photoId]} />
          </Box>
        </Box>
      ))}
    </Box>
  );
}
