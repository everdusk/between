import assert from "node:assert/strict";
import { test } from "node:test";
import { companionFlows, proactiveReflectionStarts } from "./companion-flow-catalog";
import { applyReflectionTurn, declinesConversationOffer, evaluationFlowId, evaluationReflectionRequest, evaluationResumeAnchor, reconcileReflectionTopics, reflectionContext, reflectionReplyAnchor, requestedExercise, type ReflectionThread } from "./companion-flow";
import { forgetExchange } from "./companion-forget";
import { askCompanion } from "./companion-model";
import { companionContext, readCompanionReply } from "./companion-memory";
import { emptyStore } from "./types";
import { addManualTheme } from "./themes";

const firstDay = "2026-11-29T19:00:00Z";
test("breakup exploration can skip an answered wish, follow its meaning and stop on request", () => {
  const flowId = "flow-breakup-longing";
  const text = "Хочу разобраться, почему мне важно, чтобы бывшая скучала.";
  const begin = { action: "begin", flowId, step: "meaning", quote: text };
  const input = { text, reply: "Что бы для тебя изменилось?", messageId: 1, at: firstDay };
  assert.equal(applyReflectionTurn([], { ...begin, quote: "Скучаю." }, { ...input, text: "Скучаю." }).threads.length, 0);
  const started = applyReflectionTurn([], begin, input).threads;
  assert.equal(started[0].step, "meaning");
  const sharedYears = "Я бы знала, что ей тоже были дороги наши годы. А вечером пойду к сестре.";
  const bond = applyReflectionTurn(started, { action: "step", id: "1", step: "bond", quote: sharedYears },
    { ...input, text: sharedYears, reply: "Ты сомневаешься, что ей тоже было хорошо?", messageId: 2, linkedMessageId: 1 }).threads;
  assert.equal(bond[0].step, "bond");
  const loss = "Скучаю по нашим разговорам. Сегодня расскажу сестре, как съездила.";
  const today = applyReflectionTurn(bond, { action: "step", id: "1", step: "today", quote: loss },
    { ...input, text: loss, reply: "Хорошего вам вечера.", messageId: 3, linkedMessageId: 2 }).threads;
  assert.equal(today[0].step, "today");
  const answer = "Я бы знала, что ей тоже были дороги наши годы. Хочу сегодня увидеть сестру.";
  const next = applyReflectionTurn(started, { action: "step", id: "1", step: "today", quote: answer },
    { ...input, text: answer, reply: "Хорошо вам провести вечер.", messageId: 2, linkedMessageId: 1 }).threads;
  assert.equal(next[0].step, "today");
  const stopped = applyReflectionTurn(next, undefined,
    { ...input, text: "Давай закончим на этом.", messageId: 3, linkedMessageId: 2, topicEnding: "stop" }).threads;
  assert.equal(stopped[0].status, "paused");
});

test("exploring a breakup can follow a difficult encounter, a correction, or a request to stop", () => {
  const flow = companionFlows.find(item => item.id === "flow-breakup-longing")!;
  const path = ["meaning", "incident", "expectation", "perspective", "agency", "today"];
  const messages = ["Хочу разобраться, почему мне важно, что она думает.", "Когда мы встретились, она просто кивнула.",
    "Да, было обидно.", "Я ждала, что она остановится.", "Я не знаю, чего хотела она.", "Пойду к сестре."];
  let threads: ReflectionThread[] = [];
  for (const [i, step] of path.entries()) {
    const text = messages[i];
    threads = applyReflectionTurn(threads, { action: i === 0 ? "begin" : "step", flowId: flow.id, id: "1", step, quote: text },
      { text, reply: "Я рядом.", messageId: i + 1, at: firstDay, linkedMessageId: i || undefined }).threads;
    assert.equal(threads[0]?.step, step);
  }
  assert.ok(flow.steps.incident.next.includes("bond"));
  assert.ok(flow.steps.bond.next.includes("routine"));
  assert.ok(flow.steps.routine.next.includes("place"));
});

test("guided exercises distinguish a request, an explanation, a pause and completion", () => {
  const text = "Давай заполним дневник мыслей. Я решила, что всё пропало.";
  assert.equal(requestedExercise(text), "flow-thought-record");
  assert.equal(requestedExercise("Помоги разобрать по КПТ одну мысль."),"flow-thought-record");
  assert.equal(requestedExercise("Разбери мою мысль по КПТ."),"flow-thought-record");
  assert.equal(requestedExercise("Не хочу разбирать по КПТ эту мысль."),undefined);
  assert.equal(requestedExercise("Расскажи, что такое дневник мыслей"), undefined);
  assert.equal(requestedExercise("Мне тревожно. Давай без упражнений"), undefined);
  assert.equal(requestedExercise("Паникую. Дай упражнение, только не на дыхание."), "flow-steady-now");
  const turn = { at: firstDay, messageId: 1, reply: "Что ещё ты тогда знала?", text };
  const update = { action: "begin", flowId: "flow-thought-record", step: "evidence", quote: text };
  const active = applyReflectionTurn([], update, turn).threads;
  assert.equal(active[0]?.step, "evidence");
  const quotedRequest = "Хочу разобрать по КПТ мысль «я всё испортила».";
  const started = applyReflectionTurn([], { ...update, quote: "Хочу разобрать по КПТ мысль я всё испортила." },
    { ...turn, text: quotedRequest });
  assert.equal(started.threads[0]?.origin.quote, quotedRequest);
  const fromCard = applyReflectionTurn([], { action: "step", id: "case-1", step: "evidence" },
    { ...turn, text: quotedRequest });
  assert.equal(fromCard.threads[0]?.flowId, "flow-thought-record");
  assert.equal(fromCard.threads[0]?.step, "evidence");
  for (const [words, offer] of [["Давай закончим на этом.", true], ["Пока без разбора. Отвлеки меня.", false]] as const) {
    const stopped = applyReflectionTurn(active, undefined, { ...turn, text: words, linkedMessageId: 1, messageId: 2 });
    assert.equal(stopped.threads[0]?.status, "paused");
    assert.equal(Boolean(stopped.conversationOffer), offer);
    assert.equal(applyReflectionTurn(stopped.threads, undefined, { ...turn, text: "Нет, всё.", linkedMessageId: 2, messageId: 3 }).conversationOffer, undefined);
  }
  const boundary = "Стыдно, но про стыд я пока не хочу, давай закончим с разбором.";
  const paused = applyReflectionTurn(active, { action: "finish", id: "1", quote: boundary },
    { ...turn, text: boundary, topicEnding: "settled", linkedMessageId: 1, messageId: 2 });
  assert.equal(paused.threads[0]?.status, "paused");
  assert.equal(paused.conversationOffer, "Переключимся на что-нибудь другое?");
  const resolution = "Я поговорила с ней и выяснила, что отчёт приняли. У меня с этим всё в порядке.";
  const settled = applyReflectionTurn(active, undefined, { ...turn, text: resolution, linkedMessageId: 1, messageId: 2, topicEnding: "settled" });
  assert.equal(settled.threads[0]?.status, "done");
  assert.equal(settled.threads[0]?.evidence.at(-1)?.quote, resolution);
  assert.match(settled.conversationOffer ?? "", /поговорим об этом или переключимся/u);
  const forged = applyReflectionTurn(active, { ...update, id: "1", action: "step", step: "check" },
    { ...turn, linkedMessageId: 1, messageId: 2 });
  assert.equal(forged.threads[0]?.step, "evidence");
  const balanced = "Пока я знаю только, что в переводе нужны правки.";
  const review = applyReflectionTurn(active, { ...update, id: "1", action: "step", step: "check", quote: balanced },
    { ...turn, text: balanced, linkedMessageId: 1, messageId: 2 });
  assert.equal(review.threads[0]?.step, "check");
  const proposedEnd = applyReflectionTurn([{ ...active[0], step: "alternative" }], {
    action: "finish", id: "1", quote: "Тревога ещё есть",
  }, { ...turn, text: "Теперь я думаю иначе. Тревога ещё есть.", linkedMessageId: 1, messageId: 2 });
  assert.equal(proposedEnd.threads[0]?.status, "active");
  assert.equal(proposedEnd.threads[0]?.step, "check");
});
test("a direct stop only offers a switch, while a resolved topic leaves both doors open, including outside exercises", () => {
  const turn = { at: firstDay, messageId: 5, previousUser: "Мне обидно, что разговор сорвался.", reply: "Я слушаю." };
  for (const text of ["Давай закончим на этом.", "Всё, хватит!", "Не хочу об этом говорить."]) {
    assert.equal(applyReflectionTurn([], undefined, { ...turn, text }).conversationOffer, "Переключимся на что-нибудь другое?");
  }
  assert.equal(applyReflectionTurn([], undefined, { ...turn, text: "Уберём пока эту историю в ящик.", topicEnding: "stop" }).conversationOffer,
    "Переключимся на что-нибудь другое?");
  const resolved = { ...turn, text: "Мы созвонились, я услышала всё, что мне было нужно.", topicEnding: "settled" as const };
  assert.equal(applyReflectionTurn([], undefined, resolved).conversationOffer, "Ещё немного поговорим об этом или переключимся на что-нибудь другое?");
  assert.equal(applyReflectionTurn([], undefined, { ...resolved, previouslyOffered: true }).conversationOffer, undefined);
  assert.equal(applyReflectionTurn([], undefined, { ...resolved, sharingMoment: true }).conversationOffer, undefined);
  assert.equal(applyReflectionTurn([], undefined, { ...resolved, text: "Давай закончим.", sharingMoment: true }).conversationOffer,
    "Переключимся на что-нибудь другое?");
  assert.equal(applyReflectionTurn([], undefined, { ...turn, text: "Всё, хватит об этом. Расскажи про кота.", topicEnding: "stop" }).conversationOffer, undefined);
  for (const text of ["Всё, хватит об этом. Поговорим про отпуск?", "Мне ещё тревожно", "Хватит ли этого?", "Всё получилось, но я до сих пор злюсь."]) {
    assert.equal(applyReflectionTurn([], undefined, { ...turn, text }).conversationOffer, undefined, text);
  }
  for (const text of ["Всё.", "Нет, всё.", "Всё, хватит", "Давай на этом закончим"]) assert.ok(declinesConversationOffer(text), text);
});
test("a reply to the closing choice must be a complete goodbye before using a silent reaction", () => {
  for (const text of ["Нет, всё.", "Нет, спасибо!", "Спасибо, на этом всё", "Не, всё на сегодня 🤝", "На сегодня хватит", "Неа", "Пока"]) {
    assert.equal(declinesConversationOffer(text), true, text);
  }
  for (const text of ["Нет, всё ещё тревожно", "Нет, всё-таки давай обсудим", "Нет, я лучше про кота", "Всё?", "Нет, всё хорошо, а у тебя?", "Давай ещё про это"]) {
    assert.equal(declinesConversationOffer(text), false, text);
  }
});
const later = "2026-12-03T18:00:00Z";
const concern = "Мне страшно попросить коллегу взглянуть на работу.";
const invitation = "Хочешь, вместе подумаем, как попросить посмотреть работу?";
const forecast = "Думаю, она скажет, что я зря её отвлекаю.";
const plan = "Можно попросить посмотреть только один абзац. Хочешь так попробовать?";

function offer() {
  return applyReflectionTurn(undefined, { action: "offer", flowId: "flow-prediction", quote: concern },
    { text: concern, reply: invitation, messageId: 7, at: firstDay }).threads;
}

test("a known ongoing concern gets one invitation and an acceptance starts at its chosen step", async () => {
  for (const [previous, text, key] of [
    ["У всех вышло, а у меня опять ничо.", "Вроде тратим одинаково времени, а результат у меня хуже.", "comparison"],
    ["Кажется, я ни на кого не могу положиться.", "Прошу партнёра сделать бытовое дело. Он соглашается, но потом забывает, и весь день я держу это в голове.", "task-follow-through"],
  ] as const) {
    const expected = proactiveReflectionStarts[key];
    const previousReply = "Давно так ощущается?";
    const route = async (message: string, reflection = reflectionContext([], message, undefined)) =>
      askCompanion({
        apiKey: "test", base: "https://example.test", message, previousMessage: previous, previousReply,
        context: { reflection, preferences: { address: "вы" }, recent: [{user: previous, reply: previousReply}] },
        read: raw => JSON.parse(raw),
        request: async (_url, init) => {
          const prompt = JSON.parse(String(init?.body)).messages[0].content;
          if (reflection?.acceptedId) assert.match(prompt, /Удержи исходный вопрос/iu);
          return Response.json({choices: [{finish_reason: "stop", message: {content: '{"reply":"Обидно, когда снова так выходит.","notes":[]}'}}]});
        },
      });
    const proposed = await route(text);
    assert.match(proposed.reply, /Хотите, вместе посмотрим/iu);
    assert.equal(proposed.reply.match(/\?/gu)?.length, 1);
    assert.equal(proposed.reflectionUpdate.flowId, expected.flowId);
    const threads = applyReflectionTurn([], proposed.reflectionUpdate, {
      text, reply: proposed.reply, messageId: 7, at: firstDay,
    }).threads;
    assert.equal(threads[0]?.status, "offered");
    const yes = "Да, давай.";
    assert.equal(reflectionContext(threads, yes, undefined)?.acceptedId, undefined);
    assert.equal(reflectionContext(threads, "Да, но не сейчас", 7)?.acceptedId, undefined);
    const accepted = reflectionContext(threads, yes, 7);
    assert.equal(accepted?.acceptedId, "7");
    const response = await route(yes, accepted);
    const saved = applyReflectionTurn(threads, response.reflectionUpdate, {
      text: yes, reply: response.reply, messageId: 9, at: firstDay, linkedMessageId: 7,
    }).threads;
    assert.equal(saved[0]?.status, "active");
    assert.equal(saved[0]?.step, expected.step);
    const anotherStart = companionFlows.find(flow => flow.id === expected.flowId)?.start.find(step => step !== expected.step);
    const redirected = applyReflectionTurn(threads, {action: "step", id: "7", step: anotherStart}, {
      text: yes, reply: response.reply, messageId: 9, at: firstDay, linkedMessageId: 7,
    }).threads;
    assert.equal(redirected[0]?.step, expected.step);
    const declined = applyReflectionTurn(threads, undefined, {
      text: "Нет, не хочу.", reply: "Хорошо.", messageId: 9, at: firstDay, linkedMessageId: 7,
    }).threads;
    assert.equal(declined[0]?.status, "declined");
    assert.equal((await route(text + " Сейчас просто выслушай, без советов.")).reflectionUpdate, undefined);
  }
});

test("the flows have reachable steps and valid branches", () => {
  assert.ok(companionFlows.length >= 8);
  assert.equal(new Set(companionFlows.map(flow => flow.id)).size, companionFlows.length);
  for (const flow of companionFlows) {
    const seen = new Set<string>();
    const pending = [...flow.start];
    while (pending.length) {
      const step = pending.pop()!;
      if (seen.has(step)) continue;
      assert.ok(flow.steps[step], flow.id + "/" + step);
      assert.ok(flow.steps[step].guide.trim());
      seen.add(step);
      pending.push(...flow.steps[step].next);
    }
    assert.deepEqual([...seen].sort(), Object.keys(flow.steps).sort());
    assert.ok(Object.values(flow.steps).some(step => step.next.length > 1), flow.id);
    const text = "Мне надо подумать о том, что случилось.";
    const entered = applyReflectionTurn(undefined, { action: "offer", flowId: flow.id, quote: text },
      { text, reply: flow.example, messageId: 7, at: firstDay }).threads;
    assert.equal(entered[0]?.status, "offered", flow.id);
  }
});

test("an evaluation thread follows the person's meaning, their correction, and another example", async () => {
  const lines = [
    { text: "На платном курсе я спокойно отношусь к правкам, а знакомым показать работу страшно. Мы пытались найти ту самую мысль. Может, поможешь?",
      reply: "Если преподаватель и знакомая сказали бы одно и то же про набросок, как бы эта фраза прозвучала для тебя в каждом случае?", step: "contrast" },
    { text: "На курсе я имею право прийти с кривой работой. У знакомой такого права как будто нет.",
      reply: "Что для тебя будет означать её замечание про эту работу?", step: "meaning" },
    { text: "Я только что сказала, что она готова помочь. Мне всё равно кажется, что я зря её отвлекла.",
      reply: "Она готова помочь, а ты всё равно боишься, что отняла её время. Как бы ты поняла по её словам, что это действительно так?", step: "meaning" },
    { text: "У меня уже был случай, когда над моим наброском смеялись.",
      reply: "Тогда над тобой действительно посмеялись. На что ты можешь опираться в нынешнем разговоре с этой знакомой?", step: "past" },
    { text: "Я теперь сама выбираю, у кого спрашивать, и могу сказать, что мне нужна помощь с одной частью.",
      reply: "Это меняет саму просьбу. Ты можешь выбрать человека и заранее сказать, с чем тебе помочь. Даже если найдётся правка, сама просьба остаётся уместной.", step: "reframe" },
    { text: "Да, но как?",
      reply: "Можно пока на словах: «Я могу попросить об одном замечании и переживать, как оно прозвучит». Что из этой мысли тебе подходит?", step: "reframe" },
    { text: "Ещё пример. Когда сообщают, что в моём макете ссылка сломалась, я сразу думаю, что всех подвела.",
      reply: "Сломанная ссылка говорит о конкретной неполадке. А «всех подвела» звучит как гораздо больший вывод. Что ты считаешь своей ответственностью в таком случае?", step: "meaning" },
  ];
  assert.ok(evaluationReflectionRequest(lines[0].text));
  assert.ok(evaluationReflectionRequest("С коллегой я спокойно обсуждаю правки, а с подругой сразу чувствую вину. Почему так?"));
  assert.equal(evaluationReflectionRequest("Я плачу по счёту за интернет. Поможешь?", "Сегодня увидела квитанцию."), false);
  assert.equal(evaluationReflectionRequest("Давай без разбора.", lines[0].text), false);
  let threads: ReflectionThread[] = [];
  let previousUser = "";
  let previousReply = "";
  for (const [i, line] of lines.entries()) {
    const messageId = 20 + i;
    const link = i ? threads[0].lastMessageId : undefined;
    const reflection = reflectionContext(threads, line.text, link);
    const context = companionContext(emptyStore(), line.text);
    const parsed = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", message: line.text,
      previousMessage: previousUser, previousReply, context: { reflection },
      read: raw => readCompanionReply(raw, line.text, context),
      request: async (url, init) => {
        assert.ok(String(url).endsWith("/chat/completions"));
        const request = JSON.parse(String(init?.body));
        assert.equal(request.tools, undefined);
        assert.match(request.messages[0].content, /Сохраняй вопрос/);
        if (i === 2) assert.match(request.messages[0].content, /поправил твоё понимание/);
        const update = i !== 0 && i !== 5 ? { action: "step", id: "20", step: line.step, quote: line.text } : null;
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          reply: line.reply, usedCards: [evaluationFlowId], reflectionUpdate: update,
        }) } }] });
      },
    });
    const result = applyReflectionTurn(threads, parsed.reflectionUpdate, {
      text: line.text, reply: parsed.reply, messageId, linkedMessageId: link, at: firstDay, previousUser,
    });
    threads = result.threads;
    assert.equal(threads.length, 1);
    assert.equal(threads[0].step, line.step);
    assert.equal(threads[0].lastMessageId, messageId);
    assert.equal(threads[0].plan, undefined);
    previousUser = line.text;
    previousReply = parsed.reply;
  }
  assert.ok(!threads[0].evidence.some(item => item.quote === "Да, но как?"));
  const recent = [{ messageId: threads[0].lastMessageId, user: lines.at(-1)!.text, reply: lines.at(-1)!.reply },
    { messageId: 29, user: "Твои ответы стали хуже.", reply: "Я упустила, о чём ты спрашивала." }];
  assert.equal(evaluationResumeAnchor(threads, recent, "Да, но как?"), threads[0].lastMessageId);
  assert.equal(evaluationResumeAnchor(threads, recent, "Кстати, собралась в Минск."), undefined);
  assert.equal(evaluationResumeAnchor(threads, recent, "Да."), undefined);
  const unrelated = applyReflectionTurn(threads, undefined, { text: "Кстати, собралась в Минск.", reply: "Когда едешь?",
    messageId: 29, at: later, linkedMessageId: threads[0].lastMessageId }).threads;
  assert.equal(unrelated, threads);
  for (const [i, text] of [
    "У меня уже был случай, когда над моим наброском смеялись.",
    "Имею право прийти с кривой работой. У знакомой такого права как будто нет.",
    "Я теперь сама выбираю, у кого спрашивать, и могу сказать, что мне нужна помощь с одной частью.",
  ].entries()) {
    const updated = applyReflectionTurn(threads, i ? { action: "step", id: "20", step: "result", quote: "чужие слова" } : null,
      { text, reply: "Понимаю. Какой вывод о себе приходит в этот момент?", messageId: 31 + i, at: later,
        linkedMessageId: threads[0].lastMessageId });
    assert.equal(updated.threads[0].lastMessageId, 31 + i);
    assert.equal(updated.threads[0].step, threads[0].step);
    assert.equal(reflectionContext(updated.threads, "Да, но как?", 31 + i)?.linkedId, "20");
  }
  const oldExample = "У меня уже был случай, когда над моим наброском смеялись.";
  const mistakenTrial = applyReflectionTurn(threads,
    { action: "step", id: "20", step: "result", quote: oldExample, resultKind: "outcome" },
    { text: oldExample, reply: "Понимаю.", messageId: 35, at: later, linkedMessageId: threads[0].lastMessageId });
  assert.equal(mistakenTrial.threads[0].step, threads[0].step);
  assert.equal(mistakenTrial.threads[0].plan, undefined);
  const paused = applyReflectionTurn(threads, undefined, { text: "Давай без разбора.", reply: "Хорошо.",
    messageId: 30, at: later, linkedMessageId: threads[0].lastMessageId }).threads;
  assert.equal(paused[0].status, "paused");
});

test("a reply to the invitation can start the flow; an unrelated yes and a decline cannot", () => {
  const offered = offer();
  assert.equal(offered[0].status, "offered");
  assert.equal(reflectionContext(offered, "Да, давай подумаем.", 7)?.acceptedId, "7");
  for (const text of ["Да, давай разберём это.", "Давай начнём.", "Да, мне хотелось бы.",
    "Да, давай разберёмся, мне это давно мешает.", "Да, хочу разобраться с этим сравнением.", "Да, давай разберём эту тему."]) {
    assert.equal(reflectionContext(offered, text, 7)?.acceptedId, "7");
    const entered = applyReflectionTurn(offered, { action: "step", id: "7", step: "prediction", quote: text },
      { text, reply: "Какого ответа ты ждёшь?", messageId: 8, linkedMessageId: 7, at: firstDay }).threads;
    assert.equal(entered[0].status, "active");
  }
  assert.equal(reflectionContext(offered, "да", 9)?.threads.length, 0);
  assert.equal(reflectionReplyAnchor(offered, 7, "Тебе трудно попросить."), undefined);
  assert.equal(reflectionReplyAnchor(offered, 7, invitation), 7);
  assert.equal(applyReflectionTurn(offered, { action: "step", id: "7", step: "prediction", quote: "да" },
    { text: "да", reply: "Что предстоит?", messageId: 10, linkedMessageId: 9, at: firstDay }).threads, offered);
  for (const text of ["не сейчас", "Нет, спасибо, я пока не готова.", "Нет, я пока не готова.", "Да, но потом.", "Да, давай попробуем потом", "Да, давай попробуем, но не сегодня",
    "Не хочу сейчас, давай о другом.", "Нет, давай про отпуск.", "Да, давай обсудим, только сначала про мой отпуск.",
    "Да, давай разберём это. Но сначала про отпуск.", "Да, давай разберём это. Нет, я пока не готова.",
    "Да, давай попробуем в другой раз", "Да, давай попробуем, но сейчас мне нужно выговориться",
    "Да, давай попробуем с другой ситуацией"]) {
    assert.equal(reflectionContext(offered, text, 7)?.acceptedId, undefined);
    const declined = applyReflectionTurn(offered, null,
      { text, reply: "Хорошо.", messageId: 8, linkedMessageId: 7, at: firstDay }).threads;
    assert.equal(declined[0].status, "declined");
    for (const nextText of [concern, "Боюсь снова спрашивать коллегу об этой работе."]) {
      const repeated = applyReflectionTurn(declined, { action: "offer", flowId: "flow-prediction", quote: nextText },
        { text: nextText, reply: invitation, messageId: 9, linkedMessageId: 8, at: firstDay }).threads;
      assert.equal(repeated, declined);
    }
  }
  const enteredWithoutUpdate = applyReflectionTurn(offered, undefined,
    { text: "Да", reply: "Чего ты ждёшь от её ответа?", messageId: 8, linkedMessageId: 7, at: firstDay }).threads;
  assert.equal(enteredWithoutUpdate[0].status, "active");
  assert.equal(enteredWithoutUpdate[0].step, "prediction");
  for (const text of ["Давай обсудим мой отпуск.", "Да, давай обсудим мой отпуск.", "Да, скажи, что делать с отпуском."]) {
    assert.equal(reflectionContext(offered, text, 7)?.acceptedId, undefined);
    assert.equal(applyReflectionTurn(offered, undefined,
      { text, reply: "Куда хочется поехать?", messageId: 8, linkedMessageId: 7, at: firstDay }).threads, offered);
  }
  assert.equal(applyReflectionTurn(offered, { action: "step", id: "7", step: "prediction" },
    { text: "Да", reply: "Хочешь, обсудим твой отпуск?", messageId: 8, linkedMessageId: 7, at: firstDay }).threads, offered);
  const harm = "Да, давай попробуем, но я только что нанесла себе порезы.";
  assert.equal(reflectionContext(offered, harm, 7), undefined);
  assert.equal(applyReflectionTurn(offered, { action: "step", id: "7", step: "prediction" },
    { text: harm, reply: "Вопрос о безопасности.", messageId: 8, linkedMessageId: 7, at: firstDay }).threads, offered);
  assert.equal(applyReflectionTurn(undefined, { action: "offer", flowId: "flow-prediction", quote: concern },
    { text: concern, reply: "Завтра будете на работе?", messageId: 7, at: firstDay }).threads.length, 0);
});

test("the model continues a saved forecast after an unrelated turn, a restart and several days", async () => {
  let threads: ReflectionThread[] = offer();
  function apply(update: unknown, text: string, reply: string, messageId: number, linkedMessageId?: number) {
    threads = applyReflectionTurn(threads, update, { text, reply, messageId, linkedMessageId, at: firstDay }).threads;
  }
  apply({ action: "step", id: "7", step: "prediction" }, "да", "Чего ты ждёшь от её ответа?", 8, 7);
  apply({ action: "step", id: "7", step: "evidence", quote: forecast }, forecast, "Она раньше так говорила?", 9, 8);
  apply({ action: "step", id: "7", step: "trial", quote: "Раньше такого не было." },
    "Раньше такого не было.", plan, 10, 9);
  apply({ action: "step", id: "7", step: "result", quote: "да", resultKind: "plan" },
    "да", "Хорошо. Если захочешь, потом расскажешь, как прошло.", 11, 10);
  apply(undefined, "Сменила фон в приложении.", "Какой выбрала?", 12, 11);

  const restarted: ReflectionThread[] = JSON.parse(JSON.stringify(threads));
  const text = "Коллега согласилась посмотреть абзац и сказала, что я не отвлекаю.";
  const context = companionContext(emptyStore(), text);
  const reflection = reflectionContext(restarted, text, 12);
  assert.equal(reflection?.linkedId, undefined);
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: text, context: { reflection },
    read: raw => readCompanionReply(raw, text, context),
    request: async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const stored = JSON.parse(messages[1].content).reflection.threads[0];
      assert.match(messages[0].content, /сопоставь с тем, чего он ждал/);
      assert.equal(stored.step, "result");
      assert.deepEqual(stored.plan, { proposal: plan, confirmed: "да" });
      assert.ok(stored.evidence.some((item: { step: string; text: string }) =>
        item.step === "prediction" && item.text === forecast));
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        reply: "Ты ждала, что ей будет некогда, а она взялась посмотреть и сказала, что ты её не отвлекаешь.",
        reflectionUpdate: { action: "finish", id: "7", quote: text },
      }) } }] });
    },
  });
  const finished = applyReflectionTurn(restarted, result.reflectionUpdate, {
    text, reply: result.reply, messageId: 13, linkedMessageId: 12, at: later,
  }).threads;
  assert.equal(finished[0].status, "done");
  assert.equal(finished[0].evidence.at(-1)?.quote, text);
  assert.equal(finished[0].updatedAt, later);
  const forgotten = forgetExchange(emptyStore(), { recent: [], reflections: finished }, 9, null, later);
  assert.equal(forgotten.found, true);
  assert.deepEqual(forgotten.state.reflections, []);
});

test("a real concern branches to preparation; invalid jumps, fabricated quotes and urgent context cannot change the path", async () => {
  const active = applyReflectionTurn(offer(), { action: "step", id: "7", step: "evidence" },
    { text: "да", reply: "Она раньше так отвечала?", linkedMessageId: 7, messageId: 8, at: firstDay }).threads;
  const args = { text: "Да, вчера она так и сказала.", reply: "Можно заранее выбрать время для просьбы.", linkedMessageId: 8, messageId: 9, at: firstDay };
  for (const [step, quote] of [["result", args.text], ["prepare", "Она уже уволилась."]]) {
    assert.equal(applyReflectionTurn(active, { action: "step", id: "7", step, quote }, args).threads, active);
  }
  const branch = applyReflectionTurn(active, { action: "step", id: "7", step: "prepare", quote: args.text }, args).threads;
  assert.equal(branch[0].step, "prepare");
  assert.equal(reflectionContext(branch, "Не записывай это.", 9), undefined);
  assert.equal(applyReflectionTurn(branch, { action: "finish", id: "7", quote: "Не записывай это." },
    { ...args, text: "Не записывай это." }).threads, branch);
  await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Мне сейчас небезопасно.", urgent: true,
    context: { reflection: reflectionContext(branch, args.text, 9) }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      assert.equal(JSON.parse(messages[1].content).reflection, undefined);
      assert.doesNotMatch(messages[0].content, /ЦЕПОЧКИ В ЧАТЕ/);
      return Response.json({ choices: [{ message: { content: "{}" } }] });
    },
  });
});

test("resuming a merged topic preserves the stage without interpreting outcomes or unrelated yeses as plans", () => {
  const thread: ReflectionThread = { ...offer()[0], status: "active", step: "trial", topicId: "old-topic" };
  const [theme] = addManualTheme([], "Просьбы о помощи", "2026-12-03", later);
  const store = { themes: [{ ...theme, mergedIds: [thread.topicId!] }], forgottenTopicItems: [] };
  const reconciled = reconcileReflectionTopics([thread], store)!;
  assert.equal(reconciled[0].topicId, theme.id);
  for (const text of ["Нет", "Да, конечно", "Можно", "Да, давай", "Давай подумаем"]) {
    const next = applyReflectionTurn(reconciled, { action: "step", id: thread.id, step: "result", quote: text, resultKind: "plan" },
      { text, reply: "Поняла.", messageId: 20, linkedMessageId: text === "Нет" ? 7 : 19, topicId: theme.id, at: later });
    assert.equal(next.threads, reconciled, text);
  }
  const text = "Я уже попросила, она согласилась.";
  const next = applyReflectionTurn(reconciled, { action: "step", id: thread.id, step: "result", quote: text, resultKind: "outcome" },
    { text, reply: "В этот раз она согласилась.", messageId: 21, topicId: theme.id, at: later }).threads;
  assert.equal(next[0].step, "result");
  assert.equal(next[0].plan, undefined);
  const deferredByColleague = "Она сказала, что сможет посмотреть в другой раз.";
  const reported = applyReflectionTurn(reconciled, { action: "step", id: thread.id, step: "result", quote: deferredByColleague, resultKind: "outcome" },
    { text: deferredByColleague, reply: "Она предложила вернуться позже.", messageId: 21, linkedMessageId: 7, topicId: theme.id, at: later }).threads;
  assert.equal(reported[0].step, "result");
  for (const text of ["Попробую завтра", "Я пока не попробовала", "Планирую попросить её завтра.",
    "Нет, я лишь собираюсь её попросить.", "Я ещё ничего не делала."]) {
    const outcome = applyReflectionTurn(reconciled, { action: "step", id: thread.id, step: "result", quote: text, resultKind: "outcome" },
      { text, reply: "Как всё прошло?", messageId: 21, topicId: theme.id, at: later }).threads;
    assert.equal(outcome, reconciled, text);
  }
  const statementOnly = [{ ...reconciled[0], lastReply: "У нас есть один вариант." }];
  const assent = applyReflectionTurn(statementOnly, { action: "step", id: thread.id, step: "result", resultKind: "plan", quote: "Да" },
    { text: "Да", reply: "Как всё прошло?", messageId: 21, linkedMessageId: 7, topicId: theme.id, at: later }).threads;
  assert.equal(assent, statementOnly);
  const paused = applyReflectionTurn(next, { action: "pause", id: thread.id, quote: "Без разбора" },
    { text: "Без разбора", reply: "Хорошо.", messageId: 22, topicId: theme.id, at: later }).threads;
  assert.equal(paused[0].status, "paused");
});
