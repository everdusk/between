import { getRedis, getUserTimezone, listBlockedBots, listUserIds, loadDeviceLocale, loadUserLocale, loadUserStore, loadWeekAccess, rememberBotBlocked } from "./redis";
import { readPrivateJson, readPrivateText, sealPrivateRecord } from "./private-storage";
import type { CompanionState } from "./companion-memory";
import { DIGEST_BATCH, digestChannel, maxUserIdFromDigest } from "./digest";
import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { maxToken, sendMaxMessageDetail } from "./max-bot";
import { telegramCall, telegramDeliveryBlocked } from "./telegram-bot";
import { resolveBotLocale } from "./i18n";
import { translate } from "./messages";
import { withNotificationRun } from "./notification-run";
import { eveningCheckinDate, wroteSinceYesterday } from "./evening-checkin";

const incomingKey = (owner: string) => `between:user:${owner}:companion:incoming-at`;
const firstNameKey = (owner: string) => `between:user:${owner}:companion:messenger-first-name`;

export async function rememberIncomingMessage(owner: string, at: number, name?: string) {
  const redis = getRedis();
  if (!redis) return;
  const firstName = name?.trim().slice(0, 100);
  const nameKey = firstNameKey(owner);
  await redis.eval(
    "if tonumber(redis.call('GET',KEYS[1]) or 0)<=tonumber(ARGV[1]) then " +
    "redis.call('SET',KEYS[1],ARGV[1],'EX',345600); if ARGV[2]~='' then redis.call('SET',KEYS[2],ARGV[2]) end end; return 1",
    [incomingKey(owner), nameKey], [String(at), firstName ? sealPrivateRecord(nameKey, firstName) : ""],
  );
}

type Outcome = "sent" | "skipped";
async function checkChat(id: string, now: Date): Promise<Outcome> {
  const channel = digestChannel(id);
  if (!channel || (channel === "max" ? !maxToken() : !process.env.BOT_TOKEN)) return "skipped";
  const chat = channel === "max" ? maxUserIdFromDigest(id) : Number(id);
  if (!chat) return "skipped";
  const owner = channel === "max" ? await resolveMaxJournalId(chat) : await resolveJournalId(chat);
  const zone = await getUserTimezone(owner);
  const today = eveningCheckinDate(now, zone);
  if (!zone || !today) return "skipped";
  const redis = getRedis()!;
  const stateKey = `between:user:${owner}:companion`;
  const [store, access, rawState] = await Promise.all([loadUserStore(owner), loadWeekAccess(owner), redis.get(stateKey)]);
  if (!store.notify.moodPolls || access.pausedAt) return "skipped";
  const state = readPrivateJson<CompanionState>(stateKey, rawState);
  const recent = (at?: string) => wroteSinceYesterday(at, today, zone);
  if (state?.recent?.some(turn => turn.user && recent(turn.at)) ||
      store.entries.some(entry => entry.body?.trim() && recent(entry.createdAt))) return "skipped";
  const key = firstNameKey(owner);
  const name = state?.name?.trim() || readPrivateText(key, await redis.get(key))?.trim();
  const locale = channel === "max" ? "ru" : resolveBotLocale(await loadUserLocale(owner), await loadDeviceLocale(owner), null);
  const text = translate(locale, "eveningChatGreeting", { name: name ? ", " + name : "" });
  const result = await withNotificationRun(owner, today, 20, async () => {
    if (wroteSinceYesterday(Number(await redis.get(incomingKey(owner))), today, zone)) return { sent: 0 };
    const delivery = channel === "max" ? await sendMaxMessageDetail(chat, text) : await telegramCall("sendMessage", { chat_id: chat, text });
    if (delivery.ok) return { sent: 1 };
    if ("blocked" in delivery ? delivery.blocked : telegramDeliveryBlocked(delivery.description)) await rememberBotBlocked(id);
    // Keep an ambiguous delivery claimed so a second scheduler cannot repeat it.
    throw new Error("evening check-in delivery failed");
  });
  return result?.sent ? "sent" : "skipped";
}

export async function runEveningCheckins(now = new Date()) {
  const [ids, blocked] = await Promise.all([listUserIds(), listBlockedBots()]);
  const counts = { users: ids.length, sent: 0, skipped: 0, failed: 0, errors: 0 };
  for (let i = 0; i < ids.length; i += DIGEST_BATCH) {
    const results = await Promise.allSettled(ids.slice(i, i + DIGEST_BATCH).map(id => blocked.has(id) ? "skipped" : checkChat(id, now)));
    for (const result of results) {
      if (result.status === "rejected") counts.errors++;
      else counts[result.value]++;
    }
  }
  return counts;
}
