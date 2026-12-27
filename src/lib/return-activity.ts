import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { getRedis, journalErasureKey } from "./redis";
import { sealPrivateRecord } from "./private-storage";
import type { Channel } from "./evening-checkin";

export function pingKeys(owner: string) {
  const prefix = "between:user:" + owner + ":companion:";
  return {
    incoming: prefix + "incoming-at",
    name: prefix + "messenger-first-name",
    channel: prefix + "return-channel",
    ping: prefix + "return-ping",
    legacy: prefix + "limited-evening-sent",
    offered: prefix + "return-offer",
    offerSent: prefix + "return-offer-sent",
    erasing: journalErasureKey(owner),
  };
}

// A newer message, button or initial payment starts a new absence. Never
// delete the preceding message once the user has interacted with it.
export const activityScript = `
if redis.call("EXISTS",KEYS[7])==1 then return 0 end
local last=tonumber(redis.call("GET",KEYS[1]) or 0)
if last>tonumber(ARGV[1]) then return 0 end
if ARGV[4]=="offer" then redis.call("SET",KEYS[6],ARGV[3],"EX",345600)
elseif ARGV[4]=="payment" then redis.call("DEL",KEYS[6],KEYS[8]) end
if last==tonumber(ARGV[1]) then return 0 end
redis.call("DEL",KEYS[4],KEYS[5])
redis.call("SET",KEYS[1],ARGV[1],"EX",345600)
redis.call("SET",KEYS[3],ARGV[3],"EX",345600)
if ARGV[2]~="" then redis.call("SET",KEYS[2],ARGV[2]) end
return 1`;

export async function rememberIncomingMessage(owner: string, at: number, name: string | undefined,
  channel: Channel, kind: "message" | "offer" | "payment" = "message") {
  const redis = getRedis();
  if (!redis || !Number.isSafeInteger(at) || at <= 0) return;
  const k = pingKeys(owner);
  const firstName = name?.trim().slice(0,100);
  await redis.eval(activityScript, [k.incoming,k.name,k.channel,k.ping,k.legacy,k.offered,k.erasing,k.offerSent],
    [String(at),firstName ? sealPrivateRecord(k.name,firstName) : "",channel,kind]);
}

// Notifications are best effort and must never cause a payment or offer to retry.
export async function rememberPurchase(owner: string, channel: Channel | "web" | undefined, at: number) {
  if (!channel || channel === "web") return;
  await rememberIncomingMessage(owner,at,undefined,channel,"payment")
    .catch(()=>console.warn("return_payment_tracking_failed"));
}

export async function rememberOffer(channel: Channel, chat: number) {
  try {
    const owner = await (channel === "max" ? resolveMaxJournalId(chat) : resolveJournalId(chat));
    await rememberIncomingMessage(owner,Date.now(),undefined,channel,"offer");
  } catch { console.warn("return_offer_tracking_failed"); }
}
