import assert from "node:assert/strict";
import { test } from "node:test";
import { sendCompanionClosingSticker, startTelegramTyping } from "./telegram-bot";

test("sends the original BetweenHugs sticker by bot file_id even when the owner reorders the pack", async (t) => {
  const previous = process.env.BOT_TOKEN;
  process.env.BOT_TOKEN = "test-token";
  t.after(() => {
    if (previous === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = previous;
  });
  const calls: string[] = [];
  const stickers = [
    { file_unique_id: "another", file_id: "other-file" },
    { file_unique_id: "AgADs7EAAl8YoEg", file_id: "current-bot-file" },
  ];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const method = url.split("/").pop()!;
    calls.push(method);
    const body = JSON.parse(String(init.body));
    if (method === "getStickerSet") {
      assert.deepEqual(body, { name: "BetweenHugs" });
      return Response.json({ ok: true, result: { stickers } });
    }
    assert.equal(method, "sendSticker");
    assert.deepEqual(body, { chat_id: 42, sticker: "current-bot-file", disable_notification: true });
    return Response.json({ ok: true, result: { message_id: 81 } });
  });
  assert.equal(await sendCompanionClosingSticker(42), 81);
  stickers.pop();
  assert.equal(await sendCompanionClosingSticker(42), false);
  assert.deepEqual(calls, ["getStickerSet", "sendSticker", "getStickerSet"]);
});

test("sends and refreshes typing while a companion reply is pending", (t) => {
  const previousToken = process.env.BOT_TOKEN;
  process.env.BOT_TOKEN = "test-token";
  t.after(() => {
    if (previousToken === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = previousToken;
  });

  t.mock.timers.enable({ apis: ["setInterval"] });
  const calls: { url: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Response.json({ ok: true, result: true });
  });

  const stop = startTelegramTyping(42);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith("/sendChatAction"));
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    chat_id: 42,
    action: "typing",
  });
  t.mock.timers.tick(4000);
  assert.equal(calls.length, 2);
  stop();
  assert.equal(calls[1].init?.signal?.aborted, true);
  t.mock.timers.tick(8000);
  assert.equal(calls.length, 2);
});
