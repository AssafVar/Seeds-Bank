// Copy and small helpers for the AI suggestions on a plant (step 9, C2). Fixed client wording only: what the
// server or the model wrote is shown as plain text where it belongs (the reason), never used as a message.
export const SUGGEST_LABEL = "Suggest from photos";
export const SUGGEST_AGAIN_LABEL = "Suggest again";
export const HINT_IDLE = "The AI looks at this plant’s photos and fills in the traits marked “AI can suggest”. Nothing counts until you accept it.";
export const HINT_CONSENT = "You will be asked once to agree to how your photos are used.";
export const HINT_AGAIN = "Asking again replaces suggestions you have not accepted yet.";
export const HINT_NO_PHOTOS = "Add a photo of this plant first. The AI needs at least one.";
export const HINT_UNAVAILABLE = "The AI is not answering right now.";
export const CLOSE_NOTE = "You can close this sheet. It keeps going on our server. The plant list shows when it is ready.";
export const OFFLINE_RUN_NOTE = "You are offline. The check keeps going on our server.";
export const START_FAILED = "Could not start the AI. Nothing was saved. Try again.";
export const QUEUE_FULL = "The AI queue is full. Try again later.";
export const ACTION_FAILED = "Could not save. Nothing was changed. Try again.";
export const GONE = "This suggestion is no longer there. The list has been refreshed.";
export const UNDO_MS = 6000;

export const CONFIDENCE = {
  high: { level: 3, word: "High" },
  medium: { level: 2, word: "Medium" },
  low: { level: 1, word: "Low" },
};
export const confidenceOf = (value) => CONFIDENCE[String(value ?? "").toLowerCase()] ?? null;

// "after 08:00 tomorrow", in the person's own time zone, from the server's reset moment.
export function formatReset(iso, now = new Date()) {
  const at = new Date(iso);
  if (!iso || Number.isNaN(at.getTime())) return "";
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(at) - day(now)) / 86400000);
  if (diff <= 0) return `after ${time} today`;
  if (diff === 1) return `after ${time} tomorrow`;
  return `after ${time} on ${at.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}

export const minutesText = (n) => (n === 1 ? "About 1 minute left." : `About ${n} minutes left.`);
