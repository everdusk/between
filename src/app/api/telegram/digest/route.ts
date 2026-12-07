import { NextResponse } from "next/server";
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
  const counts = await runEveningCheckins(start);
  const run = { ...counts, at: start.toISOString(), ms: Date.now() - start.getTime() };
  await saveDigestRun(run).catch(() => console.warn("digest summary unavailable"));
  console.info("digest", JSON.stringify(run));
  return NextResponse.json({ ok: true, ...run });
}

export const POST = GET;
