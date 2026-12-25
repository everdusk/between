import { RUB_PRICES, type PremiumPlan } from "./premium-pricing";
import { sbpMoney, SBP_PLANS } from "./sbp-plans";
import type { SbpMessenger } from "./sbp";
import { grantStackedPlan, type WeekAccessRecord } from "./week-access";

export type Method = "bank_card" | "sbp";
type Binding = { id: string; email: string; method: Method; label: string; agreed: string; rub: number };
type Subscription = {
  plan: PremiumPlan; until: string; next?: PremiumPlan; binding?: Binding;
  ended?: "canceled" | "declined" | "not_saved" | "price_changed" | "expired";
};
export type Order = {
  // Persist the choice so retries of orders opened before the MAX cutover keep their original URL.
  maxReturn?: true;
  key: string; method: Method; plan: PremiumPlan; rub: number; started: string;
  email: string; renewal: boolean; recurring: boolean; id?: string; url?: string; review?: boolean;
};
export type Billing = {
  subscription?: Subscription; order?: Order; messenger?: SbpMessenger;
  failed?: boolean; lastPaid?: string;
};
export type Payment = {
  id: string; test: boolean; status: string; paid?: boolean;
  amount?: { value: string; currency: string }; metadata?: { betweenOrder?: string };
  captured_at?: string; confirmation?: { confirmation_url?: string };
  payment_method?: { id?: string; type?: string; saved?: boolean;
    card?: { card_type?: string; last4?: string } };
};
export function billingView({subscription:s, order, failed, lastPaid}:Billing) {
  return {
    subscription:s ? {plan:s.plan,until:s.until,next:s.next,ended:s.ended,
      method:s.binding?.method,label:s.binding?.label,rub:s.binding?.rub} : undefined,
    pending:order ? {url:order.url,renewal:order.renewal,recurring:order.recurring,plan:order.plan,
      method:order.method,rub:order.rub,started:order.started,review:order.review} : undefined,
    failed, lastPaid,
  };
}
export type BillingView = ReturnType<typeof billingView>;
export function stop(s:Subscription,ended:Subscription["ended"]):Subscription {
  return {plan:s.plan, until:s.until, ended};
}
export function changePlan(s:Subscription,plan:PremiumPlan,now:Date):Subscription {
  if (!s.binding) throw new Error("Missing consent");
  return {...s, next:plan===s.plan ? undefined : plan,
    binding:{...s.binding,rub:RUB_PRICES[plan],agreed:now.toISOString()}};
}

export function due(state:Billing,access:WeekAccessRecord,now:Date):Billing {
  const s=state.subscription;
  if (state.order || !s?.binding || access.pausedAt) return state;
  if (!access.paidUntil) return {...state,subscription:stop(s,"expired")};
  if (Date.parse(access.paidUntil)>Date.parse(s.until))
    return {...state,subscription:{...s,until:access.paidUntil}};
  const elapsed=+now-Date.parse(s.until);
  if (elapsed<0) return state;
  // Do not catch up missed periods after a prolonged outage.
  if (!Number.isFinite(elapsed) || elapsed>86400000) return {...state,subscription:stop(s,"expired")};
  const plan=s.next??s.plan;
  if (s.binding.rub!==RUB_PRICES[plan]) return {...state,subscription:stop(s,"price_changed")};
  return {...state,order:{key:crypto.randomUUID(),plan,rub:s.binding.rub,method:s.binding.method,
    email:s.binding.email,started:now.toISOString(),renewal:true,recurring:true}};
}
export function paymentBody(order:Order,subscription?:Subscription) {
  const amount={value:sbpMoney(order.rub),currency:"RUB"};
  const description="Between, подписка "+SBP_PLANS[order.plan].span;
  if (order.renewal && (!order.recurring || !subscription?.binding?.id ||
      subscription.binding.method!==order.method || subscription.binding.rub!==order.rub))
    throw new Error("No matching consent");
  return {
    amount,capture:true,description,metadata:{betweenOrder:order.key},
    receipt:{customer:{email:order.email},items:[{description,quantity:"1.00",amount,vat_code:1,
      payment_mode:"full_payment",payment_subject:"service"}]},
    ...(order.renewal ? {payment_method_id:subscription!.binding!.id} : {
      payment_method_data:{type:order.method},
      save_payment_method:order.recurring,
      confirmation:{type:"redirect",return_url:order.maxReturn
        ? "https://app.feelbetween.app/billing-return"
        : "https://www.between-journal.ru/billing-return"},
    }),
  };
}
export function declined(state:Billing):Billing {
  const s=state.subscription;
  return {...state,order:undefined,failed:true,subscription:state.order?.renewal && s?.binding ? stop(s,"declined") : s};
}
export function settle(state:Billing,p:Payment,access:WeekAccessRecord):{state:Billing;access?:WeekAccessRecord} {
  const o=state.order;
  if (!o) return {state};
  if (p.test!==false || !/^[a-zA-Z0-9-]{8,64}$/.test(p.id) || (o.id && p.id!==o.id) ||
      p.metadata?.betweenOrder!==o.key || p.amount?.currency!=="RUB" || p.amount?.value!==sbpMoney(o.rub))
    throw new Error("Payment mismatch");
  if (p.status==="canceled") return {state:declined(state)};
  if (p.status==="pending" || p.status==="waiting_for_capture") {
    const url=p.confirmation?.confirmation_url??o.url;
    if (url && !/^https:\/\/(?:[a-z0-9-]+\.)*(?:yoomoney|yookassa)\.ru\//i.test(url))
      throw new Error("Invalid redirect");
    return {state:{...state,order:{...o,id:p.id,url}}};
  }
  const m=p.payment_method;
  const paidAt=new Date(p.captured_at??"");
  if (p.status!=="succeeded" || p.paid!==true || !Number.isFinite(+paidAt) || m?.type!==o.method)
    throw new Error("Invalid capture");
  const next=grantStackedPlan(access,o.plan,paidAt);
  const s:Subscription={plan:o.plan,until:next.paidUntil!};
  const binding=state.subscription?.binding;
  if (o.renewal && o.recurring && binding && m.id!==binding.id) throw new Error("Wrong binding");
  if (o.recurring && m.id && m.saved===true && (!o.renewal || binding)) {
    const last=m.card?.last4;
    s.binding=binding??{id:m.id,method:o.method,email:o.email,agreed:o.started,rub:o.rub,
      label:o.method==="sbp" ? "Счёт СБП" : last && /^\d{4}$/.test(last) ? "Карта •••• "+last : "Банковская карта"};
  } else if (o.recurring) s.ended="not_saved";
  else if (o.renewal) s.ended="canceled";
  return {state:{subscription:s,lastPaid:o.started,messenger:state.messenger},access:next};
}
