import assert from "node:assert/strict";
import test from "node:test";
import {
  billingView, changePlan, endRenewals, paymentBody, renewalDue, settleOrder, type Order, type Payment,
} from "./billing-test";

const order: Order = { key: "key", email: "test@example.org", started: "2026-12-25T00:00:00.000Z",
  renewal: false, method: "bank_card", plan: "month", rub: 1249 };
const paid: Payment = {
  test: true, id: "sample-order", metadata: { order: "key" }, status: "succeeded", paid: true,
  captured_at: order.started, amount: { value: "1249.00", currency: "RUB" },
  payment_method: { id: "private-token", saved: true, type: "bank_card", card: { last4: "4444", card_type: "MasterCard" } },
};
const s = settleOrder({ order }, paid).subscription!;
test("test merchant requires verified amount, capture, method, order and test flag", () => {
  for (const patch of [{ test: false }, { paid: false }, { metadata: { order: "other" } },
    { amount: { currency: "RUB", value: "1.00" } }, { payment_method: { type: "sbp" } }, { captured_at: undefined }]) {
    assert.throws(() => settleOrder({ order }, { ...paid, ...patch }));
  }
  assert.throws(() => settleOrder({ order: { ...order, id: "other" } }, paid));
  assert.throws(() => settleOrder({ order }, { ...paid, status: "pending", confirmation: { confirmation_url: "https://yookassa.ru.example.org" } }));
  assert.equal(settleOrder({ subscription: s }, paid).subscription, s);
});
test("SBP and unsaved cards cannot renew", () => {
  const sbp = { ...order, method: "sbp" as const };
  assert(!("save_payment_method" in paymentBody(sbp)));
  const cardBody = paymentBody(order);
  assert("save_payment_method" in cardBody && cardBody.save_payment_method);
  assert(!settleOrder({ order: sbp }, { ...paid, payment_method: { ...paid.payment_method, type: "sbp" } }).subscription?.card);
  assert(!settleOrder({ order }, { ...paid, payment_method: { ...paid.payment_method, saved: false } }).subscription?.card);
});
test("only mask reaches the app, can change back without extending or charging", () => {
  assert.deepEqual(billingView({ subscription: s }).subscription?.card, { brand: "MasterCard", last4: "4444" });
  assert.doesNotMatch(JSON.stringify(billingView({ subscription: s, order })), /private-token|example.org/);
  assert.equal(s.until, "2027-01-24T00:00:00.000Z");
  const changed = changePlan(s, "year");
  assert.equal(changed.plan, "month");
  assert.equal(changed.until, s.until);
  assert(!changePlan(changed, "month").next);
  assert(!renewalDue(changed, new Date(Date.parse(s.until) - 1)).order);
  assert(!renewalDue({ ...changed, agreedRub: 42 }, new Date(s.until)).order);
});
test("renew once on new plan, failure disables retries", () => {
  const due = renewalDue(changePlan(s, "year"), new Date(s.until));
  const body = paymentBody(due.order!, due.subscription);
  assert.equal(body.amount.value, "5830.00");
  assert("payment_method_id" in body);
  assert.equal(body.payment_method_id, "private-token");
  assert(!("confirmation" in body));
  const result = { ...paid, metadata: body.metadata, amount: body.amount, captured_at: s.until };
  const next = settleOrder(due, result);
  assert.equal(next.subscription?.until, "2028-01-24T00:00:00.000Z");
  assert.equal(next.subscription?.plan, "year");
  assert(!next.order && !next.subscription?.next);
  assert(!settleOrder(due, { ...result, status: "canceled" }).subscription?.card);
});
test("revoking consent drops the token and next plan, even when a pending renewal settles late", () => {
  const canceled = endRenewals(changePlan(s, "year"), "canceled");
  assert.deepEqual(canceled, { plan: "month", until: s.until, ended: "canceled" });
  assert(!renewalDue(canceled, new Date(s.until)).order);
  assert.throws(() => changePlan(canceled, "week"));
  const renewal = { ...order, renewal: true };
  assert.throws(() => paymentBody(renewal, canceled));
  assert(!settleOrder({ subscription: canceled, order: renewal }, paid).subscription?.card);
});
