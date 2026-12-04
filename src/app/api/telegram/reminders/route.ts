import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runCompanionReminderSchedule } from "@/lib/companion-reminder-server";

export const maxDuration = 60;

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const received = request.headers.get("authorization");
  if (!secret || !received) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const expected = Buffer.from("Bearer " + secret);
  const provided = Buffer.from(received);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided))
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const result = await runCompanionReminderSchedule();
  if (!result) return NextResponse.json({ ok: false, error: "server_not_configured" }, { status: 503 });
  return NextResponse.json({ ok: true, ...result });
}
