import { getRedis } from "./redis";
import { readPrivateJson, sealPrivateRecord } from "./private-storage";
import { normalizeEmail } from "./account-validation";
import { SBP_PLANS } from "./sbp-plans";
import type { Payment } from "./subscription";
import type { PaidPlan } from "./premium-pricing";

export const receiptDue = "between:npd:due";
export const receiptKey = (id: string) => "between:npd:payment:" + id;
export const receiptId = /^[a-zA-Z0-9-]{8,64}$/;
export type Sale = {
  id: string; email: string; plan: PaidPlan; amount: string; at: string;
  stage: "pending" | "issuing" | "mail" | "sent" | "review";
  claim?: string; uuid?: string; reason?: string; attempts?: number;
};

// Only called after settlement validates a provider response. No old payments are
// imported automatically. The configured start is the time of capture, not a webhook.
export function newSale(payment: Payment, email: string, plan: PaidPlan): Sale | undefined {
  const start = Date.parse(process.env.NPD_COLLECT_FROM ?? "");
  const captured = Date.parse(payment.captured_at ?? "");
  if (process.env.VERCEL_ENV !== "production" || !Number.isFinite(start) || !Number.isFinite(captured)
      || captured < start || payment.test !== false || payment.paid !== true || payment.status !== "succeeded"
      || !receiptId.test(payment.id) || payment.amount?.currency !== "RUB"
      || !/^[1-9]\d{0,7}\.\d{2}$/.test(payment.amount.value)) return;
  const review = plan === "quarter" || payment.amount.value !== SBP_PLANS[plan].rub + ".00"
    || !normalizeEmail(email) || /[<>,;\s\p{Cc}]/u.test(email)
    || email.toLowerCase() === process.env.NPD_REVIEW_EMAIL?.trim().toLowerCase()
    || payment.id === process.env.NPD_REVIEW_PAYMENT;
  return { id: payment.id, email, plan, amount: payment.amount.value,
    at: new Date(captured).toISOString(), stage: review ? "review" : "pending",
    reason: review ? "check-sale" : undefined };
}

// Same Lua transaction as the subscription grant. A repeated notice cannot reset
// the stage, even after the notification email was sent.
export const insertSale = `
if ARGV[1] ~= "" and redis.call("SET",KEYS[1],ARGV[1],"NX","EX",34560000) then
  redis.call("ZADD",KEYS[2],ARGV[2],ARGV[3])
end`;
export function saleArgs(sale?: Sale) {
  const key = receiptKey(sale?.id ?? "unused");
  return { key, args: sale ? [sealPrivateRecord(key, JSON.stringify(sale)), Date.now(), sale.id] : ["", 0, ""] };
}

export async function collectLegacy(sale?: Sale) {
  if (!sale) return;
  const redis = getRedis();
  if (!redis) throw new Error("Missing NPD storage");
  const { key, args } = saleArgs(sale);
  await redis.eval(insertSale, [key, receiptDue], args);
}

export async function loadSale(id: string) {
  const key = receiptKey(id);
  const raw = await getRedis()!.get<string>(key);
  if (!raw?.startsWith("between:encrypted:")) return null;
  const sale = readPrivateJson<Sale>(key, raw);
  return sale?.id === id ? { raw, sale } : null;
}

export async function moveSale(raw: string, sale: Sale, delay: number | null) {
  const key = receiptKey(sale.id);
  const next = sealPrivateRecord(key, JSON.stringify(sale));
  const ok = await getRedis()!.eval(`
if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[3] == "-" then
  redis.call("ZREM",KEYS[2],ARGV[4])
  redis.call("SET",KEYS[1],ARGV[2],"EX",34560000)
else
  redis.call("ZADD",KEYS[2],ARGV[3],ARGV[4])
  redis.call("SET",KEYS[1],ARGV[2],"EX",34560000)
end
return 1`, [key, receiptDue], [raw, next, delay === null ? "-" : Date.now()+delay, sale.id]);
  return ok === 1 ? next : null;
}
