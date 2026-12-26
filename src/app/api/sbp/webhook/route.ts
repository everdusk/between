import { after, NextResponse } from "next/server";
import { runReceipts } from "@/lib/npd-run";
import { enabled } from "@/lib/npd-session";
import { redisConfigured } from "@/lib/redis";
import { fetchSbpPayment, settleSbpPayment } from "@/lib/sbp-live";
import { settleNotice } from "@/lib/subscription-server";
import type { Payment } from "@/lib/subscription";

export const maxDuration=60;
/** YooKassa tells us a payment changed. The body is only a hint: the payment is read back. */
export async function POST(req: Request) {
  if (!redisConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const object = (body as { object?: { id?: unknown } }).object;
  const id = typeof object?.id === "string" ? object.id : "";
  const payment = await fetchSbpPayment(id);
  if (!payment || (payment as Payment).id !== id) return NextResponse.json({ ok:false }, {status:503});
  const handled = await settleNotice(payment as Payment);
  if (handled === false) return NextResponse.json({ok:false},{status:503});
  if (handled === null) await settleSbpPayment(payment);
  if (enabled() && (payment as Payment).status==="succeeded") after(runReceipts);
  return NextResponse.json({ ok: true });
}
