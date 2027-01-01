import assert from "node:assert/strict";
import { test } from "node:test";
import { turnQueryEncoder } from "./diary-embedding";

test("only an identical single local query within one turn reuses a completed vector", async () => {
  const calls: string[][] = [];
  const encode = async (texts: string[], prefix: "query" | "passage") => {
    calls.push([prefix, ...texts]);
    return texts.map((_, i) => calls.length + "/" + i);
  };
  const first = turnQueryEncoder(encode);
  const second = turnQueryEncoder(encode);
  const text = "Мне трудно";
  const original = await first([text], "query");
  original[0] = "changed";
  assert.deepEqual(await first([text], "query"), ["1/0"]);
  assert.deepEqual(await second([text], "query"), ["2/0"]);
  assert.deepEqual(await first([text], "passage"), ["3/0"]);
  const batch = [text, "Мне", "трудно"];
  assert.deepEqual(await first(batch, "query"), ["4/0", "4/1", "4/2"]);
  assert.deepEqual(calls[3], ["query", ...batch]);
  assert.deepEqual(await first([text + "\nпосле переезда"], "query"), ["5/0"]);
  assert.deepEqual(await first([text + " "], "query"), ["6/0"]);
});

test("a diary encoder failure leaves card retrieval free to try the same text", async () => {
  let attempts = 0;
  const encode = turnQueryEncoder(async () => {
    if (++attempts === 1) throw new Error("unavailable");
    return attempts === 2 ? [] : ["ready"];
  });
  const query = ["Сложный день"];
  await assert.rejects(encode(query, "query"), /unavailable/);
  assert.deepEqual(await encode(query, "query"), []);
  assert.deepEqual(await encode(query, "query"), ["ready"]);
  assert.deepEqual(await encode(query, "query"), ["ready"]);
  assert.equal(attempts, 3);
});
