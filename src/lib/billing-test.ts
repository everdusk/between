import { PLAN_DAYS, RUB_PRICES, type PremiumPlan } from "./premium-pricing";
import { sbpMoney, SBP_PLANS } from "./sbp-plans";

export type Method = "bank_card" | "sbp";
export type Binding = { brand: string; last4: string };
export type Subscription = {
  plan: PremiumPlan;
  until: string;
  next?: PremiumPlan;
  card?: Binding & { id: string; email: string; consent: string };
  ended?: "canceled" | "declined" | "not_saved" | "price_changed";
  agreedRub?: number;
};
export type Order = {
  key: string;
  method: Method;
  plan: PremiumPlan;
  rub: number;
  started: string;
  email: string;
  renewal: boolean;
  id?: string;
  url?: string;
};
export type Billing = { subscription?: Subscription; order?: Order };
export type Payment = {
  id: string;
  test: boolean;
  status: string;
  paid?: boolean;
  amount?: { value: string; currency: string };
  metadata?: { order?: string };
  captured_at?: string;
  confirmation?: { confirmation_url?: string };
  payment_method?: { id?: string; type?: string; saved?: boolean; card?: { card_type?: string; last4?: string } };
};

// The only representation returned to either messenger. No binding token, email or payment id.
export function billingView({ subscription: s, order }: Billing) {
  return {
    subscription: s ? {
      plan: s.plan, active: Date.parse(s.until) > Date.now(), until: s.until, next: s.next, ended: s.ended,
      card: s.card ? { brand: s.card.brand, last4: s.card.last4 } : undefined,
    } : undefined,
    pending: order ? { url: order.url, renewal: order.renewal } : undefined,
  };
}
export type BillingView = ReturnType<typeof billingView>;

export function endRenewals(s: Subscription, ended: Subscription["ended"]): Subscription {
  return { plan: s.plan, until: s.until, ended };
}

export function changePlan(s: Subscription, plan: PremiumPlan): Subscription {
  if (!s.card) throw new Error("Missing consent");
  return { ...s, next: plan === s.plan ? undefined : plan, agreedRub: RUB_PRICES[plan] };
}

export function renewalDue(s: Subscription, now: Date): Billing {
  if (!s.card || Date.parse(s.until) > now.getTime()) return { subscription: s };
  const plan = s.next ?? s.plan;
  if (s.agreedRub !== RUB_PRICES[plan]) return { subscription: endRenewals(s, "price_changed") };
  return { subscription: s, order: {
    key: crypto.randomUUID(), method: "bank_card", plan, rub: s.agreedRub,
    email: s.card.email, started: now.toISOString(), renewal: true,
  } };
}

export function paymentBody(order: Order, subscription?: Subscription) {
  const amount = { value: sbpMoney(order.rub), currency: "RUB" };
  const description = "Between, подписка " + SBP_PLANS[order.plan].span;
  if (order.renewal && (!subscription?.card?.id || order.method !== "bank_card")) throw new Error("No saved card");
  return {
    amount, capture: true, description, metadata: { order: order.key },
    receipt: { customer: { email: order.email }, items: [{
      description, quantity: "1.00", amount, vat_code: 1, payment_mode: "full_payment", payment_subject: "service",
    }] },
    ...(order.renewal ? { payment_method_id: subscription!.card!.id } : {
      payment_method_data: { type: order.method },
      ...(order.method === "bank_card" ? { save_payment_method: true } : {}),
      confirmation: { type: "redirect", return_url: "https://www.between-journal.ru/billing-return" },
    }),
  };
}

// Only called on authenticated responses from the test merchant. A browser redirect cannot settle an order.
export function settleOrder(state: Billing, payment: Payment): Billing {
  const { order, subscription } = state;
  if (!order) return state;
  if (payment.test !== true || !/^[a-zA-Z0-9-]{8,64}$/.test(payment.id) ||
      (order.id && payment.id !== order.id) || payment.metadata?.order !== order.key ||
      payment.amount?.currency !== "RUB" || payment.amount.value !== sbpMoney(order.rub)) throw new Error("Payment mismatch");
  if (payment.status === "canceled") {
    return { subscription: order.renewal && subscription ? endRenewals(subscription, "declined") : subscription };
  }
  if (payment.status === "pending") {
    const url = payment.confirmation?.confirmation_url ?? order.url;
    if (url && !/^https:\/\/(?:[a-z0-9-]+\.)*(?:yoomoney|yookassa)\.ru\//i.test(url)) throw new Error("Invalid redirect");
    return { subscription, order: { ...order, id: payment.id, url } };
  }
  const method = payment.payment_method;
  const paidAt = Date.parse(payment.captured_at ?? "");
  if (payment.status !== "succeeded" || !payment.paid || !Number.isFinite(paidAt) || method?.type !== order.method)
    throw new Error("Invalid capture");
  const until = new Date(Math.max(paidAt, subscription ? Date.parse(subscription.until) : 0) +
    PLAN_DAYS[order.plan] * 86400000).toISOString();
  const paid = { until, plan: order.plan };
  if (order.method === "sbp") return { subscription: paid };
  if (order.renewal) {
    if (!subscription?.card) return { subscription: endRenewals(paid, "canceled") };
    if (subscription.card.id !== method.id) throw new Error("Wrong binding");
    return { subscription: { ...paid, card: subscription.card, agreedRub: order.rub } };
  }
  const last4 = method.card?.last4;
  if (method.saved !== true || !method.id || !last4 || !/^\d{4}$/.test(last4))
    return { subscription: endRenewals(paid, "not_saved") };
  return { subscription: { ...paid, agreedRub: order.rub, card: {
    id: method.id, last4, brand: method.card?.card_type || "Карта", email: order.email, consent: order.started,
  } } };
}
