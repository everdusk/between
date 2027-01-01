import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { trackIntent } from "@/lib/analytics";
import { actorFromRequest } from "@/lib/account-actor";
import { redisConfigured } from "@/lib/redis";
import { createSbpPayment, fetchSbpPayment, settleSbpPayment } from "@/lib/sbp-live";
import { sbpQrPayload } from "@/lib/sbp";
import { isSbpPlan, sbpCatalog } from "@/lib/sbp-plans";
import { normalizeEmail } from "@/lib/web-account";

function misconfigured() {
  return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad_json" }, { status: 400 });
  }
  const plan = (body as { plan?: unknown }).plan;
  const email = normalizeEmail((body as { email?: unknown }).email);
  if (!isSbpPlan(plan) || !email) {
    return NextResponse.json({ ok: false, error: "bad_payment" }, { status: 400 });
  }
  const actor = await actorFromRequest(req);
  if (!actor) return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  if (!redisConfigured()) return misconfigured();
  const expected = (body as { expectedRub?: unknown }).expectedRub;
  const amount = sbpCatalog()[plan].rub;
  if (expected !== undefined && expected !== amount) {
    return NextResponse.json({ ok: false, error: "price_changed" }, { status: 409 });
  }
  const created = await createSbpPayment({
    plan,
    email,
    actorId: actor.id,
    messenger: actor.messenger,
  });
  if (!created.ok) {
    const status = created.error === "not_configured" ? 503 : 502;
    return NextResponse.json({ ok: false, error: created.error, detail: created.detail }, { status });
  }
  await trackIntent(actor.messenger,actor.analyticsId,"checkout");
  const svg = await QRCode.toString(created.qr, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#111111", light: "#ffffff" },
  });
  return NextResponse.json({
    ok: true,
    paymentId: created.id,
    amount,
    plan,
    url: created.qr,
    svg,
  });
}

export async function GET(req: Request) {
  if (!redisConfigured()) return misconfigured();
  const id = new URL(req.url).searchParams.get("id")?.trim() ?? "";
  const payment = await fetchSbpPayment(id);
  if (!payment) return NextResponse.json({ ok: false, error: "unknown" }, { status: 404 });
  if ((payment as { status?: unknown }).status === "canceled") return NextResponse.json({ ok: true, status: "canceled" });
  const result = await settleSbpPayment(payment);
  const qr = sbpQrPayload(payment);
  return NextResponse.json({ ok: true, status: result, qr: Boolean(qr) });
}
