import { NextResponse } from "next/server";
import { sendBatch } from "@vercel/queue";
import { runCompanionReminderSchedule } from "@/lib/companion-reminder-server";
import { notificationTicks, tickTopic } from "@/lib/notification-ticks";
import { scheduleAcquisitionSync } from "@/lib/acquisition-server";
import { runEveningCheckins } from "@/lib/evening-checkin-server";
import { redisConfigured, saveDigestRun } from "@/lib/redis";
import { maxToken, ensureMaxSubscription } from "@/lib/max-bot";
import { ensureTelegramBlocks } from "@/lib/telegram-bot";

export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  scheduleAcquisitionSync();
  if (!redisConfigured()) return NextResponse.json({ ok: false, error: "server_not_configured" }, { status: 503 });
  const start = new Date();
  await Promise.all([
    process.env.BOT_TOKEN?.trim() && ensureTelegramBlocks(),
    maxToken() && ensureMaxSubscription(),
  ]);
  const [counts, , published] = await Promise.all([
    runEveningCheckins(start),
    process.env.VERCEL_ENV === "production" && runCompanionReminderSchedule(),
    process.env.VERCEL_ENV === "production"
      ? sendBatch(tickTopic, notificationTicks(Date.now(), secret)).then(results => results.every(r => r.status !== "failed")).catch(() => false)
      : true,
  ]);
  const run = { ...counts, at: start.toISOString(), ms: Date.now() - start.getTime() };
  await saveDigestRun(run).catch(() => console.warn("digest summary unavailable"));
  console.info("digest", JSON.stringify(run));
  return NextResponse.json({ ok: published, ...run, ticksPublished: published }, { status: published ? 200 : 503 });
}

export const POST = GET;
