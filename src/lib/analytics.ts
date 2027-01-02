import { createHmac } from "node:crypto";
import {
  ANALYTICS_EVENTS,
  ANALYTICS_MESSENGERS,
  WEEK_RETURN_OFFSET,
  analyticsCohortKey,
  analyticsCount,
  analyticsCounterKey,
  analyticsDedupKey,
  emptyAnalyticsCounts,
  reportDaySpan,
  statsWindow,
  analyticsQuiet,
  snapshotFromReads,
  sumCountRows,
  type AnalyticsEvent,
  type AnalyticsMessenger,
  type AnalyticsSnapshot,
  type MessengerReport,
  type ProductPlan,
  type SubscribeFail,
  type SubscribeStep,
} from "./analytics-model";
import { captureServerProduct, captureServerSubscribe } from "./product-analytics-server";
import { captureBotMilestone, productDistinctId } from "./product-analytics-server";
import { getRedis } from "./redis";
import { landingStep, paidActor } from "./landing-funnel";
import { DEFAULT_TIME_ZONE } from "./types";
import { todayInTimeZone } from "./zoned";

export type { AnalyticsEvent, AnalyticsSnapshot };
export {
  acceptClientEvent,
  formatAnalyticsReport,
  isAnalyticsOwner,
} from "./analytics-model";

const DEDUP_TTL_SEC = 3 * 24 * 60 * 60;
const PAID_DEDUP_TTL_SEC = 40 * 24 * 60 * 60;
const COUNTER_TTL_SEC = 400 * 24 * 60 * 60;

export type AnalyticsRedis = {
  landingStep?: typeof landingStep;
  sadd: (key: string, member: string) => Promise<number>;
  expire: (key: string, seconds: number) => Promise<unknown>;
  incr: (key: string) => Promise<number>;
  mget: (...keys: string[]) => Promise<(number | string | null)[]>;
};

/** Hex mark for “this event already happened”. The Telegram id is not in the key. */
export function analyticsDedupToken(pepper: string, material: string): string {
  return createHmac("sha256", pepper).update(material).digest("hex");
}

export async function recordAnalytics(
  redis: AnalyticsRedis,
  input: {
    userId: number | string;
    event: AnalyticsEvent;
    messenger: AnalyticsMessenger;
    day: string;
    cohort?: string;
    offset?: number;
    /** Resolved chat for a purchase. Keep the original owner in the charge dedup token. */
    landingActor?: string | number;
    /** Payment charge id. Same charge is counted once, even if Telegram retries. */
    salt?: string;
    pepper: string;
  },
): Promise<"counted" | "duplicate"> {
  const material = input.salt
    ? `${input.messenger}:${input.userId}:${input.event}:${input.salt}`
    : `${input.messenger}:${input.userId}:${input.event}:${input.day}`;
  const token = analyticsDedupToken(input.pepper, material);
  const dedupKey = input.salt ? "between:analytics:dedup:paid" : analyticsDedupKey(input.day);
  const added = await redis.sadd(dedupKey, token);
  if (String(added) === "0") return "duplicate";

  const keys = [analyticsCounterKey(input.day, input.event, input.messenger)];
  if (input.event === "visit" && input.cohort && input.offset === 0) {
    keys.push(analyticsCohortKey(input.cohort, 0, input.messenger));
  }
  if (
    input.event === "visit" &&
    input.cohort &&
    input.offset != null &&
    input.offset >= 1 &&
    input.offset <= 7
  ) {
    const mark = analyticsDedupToken(
      input.pepper,
      `${input.messenger}:${input.userId}:week:${input.cohort}`,
    );
    const seen = await redis.sadd(`between:analytics:return:${input.messenger}:${input.cohort}`, mark);
    await redis
      .expire(`between:analytics:return:${input.messenger}:${input.cohort}`, COUNTER_TTL_SEC)
      .catch(() => undefined);
    if (seen === 1) {
      keys.push(analyticsCohortKey(input.cohort, WEEK_RETURN_OFFSET, input.messenger));
    }
  }
  for (const key of keys) {
    await redis.incr(key);
    await redis.expire(key, COUNTER_TTL_SEC).catch(() => undefined);
  }
  await redis.expire(dedupKey, input.salt ? PAID_DEDUP_TTL_SEC : DEDUP_TTL_SEC).catch(() => undefined);
  if (input.event === "paywall" || input.event === "paid") {
    await redis.landingStep?.(input.messenger, input.landingActor ?? input.userId, input.event, input.pepper, input.day);
  }
  return "counted";
}

export async function loadAnalyticsReport(
  redis: AnalyticsRedis,
  now = new Date(),
): Promise<AnalyticsSnapshot> {
  const today = todayInTimeZone(DEFAULT_TIME_ZONE, now);
  const { reportDays, cohortDays: cohortSpan } = reportDaySpan();
  const days = statsWindow(today, reportDays);
  const cohortDays = statsWindow(today, cohortSpan);

  const keys: string[] = [];
  for (const messenger of ANALYTICS_MESSENGERS) {
    for (const day of days) {
      for (const event of ANALYTICS_EVENTS) keys.push(analyticsCounterKey(day, event, messenger));
    }
  }
  for (const day of days) {
    for (const event of ANALYTICS_EVENTS) keys.push(analyticsCounterKey(day, event));
  }
  for (const messenger of ANALYTICS_MESSENGERS) {
    for (const day of cohortDays) {
      keys.push(
        analyticsCohortKey(day, 0, messenger),
        analyticsCohortKey(day, WEEK_RETURN_OFFSET, messenger),
      );
    }
  }
  for (const day of cohortDays) {
    keys.push(analyticsCohortKey(day, 0), analyticsCohortKey(day, WEEK_RETURN_OFFSET));
  }
  const raw = keys.length ? await redis.mget(...keys) : [];

  let cursor = 0;
  const readDays = () =>
    days.map((day) => {
      const counts = emptyAnalyticsCounts();
      for (const event of ANALYTICS_EVENTS) {
        counts[event] = analyticsCount(raw[cursor]);
        cursor += 1;
      }
      return { day, counts };
    });
  const readCohorts = () =>
    cohortDays.map((day) => {
      const row = {
        day,
        d0: analyticsCount(raw[cursor]),
        week: analyticsCount(raw[cursor + 1]),
      };
      cursor += 2;
      return row;
    });

  const byMessenger = {
    telegram: readDays(),
    max: readDays(),
    web: readDays(),
  };
  const legacyDays = readDays();
  const cohorts = {
    telegram: readCohorts(),
    max: readCohorts(),
    web: readCohorts(),
  };
  const legacyCohorts = readCohorts();
  byMessenger.telegram = sumCountRows(byMessenger.telegram, legacyDays);
  cohorts.telegram = cohorts.telegram.map((row, index) => ({
    day: row.day,
    d0: row.d0 + legacyCohorts[index].d0,
    week: row.week + legacyCohorts[index].week,
  }));

  const messengers = {} as AnalyticsSnapshot["messengers"];
  for (const messenger of ANALYTICS_MESSENGERS) {
    const shot = snapshotFromReads(today, byMessenger[messenger], cohorts[messenger]);
    const part: MessengerReport = {
      todayCounts: shot.todayCounts,
      totals: shot.totals,
      cohorts: shot.cohorts,
    };
    messengers[messenger] = part;
  }
  return { today, windowDays: days.length, messengers };
}

export function analyticsRedis(): AnalyticsRedis | null {
  const redis = getRedis();
  if (!redis) return null;
  return {
    landingStep,
    sadd: (key, member) => redis.sadd(key, member),
    expire: (key, seconds) => redis.expire(key, seconds),
    incr: (key) => redis.incr(key),
    mget: (...keys) => redis.mget<(number | string | null)[]>(...keys),
  };
}

export async function recordPaidAnalytics(
  userId: number,
  chargeId: string | undefined,
  now = new Date(),
  username?: string | null,
  plan?: ProductPlan,
): Promise<void> {
  if (
    analyticsQuiet({
      username,
      userId,
      messenger: "telegram",
      owners: process.env.ANALYTICS_OWNERS,
    })
  ) {
    return;
  }
  const redis = analyticsRedis();
  const pepper = process.env.BOT_TOKEN?.trim();
  if (!redis || !pepper) return;
  const day = todayInTimeZone(DEFAULT_TIME_ZONE, now);
  const result = await recordAnalytics(redis, {
    userId,
    event: "paid",
    messenger: "telegram",
    day,
    salt: chargeId || undefined,
    pepper,
  });
  if (result === "counted") {
    await captureServerProduct({ messenger: "telegram", event: "paid", userId, plan });
  }
}

const SBP_BOOKED_KEY = "between:analytics:sbp-booked";

/** The charge was written to the paid counter, or it was not one of ours. */
export async function rememberSbpPayment(paymentId: string): Promise<void> {
  const redis = getRedis();
  if (!redis || !paymentId) return;
  await redis.sadd(SBP_BOOKED_KEY, paymentId);
  await redis.expire(SBP_BOOKED_KEY, COUNTER_TTL_SEC);
}

export async function sbpPaymentBooked(paymentId: string): Promise<boolean> {
  const redis = getRedis();
  if (!redis || !paymentId) return false;
  const seen = await redis.sismember(SBP_BOOKED_KEY, paymentId);
  return Number(seen) === 1;
}

/** Resolve the linked messenger identity before incrementing any purchase counter. */
export async function purchaseIdentity(messenger: AnalyticsMessenger, owner: string,
  lookup: (id: string) => Promise<{ telegramUsername?: string | null; telegramUserId: number | null; maxUserId: number | null } | null>) {
  const account = owner.startsWith("web:") ? await lookup(owner.slice(4)) : null;
  const actor = messenger === "web" ? undefined : await paidActor(messenger, owner, async () => account);
  const owners = process.env.ANALYTICS_OWNERS;
  const quiet = analyticsQuiet({ messenger, userId: actor, username: account?.telegramUsername, owners }) ||
    analyticsQuiet({ messenger: "max", userId: account?.maxUserId, owners });
  return { actor, quiet };
}

/** A confirmed, user-initiated YooKassa purchase. */
export async function recordSbpPaid(input: {
  userId: string;
  messenger: AnalyticsMessenger;
  plan: ProductPlan;
  paymentId: string;
  step: "paid" | "pending";
  at?: Date;
}): Promise<"counted" | "duplicate" | "skipped"> {
  const redis = analyticsRedis();
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!redis || !pepper) return "skipped";
  try {
    const { actor, quiet } = await purchaseIdentity(input.messenger, input.userId,
      async id => (await import("./web-account-store")).loadAccount(id));
    if (quiet) {
      await rememberSbpPayment(input.paymentId);
      return "skipped";
    }
    const result = await recordAnalytics(redis, {
      userId: input.userId,
      landingActor: actor ?? undefined,
      event: "paid",
      messenger: input.messenger,
      day: todayInTimeZone(DEFAULT_TIME_ZONE, input.at),
      salt: input.paymentId,
      pepper,
    });
    if (result === "counted") {
      await captureServerProduct({
        messenger: input.messenger,
        event: "paid",
        userId: input.userId,
        plan: input.plan,
      });
      await captureServerSubscribe({
        messenger: input.messenger,
        step: input.step,
        plan: input.plan,
        actorId: input.userId,
      });
    }
    await rememberSbpPayment(input.paymentId);
    return result;
  } catch {
    return "skipped";
  }
}

/** A checkout step for the same person as the funnel. It does not move `/stats`. */
export async function trackSubscribeStep(input: {
  userId: number | string;
  messenger: AnalyticsMessenger;
  username?: string | null;
  step: SubscribeStep;
  plan?: ProductPlan;
  fail?: SubscribeFail;
}): Promise<void> {
  if (
    analyticsQuiet({
      username: input.username,
      userId: input.userId,
      messenger: input.messenger,
      owners: process.env.ANALYTICS_OWNERS,
    })
  ) {
    return;
  }
  await captureServerSubscribe({
    messenger: input.messenger,
    step: input.step,
    plan: input.plan,
    fail: input.fail,
    actorId: input.userId,
  });
}

/** Private funnel only. Deliberate opens are distinct from automatic trial offers. */
export async function trackIntent(messenger: AnalyticsMessenger, userId:number|string, stage:"checkout"|"manual_offer", username?:string|null) {
  if (messenger === "web" || analyticsQuiet({ messenger,userId,username,owners:process.env.ANALYTICS_OWNERS })) return;
  await landingStep(messenger,userId,stage,process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim() || "");
}

/** Count a delivered offer using the same daily dedup key as the Mini App. */
export async function countBotOffer(messenger: "telegram" | "max", userId: number, username?: string | null, manual = false) {
  if (analyticsQuiet({ messenger, userId, username, owners: process.env.ANALYTICS_OWNERS })) return;
  const redis = analyticsRedis();
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!redis || !pepper) return;
  try {
    if (manual) await trackIntent(messenger, userId, "manual_offer", username);
    const result = await recordAnalytics(redis, {
      messenger, userId, event: "paywall", day: todayInTimeZone(DEFAULT_TIME_ZONE), pepper,
    });
    if (result === "counted") {
      const pseudonym = productDistinctId(pepper, messenger, userId);
      await captureBotMilestone(messenger, "paywall", pseudonym);
    }
  } catch {
    // Delivery already succeeded. Do not retry the message for a missed metric.
  }
}

/** A bot step. The mini app reports the same person through `/api/analytics`. One person, one step, one messenger, one day. */
export async function trackServerEvent(input: {
  userId: number | string;
  event: AnalyticsEvent;
  messenger: AnalyticsMessenger;
  username?: string | null;
}): Promise<void> {
  if (
    analyticsQuiet({
      username: input.username,
      userId: input.userId,
      messenger: input.messenger,
      owners: process.env.ANALYTICS_OWNERS,
    })
  ) {
    return;
  }
  const redis = analyticsRedis();
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  // Process every transition, including a re-block on the same day.
  if (input.event === "block" && pepper) await landingStep(input.messenger, input.userId, "block", pepper);
  let counted = !redis || !pepper;
  try {
    if (redis && pepper) {
      const result = await recordAnalytics(redis, {
        userId: input.userId,
        event: input.event,
        messenger: input.messenger,
        day: todayInTimeZone(DEFAULT_TIME_ZONE),
        pepper,
      });
      counted = result === "counted";
    }
  } catch {
    // The reply is already on its way. A missed counter can wait for the next message.
    counted = false;
  }
  if (counted) await captureServerProduct(input);
}
