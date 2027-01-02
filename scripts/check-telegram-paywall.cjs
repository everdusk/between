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
  MAX_BOT_TOKEN: "offline", MAX_BOT_USERNAME: "@between_test_bot",
  BOT_TOKEN: "offline", YOOKASSA_SHOP_ID: "12345", YOOKASSA_SECRET_KEY: "offline-only-test",
  WEEK_RUB_PRICE: "350", WEEK_STAR_PRICE: "200", NEXT_PUBLIC_APP_URL: "https://between.invalid",
});
const owner = "web:w" + "a".repeat(32);
const charges = new Set();
const { emptyWeekAccess, WEEK_PLAN_PAYLOAD, starsChargeAccepted, planFromPayload, settledStarPlan } = require("@/lib/week-access");
let access = emptyWeekAccess();
const stub = (id, exports) => { require.cache[require.resolve(id)] = { loaded: true, exports }; };
stub("@/lib/web-account-store", { ensureMaxAccount: async id => id === 42 ? { id: owner.slice(4) } : null,
  resolveMaxJournalId: async id => id === 42 ? owner : "max:" + id,
  resolveJournalId: async id => id === 42 ? owner : String(id) });
const starsPurchases = new Set();
stub("@/lib/analytics", {
  recordSbpPaid: async () => {}, countBotOffer: async () => {}, trackIntent: async () => {},
  recordPaidAnalytics: async (_, charge) => starsPurchases.add(charge),
});
const activities = [];
const wallet = { used: 10, bonus: 0 };
stub("@/lib/redis", {
  journalErasureKey: id => "erase:" + id,
  getRedis: () => ({
    hmget: async () => wallet,
    eval: async (_script, keys, args) => activities.push([keys[0], args[2], args[3]]),
  }),
  redisConfigured: () => true,
  getUserTimezone: async () => "Europe/Moscow",
  loadUserLocale: async () => "ru",
  loadDeviceLocale: async () => "ru",
  claimPaymentCharge: async key => !charges.has(key) && Boolean(charges.add(key)),
  loadWeekAccess: async id => { assert.equal(id, owner); return access; },
  saveWeekAccess: async (id, next) => { assert.equal(id, owner); access = next; },
});
const max = [];
stub("undici", {
  Agent: class {},
  fetch: async (target, options) => {
    assert.equal(new URL(target).searchParams.get("user_id"), "42");
    const body = JSON.parse(options.body);
    max.push(body);
    if (!photo && body.attachments[0].type === "image") return Response.json({ success: false }, { status: 400 });
    return Response.json({ message: { body: { mid: "test" } } });
  },
});
stub("@/lib/companion-server", {});
const { maxCreditNotice } = require("@/lib/companion-max");
const { maxCheckoutPlan } = require("@/lib/launch-section");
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
function init(start_param) {
  const user = JSON.stringify({ id: 42 });
  const auth_date = String(Math.floor(Date.now() / 1000));
  const secret = createHmac("sha256", "WebAppData").update("offline").digest();
  const launch = "auth_date=" + auth_date + (start_param ? "\nstart_param=" + start_param : "") + "\nuser=" + user;
  const hash = createHmac("sha256", secret).update(launch).digest("hex");
  return new URLSearchParams({ user, auth_date, hash, ...(start_param && { start_param }) }).toString();
}
const post = (body, auth = init()) => new Request("https://between.invalid/api", {
  method: "POST", headers: { "x-telegram-init-data": auth }, body: JSON.stringify(body),
});
const poll = async () => (await sbp.GET(new Request("https://between.invalid/api/sbp?id=" + payment.id))).json();
const click = (data, id = 42) => handlePaywallButton({ id: "q", data, from: { id }, message: { chat: { id: 42, type: "private" }, message_id: 3 } });
const rows = () => tg.at(-1).reply_markup.inline_keyboard;
async function check() {
  const redis = require("@/lib/redis").getRedis();
  for (const used of [1, 5, 6, 10]) {
    wallet.used = used;
    await sendCreditInfo(redis, 42, "fifth");
    await maxCreditNotice(42, "fifth");
  }
  const text = "Осталось 5 бесплатных ответов.";
  assert.deepEqual(tg.splice(0), [{ method: "sendMessage", chat_id: 42, text }]);
  assert.deepEqual(max.splice(0), [{ text }]);
  wallet.used = 5;
  await sendCreditInfo(redis, 42, "balance");
  await maxCreditNotice(42, "balance");
  assert.equal(rows()[0][0].callback_data, "premium:open");
  assert.match(tg.pop().text, /Бесплатных ответов осталось: 5/);
  assert.equal(max[0].attachments[0].type, "inline_keyboard");
  assert.match(max.pop().text, /Бесплатных ответов осталось: 5/);
  wallet.used = 10;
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
  await maxCreditNotice(42, "empty");
  assert.equal(max.length, 1);
  assert.match(max[0].text, /Бесплатные ответы закончились/);
  assert.doesNotMatch(max[0].text, /Stars|⭐/);
  assert.equal(max[0].attachments[0].type, "image");
  assert.equal(new URL(max[0].attachments[0].payload.url).pathname, "/api/max/paywall");
  const buttons = max[0].attachments[1].payload.buttons;
  assert.equal(buttons.length, 3);
  assert.equal(maxCheckoutPlan(init("subscribe_quarter")), null);
  assert.equal(maxCheckoutPlan(init("subscribe_week"), "?WebAppStartParam=subscribe_year"), "week");
  for (const [i, plan] of ["week", "month", "year"].entries()) {
    const [button] = buttons[i];
    assert.equal(button.type, "open_app");
    assert.equal(button.web_app, "between_test_bot");
    const rub = [416, 1249, 5830][i];
    assert.ok(button.text.replaceAll(/\s/g,"").includes(rub + "₽"));
    const data = init(button.payload);
    assert.equal(maxCheckoutPlan(data), plan);
    const order = await (await sbp.POST(new Request("https://between.invalid/api/sbp", {
      method: "POST", headers: { "x-max-init-data": data },
      body: JSON.stringify({ plan, email: "r@example.org", expectedRub: rub }),
    }))).json();
    assert.equal(order.amount, rub);
    assert.equal(payment.metadata.actorId, owner);
    assert.equal(payment.metadata.messenger, "max");
    assert.equal(payment.receipt.customer.email, "r@example.org");
    assert.equal(payment.payment_method_data.type, "sbp");
    access = emptyWeekAccess();
    payment.status = "succeeded";
    payment.paid = true;
    assert.equal((await poll()).status, "granted");
    assert.equal((await poll()).status, "again");
    assert.ok(Math.abs(Date.parse(access.paidUntil) - Date.now() - [7, 30, 365][i] * 86400000) < 5000);
  }
  photo = false;
  await maxCreditNotice(42, "empty");
  assert.equal(max.length, 3);
  assert.deepEqual(max.at(-1).attachments, [max[0].attachments[1]]);
  console.log("OK · MAX limit, image fallback, 3 Mini App plans, signed SBP, receipt, linked owner and replay");
  await click("premium:open");
  assert.equal(tg.at(-1).method, "sendMessage");
  assert.match(tg.at(-1).text, /1\s249 ₽/);
  assert.deepEqual(rows(), menu);
  invoice = false;
  await click("premium:stars");
  assert.deepEqual(rows(), menu);
  const activityKey = "between:user:" + owner + ":companion:incoming-at";
  for (const channel of ["telegram","max"]) {
    const kinds = activities.filter(([key, source]) => key === activityKey && source === channel).map(row => row[2]);
    assert.deepEqual(kinds, ["offer","payment","payment","payment","offer"]);
  }
  console.log("OK · Telegram paywall, 3 Stars, 3 SBP, receipt, linked owner, polling, webhook replay, cancellation & fallbacks");

  process.env.TELEGRAM_WEBHOOK_SECRET = "fixture";
  const bot = require("@/app/api/telegram/webhook/route");
  const { STAR_PRICES } = require("@/lib/premium-pricing");
  const charge = async (id,plan,flags={}) => {
    const message = { from:{id:42},chat:{id:42,type:"private"},successful_payment:{
      currency:"XTR",total_amount:STAR_PRICES[plan],invoice_payload:WEEK_PLAN_PAYLOAD[plan],
      telegram_payment_charge_id:id,...flags,
    }};
    const res = await bot.POST(new Request("https://between.invalid/api/telegram/webhook", {
      method:"POST", headers:{"x-telegram-bot-api-secret-token":"fixture"},body:JSON.stringify({message}),
    }));
    assert.equal(res.status,200);
  };
  access = emptyWeekAccess();
  await charge("initial","month",{is_recurring:true,is_first_recurring:true});
  const firstExpiry = access.paidUntil;
  assert.ok(firstExpiry);
  await charge("renewal","month",{is_recurring:true});
  const extended = access.paidUntil;
  assert.ok(Date.parse(extended)>Date.parse(firstExpiry));
  await charge("renewal","month",{is_recurring:true});
  assert.equal(access.paidUntil,extended);
  await charge("once","week");
  assert.deepEqual([...starsPurchases],["initial","once"]);
  console.log("OK · Stars renewal grants access once without a purchase conversion");
}
check().catch(error => { console.error(error); process.exitCode = 1; });
