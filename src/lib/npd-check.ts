import { fetchSbpPayment } from "./sbp-live";
import { SBP_PLANS } from "./sbp-plans";
import type { Sale } from "./npd-queue";
import type { Payment } from "./subscription";

type Capture = Payment & {
  refunded_amount?: { currency?: string; value?: string };
  receipt_registration?: string;
};

// Re-read at processing time. A refund or an existing provider receipt can
// appear between settlement and the next scheduled run.
export async function inspectSale(sale: Sale) {
  const p = await fetchSbpPayment(sale.id) as Capture | null;
  if (!p) return "unavailable";
  if (p.id !== sale.id || p.test !== false || p.paid !== true || p.status !== "succeeded"
      || p.amount?.currency !== "RUB" || p.amount.value !== sale.amount
      || Date.parse(p.captured_at ?? "") !== Date.parse(sale.at)
      || !["sbp","bank_card"].includes(p.payment_method?.type ?? "")
      || sale.plan === "quarter" || sale.amount !== SBP_PLANS[sale.plan].rub+".00")
    return "mismatch";
  if (p.refunded_amount && (p.refunded_amount.currency !== "RUB" ||
      p.refunded_amount.value !== "0.00")) return "refund";
  if (p.receipt_registration) return "registration";
  if (sale.id === process.env.NPD_REVIEW_PAYMENT ||
      sale.email.toLowerCase() === process.env.NPD_REVIEW_EMAIL?.trim().toLowerCase()) return "own";
  return "ready";
}

export function receiptDescription(sale: Sale) {
  const span = sale.plan === "quarter" ? "на 3 месяца" : SBP_PLANS[sale.plan].span;
  return "Between, подписка " + span;
}

export function paymentTime(iso: string) {
  return new Intl.DateTimeFormat("ru-RU",{
    timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"medium",
  }).format(new Date(iso))+" мск";
}
