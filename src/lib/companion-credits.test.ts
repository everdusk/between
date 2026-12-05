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
import { creditBalance, eraseCompanionCredits, freeAnswers, inviteLink, registerCompanionStart, reserveCredit, spendDeliveredCredit, walletKey } from "./companion-credits";

// Use a private, disposable Redis. Never connect these tests to the application database.
const bin = process.env.BETWEEN_TEST_REDIS_BIN ?? "";
const serverPath = join(bin, "redis-server");
const cliPath = join(bin, "redis-cli");
const available = spawnSync(serverPath, ["--version"], { windowsHide: true }).status === 0;
const run = promisify(execFile);

test("referral attribution and delivered-reply credits on real Redis", { skip: available ? false : "requires redis-server and redis-cli" }, async t => {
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
  for (let i = 1; i <= 10; i++) {
    assert.equal(await reserveCredit(redis, existing, "test"), true);
    await assert.rejects(reserveCredit(redis, existing, "concurrent"), /busy/);
    await redis.eval(spendDeliveredCredit, ["", "", "", wallet, lock, notice], ["", "", "", "", "", "1", String(freeAnswers)]);
    await cmd("DEL", lock);
    assert.equal(await creditBalance(redis, existing), 10 - i);
    assert.equal(await cmd("GET", notice), i === 1 ? "first" : i === 10 ? "empty" : "");
    await cmd("DEL", notice);
  }
  assert.equal(await reserveCredit(redis, existing, "eleventh"), false);
});
