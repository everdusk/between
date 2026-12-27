import { after } from "next/server";
import type { Redis } from "@upstash/redis";
import { landingKey } from "./landing-funnel";
import { freeAnswers } from "./companion-credits";
import { todayInTimeZone } from "./zoned";
import { DEFAULT_TIME_ZONE } from "./types";

type Channel = "telegram" | "max";
export const problems = {
  model: "Не удалось подготовить ответ",
  timeout: "Истекло время ожидания модели",
  limit: "Лимит запросов или баланс модели",
  send: "Нет подтверждения от мессенджера",
  commit: "Не удалось зафиксировать отправку",
  service: "Ошибка обработки сообщения",
  extra: "Сбой после ответа (например, уведомление)",
};
type Problem = keyof typeof problems;
type Signal = Problem | "earlyText" | "continued" | "request" | "tourSent" | "begin" | "end" | "delivered";

// Update only existing attributed sessions. No text, IDs, exception strings or
// new TTLs. Timestamps for in-flight work expire with the landing cohort.
export const trialScript = `
if redis.call("HEXISTS", KEYS[1], "bot_start")==0 then return 0 end
local event, day, slot, value = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
if event=="begin" or event=="end" then
  local field="trial:"..event
  if tonumber(redis.call("HGET",KEYS[1],field) or 0)<tonumber(value) then
    redis.call("HSET",KEYS[1],field,value)
    if event=="begin" then redis.call("HSET",KEYS[1],"trial:beginSlot",slot) end
  end
elseif event=="delivered" then
  redis.call("HSETNX",KEYS[1],"trial:ms:"..slot,value)
  if slot=="0" then
    redis.call("HSETNX",KEYS[1],"trial:introDay",day)
    redis.call("HSETNX",KEYS[1],"trial:introAt",ARGV[5])
  end
elseif event=="continued" then
  redis.call("HSET",KEYS[1],"trial:continued",1,"trial:active:"..day,1)
  local first=tonumber(redis.call("HGET",KEYS[1],"trial:introAt") or 0)
  if first>0 then
    local elapsed=math.floor((tonumber(ARGV[5])-first)/86400000)
    if elapsed==1 or elapsed==3 then redis.call("HSET",KEYS[1],"trial:day:"..elapsed,1) end
  end
else
  redis.call("HSET",KEYS[1],"trial:"..event,1)
  if tonumber(slot)>=0 then redis.call("HSET",KEYS[1],"trial:failed:"..slot,1) end
end
return 1`;

function trialSlot(reserved: number | "intro") {
  if (reserved === "intro") return 0;
  return reserved > 0 && reserved <= freeAnswers ? freeAnswers - reserved + 1 : -1;
}

export function trialObserver(redis: Redis, channel: Channel, userId: number, defer = after) {
  const started = Date.now();
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  const key = pepper && landingKey(channel, userId, pepper);
  const day = todayInTimeZone(DEFAULT_TIME_ZONE);
  let attempt = -1;
  const pending: Promise<void>[] = [];
  function record(event: Signal, slot = -1, value = 1, immediate = false) {
    if (!key) return;
    const when = event === "delivered" ? todayInTimeZone(DEFAULT_TIME_ZONE) : day;
    const at = event === "delivered" ? Date.now() : started;
    const write = async () => {
      try { await redis.eval(trialScript, [key], [event, when, String(slot), String(value), String(at)]); }
      catch { console.warn("trial_analytics_unavailable", { channel }); }
    };
    // Record a start even if the worker is killed. Never hold up delivery.
    if (immediate) pending.push(write());
    else {
      try { defer(write); }
      catch { console.warn("trial_analytics_unavailable", { channel }); }
    }
  }
  return {
    stage: "service" as Problem,
    mark(event: "earlyText" | "continued" | "request") { record(event, -1, 1, true); },
    begin(reserved: number | "intro") {
      attempt = trialSlot(reserved);
      if (attempt >= 0) record("begin", attempt, started, true);
    },
    fail(kind: Problem) {
      console.warn("between_bot_failure", { channel, kind });
      record(kind, kind === "extra" ? -1 : attempt);
    },
    delivered(intro: boolean, metered: boolean, reserved: number | "intro", tour: boolean) {
      this.stage = "extra";
      if (tour) record("tourSent");
      const slot = intro ? 0 : metered && typeof reserved === "number" ? trialSlot(reserved) : -1;
      if (slot >= 0) record("delivered", slot, Math.max(1, Date.now()-started));
    },
    finish() {
      if (attempt >= 0) record("end", attempt, started);
      if (!pending.length) return;
      try { defer(async () => { await Promise.all(pending); }); }
      catch { /* Outside a Next.js request, the in-flight write already handles errors. */ }
    },
  };
}
