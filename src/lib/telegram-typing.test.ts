import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseSocialSticker, spaceReplyEmoji } from "./companion-stickers";
import { sendCompanionSticker, startTelegramTyping } from "./telegram-bot";

test("sends the original BetweenHugs sticker by bot file_id even when the owner reorders the pack", async (t) => {
  const previous = process.env.BOT_TOKEN;
  process.env.BOT_TOKEN = "test-token";
  t.after(() => {
    if (previous === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = previous;
  });
  const calls: string[] = [];
  const stickers = [
    { file_unique_id: "AgADya4AAq4koUg", file_id: "heart-file" },
    { file_unique_id: "AgADlKwAApAgoUg", file_id: "hooray-file" },
    { file_unique_id: "AgADgKoAAlTcoEg", file_id: "giggle-file" },
    { file_unique_id: "AgADs7EAAl8YoEg", file_id: "current-bot-file" },
  ];
  let expected = "current-bot-file";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const method = url.split("/").pop()!;
    calls.push(method);
    const body = JSON.parse(String(init.body));
    if (method === "getStickerSet") {
      assert.deepEqual(body, { name: "BetweenHugs" });
      return Response.json({ ok: true, result: { stickers } });
    }
    assert.equal(method, "sendSticker");
    assert.deepEqual(body, { chat_id: 42, sticker: expected, disable_notification: true });
    return Response.json({ ok: true, result: { message_id: 81 } });
  });
  assert.equal(await sendCompanionSticker(42, "here"), 81);
  for (const kind of ["heart", "hooray", "giggle"] as const) {
    expected = kind + "-file";
    assert.equal(await sendCompanionSticker(42, kind), 81);
  }
  stickers.pop();
  assert.equal(await sendCompanionSticker(42, "here"), false);
  assert.deepEqual(calls, [...Array(4).fill(["getStickerSet", "sendSticker"]).flat(), "getStickerSet"]);
});

test("spaces optional stickers across moods and honors a request for words only", () => {
  const ordinary = Array.from({ length: 5 }, () => ({}));
  for (const kind of ["heart", "hooray", "giggle"] as const) {
    assert.equal(chooseSocialSticker(kind, [], "Со мной посидишь?"), kind);
    assert.equal(chooseSocialSticker(kind, [{ sticker: "here" }, ...ordinary.slice(1)], "Привет"), undefined);
    assert.equal(chooseSocialSticker(kind, [{ sticker: "giggle" }, ...ordinary], "Привет"), kind);
    assert.equal(chooseSocialSticker(kind, [], "Сегодня без стикеров, пожалуйста."), undefined);
  }
  assert.equal(chooseSocialSticker("giggle", [{ reply: "Очень рада 🥹" }], "Ахах!"), undefined);
  assert.equal(chooseSocialSticker("hooray", [], "Получилось!", "Ура 🥹 Как я рада!"), undefined);
  assert.equal(chooseSocialSticker("here", [], "Спасибо"), undefined);
  assert.equal(chooseSocialSticker(null, [], "Ура"), undefined);
  assert.equal(chooseSocialSticker("hooray", [], "Ура", "Как я за тебя рада 🥹"), undefined);
  assert.equal(chooseSocialSticker("giggle", [], "Смотри!", "Вот это кадр!"), "giggle");
  assert.equal(chooseSocialSticker("heart", [], "Мне страшно", "Ты сейчас в безопасности?"), undefined);
  assert.equal(chooseSocialSticker("heart", [], "Мы поссорились", "Есть ли риск, что ты причинишь ей вред?"), undefined);
  assert.equal(chooseSocialSticker("heart", [], "Грустно", "Хочешь рассказать о нём?"), "heart");
  assert.equal(spaceReplyEmoji("Как классно 😁 Хорошего вечера 👏", []), "Как классно 😁 Хорошего вечера");
  assert.equal(spaceReplyEmoji("Классно вышло 😄 А дальше?", [{reply:"Ура 🎉"}]), "Классно вышло. А дальше?");
  assert.equal(spaceReplyEmoji("Здорово! 😄 И как?", [{reply:"Ура 🎉"}]), "Здорово! И как?");
  assert.equal(spaceReplyEmoji("Она сказала «🙌». Я рада 🥹 за тебя!", [{ reply: "Спасибо 🤍" }]), "Она сказала «🙌». Я рада за тебя!");
  assert.equal(spaceReplyEmoji("Класс! 🙌🏾✨", []), "Класс! 🙌🏾");
  assert.equal(spaceReplyEmoji("Класс! 🥹🌸", [{ reply: "Ура!", sticker: "hooray" }]), "Класс!");
  assert.equal(spaceReplyEmoji("Она написала «🌸»", []), "Она написала «🌸»");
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
