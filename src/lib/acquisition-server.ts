import { after } from "next/server";
import { getRedis } from "./redis";
import { queueMessengerConversion } from "./acquisition-store";
import { syncAcquisition } from "./acquisition-sync";
import type { AcquisitionMessenger } from "./acquisition";
import { captureServerCampaignStart } from "./product-analytics-server";
import { landingStep } from "./landing-funnel";
import { analyticsQuiet } from "./analytics-model";
import type { AudienceDetails } from "./audience-model";

export function scheduleAcquisitionSync() {
  after(async () => {
    try {
      const redis = getRedis();
      if (redis) await syncAcquisition(redis);
    } catch {
      console.warn("messenger acquisition upload unavailable");
    }
  });
}

export async function trackMessengerStart(input: { payload: string | null; messenger: AcquisitionMessenger; userId: number; username?: string | null }) {
  await captureServerCampaignStart(input);
  try {
    const redis = getRedis();
    const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
    if (!redis || !pepper) return;
    // Persist before acknowledging the messenger webhook; upload after its reply.
    const ownerTestUntil = Date.parse(process.env.METRIKA_OWNER_TEST_UNTIL ?? "") / 1000;
    const owners = process.env.ANALYTICS_OWNERS;
    const source: AudienceDetails = {};
    const attributed = await queueMessengerConversion(redis, { ...input, pepper, owners, ownerTestUntil,
      onSource: (tags, direct) => { source.tags = tags; source.direct = direct; },
    });
    if (attributed && !analyticsQuiet({ ...input, owners })) {
      await landingStep(input.messenger, input.userId, "bot_start", pepper, undefined, source);
    }
    scheduleAcquisitionSync();
  } catch {
    console.warn("messenger acquisition could not be recorded");
  }
}
