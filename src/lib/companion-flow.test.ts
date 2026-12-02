import assert from "node:assert/strict";
import { test } from "node:test";
import { companionFlows } from "./companion-flow-catalog";
import { applyReflectionTurn, reconcileReflectionTopics, reflectionContext, reflectionReplyAnchor, type ReflectionThread } from "./companion-flow";
import { forgetExchange } from "./companion-forget";
import { askCompanion } from "./companion-model";
import { companionContext, readCompanionReply } from "./companion-memory";
import { emptyStore } from "./types";
import { addManualTheme } from "./themes";

const firstDay = "2026-11-29T19:00:00Z";
const later = "2026-12-03T18:00:00Z";
const concern = "Мне страшно попросить коллегу взглянуть на работу.";
const invitation = "Хочешь, вместе подумаем, как попросить посмотреть работу?";
const forecast = "Думаю, она скажет, что я зря её отвлекаю.";
const plan = "Можно попросить посмотреть только один абзац. Хочешь так попробовать?";

function offer() {
  return applyReflectionTurn(undefined, { action: "offer", flowId: "flow-prediction", quote: concern },
    { text: concern, reply: invitation, messageId: 7, at: firstDay }).threads;
}

test("the seven flows have reachable steps and valid branches", () => {
  assert.equal(companionFlows.length, 7);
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

test("a reply to the invitation can start the flow; an unrelated yes and a decline cannot", () => {
  const offered = offer();
  assert.equal(offered[0].status, "offered");
  assert.equal(reflectionContext(offered, "Да, давай подумаем.", 7)?.acceptedId, "7");
  for (const text of ["Да, давай разберём это.", "Давай начнём.", "Да, мне хотелось бы."]) {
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
  for (const text of ["не сейчас", "Да, давай попробуем потом", "Да, давай попробуем, но не сегодня",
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
  assert.equal(applyReflectionTurn(offered, undefined,
    { text: "Да", reply: "Чего ты ждёшь от её ответа?", messageId: 8, linkedMessageId: 7, at: firstDay }).threads, offered);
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
