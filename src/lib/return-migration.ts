import type { CompanionState } from "./companion-memory";
import { companionStateKey, maxCompanionKey } from "./bot-inbox";
import { loadAccount } from "./web-account-store";
import { readPrivateJson } from "./private-storage";
import { getRedis, loadWeekAccess } from "./redis";
import { pingKeys } from "./return-activity";
import type { Channel } from "./evening-checkin";
import { landingKey } from "./landing-funnel";
import { analyticsDedupToken } from "./analytics";
import { analyticsDedupKey, statsWindow } from "./analytics-model";
import { todayInTimeZone } from "./zoned";

export const migrationKey = "between:return:started-chats:v1";

// Never overwrite a new interaction or revive a deleted chat. Only the first
// production scan can seed the rolling clock from the previous release.
export const seedClock = `
if (redis.call("GET",KEYS[1]) or "")~=ARGV[1] then return 0 end
for i=2,7 do if redis.call("EXISTS",KEYS[i])==1 then return 0 end end
if redis.call("EXISTS",KEYS[8])==0 then return 0 end
redis.call("SET",KEYS[1],ARGV[2],"EX",345600)
redis.call("SET",KEYS[2],ARGV[3],"EX",345600)
if ARGV[4]=="1" then redis.call("SET",KEYS[9],ARGV[3],"EX",345600) end
return 1`;

const lastTurn = (state: CompanionState | null) => Math.max(
  Date.parse(state?.conversation?.lastTurnAt ?? "") || 0,
  Date.parse(state?.recent?.at(-1)?.at ?? "") || 0,
);

async function deliveredOffer(channel: Channel, chat: number, now: Date) {
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!pepper) return false;
  const redis = getRedis()!;
  const key = landingKey(channel, chat, pepper);
  const flags = await redis.hmget(key, "paywall", "paid");
  if (flags?.paid) return false;
  if (flags?.paywall) return true;
  const days = statsWindow(todayInTimeZone(undefined, now), 4);
  const matches = await Promise.all(days.map(day => redis.sismember(analyticsDedupKey(day),
    analyticsDedupToken(pepper, channel + ":" + chat + ":paywall:" + day))));
  return matches.some(Boolean);
}

export async function recoverStartedChat(owner: string, channel: Channel, chat: number,
  stateKey: string, stamp: number | null, now: Date) {
  const redis = getRedis()!;
  const state = readPrivateJson<CompanionState>(stateKey, await redis.get(stateKey));
  if (!state || (!state.intake && !state.recent?.length) || state.intake?.paused ||
      state.pendingDelivery || state.safety?.unsafeContact) return null;
  if (owner.startsWith("web:")) {
    const account = await loadAccount(owner.slice(4));
    if (!account || (channel === "max" ? account.maxUserId : account.telegramUserId) !== chat) return null;
    // The old timestamp belonged to the shared journal. Prefer the most
    // recent identifiable conversation. Ties are ambiguous, so skip both.
    if (account.maxUserId && account.telegramUserId) {
      const otherKey = channel === "max" ? companionStateKey(owner) : maxCompanionKey(account.maxUserId);
      const other = readPrivateJson<CompanionState>(otherKey, await redis.get(otherKey));
      if (other && lastTurn(other) >= lastTurn(state)) return null;
    }
  }
  const access = await loadWeekAccess(owner);
  const at = Math.max(Number(stamp) || 0, lastTurn(state), Date.parse(access.openedAt ?? "") || 0);
  if (!at || at > +now || access.pausedAt) return null;
  const offered = state.intake?.step === "done" && await deliveredOffer(channel, chat, now);
  const k = pingKeys(owner);
  const prefix = "between:user:" + owner + ":companion:unanswered-";
  const ok = await redis.eval(seedClock, [k.incoming, k.channel, k.ping, k.legacy, k.erasing,
    prefix + "telegram-evening", prefix + "max-evening", stateKey, k.offered],
    [String(stamp ?? ""), String(at), channel, offered ? "1" : "0"]);
  return ok === 1 ? { at, offered } : null;
}
