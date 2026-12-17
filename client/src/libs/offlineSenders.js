import { syncObservations } from "../services/serverCalls";

// Turns queue items into server requests. The URL always comes from the ITEM's
// own userId and projectId, never from the current route or a global, and a pass
// stops if the signed-in user is not the item's owner.

// Exactly the fields the server's sync item accepts. Nothing else from the
// stored record (display copies, ids of the person, tokens) goes on the wire.
const PAYLOAD_FIELDS = ["traitId", "value", "optionId", "observedOn", "note", "source"];

export function toSyncItem(item) {
  const payload = item.payload ?? {};
  const body = { clientId: item.id, plantId: item.plantId, recordedAt: item.createdAt };
  PAYLOAD_FIELDS.forEach((key) => {
    if (payload[key] !== undefined) body[key] = payload[key];
  });
  return body;
}

export class SenderUserMismatchError extends Error {
  constructor() {
    super("Offline items belong to another user.");
    this.name = "SenderUserMismatchError";
  }
}

// The queue's `senders.observation`. `getSession()` -> { userId, hasToken }.
// Without a token nothing is sent: it answers like a 401, which the queue turns
// into "Sign in to send" and leaves every item as it was.
export function observationSender(getSession, send = syncObservations) {
  return async (batch) => {
    const session = getSession();
    const first = batch[0];
    const projectId = first.projectId;
    // One request is for one project and one owner; anything else is a bug.
    if (batch.some((i) => i.projectId !== projectId || i.userId !== first.userId)) throw new Error("A batch mixed projects.");
    if (!session?.userId || session.userId !== first.userId) throw new SenderUserMismatchError();
    if (!session.hasToken) throw Object.assign(new Error("No session."), { response: { status: 401 } });
    return send(first.userId, projectId, batch.map(toSyncItem));
  };
}
