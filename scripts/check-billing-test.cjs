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
function init(id, start_param) {
  const user = JSON.stringify({ id });
  const auth_date = String(Math.floor(Date.now() / 1000));
  const secret = createHmac("sha256", "WebAppData").update("offline").digest();
  const launch = "auth_date=" + auth_date + (start_param ? "\nstart_param=" + start_param : "") + "\nuser=" + user;
  const hash = createHmac("sha256", secret).update(launch).digest("hex");
  return new URLSearchParams({ user, auth_date, hash, ...(start_param && { start_param }) }).toString();
}
Object.assign(process.env, {
  WEEK_EXEMPT_USER_IDS: "42", CRON_SECRET: "cron", YOOKASSA_TEST_SECRET_KEY: "test_offlineonlytest",
  BETWEEN_STORAGE_KEYRING: JSON.stringify({ active: "a", keys: { a: Buffer.alloc(32, 1).toString("base64url") } }),
});
const stub = (id, exports) => { require.cache[require.resolve(id)] = { loaded: true, exports }; };
const owner = "web:w" + "a".repeat(32);
stub("@/lib/web-account-store", {
  accountFromSession: async token => token === "test-auth" ? { id: owner.slice(4), maxUserId: maxId, telegramUserId: null } : null,
  ensureMaxAccount: async () => ({ id: owner.slice(4) }),
  resolveJournalId: async () => owner,
});
const rows = new Map(), due = new Map();
const redis = {
  set: (k, v) => { if (rows.has(k)) return null; rows.set(k, v); return "OK"; },
  get: k => rows.get(k) ?? null,
  zrange: (_, min, max) => [...due].filter(([,n]) => min <= n && n <= max).map(([k]) => k),
  eval: (_, [lock, key], [nonce, raw, sealed, ttl, when]) => {
    if (rows.get(lock) !== nonce) return 0;
    if (!key) return rows.delete(lock);
    if ((rows.get(key) ?? "") !== raw) return 0;
    if (when) due.set(key, when); else due.delete(key);
    rows.set(key, sealed);
    return 1;
  },
};
stub("@/lib/redis", { getRedis: () => redis });
let calls = 0, order, success = false;
global.fetch = async (url, opts) => {
  assert.equal(new URL(url).hostname, "api.yookassa.ru");
  assert.equal(opts.headers.Authorization, "Basic " + Buffer.from("1578764:test_offlineonlytest").toString("base64"));
  if (opts.method === "POST") {
    calls++;
    order = JSON.parse(opts.body);
    assert.equal(opts.headers["Idempotence-Key"], order.metadata.order);
    assert.equal(order.receipt.customer.email, "test@example.org");
  }
  return Response.json({ test: true, id: "test-payment-" + calls, amount: order.amount, metadata: order.metadata,
    ...(success ? { status: "succeeded", paid: true, captured_at: new Date().toISOString(),
      payment_method: { id: "private-token", saved: true, type: "bank_card", card: { last4: "4444", card_type: "MasterCard" } } }
      : { status: "pending", confirmation: { confirmation_url: "https://yoomoney.ru/checkout" } }),
  });
};
const { GET, POST } = require("@/app/api/billing-test/route");
const maxId = require("@/lib/week-access").PREMIUM_MAX_FOREVER_IDS[0];
const post = (body, tg = false, id = tg ? 42 : maxId) => POST(new Request("https://between.invalid/api", {
  method: "POST", headers: { [tg ? "x-telegram-init-data" : "x-max-init-data"]: init(id) }, body: JSON.stringify(body),
}));
const web = (action, origin = "https://between.invalid", session = "test-auth") => POST(new Request("https://between.invalid/api", {
  method: "POST", headers: { origin, "content-type": "application/json", cookie: "between_session=" + session }, body: JSON.stringify(action),
}));
const tick = (secret = "cron") => GET(new Request("https://between.invalid/api", { headers: { authorization: "Bearer " + secret } }));
const start = { action: "start", consent: true, method: "bank_card", plan: "month", rub: 1249, email: "test@example.org" };
(async () => {
  assert.equal((await tick("bad")).status, 401);
  assert.equal((await post(start, false, 42)).status, 403);
  assert.equal((await post(start, true, maxId)).status, 403);
  assert.equal((await post({ ...start, consent: false })).status, 400);
  assert.equal((await post({ ...start, rub: 1 })).status, 400);
  const secret = process.env.YOOKASSA_TEST_SECRET_KEY;
  process.env.YOOKASSA_TEST_SECRET_KEY = "live_offlineonlytest";
  assert.equal((await post(start)).status, 404);
  process.env.YOOKASSA_TEST_SECRET_KEY = secret;
  assert.equal((await web(start, "https://other.invalid")).status, 403);
  assert.equal((await web(start, undefined, "invalid")).status, 403);
  assert.equal(calls, 0);
  assert((await post(start)).ok);
  assert(order.save_payment_method);
  assert.equal((await post(start, true)).status, 409);
  assert.equal(calls, 1);
  success = true;
  const result = await (await post({ action: "refresh" }, true)).json();
  assert.doesNotMatch(JSON.stringify(result), /private-token|example.org/);
  const { until, card } = result.view.subscription;
  assert.equal(card.last4, "4444");
  assert.equal(rows.size, 1);
  assert.match([...rows.values()][0], /^between:encrypted:/);
  assert((await post({ action: "change", until, plan: "year", rub: 5830 })).ok);
  assert((await tick()).ok);
  assert.equal(calls, 1);
  assert.deepEqual((await (await web({ action: "refresh" })).json()).view.subscription.card, card);
  assert((await web({ action: "cancel", until })).ok);
  assert.equal(due.size, 0);
  const view = await (await post({ action: "refresh" })).json();
  assert.deepEqual(view.view.subscription, { plan: "month", until, active: true, ended: "canceled" });
  assert((await tick()).ok);
  assert.equal(calls, 1);
  console.log("OK · Web + MAX + Telegram, test credentials, consent, idempotency, privacy, switch, cancellation and cron");
})().catch(err => { console.error(err); process.exitCode = 1; });
