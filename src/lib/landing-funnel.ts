import { createHmac } from "node:crypto";
import { statsWindow, type AnalyticsMessenger, type BotMilestone } from "./analytics-model";
import { getRedis } from "./redis";
import { captureBotMilestone, productDistinctId } from "./product-analytics-server";
import { todayInTimeZone } from "./zoned";
import { DEFAULT_TIME_ZONE } from "./types";

const stages = [
  "bot_start", "onboarding_welcome", "onboarding_tour", "onboarding_methods",
  "onboarding_profile", "onboarding_gender", "onboarding_name", "onboarding_age",
  "onboarding_therapy", "onboarding_complete", "paywall", "paid",
] as const satisfies readonly (BotMilestone | "paywall" | "paid")[];
type Stage = typeof stages[number];
const labels = ["Запуск", "Приветствие", "Знакомство", "Как это работает", "К профилю",
  "Пол", "Имя", "Возраст", "Вопрос о психологе", "Первый запрос", "Тарифы", "Оплата"];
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
if redis.call("HSETNX", KEYS[1], ARGV[1], "1") == 0 then return 0 end
local total = ARGV[4] .. day .. ":" .. ARGV[1]
redis.call("INCR", total)
redis.call("EXPIRE", total, ARGV[3])
return 1`;

const prefix = (channel: string) => "between:landing:cohort:" + channel + ":";

/** Only a validated feelbetween.app start creates a cohort. Payments and Mini App offers
 * already use the same product pseudonym in their existing analytics pipeline. */
export async function landingStep(
  messenger: AnalyticsMessenger, actor: number | string, stage: Stage, pepper: string,
  day = todayInTimeZone(DEFAULT_TIME_ZONE),
) {
  if (messenger === "web" || !pepper) return;
  try {
    const key = createHmac("sha256", pepper).update(`landing:${messenger}:${actor}`).digest("hex");
    const added = await getRedis()?.eval(increment, ["between:landing:steps:" + key], [stage, day, ttl, prefix(messenger)]);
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
  const keys = stages.flatMap(stage => channels.flatMap(channel =>
    days.map(day => prefix(channel) + day + ":" + stage)));
  const counts = await redis.mget(...keys);
  const totals = stages.map((_, i) => channels.map((_, j) => {
    const offset = (i * channels.length + j) * days.length;
    return counts.slice(offset, offset + days.length).reduce<number>((sum, n) => sum + Number(n || 0), 0);
  }));
  if (!totals[0].some(Boolean)) return "";
  return ["С лендинга за 30 дней · Telegram / MAX", ...totals.map((row, i) =>
    labels[i] + " " + row.join(" / "))].join("\n");
}
