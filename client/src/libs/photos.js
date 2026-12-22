// Pure helpers for plant photos: choosing and shrinking a picture on the phone,
// the error codes the server answers with, and small formatters.
// The server decides what is allowed; this only saves a round trip and words the answers.

export const MAX_PHOTOS_PER_PLANT = 5;
export const MAX_LONG_EDGE = 1600;
export const JPEG_QUALITY = 0.8;
export const JPEG_QUALITY_RETRY = 0.6;
export const REENCODE_OVER_BYTES = 1.5 * 1024 * 1024;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
// A picture is shrunk before it is sent, so the original may be large; beyond this it is not opened at all.
export const MAX_INPUT_BYTES = 40 * 1024 * 1024;

const EXTENSIONS = { jpg: "jpeg", jpeg: "jpeg", png: "png", webp: "webp", heic: "heic", heif: "heic" };
const MIME_TYPES = { "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heic" };

// "jpeg" | "png" | "webp" | "heic" | null. The MIME type first; the extension when the
// type is empty (some Android pickers).
export function imageKind(file) {
  const type = (file?.type ?? "").toLowerCase();
  if (type) return MIME_TYPES[type] ?? null;
  const ext = /\.([a-z0-9]+)$/i.exec(file?.name ?? "")?.[1]?.toLowerCase();
  return (ext && EXTENSIONS[ext]) || null;
}

// Long edge at most `max`; never upscale. Whole pixels.
export function fitWithin(width, height, max = MAX_LONG_EDGE) {
  const long = Math.max(width, height);
  if (!(long > 0) || long <= max) return { width, height };
  const scale = max / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export class PhotoPrepareError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // unsupported_type | heic_unsupported | cannot_read
  }
}

// ---- Errors: one table for the copy of every upload failure ----
// short: the words on the failed tile. message: the line under the strip.
// retry: the tile offers Retry. auto: tries again by itself (up to 3 times).
export const UPLOAD_ERRORS = {
  invalid_image: { short: "Not a photo", message: "That file is not a photo the app can use. Try a different picture.", retry: false },
  unsupported_type: { short: "Not a photo", message: "Use a JPEG, PNG or WebP photo.", retry: false },
  heic_unsupported: {
    short: "Can't read HEIC",
    message: "This browser cannot open HEIC pictures. On an iPhone, choose Most Compatible in Settings > Camera > Formats, or take the photo from the app.",
    retry: false,
  },
  input_too_large: { short: "Too big", message: "That file is too large to open here (over 40 MB). Choose a smaller picture.", retry: false },
  cannot_read: { short: "Can't read", message: "Could not read that picture. Try taking it again.", retry: false },
  image_too_large: { short: "Too many pixels", message: "That picture is too large (over 24 megapixels). Choose a smaller one.", retry: false },
  file_too_large: { short: "Too big", message: "That picture is over 8 MB even after shrinking. Choose a smaller one.", retry: false },
  photo_limit: { short: "Plant is full", message: "This plant already has 5 photos. Delete one to add another.", retry: false },
  quota_exceeded: { short: "Project is full", message: "This project has reached its limit of 2,000 photos. Delete photos you no longer need.", retry: false },
  account_photo_limit: { short: "Account is full", message: "Your account has reached its limit of 10,000 photos. Delete photos you no longer need.", retry: false },
  image_busy: {
    short: "Busy",
    message: "The server is busy processing pictures. Trying again in a moment.",
    exhausted: "The server is still busy. Try again in a minute.",
    retry: true,
    auto: true,
  },
  upload_in_progress: {
    short: "Waiting",
    message: "Another photo is still being processed. Yours is next.",
    exhausted: "Still busy. Try again in a minute.",
    retry: true,
    auto: true,
  },
  rate_limited: { short: "Slow down", message: "You are sending photos faster than allowed. Continuing in {n} seconds.", exhausted: "You are sending photos faster than allowed. Try again in a minute.", retry: true, auto: true },
  uploads_disabled: { short: "Paused", message: "Photo uploads are switched off right now. Your picture is kept here. Try again later.", retry: true },
  photo_id_conflict: { short: "Failed", message: "Something went wrong saving that photo. Try again.", retry: true },
  network: {
    short: "No signal",
    message: "No connection. Your picture is kept here. Retry when you have signal.",
    retry: true,
    auto: true,
    backoffMs: [4000, 10000, 20000],
  },
  // The trait was archived or deleted by someone else. The queue drops the link and sends the picture once more; these
  // only show if that second send fails the same way.
  trait_archived: { short: "Not saved", message: "Could not save the photo. Its trait was archived. Try again.", retry: true },
  trait_not_found: { short: "Not saved", message: "Could not save the photo. Its trait no longer exists. Try again.", retry: true },
  plant_gone: { short: "Plant gone", message: "This plant no longer exists.", retry: false },
  failed: { short: "Failed", message: "Could not save the photo. Your picture is kept here.", retry: true },
};

export const MAX_AUTO_RETRIES = 3;
const DEFAULT_RETRY_MS = { image_busy: 5000, upload_in_progress: 2000, rate_limited: 5000 };

// Turns whatever an upload threw into { key, short, message, exhausted, retry, auto, delayMs }.
// Client-side failures carry `code` (PhotoPrepareError); server ones come from axios.
export function describeUploadError(err, attempt = 0) {
  const key = uploadErrorKey(err);
  const entry = UPLOAD_ERRORS[key] ?? UPLOAD_ERRORS.failed;
  let delayMs = null;
  if (entry.auto) {
    const header = Number(err?.response?.headers?.["retry-after"]);
    const fromServer = Number.isFinite(header) && header > 0 ? Math.min(header, 120) * 1000 : null;
    delayMs = entry.backoffMs ? entry.backoffMs[Math.min(attempt, entry.backoffMs.length - 1)] : fromServer ?? DEFAULT_RETRY_MS[key] ?? 5000;
  }
  const message = entry.message.replace("{n}", String(Math.ceil((delayMs ?? 5000) / 1000)));
  return { key, short: entry.short, message, exhausted: entry.exhausted ?? entry.message, retry: entry.retry, auto: Boolean(entry.auto), delayMs };
}

function uploadErrorKey(err) {
  if (err instanceof PhotoPrepareError) return err.code;
  const res = err?.response;
  if (!res) return err?.code === "ERR_CANCELED" ? "failed" : "network";
  const code = typeof res.data?.code === "string" ? res.data.code : null;
  if (code && UPLOAD_ERRORS[code]) return code;
  if (res.status === 413) return "file_too_large";
  if (res.status === 429) return "rate_limited"; // no body code: the 20-a-minute limit
  // A proxy or gateway in front of a busy or restarting server answers without our body (the dev
  // proxy answers 500 while the API is down): wait and try again, like image_busy. Retries are capped,
  // so a server that keeps failing still ends up asking the person.
  if (res.status >= 500) return "image_busy";
  if (res.status === 403 || res.status === 404) return "plant_gone";
  return "failed";
}

// ---- Dates ----
// The date a photo taken in a Score session is filed under: the session's date, so it matches the
// values scored in that session (and what step 9 will match on). One place to change: return
// todayLocal() instead to file it under the day the picture was really taken.
export const scorePhotoDate = (sessionDate) => sessionDate;

export function todayLocal(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const parseDay = (iso) => {
  const [y, m, d] = String(iso ?? "").split("-").map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
};
// Fixed month names: the locale data differs between engines ("Sep" or "Sept").
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "12 Dec"
export function dayMonth(iso) {
  const d = parseDay(iso);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : "";
}
// "Dec 12" (the delete copy)
export function monthDay(iso) {
  const d = parseDay(iso);
  return d ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : "";
}
// "Dec 12, 09:41"
export function addedAt(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

export function formatBytes(bytes) {
  if (!(bytes >= 0)) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---- Lists ----
// Oldest first, ties by id: the same order as the server, so the first is the cover.
export function sortPhotos(photos) {
  return [...(photos ?? [])].sort((a, b) => {
    const t = String(a.createdAt).localeCompare(String(b.createdAt));
    return t !== 0 ? t : String(a.photoId).localeCompare(String(b.photoId));
  });
}

export function summarizePhotos(photos) {
  const sorted = sortPhotos(photos);
  return { photoCount: sorted.length, coverPhotoId: sorted[0]?.photoId ?? null };
}

export function photoAlt(tag, index, total, photo) {
  const base = `Plant ${tag}, photo ${index + 1} of ${total}, ${dayMonth(photo.takenOn)}`;
  return photo.caption ? `${base}: ${photo.caption}` : base;
}

export const photoCountLabel = (n) => `${n} ${n === 1 ? "photo" : "photos"}`;

// ---- Choosing and shrinking a picture ----
// Decodes (applying the camera's rotation), scales so the long edge is at most 1600,
// writes a JPEG at 0.8 (0.6 once if it is over 1.5 MB). Throws PhotoPrepareError.
// A picture that cannot be decoded is never sent as it is: the original would carry the
// camera's location and time. Nothing is uploaded for GIF, SVG or other types.
export async function prepareImage(file) {
  const kind = imageKind(file);
  if (!kind) throw new PhotoPrepareError("unsupported_type");
  if (file.size > MAX_INPUT_BYTES) throw new PhotoPrepareError("input_too_large");
  let decoded;
  try {
    decoded = await decode(file);
  } catch (e) {
    throw new PhotoPrepareError(kind === "heic" ? "heic_unsupported" : "cannot_read");
  }
  try {
    const { width, height } = fitWithin(decoded.width, decoded.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(decoded.source, 0, 0, width, height);
    let blob = await toBlob(canvas, JPEG_QUALITY);
    if (blob && blob.size > REENCODE_OVER_BYTES) blob = (await toBlob(canvas, JPEG_QUALITY_RETRY)) ?? blob;
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new PhotoPrepareError("cannot_read");
    return { blob, width, height };
  } finally {
    decoded.release();
  }
}

// createImageBitmap first (twice: it sometimes fails once on a phone under memory pressure), then an
// <img> element, which the browser also rotates by the camera's orientation.
async function decode(file) {
  if (typeof createImageBitmap === "function") {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close?.() };
      } catch (e) {
        // try again, then the <img> route
      }
    }
  }
  // No blob: URLs (the page's CSP does not allow them for images): read as a data URL.
  const url = await readAsDataUrl(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => {} };
}

const toBlob = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

// A JPEG starts with FF D8 FF. Checked on what comes back from the phone's store, besides type and size.
export function isJpegBytes(bytes) {
  if (!bytes || bytes.byteLength < 3) return false;
  const head = new Uint8Array(bytes, 0, 3);
  return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

export function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// crypto.randomUUID(): the client chooses the photo id, so a retry is recognised.
// Older browsers and plain-http pages have no randomUUID: build a version 4 id from random bytes.
export function newPhotoId() {
  const c = typeof crypto !== "undefined" ? crypto : null;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); });
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
