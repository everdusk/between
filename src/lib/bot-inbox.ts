import { maxStorageId } from "./web-account";
import { getRedis, journalCacheId } from "./redis";
import { readPrivateJson } from "./private-storage";
import { creditBalance } from "./companion-credits";
import { companionPaid } from "./companion-credit-message";

// Only an explicit command may bypass the companion and append a raw note.
// An empty command is different from a normal message (including a voice caption).
export function manualNote(text = ""): string | null {
  const command = /^\/note(?:@[\w]+)?(?=\s|$)/iu.exec(text.trim());
  return command ? text.trim().slice(command[0].length).trim() : null;
}

export const companionStateKey = (owner: string) => "between:user:" + owner + ":companion";
export const maxCompanionKey = (id: number) => companionStateKey(maxStorageId(id)) + ":chat";

// Avoid sending a new user's audio for transcription if only a paywall is
// available. An active conversation has its own safety and handoff logic.
export async function voiceAccess(channel: "max" | "telegram", owner: string, id: number, username?: string) {
  const redis = getRedis();
  if (!redis) throw new Error("Missing inbox storage");
  const max = channel === "max";
  const key = max ? maxCompanionKey(id) : companionStateKey(owner);
  if (await redis.exists(key) || await creditBalance(redis, max ? `max:${id}` : id) > 0 ||
      await companionPaid(owner, id, username, channel)) return "chat";
  // A handoff can precede onboarding. Preserve the same sales pause as text.
  const epoch = await journalCacheId(max ? maxStorageId(id) : owner);
  const safetyKey = key + ":safety:" + epoch;
  const safety = readPrivateJson<{until: number}>(safetyKey, await redis.get(safetyKey));
  return safety && safety.until >= Date.now() ? "limited" : "offer";
}
