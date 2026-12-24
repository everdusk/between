import { createHmac } from "node:crypto";
import {
  PRODUCT_PLANS,
  analyticsQuiet,
  SUBSCRIBE_FAILS,
  SUBSCRIBE_STEPS,
  messengerEventName,
  subscribeEventName,
  type AnalyticsEvent,
  type AnalyticsMessenger,
  type BotMilestone,
  type ProductPlan,
  type SubscribeFail,
  type SubscribeStep,
} from "./analytics-model";
import { posthogBrowserConfig } from "./posthog-env";
import { telegramCampaignSource } from "./campaign-source";
import type { FunnelDevice } from "./funnel-device";

export async function captureSurveyEvent(event: "web_landing_start" | "web_survey_step" | "web_registration_step",
  properties: Record<string, unknown>, device: string, pepper: string): Promise<boolean> {
  const cfg = posthogBrowserConfig({ key: process.env.POSTHOG_KEY, host: process.env.POSTHOG_HOST });
  if (!cfg) return false;
  try {
    const response = await fetch(`${cfg.host}/capture/`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        api_key: cfg.token, event, distinct_id: productDistinctId(pepper, "web", `web:${device}`),
        properties: { ...properties, $geoip_disable: true, $process_person_profile: false },
      }),
    });
    return response.ok;
  } catch { return false; }
}

/** A tagged bot start, separate from daily visits and Yandex offline conversions. */
export async function captureServerCampaignStart(input: {
  payload: string | null;
  messenger: AnalyticsMessenger;
  userId: number | string;
  username?: string | null;
}): Promise<void> {
  if (input.messenger !== "telegram") return;
  const campaign = telegramCampaignSource(input.payload);
  if (!campaign || analyticsQuiet({ ...input, owners: process.env.ANALYTICS_OWNERS })) return;
  const cfg = posthogBrowserConfig({ key: process.env.POSTHOG_KEY, host: process.env.POSTHOG_HOST });
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!cfg || !pepper) return;
  try {
    await fetch(`${cfg.host}/capture/`, {
      method: "POST",
      signal: AbortSignal.timeout(3000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: cfg.token,
        event: "telegram_campaign_start",
        distinct_id: productDistinctId(pepper, input.messenger, input.userId),
        properties: {
          messenger: input.messenger,
          ...campaign,
          $geoip_disable: true,
          // Keep the first tagged campaign; later starts cannot overwrite it.
          $set_once: { first_tagged_campaign: campaign.campaign_tag },
        },
      }),
    });
  } catch {
    // Analytics must never prevent the welcome message.
  }
}

/**
 * PostHog person for a messenger user.
 * The bot and the mini app both use it, so one person who did either is one user.
 */
export function productDistinctId(
  pepper: string,
  messenger: AnalyticsMessenger,
  userId: number | string,
): string {
  return createHmac("sha256", pepper).update(`${messenger}:${userId}`).digest("hex").slice(0, 32);
}

/** Only the authorized product pseudonym, channel and step. No profile or answer data. */
export async function captureBotMilestone(
  messenger: "telegram" | "max",
  milestone: BotMilestone | "paywall",
  pseudonym: string,
) {
  if (!/^[a-f0-9]{32}$/.test(pseudonym)) return;
  const cfg = posthogBrowserConfig({ key: process.env.POSTHOG_KEY, host: process.env.POSTHOG_HOST });
  if (!cfg) return;
  try {
    await fetch(`${cfg.host}/capture/`, {
      method: "POST",
      signal: AbortSignal.timeout(1800),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: cfg.token,
        event: messengerEventName(messenger, milestone),
        distinct_id: pseudonym,
        properties: { messenger, $geoip_disable: true, $process_person_profile: false },
      }),
    });
  } catch {
    // Telemetry must not interrupt onboarding or payment.
  }
}

/** One funnel step from the bot or the mini app. The distinct id is a hash, not the messenger user id. */
export async function captureServerProduct(input: {
  messenger: AnalyticsMessenger;
  event: AnalyticsEvent;
  userId: number | string;
  plan?: ProductPlan;
  deviceType?: FunnelDevice;
}): Promise<void> {
  const cfg = posthogBrowserConfig({
    key: process.env.POSTHOG_KEY,
    host: process.env.POSTHOG_HOST,
  });
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!cfg || !pepper) return;
  const properties: Record<string, unknown> = { messenger: input.messenger, $geoip_disable: true };
  if (input.deviceType) properties.funnel_device = input.deviceType;
  if (input.plan && (PRODUCT_PLANS as readonly string[]).includes(input.plan)) properties.plan = input.plan;
  try {
    await fetch(`${cfg.host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: cfg.token,
        event: messengerEventName(input.messenger, input.event),
        distinct_id: productDistinctId(pepper, input.messenger, input.userId),
        properties,
      }),
    });
  } catch {
    // PostHog being down does not change the journal.
  }
}

/** A checkout action. PostHog only: it does not move the `/stats` counters. Same person as the funnel. */
export async function captureServerSubscribe(input: {
  messenger: AnalyticsMessenger;
  step: SubscribeStep;
  plan?: ProductPlan | null;
  fail?: SubscribeFail | null;
  actorId: string | number;
}): Promise<void> {
  if (!(SUBSCRIBE_STEPS as readonly string[]).includes(input.step)) return;
  const cfg = posthogBrowserConfig({
    key: process.env.POSTHOG_KEY,
    host: process.env.POSTHOG_HOST,
  });
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!cfg || !pepper) return;
  const properties: Record<string, unknown> = {
    messenger: input.messenger,
    step: input.step,
    $geoip_disable: true,
  };
  if (input.plan && (PRODUCT_PLANS as readonly string[]).includes(input.plan)) properties.plan = input.plan;
  if (
    input.step === "pay_fail" &&
    input.fail &&
    (SUBSCRIBE_FAILS as readonly string[]).includes(input.fail)
  ) {
    properties.fail = input.fail;
  }
  try {
    await fetch(`${cfg.host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: cfg.token,
        event: subscribeEventName(input.messenger),
        distinct_id: productDistinctId(pepper, input.messenger, input.actorId),
        properties,
      }),
    });
  } catch {
    // A missed event does not change the payment.
  }
}
