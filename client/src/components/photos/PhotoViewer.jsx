import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import IconButton from "@mui/material/IconButton";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import BrokenImageOutlinedIcon from "@mui/icons-material/BrokenImageOutlined";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import CloseIcon from "@mui/icons-material/Close";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { deletePlantPhoto, getPlantPhotos, updatePlantPhoto } from "../../services/serverCalls";
import { monthDay, photoAlt, sortPhotos, todayLocal } from "../../libs/photos";
import { errorDetails } from "../../libs/traits";
import useConnectivity from "../../hooks/useConnectivity";
import useProjectTraits from "../../hooks/useProjectTraits";
import { srOnlySx } from "../../styles/selectionStyle";
import { InlineSpinner } from "../common/Spinner.jsx";
import DialogModal from "../dialog/DialogModal.jsx";
import PhotoDetails from "./PhotoDetails.jsx";
import { usePhotos } from "./photosContext";

const REFRESH_MARGIN_MS = 15000;
const asMs = (photo) => {
  const ms = Date.parse(photo.urlExpiresAt);
  return Number.isFinite(ms) ? ms : Date.now() + 30000;
};
// Links are held per project, so two projects never share an entry.
const linkKey = (projectId, photoId) => `${projectId}|${photoId}`;
const formOf = (photo) => ({ takenOn: photo?.takenOn ?? "", caption: photo?.caption ?? "", traitId: photo?.traitId ?? null });
const sameForm = (a, b) => a.takenOn === b.takenOn && a.caption === b.caption && a.traitId === b.traitId;

const arrowSx = (side) => ({
  position: "absolute",
  top: "50%",
  [side]: 8,
  transform: "translateY(-50%)",
  width: 44,
  height: 44,
  bgcolor: (t) => `color-mix(in srgb, ${t.palette.background.paper} 85%, transparent)`,
  border: 1,
  borderColor: "divider",
  zIndex: 2,
  "&:hover": { bgcolor: "background.paper" },
});

// One picture of the track: a skeleton of the right shape, the thumbnail already on screen
// scaled up, then the display picture fading in over it. A loaded picture never asks for its link again.
function Slide({ photo, thumb, alt, link, mount, loaded, broken, offline = false, reduced, onLoaded, onError, onRetry }) {
  const ratio = photo.width && photo.height ? photo.width / photo.height : 4 / 3;
  return (
    <Box role="group" aria-roledescription="slide" aria-label={alt} sx={{ flex: "0 0 100%", scrollSnapAlign: "center", display: "grid", placeItems: "center", minWidth: 0, height: "100%", position: "relative" }}>
      {mount && (
        <Box sx={{ position: "relative", maxWidth: "100%", maxHeight: "100%", aspectRatio: String(ratio), height: "100%" }}>
          {broken && offline ? (
            // No signal is not a failure: a calm tile; the picture loads by itself when the signal is back.
            <Box data-testid="photo-needs-signal" sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", alignContent: "center", gap: 1, textAlign: "center", color: "text.secondary", p: 2 }}>
              <CloudOffOutlinedIcon sx={{ fontSize: 48 }} aria-hidden="true" />
              <Typography>This photo needs signal.</Typography>
            </Box>
          ) : broken ? (
            <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", alignContent: "center", gap: 1, textAlign: "center", color: "text.secondary", p: 2 }}>
              <BrokenImageOutlinedIcon sx={{ fontSize: 48 }} aria-hidden="true" />
              <Typography>Could not load this photo</Typography>
              <Button onClick={onRetry} sx={{ minHeight: 44 }}>Try again</Button>
            </Box>
          ) : (
            <>
              {!loaded && <Skeleton variant="rectangular" animation={reduced ? false : "pulse"} sx={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />}
              {!loaded && thumb && (
                <Box component="img" src={thumb} alt="" aria-hidden="true" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
              )}
              {link && (
                <Box
                  component="img"
                  referrerPolicy="no-referrer"
                  src={link}
                  alt={alt}
                  decoding="async"
                  onLoad={onLoaded}
                  onError={onError}
                  sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", opacity: loaded ? 1 : 0, transition: reduced ? "none" : "opacity 150ms" }}
                />
              )}
            </>
          )}
        </Box>
      )}
    </Box>
  );
}

// The full-size viewer for one plant's photos. Swipe, arrows and keys move through them;
// date, caption and trait link are edited here; a photo is deleted here.
export default function PhotoViewer({ userId, projectId, plantId, tag, photoId, photos: initial, onClose, onGone }) {
  const shared = usePhotos();
  const offline = useConnectivity().status === "offline";
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const { traits } = useProjectTraits({ userId, projectId, includeArchived: true });
  const ctx = useMemo(() => ({ userId, projectId }), [userId, projectId]);

  const [list, setList] = useState(() => ({ status: initial ? "ready" : "loading", photos: sortPhotos(initial) }));
  const [index, setIndex] = useState(() => Math.max(0, sortPhotos(initial).findIndex((p) => p.photoId === photoId)));
  const [form, setForm] = useState(() => formOf(sortPhotos(initial)[index]));
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [error, setError] = useState("");
  const [dateError, setDateError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteState, setDeleteState] = useState({ busy: false, error: "" });
  // photoId -> { url, expiresAt } for the display size; the list's own links are the start.
  const [links, setLinks] = useState(() => Object.fromEntries(sortPhotos(initial).map((p) => [linkKey(projectId, p.photoId), { url: p.url, expiresAt: asMs(p) }])));
  const [loaded, setLoaded] = useState(() => new Set());
  const [broken, setBroken] = useState(() => new Set());
  const [announcement, setAnnouncement] = useState("");
  const trackRef = useRef(null);
  const closeRef = useRef(null);
  const linkRef = useRef(null);
  const settling = useRef(false);
  const errors = useRef(new Map());

  // MUI's dialog focuses its own container when it opens; the first stop should be Close.
  useEffect(() => {
    const t = setTimeout(() => closeRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);

  const photos = list.photos;
  const photo = photos[index];
  const dirty = Boolean(photo) && !sameForm(form, formOf(photo));
  const latest = useRef({});
  latest.current = { index, dirty, photos, links };

  // ---- load ----
  const load = useCallback(async () => {
    setList((l) => ({ ...l, status: "loading" }));
    try {
      const got = sortPhotos(await getPlantPhotos(userId, projectId, plantId));
      const at = Math.max(0, got.findIndex((p) => p.photoId === photoId));
      setList({ status: "ready", photos: got });
      setIndex(at);
      setForm(formOf(got[at]));
    } catch (err) {
      if ([403, 404].includes(err?.response?.status)) onGone?.();
      else setList({ status: "error", photos: [] });
    }
  }, [userId, projectId, plantId, photoId, onGone]);
  useEffect(() => {
    if (!initial) load();
  }, [initial, load]);

  // Signal came back after the list could not be loaded without it: load it again by itself.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline) {
      if (list.status === "error") load();
      setBroken((b) => (b.size ? new Set() : b)); // pictures that could not load without signal try again
    }
    wasOffline.current = offline;
  }, [offline, list.status, load]);

  // Display links come with the list; they are the starting point.
  useEffect(() => {
    setLinks((prev) => {
      const next = { ...prev };
      photos.forEach((p) => {
        const k = linkKey(projectId, p.photoId);
        if (!next[k] || next[k].expiresAt < asMs(p)) next[k] = { url: p.url, expiresAt: asMs(p) };
      });
      return next;
    });
  }, [photos, projectId]);

  const publish = useCallback(
    (next) => {
      setList((l) => ({ ...l, photos: next }));
      shared?.events.emit({ kind: "list", projectId, plantId, photos: next });
    },
    [shared, projectId, plantId]
  );

  // Refresh links only for pictures about to mount that have not loaded, and only when the held
  // link is about to expire: the current picture and two each side, in one request.
  useEffect(() => {
    if (!shared || photos.length === 0) return undefined;
    const held = latest.current.links;
    const stale = (id) => !held[linkKey(projectId, id)] || held[linkKey(projectId, id)].expiresAt - Date.now() < REFRESH_MARGIN_MS;
    const ids = photos.slice(Math.max(0, index - 2), index + 3).map((p) => p.photoId).filter((id) => !loaded.has(id) && stale(id));
    if (ids.length === 0) return undefined;
    let cancelled = false;
    shared.urls
      .ensure(ctx, ids, "display", { force: true })
      .then((entries) => {
        if (cancelled) return;
        const gone = new Set();
        setLinks((prev) => {
          const next = { ...prev };
          entries.forEach((entry, i) => {
            if (entry?.status === "ok") next[linkKey(projectId, ids[i])] = { url: entry.url, expiresAt: entry.expiresAt };
            else if (entry?.status === "missing") gone.add(ids[i]);
          });
          return next;
        });
        if (gone.size) publish(latest.current.photos.filter((p) => !gone.has(p.photoId)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [index, photos, loaded, shared, ctx, projectId, publish]);

  // ---- moving ----
  const scrollTo = useCallback(
    (i, smooth = true) => {
      const el = trackRef.current;
      if (!el) return;
      settling.current = true;
      const left = i * el.clientWidth;
      if (el.scrollTo) el.scrollTo({ left, behavior: smooth && !reduced ? "smooth" : "auto" });
      else el.scrollLeft = left;
      setTimeout(() => {
        settling.current = false;
      }, 450);
    },
    [reduced]
  );
  useEffect(() => {
    scrollTo(latest.current.index, false);
  }, [list.status, scrollTo]);

  // The arrow that was pressed disappears at either end: keep the keys working by putting focus back in the viewer.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) closeRef.current?.focus();
  }, [index]);

  // A different picture: its own details. Saved edits are in the list by now.
  // Keyed on the id, not the object: saving replaces the photo with the server's copy and must
  // not wipe the "Saved" note it has just set.
  const shownId = photo?.photoId;
  useEffect(() => {
    setForm(formOf(latest.current.photos.find((p) => p.photoId === shownId)));
    setError("");
    setDateError("");
    setSavedNote(false);
  }, [shownId]);

  const save = useCallback(
    async (override) => {
      const values = override ?? form;
      if (!values.takenOn || values.takenOn > todayLocal()) {
        setDateError("Pick a date up to today.");
        return false;
      }
      setDateError("");
      setError("");
      setSaving(true);
      try {
        const updated = await updatePlantPhoto(userId, projectId, plantId, photo.photoId, {
          takenOn: values.takenOn,
          caption: values.caption.trim() === "" ? null : values.caption,
          traitId: values.traitId,
        });
        publish(photos.map((p) => (p.photoId === updated.photoId ? updated : p)));
        setForm(formOf(updated));
        setSavedNote(true);
        setTimeout(() => setSavedNote(false), 2000);
        setAnnouncement("Photo saved");
        return true;
      } catch (err) {
        const info = errorDetails(err, "");
        if (info.code === "trait_not_found") setError("That trait no longer exists. Pick another or unlink.");
        else if (info.code === "trait_archived") setError("That trait is archived and cannot be linked. Pick another.");
        else if (info.status === 404 && !info.code) {
          setError("This photo was already deleted.");
          const rest = photos.filter((p) => p.photoId !== photo.photoId);
          publish(rest);
          setIndex((i) => Math.min(i, Math.max(0, rest.length - 1)));
        } else if (info.status === 400 && info.field === "takenOn") setDateError("Pick a date up to today.");
        else setError("Could not save changes. Try again.");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [form, userId, projectId, plantId, photo, photos, publish]
  );

  const goTo = useCallback(
    async (target, { fromScroll = false } = {}) => {
      const { index: at, dirty: isDirty, photos: all } = latest.current;
      if (target < 0 || target >= all.length || target === at) return;
      if (isDirty && !(await save())) {
        if (fromScroll) scrollTo(at);
        return;
      }
      setIndex(target);
      if (!fromScroll) scrollTo(target);
      setAnnouncement(`Photo ${target + 1} of ${all.length}`);
    },
    [save, scrollTo]
  );

  const onScroll = () => {
    const el = trackRef.current;
    if (!el || settling.current || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== latest.current.index) goTo(i, { fromScroll: true });
  };

  const requestClose = async () => {
    if (dirty && !(await save())) return;
    onClose();
  };

  const onKeyDown = (e) => {
    const t = e.target.tagName;
    if (t === "INPUT" || t === "TEXTAREA" || t === "SELECT" || e.target.isContentEditable) return;
    if (e.key === "ArrowLeft") goTo(index - 1);
    else if (e.key === "ArrowRight") goTo(index + 1);
    else if (e.key === "Home") goTo(0);
    else if (e.key === "End") goTo(photos.length - 1);
    else return;
    e.preventDefault();
  };

  const unlink = async () => {
    const values = { ...form, traitId: null };
    setForm(values);
    if (await save(values)) setTimeout(() => linkRef.current?.focus(), 0);
  };

  const confirmDelete = async () => {
    setDeleteState({ busy: true, error: "" });
    try {
      try {
        await deletePlantPhoto(userId, projectId, plantId, photo.photoId);
      } catch (err) {
        if (err?.response?.status !== 404) throw err;
      }
      // The server decides the new cover: take the list from it rather than guess.
      let fresh;
      try {
        fresh = sortPhotos(await getPlantPhotos(userId, projectId, plantId));
      } catch (e) {
        fresh = photos.filter((p) => p.photoId !== photo.photoId);
      }
      publish(fresh);
      setDeleting(false);
      setDeleteState({ busy: false, error: "" });
      setAnnouncement("Photo deleted");
      if (fresh.length === 0) {
        onClose();
        setTimeout(() => document.querySelector("[data-photo-add]")?.focus(), 50);
      } else {
        const next = Math.min(index, fresh.length - 1);
        setIndex(next);
        setTimeout(() => scrollTo(next, false), 0);
      }
    } catch (err) {
      setDeleteState({ busy: false, error: "Could not delete the photo. Nothing was changed." });
    }
  };

  const renew = async (id) => {
    try {
      const [entry] = await shared.urls.ensure(ctx, [id], "display", { force: true });
      if (entry?.status === "ok") setLinks((prev) => ({ ...prev, [linkKey(projectId, id)]: { url: entry.url, expiresAt: entry.expiresAt } }));
      else setBroken((b) => new Set(b).add(id));
    } catch (e) {
      setBroken((b) => new Set(b).add(id));
    }
  };
  const onImageError = (id) => {
    const n = (errors.current.get(id) ?? 0) + 1;
    errors.current.set(id, n);
    if (n === 1) renew(id);
    else setBroken((b) => new Set(b).add(id));
  };
  const retryImage = (id) => {
    errors.current.set(id, 0);
    setBroken((b) => {
      const next = new Set(b);
      next.delete(id);
      return next;
    });
    renew(id);
  };

  // The thumbnail the strip or list already fetched: shown scaled up while the large picture loads.
  const thumbOf = (p) => {
    const t = shared?.urls.get(ctx, "thumb", p.photoId);
    return t?.status === "ok" && t.url ? t.url : p.thumbUrl;
  };
  const alt = (p, i) => photoAlt(tag, i, photos.length, p);
  const cover = index === 0;

  // ---- render ----
  let body;
  if (list.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading photos" sx={{ p: 2, display: "grid", gap: 1, flex: 1 }}>
        <Skeleton variant="rectangular" height={240} />
        <Skeleton width="60%" />
      </Box>
    );
  } else if (list.status === "error") {
    body = (
      <Box sx={{ p: 2 }}>
        {offline ? (
          <Alert severity="info" variant="outlined" role="note" icon={<CloudOffOutlinedIcon fontSize="inherit" />} sx={{ alignItems: "center", color: "text.primary" }}>
            Photos need signal to load.
          </Alert>
        ) : (
          <Alert severity="error" action={<Button color="inherit" onClick={load} sx={{ minHeight: 44 }}>Try again</Button>}>Could not load photos.</Alert>
        )}
      </Box>
    );
  } else if (!photo) {
    body = <Typography sx={{ p: 2 }}>No photos left.</Typography>;
  } else {
    body = (
      <Box sx={{ display: "flex", flexDirection: phone ? "column" : "row", flex: 1, minHeight: 0 }}>
        <Box sx={{ position: "relative", bgcolor: "background.default", height: phone ? "55vh" : "auto", flex: phone ? "0 0 auto" : 1, minWidth: 0, minHeight: phone ? undefined : 320, alignSelf: "stretch" }}>
          <Box
            ref={trackRef}
            onScroll={onScroll}
            sx={{ display: "flex", position: "absolute", inset: 0, overflowX: "auto", scrollSnapType: "x mandatory", touchAction: "pan-x pinch-zoom", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}
          >
            {photos.map((p, i) => {
              const l = links[linkKey(projectId, p.photoId)];
              const near = Math.abs(i - index) <= 1;
              const usable = l && (loaded.has(p.photoId) || l.expiresAt - Date.now() >= REFRESH_MARGIN_MS);
              return (
                <Slide
                  key={p.photoId}
                  photo={p}
                  thumb={thumbOf(p)}
                  alt={alt(p, i)}
                  mount={near}
                  link={near && usable ? l.url : null}
                  loaded={loaded.has(p.photoId)}
                  broken={broken.has(p.photoId)}
                  offline={offline}
                  reduced={reduced}
                  onLoaded={() => setLoaded((s) => new Set(s).add(p.photoId))}
                  onError={() => onImageError(p.photoId)}
                  onRetry={() => retryImage(p.photoId)}
                />
              );
            })}
          </Box>
          {index > 0 && (
            <IconButton aria-label="Previous photo" onClick={() => goTo(index - 1)} sx={arrowSx("left")}><ChevronLeftIcon /></IconButton>
          )}
          {index < photos.length - 1 && (
            <IconButton aria-label="Next photo" onClick={() => goTo(index + 1)} sx={arrowSx("right")}><ChevronRightIcon /></IconButton>
          )}
        </Box>
        <Box sx={{ flex: phone ? 1 : "0 0 320px", overflowY: "auto", borderLeft: phone ? 0 : 1, borderTop: phone ? 1 : 0, borderColor: "divider", minHeight: 0 }}>
          <PhotoDetails
            photo={photo}
            form={form}
            onForm={setForm}
            traits={traits}
            dirty={dirty}
            saving={saving}
            savedNote={savedNote}
            error={error}
            dateError={dateError}
            isCover={cover}
            onSave={() => save()}
            onCancel={() => {
              setForm(formOf(photo));
              setError("");
              setDateError("");
            }}
            onUnlink={unlink}
            onDelete={() => setDeleting(true)}
            showDelete={!phone}
            linkRef={linkRef}
          />
        </Box>
      </Box>
    );
  }

  return (
    <>
      <Dialog
        open
        onClose={requestClose}
        fullScreen={phone}
        maxWidth={false}
        onKeyDown={onKeyDown}
        aria-labelledby="photo-viewer-title"
        PaperProps={{ sx: phone ? { display: "flex", flexDirection: "column" } : { width: 960, maxWidth: "calc(100vw - 32px)", height: "80vh", display: "flex", flexDirection: "column" } }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 1, minHeight: 56, borderBottom: 1, borderColor: "divider", flexShrink: 0 }}>
          <IconButton autoFocus ref={closeRef} aria-label="Close photo viewer" onClick={requestClose} sx={{ width: 44, height: 44 }}><CloseIcon /></IconButton>
          <Typography id="photo-viewer-title" variant="h6" component="h2" noWrap sx={{ fontFamily: "monospace", fontWeight: 700, minWidth: 0 }}>{tag}</Typography>
          <Typography variant="body2" color="text.secondary" aria-live="polite" sx={{ whiteSpace: "nowrap" }}>
            {photo ? `${index + 1} of ${photos.length}` : ""}
          </Typography>
          <Box sx={{ flex: 1 }} />
          {photo && (
            <IconButton aria-label="Delete photo" onClick={() => setDeleting(true)} disabled={saving} sx={{ width: 44, height: 44 }}>
              {saving ? <InlineSpinner size={20} /> : <DeleteOutlineIcon />}
            </IconButton>
          )}
        </Box>
        {body}
        <Box role="status" sx={srOnlySx}>{announcement}</Box>
      </Dialog>
      {photo && (
        <DialogModal
          isOpen={deleting}
          title="Delete this photo?"
          confirmLabel="Delete photo"
          needsSignal
          destructive
          focusCancel
          busy={deleteState.busy}
          error={deleteState.error}
          onCancel={() => {
            setDeleting(false);
            setDeleteState({ busy: false, error: "" });
          }}
          onConfirm={confirmDelete}
        >
          <Typography>{`This permanently deletes the photo of ${tag} from ${monthDay(photo.takenOn)}. This cannot be undone.`}</Typography>
        </DialogModal>
      )}
    </>
  );
}
