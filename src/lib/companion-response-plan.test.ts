import { test } from "node:test";
import assert from "node:assert/strict";
import { planConversationTurn } from "./companion-turn";
import { changedDraft, conversationFrame, draftEvidence, exactEcho, keepTopicOffer, responseBrief } from "./companion-response-plan";
import { parseCompanionReminder, reminderParts } from "./companion-reminder";
import { askCompanion } from "./companion-model";

test("the task needs a recipient, and cannot override an explicit refusal", () => {
  for (const [text, intent, step] of [
    ["Помоги подобрать слова для того, что я чувствую. Просто послушай, не пиши за меня", "listen", "listen"],
    ["Подскажи ответ на вопрос, почему я так выгораю?", "help", undefined],
    ["Как ему ответить, что я беру выходной?", "help", "draft"],
    ["Не пиши за меня, просто послушай", "draft", "listen"],
    ["Она спросила «как ей сказать, что съезжаю?» Просто послушай", "listen", "listen"],
    ["Помоги написать сообщение. Сегодня пропущу", "help", "draft"],
  ] as const) {
    const turn = planConversationTurn({ text, intent, plan: { need: "write" } });
    assert.equal(turn.step, step, text);
  }
});

test("only a proposal in this editing session binds the tone edit", () => {
  const request = "сделай теплее";
  const evidence = draftEvidence(request, [{ user: "я могу отвезти вещи завтра", authorTask: "draft" }]);
  const tentative = draftEvidence("Могу отвезти вещи, но не обещай за меня.");
  assert(changedDraft("Отвезу вещи.", tentative));
  assert(changedDraft("Могу позвонить, вещи отвезу.", tentative));
  assert(!changedDraft("Если удобно, могу отвезти вещи.", tentative));
  const addition = "я могу забрать коробки";
  const draft = planConversationTurn({ text: addition, priorDraft: true, plan: { need: "act" } });
  assert.equal(draft.step, "draft");
  assert.equal(planConversationTurn({ text: addition, plan: { need: "act" } }).step, undefined);
  const chain = [{ user: "Помоги попросить у Оли прощения", authorTask: "draft" as const }];
  assert.match(responseBrief(draft, addition, chain), /целое сообщение/u);
  assert(changedDraft("Могу вам забрать коробки.", draftEvidence(addition, chain)));
  assert(changedDraft("Я могу забрать коробки.", draftEvidence(addition, chain)));
  assert(!changedDraft("Оль, прости. Я могу забрать коробки.", draftEvidence(addition, chain)));
  assert(!changedDraft("Я могу забрать коробки.", draftEvidence(addition)));
  const resumed = draftEvidence("можно без этого официального тона", [
    { authorTask: "draft", user: "Помоги составить сообщение о переезде" }, { user: addition },
  ]);
  assert(changedDraft("Я заберу коробки.", resumed));
  assert(changedDraft("Завтра отвезу вещи.", evidence));
  assert(!changedDraft("Могу отвезти вещи завтра.", evidence));
  assert(!draftEvidence(request, [{ user: "Могу забрать коробки" }]).offer);
  assert(!draftEvidence(request, [{ user: "не могу работать", authorTask: "draft" }]).offer);
  assert(!draftEvidence("Помоги написать ответ коллеге", [{ user: "могу купить", authorTask: "draft" }]).offer);
  const deadline = draftEvidence(request, [{ user: "Ответ нужен сегодня до семи.", authorTask: "draft" }]);
  assert(changedDraft("Мне нужен ответ до семи.", deadline));
  assert(!changedDraft("Пожалуйста, ответь сегодня до семи.", deadline));
});

test("author gets one correction for a stronger promise, never a competing candidate", async () => {
  const message = "я могу забрать посылку";
  const authorTurn = planConversationTurn({ text: message, intent: "draft" });
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { authorTurn }, read: raw => JSON.parse(raw),
    request: async () => {
      const reply = ++calls === 1 ? "Посылку заберу." : "Могу забрать посылку.";
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply, notes: [], usedCards: [] }) } }] });
    },
  });
  assert.equal(result.reply, "Могу забрать посылку.");
  assert.equal(calls, 2);
});

test("questions about an earlier decision cannot enqueue an event, even with a clock", () => {
  const now = Date.UTC(2026, 11, 16, 11);
  for (const text of [
    "Напомни, завтра я встречаюсь с ними в 14:00 или в 15:00?",
    "Напомни, что в итоге с кем и когда?", "Напомни, о чём я тебя вчера просила?",
    "Напомни мне, мы решили встречаться в 15:00?",
  ]) assert.equal(parseCompanionReminder(text, now, "UTC"), undefined, text);
  assert.equal(parseCompanionReminder("Напомни завтра в 15:00 про поезд", now, "UTC")?.kind, "create");
  assert.equal(parseCompanionReminder("Напомни завтра про поезд", now, "UTC")?.kind, "help");
  const parts = reminderParts("Напомни завтра в 11:00 про поезд. А сейчас подскажи, как написать начальнику?");
  assert.equal(parts?.conversation, "А сейчас подскажи, как написать начальнику?");
  assert.equal(parseCompanionReminder(parts!.command, now, "UTC")?.kind, "create");
});

test("a request for feedback ends a role, recordings and real actions differ", () => {
  const recent = [{ user: "Побудь моей начальницей. Давай порепетируем." }, { user: "Не выйду в смену." }];
  assert.equal(conversationFrame("Я уже договорилась с коллегой.", recent), "role");
  assert.equal(conversationFrame("Стоп. Что прозвучало убедительно?", recent), "debrief");
  assert.equal(conversationFrame("Я дома", [...recent, { user: "Выйди из роли" }]), undefined);
  assert.equal(conversationFrame("Побудь со мной, пожалуйста"), undefined);
  assert.equal(conversationFrame("Там мы бежим на речку.", [{ user: "Пересматриваю видео из детства" }]), "recording");
  assert.equal(conversationFrame("Мы сейчас на речке."), undefined);
});

test("a closing offer cannot replace thanks, a chosen departure or feedback", () => {
  assert(keepTopicOffer("Давай закончим на этом."));
  assert(keepTopicOffer("Теперь понятно."));
  assert(!keepTopicOffer("Стоп игра. Где я звучала увереннее?"));
  assert(!keepTopicOffer("Дальше сам, спасибо!"));
  assert(!keepTopicOffer("Выхожу за хлебом", undefined, "Выхожу"));
  assert(exactEcho("Я это запишу!", "Я это запишу"));
  assert(!exactEcho("Ты это запишешь?", "Я это запишу"));
  assert(!exactEcho("Неловко бывает именно из-за напряжения.", "Мне так неловко."));
});

test("worsening after an attempt changes the immediate task", () => {
  const text = "Сделала и стало хуже";
  const turn = planConversationTurn({ text, plan: { worsening: text, need: "explore" } });
  assert.equal(turn.noQuestions, true);
  assert.equal(turn.need, "witness");
  assert.match(responseBrief(turn, text), /участием/u);
});
