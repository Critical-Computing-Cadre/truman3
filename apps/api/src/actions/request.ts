import { z } from "zod";
import type { ParticipantContext } from "../participants/session.ts";

/** Every action a browser reports carries these, so retries and timing can be handled. */
export const actionMetaSchema = z.object({
  /** Generated once per action by the browser. A repeat of the same ID is ignored. */
  clientEventId: z.uuid(),
  /** When it happened, by the browser's clock. The server's time is recorded separately. */
  occurredAt: z.iso.datetime(),
});

/** An event for something the participant did, with the fields every such event shares. */
export function participantEvent(
  context: ParticipantContext,
  occurredAt: string,
  clientEventId: string,
) {
  return {
    worldId: context.worldId,
    studyVersionId: context.studyVersionId,
    participantId: context.participantId,
    conditionId: context.conditionId,
    actorId: context.actorId,
    // A seat's actions are marked as coming from outside (ADR 111).
    source: context.seat ? ("outside" as const) : ("participant" as const),
    occurredAt: new Date(occurredAt),
    clientEventId,
  };
}
