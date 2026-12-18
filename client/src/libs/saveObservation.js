import { newClientId } from "./clientId";
import { createItem, formatObservationValue, sortedOptions, valuePart } from "./observations";
import { createObservations } from "../services/serverCalls";

// ONE save path for a tapped score: phone first, then send (PR 7 user answer 1).
//
// Outcome table
//   storage ready (enqueue given)  -> write to the signed-in user's queue and return
//                                     { queued: true }. Same online and offline; the
//                                     sync loop sends it right after.
//   storage full                   -> throws OfflineStorageFullError. Nothing was written.
//                                     The screen keeps the plant and shows StorageFullAlert.
//   storage not open / unavailable -> (no enqueue given) a direct online save with the same client id
//                                     (today's behaviour) and { queued: false, observation }.
//                                     A failure there throws the server's error, with
//                                     `clientId` attached so "Retry" reuses the id and the
//                                     server's replay never doubles a value.
//
// The client id is the item id in the queue and `clientId` on the wire, so a value
// whose answer was lost and then goes through the queue still ends up once.

// The value as the person saw it ("4", "Yes", "3 Strong", "12.5 g"), kept on the
// queue item for the sheet and the session. Display copy only; never sent.
export function valueTextFor(trait, draft) {
  const part = valuePart(trait, draft);
  const option = part.optionId !== undefined ? sortedOptions(trait).find((o) => o.id === part.optionId) : null;
  return formatObservationValue(trait, { ...part, optionLabel: option?.label ?? "" });
}

export async function saveObservation({ userId, projectId, plant, trait, draft, clientId = newClientId(), enqueue = null, send = createObservations }) {
  const item = createItem(trait, draft);
  const text = valueTextFor(trait, draft);

  if (enqueue) {
    try {
      await enqueue({
        kind: "observation",
        id: clientId,
        projectId,
        plantId: plant.plantId,
        payload: item,
        traitName: trait.name,
        plantTag: plant.tag,
        valueText: text,
      });
      return { queued: true, clientId, text, item };
    } catch (err) {
      // Never fall back to a direct send here: a full phone stops the plant, and a user mismatch or a
      // closed queue (guard) must not send this value under whatever account is signed in now.
      // If enqueue failed AFTER the item was written, the client id makes a later send a harmless replay.
      throw err;
    }
  }

  try {
    const created = await send(userId, projectId, plant.plantId, { items: [{ ...item, clientId }] }, { skipAuthRedirect: true });
    const observation = Array.isArray(created) ? created[0] ?? null : null;
    return { queued: false, clientId, text: observation ? formatObservationValue(trait, observation) : text, observation, item };
  } catch (err) {
    if (err && typeof err === "object") err.clientId = clientId;
    throw err;
  }
}

// "14:12" from an ISO time or a number of ms, in the phone's own clock.
export function tapTime(at) {
  const d = new Date(at ?? Date.now());
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
