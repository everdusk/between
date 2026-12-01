import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { openPrivateRecord, readPrivateJson, readPrivateText, rekeyPrivateRecord, sealPrivateRecord } from "./private-storage";

test("private storage preserves legacy bytes, authenticates the Redis key and supports rotation", t => {
  const key = "between:user:web:test:store";
  const data = { entries: [{ body: "Тестовая запись о настроении", feelings: ["спокойно"] }] };
  const legacy = JSON.stringify(data);
  const firstKey = randomBytes(32).toString("base64url");
  const secondKey = randomBytes(32).toString("base64url");
  const env = ["BETWEEN_STORAGE_KEYRING", "VERCEL_ENV", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"];
  const before = env.map(name => [name, process.env[name]] as const);
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  for (const name of env) delete process.env[name];
  assert.equal(sealPrivateRecord(key, legacy), legacy);
  assert.deepEqual(readPrivateJson(key, legacy), data);
  assert.deepEqual(readPrivateJson(key, data), data);
  assert.equal(readPrivateJson(key, null), null);
  process.env.VERCEL_ENV = "production";
  assert.throws(() => sealPrivateRecord(key, legacy), /keyring is required/);
  process.env.VERCEL_ENV = "preview";
  process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  assert.throws(() => sealPrivateRecord(key, legacy), /keyring is required/);

  process.env.BETWEEN_STORAGE_KEYRING = JSON.stringify({ active: "k1", keys: { k1: firstKey } });
  const encrypted = sealPrivateRecord(key, legacy);
  assert.ok(encrypted.startsWith("between:encrypted:v1:k1:"));
  assert.notEqual(encrypted, sealPrivateRecord(key, legacy));
  assert.ok(!encrypted.includes(data.entries[0].body));
  assert.deepEqual(readPrivateJson(key, encrypted), data);
  assert.throws(() => openPrivateRecord("between:user:web:other:store", encrypted), /authentication failed/);
  const broken = encrypted.split(":");
  broken[5] = (broken[5][0] === "A" ? "B" : "A") + broken[5].slice(1);
  assert.throws(() => openPrivateRecord(key, broken.join(":")), /authentication failed/);

  process.env.BETWEEN_STORAGE_KEYRING = JSON.stringify({ active: "k2", keys: { k1: firstKey, k2: secondKey } });
  const migrated = rekeyPrivateRecord(key, encrypted)!;
  assert.match(migrated, /^between:encrypted:v1:k2:/);
  assert.equal(rekeyPrivateRecord(key, migrated), undefined);
  process.env.BETWEEN_STORAGE_KEYRING = JSON.stringify({ active: "k2", keys: { k2: secondKey } });
  assert.deepEqual(readPrivateJson(key, migrated), data);
  assert.throws(() => readPrivateJson(key, encrypted), /key unavailable/);
  const textKey = "between:user:web:test:brief:pattern:week";
  const text = "Сводка с переносом строки\nи кавычками «»";
  assert.equal(readPrivateText(textKey, rekeyPrivateRecord(textKey, text)), text);
  process.env.BETWEEN_STORAGE_KEYRING = JSON.stringify({ active: "k2", keys: { k2: "invalid" } });
  assert.throws(() => sealPrivateRecord(key, legacy), /Invalid private storage keyring/);
});
