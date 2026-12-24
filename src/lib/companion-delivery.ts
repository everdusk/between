import type { CompanionState } from "./companion-memory";

type Prior = Pick<CompanionState, "reflections" | "followUp">;

// Keep user disclosures even on transport failure. The writer's reply and
// exercise progress become visible together with the delivery receipt.
export function stageDelivery(next: CompanionState, prior: Prior, messageId: number): CompanionState {
  const turn = next.recent.at(-1);
  if (!turn || turn.messageId !== messageId) return next;
  const paused = new Map(next.reflections?.filter(t => !t.resumeOffer && (t.status === "paused" || t.status === "declined")).map(t => [t.id, t]));
  return {
    ...next,
    recent: [...next.recent.slice(0, -1), { messageId, at: turn.at, user: turn.user, reply: "",
      startedNewContext: turn.startedNewContext, trialBoundary: turn.trialBoundary, trialResetBefore: turn.trialResetBefore,
      topicId: turn.topicId, searchable: turn.searchable }],
    reflections: prior.reflections?.map(t => paused.get(t.id) ?? t),
    // Revocation is a user action, even when the acknowledgement fails.
    followUp: next.followUp === prior.followUp ? prior.followUp : undefined,
    pendingDelivery: { messageId, turn, reflections: next.reflections, followUp: next.followUp },
  };
}

export function confirmDelivery(state: CompanionState, messageId: number): CompanionState | undefined {
  const pending = state.pendingDelivery;
  if (!pending || pending.messageId !== messageId || state.recent.at(-1)?.messageId !== messageId) return;
  return { ...state, pendingDelivery: undefined, recent: [...state.recent.slice(0, -1), pending.turn],
    reflections: pending.reflections, followUp: pending.followUp };
}
