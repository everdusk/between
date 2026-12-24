import { NextResponse } from "next/server";
import { createStarsInvoice } from "@/lib/stars-invoice";
import { validateInitData } from "@/lib/telegram-auth";
import type { PremiumPlan } from "@/lib/week-access";

import { isPremiumPlan } from "@/lib/premium-pricing";

export async function POST(req: Request) {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) {
    return NextResponse.json({ ok: false, error: "server_not_configured" }, { status: 503 });
  }
  const initData = req.headers.get("x-telegram-init-data");
  if (!initData) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const validated = validateInitData(initData);
  if (!validated) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let plan: PremiumPlan;
  let locale: "en" | "ru" = /^en(?:-|$)/i.test(validated.user.language_code ?? "") ? "en" : "ru";
  try {
    const body = (await req.json()) as { plan?: unknown; locale?: unknown };
    if (body?.locale === "en" || body?.locale === "ru") locale = body.locale;
    if (!isPremiumPlan(body?.plan)) return NextResponse.json({ ok: false, error: "bad_plan" }, { status: 400 });
    plan = body.plan;
  } catch {
    return NextResponse.json({ ok: false, error: "bad_json" }, { status: 400 });
  }

  const { created, amount } = await createStarsInvoice(plan, locale);
  if (!created.ok || !created.result) {
    return NextResponse.json(
      { ok: false, error: created.ok ? "no_link" : created.description },
      { status: 502 },
    );
  }

  return NextResponse.json({
    ok: true,
    url: created.result,
    starPrice: amount,
    plan,
    userId: validated.user.id,
  });
}
