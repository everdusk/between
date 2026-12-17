import { test } from "node:test";
import assert from "node:assert/strict";
import { planConversationTurn } from "./companion-turn";
import { changedDraft, conversationFrame, draftEvidence, exactEcho, keepTopicOffer, responseBrief } from "./companion-response-plan";
import { parseCompanionReminder, reminderParts } from "./companion-reminder";
import { askCompanion } from "./companion-model";
import { clarificationReply } from "./companion-prose";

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

test("feedback on a replacement establishes a new source for a tone edit", () => {
  const earlier = {user:"Напиши, что могу закончить к пяти",authorTask:"draft" as const};
  const replaced = draftEvidence("Сделай помягче",[earlier,{user:"А если просто «Возьму задачу»?",authorTask:"review_draft"}]);
  assert.equal(replaced.offer,false);
  assert.deepEqual(replaced.terms,[]);
  const same = draftEvidence("Сделай помягче",[earlier,{user:"А это не слишком сухо?",authorTask:"review_draft"}]);
  assert.equal(same.offer,true);
  assert.deepEqual(same.terms,["к пяти"]);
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

test("a checkable worry preserves listening, the person's limits and an active exercise", () => {
  const text = "Волнуюсь, возьмут ли меня на курс";
  const plan = { need: "orient" } as const;
  assert.equal(planConversationTurn({ text, plan }).need, "orient");
  assert.equal(planConversationTurn({ text, plan, style: "no_advice" }).step, "listen");
  assert.equal(planConversationTurn({ text, plan, intent: "private_detail" }).noQuestions, true);
  assert.equal(planConversationTurn({ text, plan, intent: "thought" }).step, "explore");
  assert.equal(planConversationTurn({ text, plan: { ...plan, worsening: text } }).need, "witness");
});

test("a fresh why-question can follow a correction without inviting another apology", async () => {
  const prior = { messageId: 2, at: "2026-12-16T08:00:00Z", user: "Нет, я не об этом. Я расстроился.",
    reply: "Извини, я не так поняла. В какой момент?" };
  const message = "Уже дома. Почему так вышло?";
  const authorTurn = planConversationTurn({ text: message, previousReply: prior.reply, intent: "help", plan: { need: "explore" } });
  assert.equal(authorTurn.need, "explain");
  const calls: string[] = [];
  await askCompanion({ apiKey: "test", base: "https://example.test", message,
    previousReply: prior.reply, previousMessage: prior.user, context: { authorTurn, recent: [prior], cardWork: [] }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body.response_format.json_schema.name);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        move: "explain", reply: "Иногда на чувства остаётся внимание только в тишине.", notes: [], usedCards: [],
      }) } }] });
    },
  });
  assert.deepEqual(calls, ["companion_follow_through"]);
  assert.notEqual(planConversationTurn({ text: "Он спросил «Почему так вышло?»", intent: "help", plan: { need: "explore" } }).need, "explain");
  assert.equal(planConversationTurn({ text: "Без советов, просто послушай. Почему так вышло?", intent: "listen" }).step, "listen");
});

test("correction keeps the disputed statement once, binds acknowledgment and writes before copying the fact", async () => {
  const message = "Нет, она моя коллега.";
  const prior = { messageId: 1, at: "2026-12-16T08:00:00Z", user: "Опять спор с Женей.", reply: "Твоя сестра тоже расстроилась." };
  const authorTurn = planConversationTurn({ text: message, intent: "clarification" });
  let packed = "", keys: string[] = [];
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
    previousReply: prior.reply, previousMessage: prior.user, context: { authorTurn, recent: [prior], disputedClaim: prior.reply, clarifiesFacts: true },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      packed = JSON.stringify(body.messages);
      keys = Object.keys(body.response_format.json_schema.schema.properties);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        acknowledgment: "Извини, я перепутала.", previousClaim: prior.reply, correctedFact: message,
        reply: "Вам ещё работать над этим вместе?", notes: [], usedCards: [],
      }) } }] });
    },
  });
  assert.equal(packed.split(prior.reply).length, 2);
  assert(keys.indexOf("reply") >= 0 && keys.indexOf("correctedFact") > keys.indexOf("reply"));
  assert.match(result.reply, /^Извини, я перепутала\./u);
  assert.match(result.reply, /вместе\?$/u);
});

test("two forms of the same acknowledgment leave the actual response intact", () => {
  const prior = "Ты уже уехала.", claim = "Ты уже уехала";
  const repair = "Ой, точно, ты тогда не уехала.";
  const join = (reply:string) => clarificationReply(reply,prior,"Я никуда не уехала.",
    {previousClaim:claim,acknowledgment:repair},claim);
  assert.equal(join("А, точно, ты не уехала. Что дальше?"),repair+" Что дальше?");
  assert.equal(join("Теперь ты уехала?"),repair+" Теперь ты уехала?");
  assert.equal(join("Ты уехала. А дальше?"),repair+" Ты уехала. А дальше?");
});

test("repairs require the same span, not just an overlapping word", () => {
  const prior = "Твоя сестра Лена тоже придёт. Другая встреча завтра.";
  const check = (previousClaim: string) => clarificationReply("Продолжай.", prior, "Лена коллега.",
    { previousClaim, acknowledgment: "Извини, перепутала." }, "Твоя сестра");
  assert.equal(check("сестра Лена"), "Продолжай.");
  assert.equal(check("Твоя сестра Лена"), "Извини, перепутала. Продолжай.");
  assert.equal(check("встреча завтра"), "Продолжай.");
  assert.equal(check("сестра Оля"), "Продолжай.");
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
