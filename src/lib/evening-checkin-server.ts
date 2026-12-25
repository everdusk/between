import { getRedis, getUserTimezone, listBlockedBots, listUserIds, loadDeviceLocale, loadUserLocale, loadUserStore, loadWeekAccess, rememberBotBlocked } from "./redis";
import { readPrivateJson, readPrivateText, sealPrivateRecord } from "./private-storage";
import type { CompanionState } from "./companion-memory";
import { companionStateKey, maxCompanionKey } from "./bot-inbox";
import { DIGEST_BATCH, digestChannel, maxUserIdFromDigest } from "./digest";
import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { deleteMaxMessage, maxToken, sendMaxMessageDetail, maxPaywallButton } from "./max-bot";
import { telegramCall, telegramDeliveryBlocked } from "./telegram-bot";
import { resolveBotLocale } from "./i18n";
import { creditBalance } from "./companion-credits";
import { messengerUsername } from "./due-mood";
import { accessForUser, maxAccessIdentity } from "./week-access";
import { translate } from "./messages";
import { withNotificationRun } from "./notification-run";
import { eveningCheckinDate, wroteSinceYesterday } from "./evening-checkin";

const incomingKey = (owner: string) => `between:user:${owner}:companion:incoming-at`;
type Channel = NonNullable<ReturnType<typeof digestChannel>>;
const unansweredKey = (owner: string, channel: Channel) => `between:user:${owner}:companion:unanswered-${channel}-evening`;
const limitedPingKey = (owner: string) => `between:user:${owner}:companion:limited-evening-sent`;
const firstNameKey = (owner: string) => `between:user:${owner}:companion:messenger-first-name`;

export async function rememberIncomingMessage(owner: string, at: number, name?: string) {
  const redis = getRedis();
  if (!redis) return;
  const firstName = name?.trim().slice(0, 100);
  const nameKey = firstNameKey(owner);
  await redis.eval(
    "if tonumber(redis.call('GET',KEYS[1]) or 0)<=tonumber(ARGV[1]) then " +
    "redis.call('DEL',KEYS[3],KEYS[4],KEYS[5]); redis.call('SET',KEYS[1],ARGV[1],'EX',345600); if ARGV[2]~='' then redis.call('SET',KEYS[2],ARGV[2]) end end; return 1",
    [incomingKey(owner), nameKey, unansweredKey(owner, "max"), unansweredKey(owner, "telegram"), limitedPingKey(owner)], [String(at), firstName ? sealPrivateRecord(nameKey, firstName) : ""],
  );
}

/** A reply during the send protects both messages. Never retry a successful send on cleanup failure. */
async function replaceCheckin(owner: string, channel: Channel, chat: number, mid: unknown, incoming: number, paid: boolean) {
  const validId = (id: unknown) => channel === "max"
    ? typeof id === "string" && !!id.trim()
    : typeof id === "number" && Number.isSafeInteger(id) && id > 0;
  const key = unansweredKey(owner, channel);
  const next = validId(mid) ? sealPrivateRecord(key, JSON.stringify({ chat, mid })) : "";
  // Telegram only allows deleting messages younger than 48 hours.
  const ttl = channel === "telegram" ? 48 * 3600 : 4 * 86400;
  const old = await getRedis()!.eval(
    "if tonumber(redis.call('GET',KEYS[1]) or 0) ~= tonumber(ARGV[1]) then return nil end; " +
    "if ARGV[4]=='paid' then redis.call('DEL',KEYS[3]) else redis.call('SET',KEYS[3],'1') end; " +
    "if ARGV[2]=='' then return nil end; " +
    "local prev = redis.call('GET',KEYS[2]); redis.call('SET',KEYS[2],ARGV[2],'EX',ARGV[3]); return prev",
    [incomingKey(owner), key, limitedPingKey(owner)], [String(incoming), next, String(ttl), paid ? "paid" : "limited"],
  );
  const previous = readPrivateJson<{ chat: number; mid: string | number }>(key, old);
  if (previous?.chat !== chat || !validId(previous.mid) || previous.mid === mid) return;
  if (typeof previous.mid === "string") {
    if (!await deleteMaxMessage(previous.mid)) console.warn("max_evening_delete_failed");
  } else {
    const deleted = await telegramCall<boolean>("deleteMessage", {
      chat_id: chat, message_id: previous.mid,
    }, AbortSignal.timeout(4000));
    if (!deleted.ok || deleted.result !== true) console.warn("telegram_evening_delete_failed");
  }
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
  const stateKey = channel === "max" ? maxCompanionKey(chat) : companionStateKey(owner);
  const [store, access, rawState] = await Promise.all([loadUserStore(owner), loadWeekAccess(owner), redis.get(stateKey)]);
  if (!store.notify.moodPolls || access.pausedAt) return "skipped";
  const state = readPrivateJson<CompanionState>(stateKey, rawState);
  const recent = (at?: string) => wroteSinceYesterday(at, today, zone);
  if (state?.recent?.some(turn => turn.user && recent(turn.at)) ||
      store.entries.some(entry => entry.body?.trim() && recent(entry.createdAt))) return "skipped";
  const key = firstNameKey(owner);
  const name = state?.name?.trim() || readPrivateText(key, await redis.get(key))?.trim();
  const locale = channel === "max" ? "ru" : resolveBotLocale(await loadUserLocale(owner), await loadDeviceLocale(owner), null);
  const result = await withNotificationRun(owner, today, 20, async () => {
    const username = await messengerUsername(id, channel);
    const identity = channel === "max" ? maxAccessIdentity(chat, username) : { id: chat, username };
    const paid = accessForUser(access, identity, process.env.WEEK_EXEMPT_USER_IDS, now).view.status === "paid";
    // The subscription belongs to the journal. Free replies belong to the messenger identity.
    if (!paid && await redis.get(limitedPingKey(owner))) return { sent: 0 };
    const left = paid ? 0 : await creditBalance(redis, channel === "max" ? `max:${chat}` : chat);
    const locked = !paid && left <= 0;
    const text = translate(locale, paid ? "eveningChatGreeting" : locked ? "eveningSelfCheck" : "eveningFreeChat", {
      name: name ? ", " + name : "", count: left,
    });
    const label = translate(locale, "eveningPlans");
    const incoming = Number(await redis.get(incomingKey(owner)) ?? 0);
    if (wroteSinceYesterday(incoming, today, zone)) return { sent: 0 };
    const delivery = channel === "max"
      ? await sendMaxMessageDetail(chat, text, locked ? maxPaywallButton(label) : undefined)
      : await telegramCall<{ message_id?: number }>("sendMessage", {
        chat_id: chat, text,
        ...(locked && { reply_markup: { inline_keyboard: [[{ text: label, callback_data: "premium:open" }]] } }),
      });
    if (delivery.ok) {
      const mid = "result" in delivery ? delivery.result?.message_id : delivery.mid;
      await replaceCheckin(owner, channel, chat, mid, incoming, paid)
        .catch(() => console.warn(`${channel}_evening_cleanup_failed`));
      return { sent: 1 };
    }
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
