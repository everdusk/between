import { getRedis, listBlockedBots, listUserIds, loadDeviceLocale, loadUserLocale, loadUserStore, loadWeekAccess, rememberBotBlocked } from "./redis";
import { readPrivateJson, readPrivateText, sealPrivateRecord } from "./private-storage";
import type { CompanionState } from "./companion-memory";
import { companionStateKey, maxCompanionKey } from "./bot-inbox";
import { DIGEST_BATCH, digestChannel, maxUserIdFromDigest } from "./digest";
import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { deleteMaxMessage, maxToken, sendMaxMessageDetail, maxOnboardKeyboard } from "./max-bot";
import { telegramCall, telegramDeliveryBlocked, onboardReplyMarkup } from "./telegram-bot";
import { resolveBotLocale } from "./i18n";
import { creditBalance } from "./companion-credits";
import { messengerUsername } from "./due-mood";
import { accessForUser, maxAccessIdentity } from "./week-access";
import { duePing, intervalMs, pingMessage, returnStage, type PreviousPing } from "./evening-checkin";
import { migrationKey, recoverStartedChat } from "./return-migration";
import { pingKeys, rememberIncomingMessage as recordActivity } from "./return-activity";

export const rememberIncomingMessage = recordActivity;

// Claim before sending. If the provider times out, retrying an ambiguous send
// could spam the recipient. A new incoming event always invalidates this claim.
export const pingClaim = `
if redis.call("GET",KEYS[1])~=ARGV[1] or redis.call("EXISTS",KEYS[3],KEYS[5])>0 then return 0 end
if (redis.call("GET",KEYS[2]) or "")~=ARGV[2] then return 0 end
if ARGV[4]=="paywall" and not redis.call("SET",KEYS[4],"1","NX","EX",2592000) then return 0 end
redis.call("SET",KEYS[2],ARGV[3],"EX",432000)
return 1`;

export const pingCommit = `
if redis.call("GET",KEYS[1])~=ARGV[1] or redis.call("GET",KEYS[2])~=ARGV[2] then return 0 end
redis.call("SET",KEYS[2],ARGV[3],"EX",432000)
return 1`;

async function removePrevious(ping: PreviousPing) {
  if (ping.channel === "max" && typeof ping.mid === "string" && ping.mid) {
    return deleteMaxMessage(ping.mid);
  }
  if (ping.channel === "telegram" && typeof ping.mid === "number" && ping.mid > 0) {
    const deleted = await telegramCall<boolean>("deleteMessage", {
      chat_id: ping.chat, message_id: ping.mid,
    }, AbortSignal.timeout(4000));
    return deleted.ok && deleted.result === true;
  }
  return false;
}

type Outcome = "sent" | "skipped";
async function checkChat(id: string, now: Date, migrate: boolean): Promise<Outcome> {
  const channel = digestChannel(id);
  if (!channel || (channel === "max" ? !maxToken() : !process.env.BOT_TOKEN)) return "skipped";
  const chat = channel === "max" ? maxUserIdFromDigest(id) : Number(id);
  if (!chat) return "skipped";
  const redis = getRedis()!;
  const resolve = channel === "max" ? resolveMaxJournalId : resolveJournalId;
  const owner = await resolve(chat);
  const k = pingKeys(owner);
  const [stamp, source, raw, legacy, offered] = await redis.mget<[number|null,string|null,string|null,number|null,string|null]>(
    k.incoming, k.channel, k.ping, k.legacy, k.offered);
  if (legacy || raw?.startsWith("sending:") || (source && source !== channel)) return "skipped";
  const stateKey = channel === "max" ? maxCompanionKey(chat) : companionStateKey(owner);
  let at = Number(stamp);
  let sawOffer = offered === channel;
  if (!source) {
    if (!migrate || raw) return "skipped";
    const recovered = await recoverStartedChat(owner, channel, chat, stateKey, stamp, now);
    if (!recovered) return "skipped";
    at = recovered.at;
    sawOffer = !!recovered.offered;
  }
  if (!(at > 0)) return "skipped";
  if (+now - at < intervalMs) {
    if (migrate) console.info("return_clock_pending", { channel, due: new Date(at + intervalMs).toISOString().slice(0, 13) });
    return "skipped";
  }
  const previous = readPrivateJson<PreviousPing>(k.ping, raw);
  if (raw && !previous) return "skipped";
  if (previous && (previous.channel !== channel || previous.chat !== chat ||
      !previous.mid || previous.stage === "paywall" || previous.count >= 2 || +now-previous.at < intervalMs)) return "skipped";
  const [store, access, rawState] = await Promise.all([loadUserStore(owner), loadWeekAccess(owner), redis.get(stateKey)]);
  if (!store.notify.moodPolls || access.pausedAt) return "skipped";
  const state = readPrivateJson<CompanionState>(stateKey, rawState);
  // A journal entry can postpone a reminder. Bot messages and callbacks
  // already carry their own timestamp, independent of model latency.
  for (const entry of store.entries) {
    if (entry.body?.trim() && Date.parse(entry.createdAt) > +now - intervalMs) return "skipped";
  }
  const username = await messengerUsername(id, channel);
  const identity = channel === "max" ? maxAccessIdentity(chat, username) : { id: chat, username };
  const paid = accessForUser(access,identity,process.env.WEEK_EXEMPT_USER_IDS,now).view.status === "paid";
  const left = paid ? 0 : await creditBalance(redis, channel === "max" ? `max:${chat}` : chat);
  const stage = returnStage(state,paid,left,sawOffer);
  if (!stage) return "skipped";
  const count = duePing(+now,at,stage,previous);
  if (!count) return "skipped";
  const name = state?.name?.trim() || readPrivateText(k.name,await redis.get(k.name))?.trim();
  const locale = channel === "max" ? "ru" : resolveBotLocale(await loadUserLocale(owner), await loadDeviceLocale(owner), null);
  const { text, rows } = pingMessage(stage,count===2,state,channel==="max",locale,name);
  if (await resolve(chat) !== owner) return "skipped";
  const token = "sending:" + crypto.randomUUID();
  const claimed = await redis.eval(pingClaim,[k.incoming,k.ping,k.erasing,k.offerSent,stateKey + ":no-ping"],
    [String(at), raw ?? "",token,stage]);
  if (claimed !== 1) return "skipped";
  const delivery = channel === "max"
    ? await sendMaxMessageDetail(chat,text,rows ? maxOnboardKeyboard(rows) : undefined)
    : await telegramCall<{message_id?: number}>("sendMessage",{
        chat_id: chat,text,...(rows && {reply_markup:onboardReplyMarkup(rows)}),
      });
  if (!delivery.ok) {
    if ("blocked" in delivery ? delivery.blocked : telegramDeliveryBlocked(delivery.description)) await rememberBotBlocked(id);
    throw new Error("Check-in delivery failed");
  }
  const mid = "result" in delivery ? delivery.result?.message_id : delivery.mid;
  const ping: PreviousPing = { at: Date.now(), chat, channel, count, stage, mid };
  const committed = await redis.eval(pingCommit,[k.incoming,k.ping],
    [String(at),token,sealPrivateRecord(k.ping,JSON.stringify(ping))]);
  if (committed === 1 && count===2 && previous?.mid) {
    if (!await removePrevious(previous).catch(()=>false)) console.warn(channel+"_evening_delete_failed");
  }
  console.info("return_ping_sent",{channel,stage,count});
  return "sent";
}

export async function runEveningCheckins(now = new Date(), onlyMigration = false) {
  const redis = getRedis();
  const migrate = process.env.VERCEL_ENV === "production" && redis && !await redis.exists(migrationKey);
  if (onlyMigration && !migrate) return { users: 0, sent: 0, skipped: 0, failed: 0, errors: 0 };
  const [ids, blocked] = await Promise.all([listUserIds(), listBlockedBots()]);
  const counts = { users: ids.length, sent: 0, skipped: 0, failed: 0, errors: 0 };
  for (let i = 0; i < ids.length; i += DIGEST_BATCH) {
    const results = await Promise.allSettled(ids.slice(i, i + DIGEST_BATCH).map(id => blocked.has(id) ? "skipped" : checkChat(id, now, !!migrate)));
    for (const result of results) {
      if (result.status === "rejected") { counts.errors++; console.warn("return_ping_failed"); }
      else counts[result.value]++;
    }
  }
  if (migrate) {
    await redis.set(migrationKey, { ...counts, at: now.toISOString() }, { nx: true });
    console.info("return_initial_scan", JSON.stringify(counts));
  }
  return counts;
}
