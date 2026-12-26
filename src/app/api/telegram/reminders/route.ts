import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { reminderRunnerActive, runCompanionReminderSchedule } from "@/lib/companion-reminder-server";
import { getRedis, loadDigestRun } from "@/lib/redis";
import { lastQueueTickKey } from "@/lib/notification-ticks";
import { runEveningCheckins } from "@/lib/evening-checkin-server";
import { lastBillingTickKey, processSubscriptions } from "@/lib/subscription-server";
import { runReceipts } from "@/lib/npd-run";

export const maxDuration = 60;

// Report scheduler health without sending messages or refreshing the runner heartbeat.
export async function GET() {
  await connection();
  const [personalRemindersActive, maxRemindersActive, digest, lastQueueTick, lastBillingTick] = await Promise.all([
    reminderRunnerActive(), reminderRunnerActive("max"), loadDigestRun(), getRedis()?.get<string>(lastQueueTickKey),
    getRedis()?.get<string>(lastBillingTickKey),
  ]);
  return NextResponse.json({ personalRemindersActive, maxRemindersActive, lastHourlyRun: digest?.at ?? null, lastQueueTick: lastQueueTick ?? null, lastBillingTick:lastBillingTick??null }, {
    headers: { "Cache-Control": "public, max-age=0, s-maxage=15" },
  });
}

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const received = request.headers.get("authorization");
  if (!secret || !received) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const expected = Buffer.from("Bearer " + secret);
  const provided = Buffer.from(received);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided))
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const now = new Date();
  const [result] = await Promise.all([
    runCompanionReminderSchedule(),
    runReceipts(),
    processSubscriptions().then(({failed})=>{
      if (failed) console.error("subscription_tick_failed",failed);
    }).catch(()=>console.error("subscription_tick_unavailable")),
  ]);
  if (!result) return NextResponse.json({ ok: false, error: "server_not_configured" }, { status: 503 });
  // The two-minute tick also reaches half-hour and quarter-hour time zones.
  const evening = now.getUTCMinutes() % 15 < 2 ? await runEveningCheckins(now) : undefined;
  console.info("reminder_schedule", JSON.stringify({ ...result, evening }));
  return NextResponse.json({ ok: true, ...result, evening });
}
