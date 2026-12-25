import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eraseStoredData, erasurePlan } from "./erase-account";

describe("erasure plan", () => {
  it("names the journal, the sign-in, and a linked messenger copy", () => {
    const plan = erasurePlan({
      storageIds: ["web:w1", "42", "max:7"],
      account: {
        id: "w1",
        email: "reader@example.com",
        telegramUserId: 42,
        maxUserId: 7,
        providers: {},
        resetTokenHash: "abc",
      },
    });
    assert.ok(plan.keys.includes("between:user:web:w1:store"));
    assert.ok(plan.keys.includes("between:user:42:store"));
    assert.ok(plan.keys.includes("between:user:42:cache-id"));
    assert.ok(plan.keys.includes("between:user:42:companion:diary-search-v1"));
    assert.ok(plan.keys.includes("between:user:42:companion:diary-search-gemini-v1"));
    assert.ok(plan.keys.includes("between:user:max:7:store"));
    assert.ok(plan.keys.includes("between:acct:w1"));
    assert.ok(plan.keys.includes("between:acct:email:reader@example.com"));
    assert.ok(plan.keys.includes("between:acct:tg:42"));
    assert.ok(plan.keys.includes("between:acct:max:7"));
    assert.ok(plan.keys.includes("between:reset:abc"));
    assert.ok(plan.keys.includes("between:login:fail:reader@example.com"));
    assert.ok(plan.patterns.includes("between:digest:web:w1:*"));
    assert.equal(plan.keys.some((key) => key.startsWith("between:analytics")), false);
  });

  it("clears every page of the linked journal and chat history, keeping an unrelated account", async () => {
    const owners = ["web:w1", "42", "max:7"];
    const data = (id: string) => [
      "store", "companion", "companion:exchanges:old:42", "companion:exchanges:new:42",
      "companion:reply:old:1", "companion:forget:new:2", "companion:asked", "companion:safety:old",
      "companion:diary-search-v1", "companion:diary-search-gemini-v1", "brief:stamp", "brief-latest:pattern",
      "cache-id", "name", "week-access", "billing", "billing:lock",
    ].map(suffix => `between:user:${id}:${suffix}`);
    const untouched = data("420");
    const keys = new Set([...owners.flatMap(data), ...untouched, "between:acct:w1", "between:acct:tg:42"]);
    const scanned = new Map<string, string[]>();
    const redis = {
      get: async (key: string) => key.endsWith(":billing") ? {order:{key:"order-id"}} : null,
      zrem: async (key: string, id: string) => {
        assert.equal(key,"between:billing:due");
        assert.equal(id,"web:w1");
      },
      set: async () => "OK",
      eval: async () => 0,
      srem: async () => 1,
      del: async (...batch: string[]) => batch.forEach(key => keys.delete(key)),
      scan: async (cursor: string | number, { match }: { match: string }) => {
        for (const id of owners) assert.ok(!keys.has(`between:user:${id}:cache-id`));
        if (!Number(cursor)) scanned.set(match, [...keys].filter(key => key.startsWith(match.slice(0, -1))));
        const page = scanned.get(match)!;
        const batch = page.splice(0, 2);
        return [page.length ? "1" : "0", batch];
      },
    } as unknown as Parameters<typeof eraseStoredData>[0];
    const account = { id: "w1", email: "reader@example.com", telegramUserId: 42, maxUserId: 7,
      providers: {}, resetTokenHash: null };
    assert.equal(await eraseStoredData(redis, owners, account), true);
    assert.deepEqual([...keys], untouched);
    await assert.rejects(eraseStoredData(redis, ["*"], null), /invalid journal owner/);
    await assert.rejects(eraseStoredData({ ...redis, scan: async () => { throw new Error("scan failed"); } },
      owners, account), /scan failed/);
  });

  it("drops a storage id that could widen the scan", () => {
    const plan = erasurePlan({ storageIds: ["web:*"], account: null });
    assert.equal(plan.keys.length, 0);
    assert.equal(plan.patterns.length, 0);
  });
});
