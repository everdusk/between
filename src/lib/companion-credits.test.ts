import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { Redis } from "@upstash/redis";
import { sendCreditInfo } from "./companion-credit-message";
import { companionBotLink, creditBalance, eraseCompanionCredits, freeAnswers, inviteLink, registerCompanionStart, reserveCredit, spendDeliveredCredit, walletKey } from "./companion-credits";

// Use a private, disposable Redis. Never connect these tests to the application database.
const bin = process.env.BETWEEN_TEST_REDIS_BIN ?? "";
const serverPath = join(bin, "redis-server");
const cliPath = join(bin, "redis-cli");
const available = spawnSync(serverPath, ["--version"], { windowsHide: true }).status === 0;
const run = promisify(execFile);

test("paused invitations record a start but never change an existing wallet or issue a reward link", async t => {
  const prior = process.env.COMPANION_REFERRAL_REWARDS_ENABLED;
  delete process.env.COMPANION_REFERRAL_REWARDS_ENABLED;
  t.after(() => {
    if (prior !== undefined) process.env.COMPANION_REFERRAL_REWARDS_ENABLED = prior;
  });
  const starts = new Set<string>();
  const redis = {
    hsetnx: async (key: string, field: string, value: string) => {
      assert.equal(field, "started");
      assert.equal(value, "1");
      starts.add(key);
    },
    hmget: async () => ({ used: 4, bonus: 10 }),
  } as unknown as Redis;
  for (const payload of [null, "ref_" + "a".repeat(24), "ref_" + "a".repeat(24)]) {
    assert.equal(await registerCompanionStart(redis, 42, payload, 1), 0);
  }
  assert.deepEqual([...starts], [walletKey(42)]);
  assert.equal(await creditBalance(redis, 42), 16);
  assert.equal(await inviteLink(redis, 42), companionBotLink);
  const oldToken = process.env.BOT_TOKEN;
  process.env.BOT_TOKEN = "test-only";
  t.after(() => {
    if (oldToken === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = oldToken;
  });
  const notices: { text: string; reply_markup?: { inline_keyboard: { url?: string }[][] } }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    notices.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true, result: true });
  });
  for (const kind of ["balance", "empty", "invite"] as const) await sendCreditInfo(redis, 42, kind);
  assert.match(notices[0].text, /16/);
  assert.match(notices[2].text, /на паузе/);
  assert.match(decodeURIComponent(notices[2].reply_markup!.inline_keyboard[0][0].url!), /BetweenJournalBot/);
  assert.doesNotMatch(JSON.stringify(notices), /ref_|оба получите|добавится по 10/);
  assert.ok(notices.slice(0, 2).every(n => !JSON.stringify(n).includes("t.me/share")));

  const bonusWallet = { hmget: async () => ({ used: 5, bonus: 10 }) } as unknown as Redis;
  await sendCreditInfo(bonusWallet, 42, "fifth");
  assert.deepEqual(notices[3], { chat_id: 42, text: "Осталось 15 бесплатных ответов." });
});

test("referral attribution and delivered-reply credits on real Redis", { skip: available ? false : "requires redis-server and redis-cli" }, async t => {
  const before = process.env.COMPANION_REFERRAL_REWARDS_ENABLED;
  process.env.COMPANION_REFERRAL_REWARDS_ENABLED = "true";
  t.after(() => {
    if (before === undefined) delete process.env.COMPANION_REFERRAL_REWARDS_ENABLED;
    else process.env.COMPANION_REFERRAL_REWARDS_ENABLED = before;
  });
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve));
  const port = String((probe.address() as AddressInfo).port);
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const dir = await mkdtemp(join(tmpdir(), "between-credits-"));
  const password = randomUUID();
  const server = spawn(serverPath, ["--bind", "127.0.0.1", "--port", port, "--requirepass", password, "--save", "", "--appendonly", "no"], {
    cwd: dir, windowsHide: true, stdio: "ignore",
  });
  const closed = new Promise<void>(resolve => server.once("close", () => resolve()));
  t.after(async () => { server.kill(); await closed; await rm(dir, { recursive: true, force: true }); });
  const cmd = async (...args: string[]) => {
    const { stdout } = await run(cliPath, ["--raw", "-h", "127.0.0.1", "-p", port, ...args], {
      windowsHide: true, env: { ...process.env, REDISCLI_AUTH: password },
    });
    return stdout.trimEnd();
  };
  for (let i = 0; ; i++) {
    try { if (await cmd("PING") === "PONG") break; } catch { /* Redis may still be starting. */ }
    if (i === 40) throw new Error("test Redis did not start");
    await delay(50);
  }
  const redis = {
    get: (key: string) => cmd("GET", key),
    hsetnx: (key: string, field: string, value: string) => cmd("HSETNX", key, field, value),
    hmget: async (key: string, ...fields: string[]) => Object.fromEntries(
      await Promise.all(fields.map(async field => [field, await cmd("HGET", key, field)]))),
    eval: async (lua: string, keys: string[], args: string[]) => {
      const result = await cmd("EVAL", lua, String(keys.length), ...keys, ...args);
      return /^-?\d{1,8}$/.test(result) ? Number(result) : result;
    },
  } as unknown as Redis;
  const alice = 101, bob = 102, existing = 103;
  await registerCompanionStart(redis, alice, "", 1);
  const links = await Promise.all([inviteLink(redis, alice), inviteLink(redis, alice)]);
  assert.equal(links[0], links[1]);
  const payload = new URL(links[0]).searchParams.get("start")!;
  assert.equal(await creditBalance(redis, alice), 10);
  delete process.env.COMPANION_REFERRAL_REWARDS_ENABLED;
  assert.equal(await registerCompanionStart(redis, 105, payload, 1), 0);
  assert.equal(await creditBalance(redis, 105), freeAnswers);
  process.env.COMPANION_REFERRAL_REWARDS_ENABLED = "true";
  assert.equal(await registerCompanionStart(redis, 105, payload, 2), 0);
  assert.equal(await creditBalance(redis, alice), freeAnswers);
  assert.equal(await registerCompanionStart(redis, alice, payload, 2), 0);
  await cmd("SADD", "between:users", String(existing));
  assert.equal(await registerCompanionStart(redis, existing, payload, 3), 0);
  await Promise.all([4, 4, 5].map(id => registerCompanionStart(redis, bob, payload, id)));
  assert.equal(await creditBalance(redis, alice), 20);
  assert.equal(await creditBalance(redis, bob), 20);

  await eraseCompanionCredits(redis, bob);
  assert.equal(await registerCompanionStart(redis, bob, payload, 6), 0);
  assert.equal(await creditBalance(redis, alice), 20);
  await eraseCompanionCredits(redis, alice);
  assert.equal(await registerCompanionStart(redis, 104, payload, 7), 0);

  const wallet = walletKey(existing), lock = wallet + ":lock", notice = wallet + ":notice";
  assert.equal(await reserveCredit(redis, existing, "test", true), "intro");
  await assert.rejects(reserveCredit(redis, existing, "concurrent", true), /busy/);
  await cmd("DEL", lock);
  assert.equal(await reserveCredit(redis, existing, "retry", true), "intro");
  await redis.eval(spendDeliveredCredit, ["", "", "", wallet, lock, notice], ["", "", "", "", "", "intro", String(freeAnswers)]);
  await cmd("DEL", lock);
  assert.equal(await creditBalance(redis, existing), 10);
  assert.equal(await cmd("GET", notice), "");
  for (let i = 1; i <= 10; i++) {
    assert.equal(await reserveCredit(redis, existing, "test", i === 1), 11 - i);
    await assert.rejects(reserveCredit(redis, existing, "concurrent"), /busy/);
    await redis.eval(spendDeliveredCredit, ["", "", "", wallet, lock, notice], ["", "", "", "", "", "1", String(freeAnswers)]);
    await cmd("DEL", lock);
    assert.equal(await creditBalance(redis, existing), 10 - i);
    assert.equal(await cmd("GET", notice), i === 5 ? "fifth" : i === 10 ? "empty" : "");
    await cmd("DEL", notice);
  }
  assert.equal(await reserveCredit(redis, existing, "eleventh", true), 0);
});
