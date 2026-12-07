import { handleCallback } from "@vercel/queue";
import { runCompanionReminderSchedule } from "@/lib/companion-reminder-server";
import { runEveningCheckins } from "@/lib/evening-checkin-server";
import { lastQueueTickKey, validNotificationTick } from "@/lib/notification-ticks";
import { getRedis } from "@/lib/redis";

export const maxDuration = 60;

export const POST = handleCallback<{ at: number; signature: string }>(async (payload) => {
  const now = new Date();
  if (process.env.VERCEL_ENV !== "production" || !validNotificationTick(payload, +now, process.env.CRON_SECRET?.trim() || "")) return;
  const result = await runCompanionReminderSchedule();
  if (!result) throw new Error("reminder runner unavailable");
  if (payload.at % 900_000 === 0) await runEveningCheckins(now);
  await getRedis()!.set(lastQueueTickKey, now.toISOString(), { ex: 86400 });
});
