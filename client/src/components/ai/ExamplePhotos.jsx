import React, { useEffect, useMemo, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { getPlantPhotos } from "../../services/serverCalls";
import { sortPhotos } from "../../libs/photos";
import PhotoThumb from "../photos/PhotoThumb.jsx";

// Example photos for the options of a proposed trait. The proposal only names plants (examplePlantIds); the
// pictures come from this project's own photo calls, so a link or id written inside the proposal is never
// loaded. `plantIds` are plain strings; a plant that has no photo, or is gone, is left out.
export function useCoverPhotoIds({ userId, projectId, plantIds }) {
  const [covers, setCovers] = useState({});
  const asked = useRef(new Set());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const key = useMemo(() => [...new Set(plantIds)].sort().join("|"), [plantIds]);

  useEffect(() => {
    key
      .split("|")
      .filter(Boolean)
      .filter((id) => !asked.current.has(`${projectId}:${id}`))
      .forEach((plantId) => {
        asked.current.add(`${projectId}:${plantId}`);
        getPlantPhotos(userId, projectId, plantId)
          .then((list) => {
            const first = Array.isArray(list) ? sortPhotos(list)[0] : null;
            if (mounted.current && first?.photoId) setCovers((c) => ({ ...c, [plantId]: first.photoId }));
          })
          .catch(() => {
            // No example for this plant: the card still works without it.
          });
      });
  }, [key, userId, projectId]);
  return covers;
}

export default function ExamplePhotos({ userId, projectId, plantIds, covers, label, sampleSize }) {
  const ids = (plantIds ?? []).map((id) => covers[id]).filter(Boolean);
  if (ids.length === 0) return null;
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <Box role="group" aria-label={label} sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
        {ids.map((photoId, i) => (
          <PhotoThumb key={`${photoId}-${i}`} userId={userId} projectId={projectId} photoId={photoId} size={56} radius={1} alt="Example plant photo" />
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary">
        Examples from {ids.length} of {Number.isInteger(sampleSize) && sampleSize >= ids.length ? sampleSize : ids.length} sample {Number.isInteger(sampleSize) && sampleSize === 1 ? "plant" : "plants"}
      </Typography>
    </Box>
  );
}
