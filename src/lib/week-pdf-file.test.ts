import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eraseWeekPdfs, loadWeekPdfFile, saveWeekPdfFile, WEEK_PDF_TTL_SECONDS, type WeekPdfStored } from "./week-pdf-file";

function memory() {
  const values = new Map<string, WeekPdfStored | string>();
  return {
    values,
    eval: async (_script: string, keys: string[], args: string[]) => {
      if (keys.length === 1) {
        const ids = String(values.get(keys[0]) ?? "").split(",");
        for (const id of ids) values.delete(args[0] + id);
        return Number(values.delete(keys[0]));
      }
      const [file, index, epoch, erasing] = keys;
      const [expected, id, encrypted, ttl] = args;
      if (values.get(epoch) !== expected || values.has(erasing)) return 0;
      assert.equal(Number(ttl), WEEK_PDF_TTL_SECONDS);
      values.set(index, [values.get(index), id].filter(Boolean).join(","));
      values.set(file, encrypted);
      return 1;
    },
    get: async (key: string) => values.get(key) ?? null,
  };
}

describe("week pdf file", () => {
  const bytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);

  it("stores a sheet and reads the same bytes back", async () => {
    const redis = memory();
    redis.values.set("between:user:42:cache-id", "current");
    const id = await saveWeekPdfFile(redis, "42", "current", bytes, "between-2026-11-05_2026-11-11.pdf");
    assert.match(id, /^[a-f0-9]{32}$/);
    const loaded = await loadWeekPdfFile(redis, id);
    assert.equal(loaded?.filename, "between-2026-11-05_2026-11-11.pdf");
    assert.deepEqual(loaded?.bytes, Buffer.from(bytes));
  });

  it("refuses a file that is not a pdf and a guessed id", async () => {
    const redis = memory();
    redis.values.set("between:user:42:cache-id", "current");
    await assert.rejects(() => saveWeekPdfFile(redis, "42", "current", Uint8Array.from([1, 2, 3, 4, 5]), "notes.pdf"));
    assert.equal(await loadWeekPdfFile(redis, "not-an-id"), null);
    assert.equal(redis.values.size, 1);
  });

  it("revokes all of the owner's links without affecting another journal", async () => {
    const redis = memory();
    redis.values.set("between:user:42:cache-id", "current");
    redis.values.set("between:user:421:cache-id", "other");
    const a = await saveWeekPdfFile(redis, "42", "current", bytes, "");
    const b = await saveWeekPdfFile(redis, "42", "current", bytes, "");
    const c = await saveWeekPdfFile(redis, "421", "other", bytes, "");
    redis.values.set("between:user:42:reminders-erasing", "lease");
    await eraseWeekPdfs(redis, "42");
    assert.equal(await loadWeekPdfFile(redis, a), null);
    assert.equal(await loadWeekPdfFile(redis, b), null);
    assert.ok(await loadWeekPdfFile(redis, c));
    await assert.rejects(saveWeekPdfFile(redis, "42", "current", bytes, ""), /journal changed/);
    redis.values.delete("between:user:42:reminders-erasing");
    redis.values.delete("between:user:42:cache-id");
    await assert.rejects(saveWeekPdfFile(redis, "42", "current", bytes, ""), /journal changed/);
  });

  it("replaces a name that is not the sheet's ascii pattern", async () => {
    const redis = memory();
    redis.values.set("between:user:42:cache-id", "current");
    const id = await saveWeekPdfFile(redis, "42", "current", bytes, "неделя.pdf");
    const loaded = await loadWeekPdfFile(redis, id);
    assert.equal(loaded?.filename, "between-week.pdf");
  });
});
