import type { Redis } from "@upstash/redis";
import { createHmac, randomBytes } from "node:crypto";

export const freeAnswers = 10;
export const referralRewardsEnabled = () => process.env.COMPANION_REFERRAL_REWARDS_ENABLED === "true";
export const companionBotLink = "https://t.me/BetweenJournalBot";
const prefix = "between:telegram:companion-credits:";
export type CreditIdentity = number | `max:${number}`;
// MAX wallets follow its user erasure prefix and never share a Telegram id.
export const walletKey = (id: CreditIdentity) => typeof id === "number"
  ? prefix + id : "between:user:" + id + ":companion:credits";

// Keep attribution by Telegram identity even when the diary is linked to a different login.
export async function registerCompanionStart(redis: Redis, id: number, payload: string | null | undefined, messageId: number) {
  if (!referralRewardsEnabled()) {
    // Still record the first start. Re-enabling rewards must not backdate an invitation.
    await redis.hsetnx(walletKey(id), "started", "1");
    return 0;
  }
  const match = /^ref_([0-9a-f]{24})$/.exec(payload ?? "");
  const inviter = match ? Number(await redis.get(prefix + "invite:" + match[1])) : 0;
  const friend = match ? createHmac("sha256", match[1]).update(String(id)).digest("hex") : "";
  return redis.eval<string[], number>(`
    if redis.call('HSETNX', KEYS[1], 'started', '1') == 0 then
      return redis.call('HGET', KEYS[1], 'referralStart') == ARGV[4] and 1 or 0
    end
    if redis.call('SISMEMBER', KEYS[3], ARGV[1]) == 1 or ARGV[2] ~= '1' then return 0 end
    if redis.call('HGET', KEYS[2], 'invite') ~= ARGV[5] then return 0 end
    if redis.call('HSETNX', KEYS[2], 'friend:'..ARGV[6], '1') == 0 then return 0 end
    redis.call('HSET', KEYS[1], 'referralStart', ARGV[4])
    redis.call('HINCRBY', KEYS[1], 'bonus', ARGV[3])
    redis.call('HINCRBY', KEYS[2], 'bonus', ARGV[3])
    return 1`, [walletKey(id), walletKey(inviter || id), "between:users"],
    [String(id), Number.isSafeInteger(inviter) && inviter > 0 && inviter !== id ? "1" : "0", String(freeAnswers), String(messageId), match?.[1] ?? "", friend]);
}

export async function inviteLink(redis: Redis, id: number) {
  if (!referralRewardsEnabled()) return companionBotLink;
  const token = randomBytes(12).toString("hex");
  const code = await redis.eval<string[], string>(`
    local existing = redis.call('HGET', KEYS[1], 'invite')
    if existing then return existing end
    redis.call('HSET', KEYS[1], 'invite', ARGV[1])
    redis.call('SET', KEYS[2], ARGV[2])
    return ARGV[1]`, [walletKey(id), prefix + "invite:" + token], [token, String(id)]);
  return companionBotLink + "?start=ref_" + code;
}

export async function eraseCompanionCredits(redis: Pick<Redis, "eval">, id: number) {
  const key = walletKey(id);
  await redis.eval(`
    local code=redis.call('HGET',KEYS[1],'invite')
    if code then redis.call('DEL',ARGV[1]..code) end
    return redis.call('DEL',KEYS[1],KEYS[2])`, [key, key + ":lock"], [prefix + "invite:"]);
}

const reminderAt = 5;

async function creditSnapshot(redis: Redis, id: CreditIdentity) {
  const fields = await redis.hmget<{ used: number; bonus: number }>(walletKey(id), "used", "bonus");
  const used = Number(fields?.used ?? 0);
  return { used, remaining: freeAnswers + Number(fields?.bonus ?? 0) - used };
}

export async function creditBalance(redis: Redis, id: CreditIdentity) {
  return (await creditSnapshot(redis, id)).remaining;
}

export async function fifthCreditNotice(redis: Redis, id: CreditIdentity) {
  // A webhook retry can arrive after another answer. Include any referral bonuses.
  const { used, remaining } = await creditSnapshot(redis, id);
  return used === reminderAt ? `Осталось ${remaining} бесплатных ответов.` : null;
}

// A lease serializes the last available answer even across a concurrent account relink.
// A failed Telegram send or generation releases it without spending the answer.
export async function reserveCredit(redis: Redis, id: CreditIdentity, lease: string, introduction = false) {
  const key = walletKey(id);
  const remaining = await redis.eval<string[], number>(`
    local used = tonumber(redis.call('HGET', KEYS[1], 'used') or 0)
    local balance = tonumber(ARGV[2]) + tonumber(redis.call('HGET', KEYS[1], 'bonus') or 0) - used
    if balance <= 0 then return 0 end
    local holder = redis.call('GET', KEYS[2])
    if holder and holder ~= ARGV[1] then return -1 end
    redis.call('SET', KEYS[2], ARGV[1], 'EX', 180)
    if ARGV[3]=='1' and used==0 and redis.call('HEXISTS',KEYS[1],'introduced')==0 then return -2 end
    return balance`, [key, key + ":lock"], [lease, String(freeAnswers), introduction ? "1" : "0"]);
  if (remaining === -2) return "intro" as const;
  if (remaining < 0) throw new Error("companion credit busy");
  return remaining;
}

// Called inside the same Redis transaction that marks the Telegram reply delivered.
// Notice survives webhook retries independently of the already-delivered chat reply.
export const spendDeliveredCredit = `
  if ARGV[6]=='intro' then
    redis.call('HSET',KEYS[4],'introduced',1)
  elseif ARGV[6]=='1' or ARGV[6]=='handoff' then
    local available=tonumber(ARGV[7])+tonumber(redis.call('HGET',KEYS[4],'bonus') or 0)
    if tonumber(redis.call('HGET',KEYS[4],'used') or 0)<available then
      local used=redis.call('HINCRBY',KEYS[4],'used',1)
      if ARGV[6]=='1' and (used==available or used==${reminderAt}) then redis.call('SET',KEYS[6],used==available and 'empty' or 'fifth','EX',172800) end
    end
  end`;
