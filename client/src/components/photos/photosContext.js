import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react";

// What every photo component shares, provided once above the pages (PhotosProvider):
//   urls    the link cache and batcher (libs/photoUrlStore)
//   queue   the upload queue (libs/photoUploadQueue)
//   events  { emit(event), subscribe(fn) }: "added" (a picture was saved) and "list"
//           (the plant's full list changed) so strips, lists and tables stay in step
//   openViewer({ userId, projectId, plantId, tag, photoId, photos?, opener? })
//   closeViewer()
// It is null outside the provider (some tests), and every photo component then renders nothing.
export const PhotosContext = createContext(null);

export const usePhotos = () => useContext(PhotosContext);

const noopSubscribe = () => () => {};
const emptyList = [];

export function useUploadTiles(projectId, plantId) {
  const photos = usePhotos();
  const all = useSyncExternalStore(photos?.queue.subscribe ?? noopSubscribe, photos?.queue.getAll ?? (() => emptyList));
  return all.filter((t) => t.projectId === projectId && t.plantId === plantId);
}

// The cached link entry for one picture, re-rendering when it changes.
export function useLinkEntry(ctx, size, photoId) {
  const photos = usePhotos();
  const urls = photos?.urls;
  useSyncExternalStore(urls?.subscribe ?? noopSubscribe, urls?.version ?? (() => 0));
  return urls?.get(ctx, size, photoId);
}

// handler({ kind: "added" | "list", projectId, plantId, ... }); the latest handler is always used.
export function usePhotoEvents(handler) {
  const photos = usePhotos();
  const ref = useRef(handler);
  ref.current = handler;
  const events = photos?.events;
  useEffect(() => (events ? events.subscribe((e) => ref.current(e)) : undefined), [events]);
}
