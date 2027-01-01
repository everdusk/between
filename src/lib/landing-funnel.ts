import { createHmac } from "node:crypto";
import { statsWindow, type AnalyticsMessenger, type BotMilestone } from "./analytics-model";
import { getRedis } from "./redis";
import { captureBotMilestone, productDistinctId } from "./product-analytics-server";
import { todayInTimeZone } from "./zoned";
import { DEFAULT_TIME_ZONE } from "./types";
import { adTags, category, type AudienceDetails } from "./audience-model";
import { privateHashFieldKey, privateStorageKeyId, sealPrivateRecord } from "./private-storage";

import { isGoal } from "./intake-goals";

export const stages = [
  "bot_start", "onboarding_welcome", "onboarding_tour", "onboarding_methods",
  "onboarding_profile", "onboarding_gender", "onboarding_name", "onboarding_age",
  "onboarding_therapy", "onboarding_complete", "paywall", "paid", "adult", "goal",
] as const satisfies readonly (BotMilestone | "paywall" | "paid" | "adult" | "goal")[];
export type Stage = typeof stages[number];
export const labels = ["Запуск", "Приветствие", "Знакомство", "Как это работает", "К профилю",
  "Пол", "Имя", "Возраст", "Вопрос о психологе", "Первый запрос", "Тарифы", "Оплата", "Подтвердили 18+", "Выбрали цель"];
const channels = ["telegram", "max"] as const;
const ttl = 30 * 86400;

// Local first-touch cohort. One short-lived flag per step per visitor. Payments
// count people here, even if multiple distinct charges are recorded in /stats.
const increment = `
if ARGV[1] == "bot_start" and redis.call("EXISTS", KEYS[1]) == 0 then
  redis.call("HSET", KEYS[1], "day", ARGV[2])
  redis.call("EXPIRE", KEYS[1], ARGV[3])
end
local day = redis.call("HGET", KEYS[1], "day")
if not day or day > ARGV[2] then return 0 end
local stage = ARGV[1]
if stage == "restart" or stage == "unblock" then
  if redis.call("HEXISTS", KEYS[1], "block") == 1 then
    redis.call("HDEL", KEYS[1], "stopped")
    if stage == "restart" then redis.call("HSET", KEYS[1], "restarted", "1") end
  end
  return 0
end
if stage == "manual_offer" or stage == "checkout" then
  return redis.call("HSETNX", KEYS[1], stage, "1")
end
if stage == "activity" then
  if day < ARGV[2] and redis.call("HEXISTS", KEYS[1], "onboarding_complete") == 1 then
    redis.call("HSET", KEYS[1], "returned", "1")
  end
  return 0
end
if stage == "block" then
  redis.call("HSET", KEYS[1], "stopped", "1")
  redis.call("HSETNX", KEYS[1], "blockedAfter", redis.call("HGET", KEYS[1], "last") or "bot_start")
end
if redis.call("HSETNX", KEYS[1], ARGV[1], "1") == 0 then return 0 end
if stage ~= "block" then redis.call("HSET", KEYS[1], "last", stage) end
if stage == "bot_start" then
  local members = ARGV[4] .. day .. ":members"
  redis.call("SADD", members, KEYS[1])
  redis.call("EXPIRE", members, ARGV[3])
end
if ARGV[6] == "skip" then
  redis.call("HDEL", KEYS[1], "detail:onboarding_gender")
  redis.call("HSET", KEYS[1], "skip", "1")
elseif ARGV[5] ~= "" and redis.call("HEXISTS", KEYS[1], "skip") == 0 then
  redis.call("HSET", KEYS[1], "detail:" .. stage, ARGV[5])
end
local total = ARGV[4] .. day .. ":" .. ARGV[1]
redis.call("INCR", total)
redis.call("EXPIRE", total, ARGV[3])
return 1`;

export const prefix = (channel: string) => "between:landing:cohort:" + channel + ":";
export function landingKey(messenger: "telegram" | "max", actor: number | string, pepper: string) {
  return "between:landing:steps:" + createHmac("sha256", pepper).update(`landing:${messenger}:${actor}`).digest("hex");
}

// Billing uses the journal owner, while acquisition uses the messenger ID.
export async function paidActor(channel: "telegram" | "max", owner: number | string,
  lookup: (id: string) => Promise<{telegramUserId: number | null; maxUserId: number | null} | null>) {
  if (typeof owner === "number") return owner;
  if (owner.startsWith("web:")) {
    const linked = await lookup(owner.slice(4));
    return channel === "max" ? linked?.maxUserId : linked?.telegramUserId;
  }
  if (channel === "max" && /^max:[0-9]+$/.test(owner)) return owner.slice(4);
  return /^[0-9]+$/.test(owner) ? owner : undefined;
}

/** Only a validated feelbetween.app start creates a cohort. Payments and Mini App offers
 * already use the same product pseudonym in their existing analytics pipeline. */
export async function landingStep(
  messenger: AnalyticsMessenger, actor: number | string,
  stage: Stage | "manual_offer" | "checkout" | "block" | "unblock" | "restart" | "activity", pepper: string,
  day = todayInTimeZone(DEFAULT_TIME_ZONE), detail?: AudienceDetails,
) {
  if (messenger === "web" || !pepper) return;
  try {
    if (stage === "paid") {
      const id = await paidActor(messenger, actor, async id => (await import("./web-account-store")).loadAccount(id));
      if (!id) return;
      actor = id;
    }
    const key = landingKey(messenger, actor, pepper);
    const fields = stage === "bot_start" ? { ...adTags(detail?.tags), direct: detail?.direct === true }
      : stage === "goal" && isGoal(detail?.goal) ? { goal: detail.goal }
      : { ...category(detail?.mark, detail?.topics), ...(stage === "onboarding_complete" && detail?.recurring && { recurring: true }) };
    const sealed = Object.keys(fields).length && privateStorageKeyId()
      ? sealPrivateRecord(privateHashFieldKey(key, "detail:" + stage), JSON.stringify(fields)) : "";
    const added = await getRedis()?.eval(increment, [key], [stage, day, ttl, prefix(messenger),
      sealed, detail?.mark === "under18" ? "skip" : ""]);
    if (stage === "adult" || stage === "goal" || stage === "manual_offer" || stage === "checkout") return;
    if (stage === "restart" || stage === "unblock" || stage === "activity" || stage === "block") return;
    if (added === 1 && stage !== "paid" && stage !== "paywall") {
      const pseudonym = productDistinctId(pepper, messenger, actor);
      await captureBotMilestone(messenger, stage, pseudonym);
    }
  } catch {
    // A reporting failure must not change delivery or payment status.
  }
}

export async function landingReport(
  redis: Pick<import("./analytics").AnalyticsRedis, "mget">,
  today = todayInTimeZone(DEFAULT_TIME_ZONE),
) {
  const days = statsWindow(today, 30);
  const reportStages = [...stages, "block"];
  const keys = reportStages.flatMap(stage => channels.flatMap(channel =>
    days.map(day => prefix(channel) + day + ":" + stage)));
  const counts = await redis.mget(...keys);
  const totals = reportStages.map((_, i) => channels.map((_, j) => {
    const offset = (i * channels.length + j) * days.length;
    return counts.slice(offset, offset + days.length).reduce<number>((sum, n) => sum + Number(n || 0), 0);
  }));
  if (!totals[0].some(Boolean)) return "";
  return ["С лендинга за 30 дней · Telegram / MAX", ...totals.map((row, i) =>
    (labels[i] ?? "Блокировка или остановка") + " " + row.join(" / "))].join("\n");
}
