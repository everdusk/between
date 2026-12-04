import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { openPrivateRecord, privateHashFieldKey, privateStorageKeyId, rekeyPrivateRecord, sealPrivateRecord } from "../src/lib/private-storage.ts";

const PRIVATE_KEY = /^between:(?:onboard:.+|week-pdf:[a-f0-9]{32}|user:.+:(?:store|name|brief:.+|brief-latest:(?:brief|pattern)|companion(?::(?:asked|reply:.+|forget:.+))?))$/su;
const EXCHANGES = /^between:user:.+:companion:exchanges:/u;
const REMINDERS = /^between:user:.+:companion:reminders$/u;
const args = process.argv.slice(2);
const mode = args[0] ?? "--check";
if (args.length > 1 || !["--check", "--backup", "--apply"].includes(mode)) {
  throw new Error("Usage: node scripts/migrate-private-storage.mjs [--check | --backup | --apply]");
}
if (!privateStorageKeyId()) throw new Error("Configure BETWEEN_STORAGE_KEYRING before running migration");
if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
  throw new Error("Configure the Redis connection before running migration");
}

const redis = Redis.fromEnv({ automaticDeserialization: false });
const total = { checked: 0, journals: 0, entries: 0, pending: 0, backedUp: 0, migrated: 0, concurrentChanges: 0, failed: 0 };
let cursor = "0";
const BACKUP_TTL = 7 * 24 * 60 * 60;

async function backup(key, field, current) {
  const digest = createHash("sha256").update(JSON.stringify([key, field, current])).digest("hex");
  const backupKey = "between:private-storage-rollback:" + digest;
  const expiresIn = await redis.pttl(key);
  const payload = JSON.stringify({ key, field, value: current, expiresAt: expiresIn < 0 ? null : Date.now() + expiresIn });
  await redis.set(backupKey, sealPrivateRecord(backupKey, payload), { nx: true, ex: BACKUP_TTL });
  const stored = JSON.parse(openPrivateRecord(backupKey, await redis.get(backupKey)));
  if (stored.key !== key || stored.field !== field || stored.value !== current) throw new Error("Backup verification failed");
  total.backedUp++;
}

async function migrateValue(key, field, current, update) {
  total.checked++;
  try {
    if (current === null) return;
    if (typeof current !== "string") throw new Error("Expected raw Redis string");
    const binding = field == null ? key : privateHashFieldKey(key, field);
    if (/^between:user:(?:\d+|web:[^:]+|max:[^:]+):store$/u.test(key)) {
      const journal = JSON.parse(openPrivateRecord(binding, current));
      if (!Array.isArray(journal?.entries)) throw new Error("Journal verification failed");
      total.journals++;
      total.entries += journal.entries.length;
    }
    const replacement = rekeyPrivateRecord(binding, current);
    if (mode === "--backup") await backup(key, field, current);
    if (replacement === undefined) return;
    total.pending++;
    if (mode !== "--apply") return;
    await backup(key, field, current);
    if (openPrivateRecord(binding, replacement) !== openPrivateRecord(binding, current)) throw new Error("Migration verification failed");
    const version = createHash("sha1").update(current, "utf8").digest("hex");
    if (Number(await update(version, replacement)) === 1) total.migrated++;
    else total.concurrentChanges++;
  } catch {
    total.failed++;
  }
}

for (const match of ["between:user:*", "between:onboard:*", "between:week-pdf:*"]) {
  do {
    const [next, keys] = await redis.scan(cursor, { match, count: 100 });
    cursor = String(next);
    for (const key of keys) {
      if (PRIVATE_KEY.test(key)) {
        await migrateValue(key, null, await redis.get(key), (stamp, replacement) => redis.eval(
          `local current=redis.call('GET',KEYS[1])
           if not current or redis.sha1hex(current) ~= ARGV[1] then return 0 end
           redis.call('SET',KEYS[1],ARGV[2],'KEEPTTL'); return 1`,
          [key], [stamp, replacement],
        ));
      } else if (EXCHANGES.test(key) || REMINDERS.test(key)) {
        let fieldCursor = "0";
        do {
          const [nextField, pairs] = await redis.hscan(key, fieldCursor, { match: REMINDERS.test(key) ? "*" : "user:*", count: 100 });
          fieldCursor = String(nextField);
          for (let i = 0; i < pairs.length; i += 2) {
            const [field, value] = [pairs[i], pairs[i + 1]];
            await migrateValue(key, field, value, (stamp, replacement) => redis.eval(
              `local current=redis.call('HGET',KEYS[1],ARGV[1])
               if not current or redis.sha1hex(current) ~= ARGV[2] then return 0 end
               redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]); return 1`,
              [key], [field, stamp, replacement],
            ));
          }
        } while (fieldCursor !== "0");
      }
    }
  } while (cursor !== "0");
}

console.log("private_storage_migration " + JSON.stringify({ mode: mode.slice(2), ...total }));
if (total.failed || total.concurrentChanges) process.exitCode = 1;
