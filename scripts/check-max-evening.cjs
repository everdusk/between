// Offline scheduler check. Run from the repository root with node scripts/check-max-evening.cjs.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");
const root = path.resolve(__dirname, "../src/lib");
const Module = require("node:module");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.resolve(root, "..", id.slice(2)) : id, ...args);
};
require.extensions[".ts"] = (mod, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  mod._compile(outputText, filename);
};
const stub = (id, exports) => { require.cache[require.resolve(id)] = { loaded: true, exports }; };
Object.assign(process.env, {
  WEEK_EXEMPT_USER_IDS: "", MAX_BOT_USERNAME: "between_test_bot", MAX_BOT_TOKEN: "test-max", BOT_TOKEN: "test-tg",
  BETWEEN_STORAGE_KEYRING: JSON.stringify({ active: "test", keys: { test: Buffer.alloc(32, 7).toString("base64url") } }),
});
const keys = new Map(), claims = new Set(), calls = [];
let paid = true, remaining = 0;
const messages = [], wallets = [];
let paused = false, enabled = true, ids = ["max:42"], owner = "max:42";
const redis = {
  get: async key => keys.get(key) ?? null,
  hmget: async key => {
    wallets.push(key);
    return { used: 10 - remaining, bonus: 0 };
  },
  eval: async (_script, [activity, key, pending, telegram, limited], [at, value, ttl, status]) => {
    const before = Number(keys.get(activity) ?? 0);
    if (limited) {
      if (before <= Number(at)) {
        keys.delete(pending);
        keys.delete(telegram);
        keys.delete(limited);
        keys.set(activity, at);
        if (value) keys.set(key, value);
      }
      return 1;
    }
    if (before !== Number(at)) return null;
    if (status === "paid") keys.delete(pending);
    else keys.set(pending, "1");
    if (!value) return null;
    assert.equal(ttl, key.includes("-telegram-") ? "172800" : "345600");
    const previous = keys.get(key);
    keys.set(key, value);
    return previous ?? null;
  },
};
stub(path.join(root, "redis"), {
  getRedis: () => redis, getUserTimezone: async () => "Europe/Moscow",
  listUserIds: async () => ids, listBlockedBots: async () => new Set(),
  loadUserStore: async () => ({ notify: { moodPolls: enabled }, entries: [] }),
  loadWeekAccess: async () => ({ paidUntil: paid ? "2028-01-01" : "2025-01-01", pausedAt: paused ? "2026-12-01" : null }),
  loadUserLocale: async () => "ru", loadDeviceLocale: async () => "ru",
  claimDigestSlot: async (...key) => !claims.has(String(key)) && Boolean(claims.add(String(key))),
  releaseDigestSlot: async (...key) => claims.delete(String(key)),
});
stub(path.join(root, "due-mood"), { messengerUsername: async () => undefined });
stub(path.join(root, "web-account-store"), {
  resolveMaxJournalId: async () => owner, resolveJournalId: async () => "42",
});
let serial = 0, sendFails = false, deleteFails = false, noId = false, duringSend;
stub("undici", {
  Agent: class {},
  fetch: async (target, options) => {
    const url = new URL(target);
    calls.push([options.method, url.searchParams.get("message_id") ?? url.searchParams.get("user_id"), options.headers.Authorization]);
    if (options.method === "DELETE") return Response.json({ success: !deleteFails });
    messages.push(JSON.parse(options.body));
    if (sendFails) return Response.json({ success: false });
    if (duringSend) await duringSend();
    return Response.json({ message: { body: noId ? {} : { mid: "mid+/" + (++serial) } } });
  },
});
let telegramId = 122;
global.fetch = async (target, options) => {
  const method = new URL(target).pathname.split("/").pop();
  const { chat_id, message_id } = JSON.parse(options.body);
  calls.push(["tg", method, chat_id, message_id]);
  if (method === "deleteMessage") return Response.json({ ok: !deleteFails, result: !deleteFails });
  messages.push(JSON.parse(options.body));
  if (sendFails) return Response.json({ ok: false, description: "send failed" });
  if (duringSend) await duringSend();
  return Response.json({ ok: true, result: noId ? {} : { message_id: ++telegramId } });
};
const { runEveningCheckins, rememberIncomingMessage } = require(path.join(root, "evening-checkin-server"));
const date = day => new Date(Date.UTC(2026, 11, day, 17));
const tick = day => runEveningCheckins(date(day));
const deleted = () => calls.filter(c => c[0] === "DELETE").map(c => c[1]);

async function check() {
  const { maxAccessIdentity, messengerAccessIdentity, accessForUser, emptyWeekAccess } = require("@/lib/week-access");
  const ownerId = 1062664437;
  const chat = maxAccessIdentity(ownerId, "aliatorovskaia");
  const app = messengerAccessIdentity({ maxUserId: ownerId });
  const status = (identity, record = emptyWeekAccess()) =>
    accessForUser(record, identity, undefined, new Date("2026-12-25T10:00:00Z")).view;
  delete process.env.BETWEEN_MAX_OWNER_TRIAL;
  assert.equal(status(chat).premium, "forever");
  process.env.BETWEEN_MAX_OWNER_TRIAL = "1";
  assert.equal(status(chat).premium, "none");
  assert.equal(status(app).premium, "none");
  assert.equal(status(maxAccessIdentity(42)).premium, "none");
  assert.equal(status({ id: 1, username: "aliatorovskaia" }).premium, "forever");
  assert.equal(status(chat, { ...emptyWeekAccess(), paidUntil: "2027-01-01T10:00:00Z" }).status, "paid");
  delete process.env.BETWEEN_MAX_OWNER_TRIAL;
  assert.equal(status(app).premium, "forever");
  await runEveningCheckins(new Date(+date(1) - 60000));
  assert.equal(calls.length, 0);
  assert.equal((await tick(1)).sent, 1);
  assert.ok([...keys.values()].some(value => value.startsWith("between:encrypted:")));
  await Promise.all([tick(2), tick(2)]);
  assert.deepEqual(calls, [
    ["POST", "42", "test-max"], ["POST", "42", "test-max"], ["DELETE", "mid+/1", "test-max"],
  ]);
  await rememberIncomingMessage(owner, +date(2) + 10, "Енот");
  assert.equal((await tick(3)).sent, 0);
  assert.equal((await tick(4)).sent, 1);
  assert.deepEqual(deleted(), ["mid+/1"]);
  sendFails = true;
  assert.equal((await tick(5)).errors, 1);
  sendFails = false;
  assert.equal((await tick(5)).sent, 0);
  noId = true;
  await tick(6);
  noId = false;
  assert.deepEqual(deleted(), ["mid+/1"]);
  deleteFails = true;
  assert.equal((await tick(7)).sent, 1);
  assert.equal((await tick(7)).sent, 0);
  deleteFails = false;
  assert.deepEqual(deleted(), ["mid+/1", "mid+/3"]);
  await tick(8);
  assert.equal(deleted().at(-1), "mid+/4");
  duringSend = () => rememberIncomingMessage(owner, +date(9) + 100);
  await tick(9);
  duringSend = null;
  await tick(11);
  assert.equal(deleted().length, 3);
  ids = ["max:43"]; // Same journal after relinking, different recipient.
  await tick(12);
  assert.equal(deleted().length, 3);
  enabled = false;
  assert.equal((await tick(13)).sent, 0);
  enabled = true;
  paused = true;
  assert.equal((await tick(14)).sent, 0);
  paused = false;
  ids = ["42"];
  owner = "42";
  ids = ["max:42"];
  await tick(15);
  ids = ["42"];
  await tick(16);
  await Promise.all([tick(17), tick(17)]);
  assert.deepEqual(calls.slice(-4), [
    ["POST", "42", "test-max"], ["tg", "sendMessage", 42, undefined],
    ["tg", "sendMessage", 42, undefined], ["tg", "deleteMessage", 42, 123],
  ]);
  const tgDeleted = () => calls.filter(c => c[1] === "deleteMessage").map(c => c[3]);
  await rememberIncomingMessage(owner, +date(17) + 10);
  assert.equal((await tick(18)).sent, 0);
  assert.equal((await tick(19)).sent, 1);
  assert.deepEqual(tgDeleted(), [123]);
  sendFails = true;
  assert.equal((await tick(20)).errors, 1);
  sendFails = false;
  noId = true;
  await tick(21);
  noId = false;
  assert.deepEqual(tgDeleted(), [123]);
  await rememberIncomingMessage(owner, +date(21) + 10);
  await tick(23);
  deleteFails = true;
  assert.equal((await tick(24)).sent, 1);
  assert.equal((await tick(24)).sent, 0);
  deleteFails = false;
  await tick(25);
  assert.deepEqual(tgDeleted(), [123, 126, 127]);
  duringSend = () => rememberIncomingMessage(owner, +date(26) + 100);
  await tick(26);
  duringSend = null;
  await tick(28);
  ids = ["43"];
  await tick(29);
  assert.deepEqual(tgDeleted(), [123, 126, 127]);
  ids = ["max:42"];
  await tick(30);
  assert.equal(deleted().length, 3);
  assert.equal(wallets.length, 0);
  assert.match(messages.at(-1).text, /Как твои дела/);
  paid = false;
  ids = ["42"];
  remaining = 3;
  assert.equal((await tick(31)).sent, 1);
  assert.match(messages.at(-1).text, /осталось — 3/);
  assert.equal(messages.at(-1).reply_markup, undefined);
  assert.equal(wallets.at(-1), "between:telegram:companion-credits:42");
  assert.equal((await tick(32)).sent, 0);
  await rememberIncomingMessage("42", +date(32));
  remaining = 0;
  assert.equal((await tick(34)).sent, 1);
  assert.doesNotMatch(messages.at(-1).text, /Как твои дела|\?/);
  assert.match(messages.at(-1).text, /нужна подписка/);
  assert.equal(messages.at(-1).reply_markup.inline_keyboard[0][0].callback_data, "premium:open");
  assert.equal((await tick(41)).sent, 0);
  paid = true;
  assert.equal((await tick(42)).sent, 1);
  assert.match(messages.at(-1).text, /Как твои дела/);
  assert.equal((await tick(43)).sent, 1);
  paid = false;
  ids = ["max:42"];
  owner = "max:42";
  assert.equal((await tick(44)).sent, 1);
  assert.equal(wallets.at(-1), "between:user:max:42:companion:credits");
  assert.equal(messages.at(-1).attachments[0].payload.buttons[0][0].payload, "premium:open");
  assert.equal((await tick(45)).sent, 0);
  process.env.WEEK_EXEMPT_USER_IDS = "42";
  ids = ["42"];
  assert.equal((await tick(46)).sent, 1);
  assert.match(messages.at(-1).text, /Как твои дела/);
  paid = true;
  ids = ["max:42"];
  owner = "web:w123";
  const { sealPrivateRecord } = require(path.join(root, "private-storage"));
  const chatKey = "between:user:max:42:companion:chat";
  keys.set(chatKey, sealPrivateRecord(chatKey, JSON.stringify({
    name: "Саша", recent: [{user: "привет", at: date(47).toISOString()}],
  })));
  assert.equal((await tick(48)).sent, 0);
  assert.equal((await tick(49)).sent, 1);
  assert.match(messages.at(-1).text, /Саша/);
  console.log("OK · subscription, exemption, trial balance, exhausted chat, one reminder per absence, return & renewal");
  console.log("OK · MAX & Telegram replacement, reply & race, duplicate jobs, failed send/delete, missing id, relink, pause, opt-out and channel isolation");
}
check().catch(error => { console.error(error); process.exitCode = 1; });
