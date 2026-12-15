import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import useMediaQuery from "@mui/material/useMediaQuery";
import BrokenImageOutlinedIcon from "@mui/icons-material/BrokenImageOutlined";
import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import useAuth from "../../hooks/useAuth";
import { photoCountLabel } from "../../libs/photos";
import { overlayChipSx, thumbButtonSx } from "../../styles/photoStyle";
import { useLinkEntry, usePhotos } from "./photosContext";

// One shared observer: a thumbnail asks for its link only while it is on screen or
// within about a screen of it.
let sharedObserver = null;
const watchers = new Map();
function watch(el, callback) {
  if (typeof IntersectionObserver === "undefined") {
    callback(true);
    return () => {};
  }
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => entries.forEach((e) => watchers.get(e.target)?.(e.isIntersecting)),
      { rootMargin: "300px 0px" }
    );
  }
  watchers.set(el, callback);
  sharedObserver.observe(el);
  return () => {
    watchers.delete(el);
    sharedObserver?.unobserve(el);
  };
}

// A square thumbnail that fetches its own link when it comes into view. `preview` is a
// local picture (a data URL) shown until the server's thumbnail has loaded.
// No cover id, no provider: renders nothing.
export default function PhotoThumb({ userId, projectId, photoId, size, radius = 1, alt = "", preview = null, sx }) {
  const photos = usePhotos();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const boxRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [src, setSrc] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [retried, setRetried] = useState(false);
  const [failed, setFailed] = useState(false);
  const entry = useLinkEntry({ userId, projectId }, "thumb", photoId);

  useEffect(() => {
    if (!photos || !photoId || !boxRef.current) return undefined;
    return watch(boxRef.current, setVisible);
  }, [photos, photoId]);

  const urls = photos?.urls;
  useEffect(() => {
    if (!visible || !urls || !photoId) return undefined;
    return urls.register({ userId, projectId }, photoId, "thumb");
  }, [visible, urls, userId, projectId, photoId]);

  // A loaded picture keeps its link; a new link is taken only before it has loaded.
  useEffect(() => {
    if (entry?.status === "ok" && entry.url && !loaded && !failed) setSrc(entry.url);
  }, [entry, loaded, failed]);

  const onError = useCallback(async () => {
    if (retried) {
      setFailed(true);
      return;
    }
    setRetried(true);
    try {
      await urls.renew({ userId, projectId }, photoId, "thumb");
    } catch (e) {
      setFailed(true);
    }
  }, [retried, urls, userId, projectId, photoId]);

  if (!photos || !photoId) return null;
  const broken = failed || entry?.status === "missing" || entry?.status === "broken";

  return (
    <Box
      ref={boxRef}
      sx={{ position: "relative", width: size, height: size, flexShrink: 0, overflow: "hidden", borderRadius: radius, border: 1, borderColor: "divider", bgcolor: "action.hover", ...sx }}
    >
      {broken ? (
        <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "text.secondary" }}>
          <BrokenImageOutlinedIcon aria-hidden="true" sx={{ fontSize: Math.max(16, Math.round(size / 2.5)) }} />
        </Box>
      ) : (
        <>
          {!loaded && preview && <Box component="img" src={preview} alt="" sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
          {!loaded && !preview && <Skeleton variant="rectangular" animation={reduced ? false : "pulse"} width="100%" height="100%" sx={{ position: "absolute", inset: 0 }} />}
          {src && (
            <Box
              component="img"
              src={src}
              alt={alt}
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={onError}
              sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: loaded ? 1 : 0, transition: reduced ? "none" : "opacity 150ms" }}
            />
          )}
        </>
      )}
    </Box>
  );
}

// The cover thumbnail on a Select card or row and a Lines row: a button that opens the
// viewer at the cover, with the photo count laid over its corner. No photos: nothing.
export function CoverThumb({ plant, size = 56, radius = 1, badge = 11, tableCell = false }) {
  const photos = usePhotos();
  const { projectId } = useParams();
  const { activeUser } = useAuth() ?? {};
  const userId = activeUser?.userId;
  const tight = useMediaQuery("(max-width:359px)");
  const count = plant.photoCount ?? 0;
  if (!photos || !projectId || count < 1 || !plant.coverPhotoId) return null;
  if (tight && size >= 56) size = 48;
  const label = `Open photos of ${plant.tag}, ${photoCountLabel(count)}`;
  return (
    <Box
      component="button"
      type="button"
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        photos.openViewer({ userId, projectId, plantId: plant.plantId, tag: plant.tag, photoId: plant.coverPhotoId, opener: e.currentTarget });
      }}
      sx={{ ...thumbButtonSx, width: size, height: size, borderRadius: radius, mx: tableCell ? 0 : undefined }}
    >
      <PhotoThumb userId={userId} projectId={projectId} photoId={plant.coverPhotoId} size={size} radius={radius} alt="" />
      <Box aria-hidden="true" sx={{ ...overlayChipSx, position: "absolute", right: 2, bottom: 2, fontSize: badge, minHeight: badge + 6 }}>
        <PhotoLibraryOutlinedIcon sx={{ fontSize: badge + 1 }} />
        {count}
      </Box>
    </Box>
  );
}
