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
const keys = new Map(), calls = [];
let paid = true, remaining = 0;
const messages = [], wallets = [];
let paused = false, enabled = true, ids = ["max:42"], owner = "max:42";
const redis = {
  get: async key => keys.get(key) ?? null,
  exists: async key => Number(keys.has(key)),
  set: async (key, value) => keys.set(key,value),
  sismember: async () => 0,
  hmget: async key => {
    if (key.startsWith("between:landing:steps:")) return { paywall: keys.get("offered") };
    wallets.push(key);
    return { used: 10 - remaining, bonus: 0 };
  },
  mget: async (...names) => names.map(k => keys.get(k) ?? null),
  eval: async (script, k, [at, value, arg, kind]) => {
    if (script === seedClock) {
      if ((keys.get(k[0]) ?? "") !== at || k.slice(1,7).some(key => keys.has(key)) || !keys.has(k[7])) return 0;
      keys.set(k[0],value); keys.set(k[1],arg);
      if (kind === "1") keys.set(k[8],arg);
      return 1;
    }
    if (script === activityScript) {
      const last = Number(keys.get(k[0]) || 0);
      if (keys.has(k[6]) || last > Number(at)) return 0;
      if (kind === "offer") keys.set(k[5], arg);
      if (kind === "payment") { keys.delete(k[5]); keys.delete(k[7]); }
      if (last === Number(at)) return 0;
      keys.delete(k[3]); keys.delete(k[4]);
      keys.set(k[0], at); keys.set(k[2], arg);
      if (value) keys.set(k[1], value);
      return 1;
    }
    assert.ok(script === pingClaim || script === pingCommit);
    if (keys.get(k[0]) !== at || (keys.get(k[1]) || "") !== value) return 0;
    if (script === pingClaim) {
      if (keys.has(k[2]) || keys.has(k[4])) return 0;
      if (kind === "paywall") {
        if (keys.has(k[3])) return 0;
        keys.set(k[3], "1");
      }
    }
    keys.set(k[1], arg);
    return 1;
  },
};
stub(path.join(root, "redis"), {
  getRedis: () => redis, journalErasureKey: id => "erase:" + id,
  listUserIds: async () => ids, listBlockedBots: async () => new Set(),
  loadUserStore: async () => ({ notify: { moodPolls: enabled }, entries: [] }),
  loadWeekAccess: async () => ({ openedAt: new Date(start - day * 12).toISOString(), paidUntil: paid ? "2028-01-01" : "2025-01-01", pausedAt: paused ? "2026-12-01" : null }),
  loadUserLocale: async () => "ru", loadDeviceLocale: async () => "ru",
});
stub(path.join(root, "due-mood"), { messengerUsername: async () => undefined });
stub(path.join(root, "web-account-store"), {
  loadAccount: async () => ({ maxUserId: 42, telegramUserId: 42 }),
  resolveMaxJournalId: async () => owner, resolveJournalId: async () => owner,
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
delete process.env.VERCEL_ENV;
const { migrationKey, seedClock } = require("@/lib/return-migration");
const { runEveningCheckins, rememberIncomingMessage, pingClaim, pingCommit } = require("@/lib/evening-checkin-server");
const { rememberPurchase, rememberOffer, pingKeys, activityScript } = require("@/lib/return-activity");
const { sealPrivateRecord } = require("@/lib/private-storage");
const { companionStateKey, maxCompanionKey } = require("@/lib/bot-inbox");
const day = 86400000, start = Date.UTC(2026, 11, 3, 21, 54, 18);
let clock = start;
Date.now = () => clock;
const tick = at => runEveningCheckins(new Date(clock = at));
const deleted = () => calls.filter(c => c[0] === "DELETE" || c[1] === "deleteMessage");
function reset(channel = "max", step = "done", flags = {}) {
  keys.clear();
  calls.length = messages.length = wallets.length = 0;
  ids = [channel === "max" ? "max:42" : "42"];
  owner = "web:shared";
  remaining = 8; enabled = true; clock = start;
  paid = paused = sendFails = deleteFails = noId = false;
  duringSend = undefined;
  const key = channel === "max" ? maxCompanionKey(42) : companionStateKey(owner);
  keys.set(key, sealPrivateRecord(key, JSON.stringify({ recent: [], intake: { step, version: 2 }, ...flags })));
}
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
  for (const channel of ["max", "telegram"]) {
    const isMax = channel === "max";
    const activity = (at = start) => rememberIncomingMessage(owner, at, "Саша", channel);
    reset(channel);
    assert.equal((await tick(start + day)).sent, 0);
    await activity();
    const first = start + day + 300000;
    assert.equal((await tick(start + day - 1)).sent, 0);
    await Promise.all([tick(first), tick(first)]);
    assert.equal(messages.length, 1);
    assert.match(messages[0].text, /Саша/);
    const mid = isMax ? "mid+/" + serial : telegramId;
    assert.ok(wallets.every(key => key === (isMax ? "between:user:max:42:companion:credits" : "between:telegram:companion-credits:42")));
    assert.match(keys.get(pingKeys(owner).ping), /^between:encrypted:/);
    assert.equal((await tick(first + day - 1)).sent, 0);
    assert.equal((await tick(first + day)).sent, 1);
    assert.notEqual(messages[0].text, messages[1].text);
    assert.deepEqual(deleted(), [isMax ? ["DELETE",mid,"test-max"] : ["tg","deleteMessage",42,mid]]);
    assert.equal((await tick(first + 2*day)).sent, 0);

    reset(channel, "reason");
    await activity();
    keys.set((isMax ? maxCompanionKey(42) : companionStateKey(owner)) + ":no-ping","1");
    assert.equal((await tick(first)).sent, 0);
    reset(channel, "gender", { intake: { step: "gender", version: 2, adultConfirmed: true } });
    await activity();
    assert.equal((await tick(first)).sent, 1);
    const action = msg => isMax ? msg.attachments[0].payload.buttons[0][0].payload
      : msg.reply_markup.inline_keyboard[0][0].callback_data;
    assert.equal(action(messages[0]), "ci:gender:f");
    await activity(first + 10);
    await activity(start);
    assert.equal((await tick(first + day)).sent, 0);
    assert.equal((await tick(first + day + 10)).sent, 1);
    assert.equal(deleted().length, 0);

    reset(channel);
    remaining = 0;
    await activity();
    assert.equal((await tick(first)).sent, 0);
    await rememberOffer(channel, 42);
    assert.equal((await tick(first + day)).sent, 1);
    assert.equal(action(messages[0]), "premium:open");
    assert.match(messages[0].text, /416 ₽/);
    assert.equal(messages[0].text.includes("238 ⭐"), !isMax);
    assert.equal((await tick(first + 2*day)).sent, 0);
    await rememberOffer(channel, 42);
    assert.equal((await tick(first + 3*day)).sent, 0);
    paid = true;
    await rememberPurchase(owner, channel, clock + 1);
    assert.equal((await tick(first + 4*day)).sent, 0);
    assert.equal((await tick(first + 4*day + 1)).sent, 1);
    assert.match(messages.at(-1).text, /Как настроение/);
    assert.equal((await tick(first + 5*day + 1)).sent, 1);
    assert.equal((await tick(first + 6*day + 1)).sent, 0);

    reset(channel);
    remaining = 0;
    await rememberOffer(channel, 42);
    paid = true;
    await rememberPurchase(owner, channel, start + 30000);
    assert.equal((await tick(start + day)).sent, 0);
    assert.equal((await tick(first)).sent, 1);
    assert.match(messages[0].text, /Как настроение/);

    reset(channel);
    await activity();
    ids = ["42","max:42"];
    assert.equal((await tick(first)).sent, 1);
    assert.equal(calls[0][0], isMax ? "POST" : "tg");
    duringSend = () => activity(clock + 1);
    assert.equal((await tick(first + day)).sent, 1);
    assert.equal(deleted().length, 0);
    assert.equal(keys.has(pingKeys(owner).ping), false);

    reset(channel);
    await activity();
    enabled = false;
    assert.equal((await tick(first)).sent, 0);
    enabled = true; paused = true;
    assert.equal((await tick(first)).sent, 0);
    paused = false;
    keys.set(pingKeys(owner).erasing, "1");
    assert.equal((await tick(first)).sent, 0);
    reset(channel, "done", { safety: { unsafeContact: true } });
    await activity();
    assert.equal((await tick(first)).sent, 0);

    reset(channel);
    await activity();
    noId = true;
    assert.equal((await tick(first)).sent, 1);
    assert.equal((await tick(first + day)).sent, 0);
    reset(channel);
    await activity();
    await tick(first);
    sendFails = true;
    assert.equal((await tick(first + day)).errors, 1);
    assert.equal(deleted().length, 0);
    assert.equal((await tick(first + day + 1)).skipped, 1);
    reset(channel);
    await activity();
    await tick(first);
    deleteFails = true;
    assert.equal((await tick(first + day)).sent, 1);
    assert.equal((await tick(first + 2*day)).sent, 0);
    assert.equal(deleted().length, 1);

    // Prior releases did not store the channel or keep activity past day four.
    process.env.VERCEL_ENV = "production";
    reset(channel, "methods");
    assert.equal((await runEveningCheckins(new Date(clock), true)).sent, 1);
    assert.equal(action(messages[0]), "ci:welcome:adult");
    assert.ok(keys.has(migrationKey));
    keys.delete(pingKeys(owner).incoming);
    keys.delete(pingKeys(owner).channel);
    keys.delete(pingKeys(owner).ping);
    assert.equal((await tick(start + 8*day)).sent, 0);
    reset(channel);
    keys.set(pingKeys(owner).incoming, String(start));
    assert.equal((await tick(start + day - 1)).sent, 0);
    assert.equal((await tick(start + day)).sent, 1);
    reset(channel);
    remaining = 0;
    assert.equal((await tick(start)).sent, 0);
    reset(channel);
    remaining = 0;
    keys.set("offered", 1);
    assert.equal((await tick(start)).sent, 1);
    assert.equal(action(messages[0]), "premium:open");
    assert.equal((await tick(start + day)).sent, 0);
    reset(channel);
    keys.set(pingKeys(owner).legacy, "1");
    assert.equal((await tick(start)).sent, 0);
    reset(channel);
    keys.set("between:user:" + owner + ":companion:unanswered-" + channel + "-evening","old");
    assert.equal((await tick(start)).sent, 0);
    reset(channel);
    keys.delete(isMax ? maxCompanionKey(42) : companionStateKey(owner));
    assert.equal((await tick(start)).sent, 0);
    reset(channel);
    const otherKey = isMax ? companionStateKey(owner) : maxCompanionKey(42);
    keys.set(otherKey,sealPrivateRecord(otherKey, JSON.stringify({ recent: [], intake: { step: "name" } })));
    assert.equal((await tick(start)).sent, 0);
    reset(channel, "done", { conversation: { lastTurnAt: new Date(start).toISOString() } });
    assert.equal((await tick(start)).sent, 0);
    assert.equal((await tick(start + day)).sent, 1);
    delete process.env.VERCEL_ENV;
  }
  console.log("OK · MAX and Telegram 24h reminders, intake, chat, purchase, paywall, shared journal, concurrency and failed delivery");
}
check().catch(error => { console.error(error); process.exitCode = 1; });
