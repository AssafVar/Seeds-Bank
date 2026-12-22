// Pure helpers for what the sync chip, sheet, banner and dialogs say. No React.

export const SETTLE_MS = 2000; // online, a value on the phone for under this long is not shown as waiting
export const ALL_SENT_MS = 4000;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Items by what they are. `items` are queue records (any status).
export function summarizeItems(items = []) {
  const out = { waiting: 0, attention: 0, values: 0, photos: 0, valuesWaiting: 0, photosWaiting: 0 };
  items.forEach((item) => {
    const isPhoto = item.kind === "photo";
    if (item.status === "attention") out.attention += 1;
    else out.waiting += 1;
    if (isPhoto) out.photos += 1;
    else out.values += 1;
    if (item.status !== "attention") {
      if (isPhoto) out.photosWaiting += 1;
      else out.valuesWaiting += 1;
    }
  });
  return out;
}

// "3 values", "2 values, 1 photo", "1 photo". Zero parts are left out.
export function breakdownText(values, photos) {
  const parts = [];
  if (values > 0) parts.push(plural(values, "value", "values"));
  if (photos > 0) parts.push(plural(photos, "photo", "photos"));
  return parts.join(", ");
}

// What the one chip in the status slot shows, highest row first:
// offline (with something waiting) > sign in > sending > attention > waiting > all sent.
// Plain "Offline" with nothing waiting is not decided here (null): the status slot keeps drawing it.
// `waitingVisible` is false for the first moments of an online save, so a value that is
// sent within SETTLE_MS never flashes a chip.
export function deriveChipState({ offline, waiting, attention, needsSignIn, running, progress, waitingVisible, justSent }) {
  const hasAny = waiting + attention > 0;
  if (offline && hasAny) return { kind: "offline", waiting, attention };
  if (needsSignIn && hasAny) return { kind: "signin", waiting, attention };
  if (running && waiting > 0 && waitingVisible) {
    const total = Math.max(progress?.total ?? 0, (progress?.done ?? 0) + waiting);
    return { kind: "sending", waiting, attention, done: Math.min(progress?.done ?? 0, total), total };
  }
  if (attention > 0) return { kind: "attention", waiting, attention };
  if (waiting > 0 && waitingVisible) return { kind: "waiting", waiting, attention };
  if (justSent) return { kind: "sent", waiting, attention };
  return null;
}

const cap = (n) => (n > 999 ? "999+" : String(n));

// { label, short, aria } for a chip state.
export function chipText(chip) {
  switch (chip.kind) {
    case "offline": {
      const label = `Offline, ${cap(chip.waiting + chip.attention)} waiting`;
      return { label, short: cap(chip.waiting + chip.attention), aria: `${label}${chip.attention > 0 ? `, ${chip.attention} need${chip.attention === 1 ? "s" : ""} attention` : ""}. Open details.` };
    }
    case "signin":
      return { label: "Sign in to send", short: "Sign in", aria: "Sign in to send. Open details." };
    case "sending": {
      const label = `Sending ${cap(chip.done)} of ${cap(chip.total)}`;
      return { label, short: `${cap(chip.done)}/${cap(chip.total)}`, aria: `${label}. Open details.` };
    }
    case "attention": {
      const label = chip.attention === 1 ? "1 needs attention" : `${cap(chip.attention)} need attention`;
      return { label, short: cap(chip.attention), aria: `${label}. Open details.` };
    }
    case "waiting": {
      const label = `${cap(chip.waiting)} waiting`;
      return { label, short: cap(chip.waiting), aria: `${label}. Open details.` };
    }
    default:
      return { label: "All sent", short: "Sent", aria: "All sent. Open details." };
  }
}

// ---- Times ----
const two = (n) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "14:05" today, "12 Dec, 14:05" on another day (phone time).
export function tappedTime(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? time : `${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}`;
}

// ---- Reasons (server code -> plain words). Unknown code -> the last line. ----
const REASONS = {
  project_unavailable: "You no longer have access to this project.",
  plant_not_found: "This plant is no longer in the project.",
  plant_gone: "This plant is no longer in the project.",
  trait_not_found: "This trait is no longer in the project.",
  trait_archived: "This trait is no longer in the project.",
  invalid_input: "The server did not accept this value.",
  out_of_range: "The server did not accept this value.",
  invalid_option: "The server did not accept this value.",
  future_date: "The server did not accept this value.",
  invalid_source: "The server did not accept this value.",
  photo_limit: "This plant already has 5 photos.",
  quota_exceeded: "The project already has 2,000 photos.",
  account_photo_limit: "Your account has reached its photo limit.",
  image_too_large: "This picture is too large.",
  file_too_large: "This picture is too large.",
  unsupported_type: "This picture type is not supported.",
  invalid_image: "This picture type is not supported.",
  damaged: "This picture on this phone is damaged and cannot be sent. Discard it.",
};
export const DEFAULT_REASON = "This could not be sent. Try again, or discard it.";
export const reasonFor = (code) => REASONS[code] ?? DEFAULT_REASON;

// "4 minutes" style wait for the "Trying again in {m} min." line (never under 1).
export const minutesUntil = (dueAt, now = Date.now()) => Math.max(1, Math.ceil((dueAt - now) / 60000));
