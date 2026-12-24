// Offline integration check. Stub the two payment providers and storage, not the checkout logic.
const { readFileSync } = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const root = path.resolve(__dirname, "..", "src");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.resolve(root, id.slice(2)) : id, ...args);
};
require.extensions[".ts"] = (mod, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  mod._compile(outputText, filename);
};
Object.assign(process.env, {
  BOT_TOKEN: "offline", YOOKASSA_SHOP_ID: "12345", YOOKASSA_SECRET_KEY: "offline-only-test",
  WEEK_RUB_PRICE: "350", WEEK_STAR_PRICE: "200", NEXT_PUBLIC_APP_URL: "https://between.invalid",
});
const owner = "web:w" + "a".repeat(32);
const charges = new Set();
const { emptyWeekAccess, WEEK_PLAN_PAYLOAD, starsChargeAccepted, planFromPayload, settledStarPlan } = require("@/lib/week-access");
let access = emptyWeekAccess();
const stub = (id, exports) => { require.cache[require.resolve(id)] = { loaded: true, exports }; };
stub("@/lib/web-account-store", { resolveJournalId: async id => id === 42 ? owner : String(id) });
stub("@/lib/analytics", { recordSbpPaid: async () => {} });
stub("@/lib/redis", {
  redisConfigured: () => true,
  claimPaymentCharge: async key => !charges.has(key) && Boolean(charges.add(key)),
  loadWeekAccess: async id => { assert.equal(id, owner); return access; },
  saveWeekAccess: async (id, next) => { assert.equal(id, owner); access = next; },
});
const { sendCreditInfo } = require("@/lib/companion-credit-message");
const { handlePaywallButton } = require("@/lib/telegram-paywall");
const sbp = require("@/app/api/sbp/route");
const notice = require("@/app/api/sbp/webhook/route");
const invoices = require("@/app/api/week-invoice/route");
const tg = [];
const orders = [];
let photo = true;
let invoice = true;
let payment;
global.fetch = async (url, opts) => {
  const { hostname, pathname } = new URL(url);
  if (hostname === "api.telegram.org") {
    const method = pathname.split("/").pop();
    const body = JSON.parse(opts.body);
    tg.push({ method, ...body });
    if (method === "createInvoiceLink") return Response.json({ ok: invoice, result: "https://t.me/$" + body.payload });
    return Response.json({ ok: method !== "sendPhoto" || photo, result: true });
  }
  assert.equal(hostname, "api.yookassa.ru");
  if (opts.method !== "POST") return Response.json(payment);
  const order = JSON.parse(opts.body);
  orders.push(order);
  payment = { ...order, status: "pending", id: "checkout-" + orders.length,
    confirmation: { type: "qr", confirmation_data: "https://qr.nspk.ru/TEST" } };
  return Response.json(payment);
};
function init() {
  const user = JSON.stringify({ id: 42 });
  const auth_date = String(Math.floor(Date.now() / 1000));
  const secret = createHmac("sha256", "WebAppData").update("offline").digest();
  const hash = createHmac("sha256", secret).update("auth_date=" + auth_date + "\nuser=" + user).digest("hex");
  return new URLSearchParams({ user, auth_date, hash }).toString();
}
const post = (body, auth = init()) => new Request("https://between.invalid/api", {
  method: "POST", headers: { "x-telegram-init-data": auth }, body: JSON.stringify(body),
});
const poll = async () => (await sbp.GET(new Request("https://between.invalid/api/sbp?id=" + payment.id))).json();
const click = (data, id = 42) => handlePaywallButton({ id: "q", data, from: { id }, message: { chat: { id: 42, type: "private" }, message_id: 3 } });
const rows = () => tg.at(-1).reply_markup.inline_keyboard;
async function check() {
  const redis = { hmget: async () => ({ used: 10, bonus: 0 }) };
  await sendCreditInfo(redis, 42, "empty");
  assert.equal(tg[0].method, "sendPhoto");
  assert.match(tg[0].caption, /Бесплатные ответы закончились/);
  const menu = rows();
  assert.deepEqual(menu[0].map(b => b.callback_data), ["premium:stars", "premium:sbp"]);
  await click("premium:sbp", 43);
  assert.equal(tg.at(-1).method, "answerCallbackQuery");
  await click("premium:sbp");
  const rubles = rows();
  assert.equal(rubles.length, 4);
  assert.equal(orders.length, 0);
  await click(rubles[3][0].callback_data);
  assert.deepEqual(rows(), menu);
  await click("premium:stars");
  const stars = rows();
  assert.equal(stars.length, 4);
  assert.equal((await invoices.POST(post({ plan: "quarter" }))).status, 400);
  assert.equal((await sbp.POST(post({ plan: "quarter", email: "r@example.org" }))).status, 400);
  assert.equal(planFromPayload("between-week"), null);
  assert.equal(settledStarPlan("between-week", "XTR", 200), "month");
  assert.equal(settledStarPlan("between-week-quarter", "XTR", 480), "quarter");
  assert.equal(settledStarPlan("between-week-year", "XTR", 1200), "year");
  assert.equal(settledStarPlan("between-week", "XTR", 238), null);
  assert.equal(settledStarPlan(WEEK_PLAN_PAYLOAD.month, "XTR", 200), null);
  const issued = tg.filter(x => x.method === "createInvoiceLink");
  assert.equal(issued.length, 3);
  assert.equal((await sbp.POST(post({ plan: "month", email: "r@example.org" }, "bogus"))).status, 401);
  assert.equal((await sbp.POST(post({ plan: "month", email: "r@example.org", expectedRub: 1 }))).status, 409);
  assert.equal((await sbp.POST(post({ plan: "year", email: "bad" }))).status, 400);
  assert.equal(orders.length, 0);
  for (const [i, plan] of ["week", "month", "year"].entries()) {
    const rub = [416, 1249, 5830][i], star = [238, 714, 3331][i];
    const url = new URL(rubles[i][0].web_app.url);
    assert.equal(url.pathname, "/subscribe");
    assert.equal(url.searchParams.get("method"), "sbp");
    assert.equal(url.searchParams.get("plan"), plan);
    assert.ok(rubles[i][0].text.replaceAll(/\s/g,"").includes(rub + "₽"));
    assert.equal(issued[i].payload, WEEK_PLAN_PAYLOAD[plan]);
    assert.equal(issued[i].prices[0].amount, star);
    assert.equal(issued[i].subscription_period, plan === "month" ? 2592000 : undefined);
    assert.ok(starsChargeAccepted(plan, issued[i].currency, star));
    assert.equal(settledStarPlan(issued[i].payload, "XTR", star), plan);
    assert.equal((await (await invoices.POST(post({ plan }))).json()).url, stars[i][0].url);
    const order = await (await sbp.POST(post({ plan, email: "r@example.org", expectedRub: rub }))).json();
    assert.equal(order.amount, rub);
    assert.match(order.svg, /<svg/);
    assert.equal(order.url, "https://qr.nspk.ru/TEST");
    assert.equal(payment.amount.value, rub + ".00");
    assert.equal(payment.metadata.actorId, owner);
    assert.equal(payment.metadata.messenger, "telegram");
    assert.equal(payment.receipt.customer.email, "r@example.org");
    assert.equal(payment.payment_method_data.type, "sbp");
    assert.equal((await poll()).status, "open");
    const before = Date.now();
    access = emptyWeekAccess();
    payment.status = "succeeded";
    payment.paid = true;
    const hook = () => notice.POST(post({ object: { id: payment.id } }));
    if (i === 1) await hook();
    assert.equal((await poll()).status, i === 1 ? "again" : "granted");
    const until = access.paidUntil;
    assert.ok(Math.abs(Date.parse(until) - before - [7, 30, 365][i] * 86400000) < 5000);
    await hook();
    assert.equal((await poll()).status, "again");
    assert.equal(access.paidUntil, until);
  }
  await sbp.POST(post({ plan: "month", email: "r@example.org" }));
  payment.status = "canceled";
  assert.equal((await poll()).status, "canceled");
  assert.equal(charges.size, 3);
  photo = false;
  await click("premium:open");
  assert.equal(tg.at(-1).method, "sendMessage");
  assert.match(tg.at(-1).text, /1\s249 ₽/);
  assert.deepEqual(rows(), menu);
  invoice = false;
  await click("premium:stars");
  assert.deepEqual(rows(), menu);
  console.log("OK · Telegram paywall, 3 Stars, 3 SBP, receipt, linked owner, polling, webhook replay, cancellation & fallbacks");
}
check().catch(error => { console.error(error); process.exitCode = 1; });
