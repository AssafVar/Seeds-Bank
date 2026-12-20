import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePhotoEvents, usePhotos } from "../components/photos/photosContext";

const noopSubscribe = () => () => {};
const none = [];
export const ANNOUNCE_DELAY_MS = 400;

// What the Score session knows about photos, apart from the one plant on screen: this session's pictures
// in the shared queue (marked with `session`), how many were saved, what the plants now hold, and the
// words for the live region. The queue lives above the page, so none of this stops when the plant changes.
export default function useScorePhotos({ sessionId, projectId, trait, plants, onAnnounce }) {
  const shared = usePhotos();
  const all = useSyncExternalStore(shared?.queue.subscribe ?? noopSubscribe, shared?.queue.getAll ?? (() => none));
  const tiles = useMemo(() => all.filter((t) => t.session === sessionId), [all, sessionId]);
  const failed = useMemo(() => tiles.filter((t) => t.status === "failed"), [tiles]);
  const sending = tiles.length - failed.length;
  // Of those, the ones already kept on the phone: they send on their own, even after the app is closed.
  const kept = tiles.filter((t) => t.persisted && t.status !== "failed").length;

  const [addedCount, setAddedCount] = useState(0);
  const [counts, setCounts] = useState({}); // plantId -> saved photos, once the session has seen it change
  const [notices, setNotices] = useState({}); // plantId -> text
  const seen = useRef(new Set());
  const timers = useRef(new Set());
  const base = useRef(new Map());
  base.current = new Map(plants.map((p) => [p.plantId, p.photoCount ?? 0]));
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;
  const traitRef = useRef(trait);
  traitRef.current = trait;

  // Photo messages wait a moment so they never cut off the scoring one.
  const announceLater = useCallback((text) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      announceRef.current?.(text);
    }, ANNOUNCE_DELAY_MS);
    timers.current.add(id);
  }, []);
  useEffect(() => {
    const open = timers.current;
    return () => open.forEach(clearTimeout);
  }, []);

  usePhotoEvents((e) => {
    if (e.projectId !== projectId) return;
    if (e.kind === "list") {
      setCounts((c) => ({ ...c, [e.plantId]: e.photos.length }));
      return;
    }
    if (e.kind !== "added" || seen.current.has(e.photo.photoId)) return;
    seen.current.add(e.photo.photoId);
    setCounts((c) => ({ ...c, [e.plantId]: (c[e.plantId] ?? base.current.get(e.plantId) ?? 0) + 1 }));
    if (e.session !== sessionId) return;
    setAddedCount((n) => n + 1);
    const t = traitRef.current;
    announceLater(e.photo.traitId != null ? `Photo added to ${e.tag}, linked to ${t.name}` : `Photo added to ${e.tag}`);
    if (e.droppedTrait) {
      setNotices((n) => ({ ...n, [e.plantId]: `Saved without a trait link. ${t.name} ${e.droppedTrait === "trait_archived" ? "was archived." : "no longer exists."}` }));
    }
  });

  // A new failure is announced once.
  const failedBefore = useRef(0);
  useEffect(() => {
    if (failed.length > failedBefore.current) announceLater(`Upload failed: ${failed[failed.length - 1].short}`);
    failedBefore.current = failed.length;
  }, [failed, announceLater]);

  const countFor = useCallback((plant) => counts[plant.plantId] ?? plant.photoCount ?? 0, [counts]);
  const dismissNotices = useCallback((keepPlantId) => setNotices((n) => (Object.keys(n).some((k) => k !== keepPlantId) ? Object.fromEntries(Object.entries(n).filter(([k]) => k === keepPlantId)) : n)), []);
  const retryFailed = useCallback(() => failed.filter((t) => t.retry).forEach((t) => shared?.queue.retry(t.id)), [failed, shared]);

  const removeFailed = useCallback(() => failed.forEach((t) => shared?.queue.remove(t.id)), [failed, shared]);
  // What a closed tab would lose: pictures not yet safe on the phone. One kept on the phone (persisted) survives
  // a close, and a failed picture that cannot be retried (plant gone, not a photo) is final.
  const unsaved = tiles.filter((t) => !t.persisted && !(t.status === "failed" && !t.retry)).length;

  return { enabled: Boolean(shared), tiles, failed, sending, kept, unsaved, removeFailed, addedCount, countFor, notices, dismissNotices, retryFailed };
}
