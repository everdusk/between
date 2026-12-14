import test from "node:test";
import assert from "node:assert/strict";
import { outcomeEvidence, outcomeStatement } from "./companion-outcome";
import { commitCardWork, resolveCardWork, planCardWork } from "./companion-card-work";
import { companionFlows } from "./companion-flow-catalog";
import { cardProtocols } from "./companion-card-work";
import { applyReflectionTurn, requestedExercise, type ReflectionThread } from "./companion-flow";
import { stageDelivery, confirmDelivery } from "./companion-delivery";
import { lostReplyContent } from "./companion-model";

const at = "2026-12-15T12:00:00Z";
const start = "Хочу разобраться, на какое занятие хватит сил.";
const move = { action: "start", card: "cbt-activity", id: "", phase: "work", caseId: "new", quote: start };
const input = { at, messageId: 1, text: start, recent: [] };
const [line] = resolveCardWork(input, [move]).changes;
const session = applyReflectionTurn([], { action: "begin", flowId: "flow-activation", step: "trial", quote: start },
  { ...input, reply: "Что тебе сейчас по силам?" }).threads;

test("untrusted finish is rejected on both exercise and card paths", () => {
  assert.equal(session[0]?.step, "trial");
  for (const [text, quote] of [
    ["Я только собираюсь выйти на улицу", "выйти на улицу"],
    ["Я выйду на улицу завтра", "выйду на улицу"], ["Да, хочу обсудить", "хочу обсудить"],
    ["Спасибо за совет!", "Спасибо за совет!"], ["Я не выходила на прогулку", "выходила на прогулку"],
    ["Я не отправила письмо", "отправила письмо"], ["А если мне станет легче?", "мне станет легче"],
    ["Я не говорила, что мне помогло", "мне помогло"], ["Я завтра выйду на прогулку", "выйду на прогулку"],
    ["Завтра выйду на прогулку", "Завтра выйду на прогулку"], ["Давай обсудим прогулку", "обсудим прогулку"],
    ["Она сказала «мне помогло»", "мне помогло"], ["Я попробую", "Я попробую"],
  ]) {
    assert.equal(outcomeEvidence(text, quote), false, text);
    const turn = { at, messageId: 2, text, recent: [], threads: [line] };
    const plan = resolveCardWork(turn, [{ ...move, action: "finish", id: line.id, quote }]);
    assert.equal(commitCardWork([line], plan, "Хорошо.", [])[0].status, "active", text);
    const result = applyReflectionTurn(session, { action: "finish", id: session[0].id, quote },
      { ...turn, linkedMessageId: 1, reply: "Хорошо." });
    assert.notEqual(result.threads[0].status, "done", text);
  }
});

test("qualified outcome survives and a replay does not advance it twice", () => {
  const text = "Я вышла на улицу, стало хуже, повторять не хочу.";
  const quote = "вышла на улицу";
  assert.equal(outcomeStatement(text, quote), text);
  const worsening = "Я вышла на улицу. Мне стало хуже.";
  assert.equal(outcomeStatement(worsening, quote), worsening);
  assert.equal(outcomeStatement("Я погуляла. Сил стало ещё меньше", "Я погуляла"), "Я погуляла. Сил стало ещё меньше");
  assert.equal(outcomeStatement("Я погуляла. Кстати, про работу", "Я погуляла"), "Я погуляла.");
  const plan = resolveCardWork({ ...input, messageId: 2, threads: [line], text },
    [{ ...move, action: "finish", id: line.id, quote }]);
  const saved = commitCardWork([line], plan, "Поняла.", []);
  assert.equal(saved[0].reportedOutcome, text);
  assert.deepEqual(commitCardWork(saved, plan, "Поняла.", []), saved);
  assert.ok(outcomeEvidence("Мне полегчало. А дальше?", "Мне полегчало"));
});

test("removing a question loses the step but not the person's report", () => {
  const delivered = "Тут правда трудно.";
  assert.ok(lostReplyContent(delivered + " Что ты уже пробовала?", delivered));
  assert.ok(!lostReplyContent(delivered, "Тут правда трудно!"));
  const text = "Пока нет времени и сил на поездку.";
  const plan = resolveCardWork({ ...input, messageId: 2, threads: [line], text },
    [{ ...move, action: "step", phase: "review", id: line.id, quote: text }]);
  const [next] = commitCardWork([line], plan, delivered, []);
  assert.equal(next.step, line.step);
  assert.equal(next.evidence.at(-1)?.quote, text);
  assert.equal(next.lastReply, line.lastReply);
});

test("a finish needs the criterion of this thread even if another thread passed", async () => {
  const text = "Сходила на занятие, стало легче. Хочу вернуться ещё раз.";
  for (const granted of [false, true]) {
    const plan = await planCardWork({ ...input, messageId: 2, threads: [line], text }, {
      base: "https://example.test", model: "test", apiKey: "test",
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const first = body.response_format.type === "json_schema";
        const key = "finish/" + line.id;
        const result = first ? { ending: "open", moves: [{ ...move, action: "finish", id: line.id, quote: text }] }
          : { approved: [granted ? key : "finish/some-other-line"] };
        if (!first) {
          const candidate = JSON.parse(body.messages.at(-1).content).candidates[0];
          assert.equal(candidate.key, key);
          assert.ok(candidate.criterion);
        }
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }] });
      },
    });
    assert.equal(plan.changes.some(t => t.status === "done"), granted);
  }
});

test("all exercise transitions respect the graph, requests to stop and time of the event", () => {
  for (const flow of companionFlows) for (const [step, spec] of Object.entries(flow.steps)) {
    const thread: ReflectionThread = { id: "1", status: "active", flowId: flow.id, step, lastMessageId: 1,
      sourceIds: [1], origin: { messageId: 1, step: "origin", quote: "Мне тяжело." }, updatedAt: at, evidence: [] };
    const run = (text: string, action: string, next: string, result = false) => applyReflectionTurn([thread],
      { action, step: next, id: "1", quote: text, ...(result && { resultKind: "outcome" }) },
      { at, messageId: 2, linkedMessageId: 1, text, reply: "Поняла." }).threads[0];
    const label = flow.id + "/" + step;
    for (const next of Object.keys(flow.steps)) {
      if (step === next && !spec.next.includes(next)) continue;
      const allowed = spec.next.includes(next);
      const result = allowed && next === "result";
      const r = run(result ? "Я попробовала, и в этот раз стало чуть легче" : "Я в тот момент думала про сестру",
        "step", next, result);
      assert.equal(r.step === next && r.lastMessageId === 2, allowed, label + " → " + next);
    }
    for (const [text, action, status] of [
      ["А если не получится?", "finish", "active"],
      ["Не хочу сейчас это обсуждать", "step", "paused"],
      ["Давай обсудим, как мне завтра подойти к начальнику", "step", "active"],
      ["Давай завтра обсудим начальника", "step", "paused"],
      ["Давай на этом закончим", "step", "paused"],
    ]) assert.equal(run(text, action, step).status, status, label + " " + text);
  }
});

test("no card closes on an untried suggestion, a refusal, a question or a correction", () => {
  for (const [card, rule] of Object.entries(cardProtocols)) {
    if (rule.mode !== "thread") continue;
    const [active] = resolveCardWork(input, [{ ...move, card }]).changes;
    assert.ok(active, card);
    for (const [text, status] of [
      ["Я попробую", "active"], ["Я не говорила, что мне помогло", "active"],
      ["А если не получится?", "active"], ["Я ещё ничего не пробовала", "active"],
      ["Не хочу сегодня это обсуждать", "paused"], ["Давай на этом закончим", "paused"],
      ["Не помогло, хочу попробовать иначе", "active"], ["да", "active"],
    ]) {
      const plan = resolveCardWork({ ...input, messageId: 2, text, threads: [active],
        recent: [{ user: start, reply: "Расскажешь?", messageId: 1 }] },
      [{ ...move, card, action: "finish", id: active.id, phase: "review", caseId: active.caseId, quote: text }]);
      assert.equal(commitCardWork([active], plan, "Поняла.", [])[0].status, status, card + " " + text);
    }
  }
});

test("failed delivery cannot invite a return or restore a cancelled reminder", () => {
  const prior: ReflectionThread = { ...line, status: "paused", lastMessageId: 1 };
  const invited = { ...prior, lastMessageId: 2, resumeOffer: true as const };
  const turn = { messageId: 2, user: "Вспомнила про прогулку", reply: "Хочешь вернуться к разбору?" };
  const staged = stageDelivery({ recent: [turn], reflections: [invited] },
    { reflections: [prior], followUp: { text: "Как всё прошло?", due: at, messageId: 1 } }, 2);
  assert.equal(staged.recent[0].reply, "");
  assert.equal(staged.followUp, undefined);
  assert.equal(staged.reflections?.[0].resumeOffer, undefined);
  assert.equal(staged.reflections?.[0].lastMessageId, 1);
  assert.equal(confirmDelivery(staged, 3), undefined);
  const confirmed = confirmDelivery(staged, 2)!;
  assert.equal(confirmed.reflections?.[0].resumeOffer, true);
  assert.equal(confirmDelivery(confirmed, 2), undefined);
});

test("named activation can start without a planner and never follows an information request", () => {
  const text = "Хочу попробовать поведенческую активацию.";
  const entry = applyReflectionTurn([], undefined, { ...input, text, reply: "Чего тебе самой не хватает?" });
  assert.equal(entry.threads[0]?.flowId, "flow-activation");
  assert.equal(entry.threads[0]?.step, "value");
  for (const q of ["Не хочу поведенческую активацию", "Хочу узнать про поведенческую активацию.",
    "Можно объяснить поведенческую активацию?", "Хочу просто рассказать про день."])
    assert.equal(requestedExercise(q), undefined, q);
});

test("replaced thought or event cannot reuse the old counterexample from the planner", async () => {
  const prior = { event: "Мне не ответили на письмо", thought: "Я всем надоела", counterexample: "Саша сам позвонил" };
  const thread: ReflectionThread = { ...session[0], flowId: "flow-thought-record", step: "alternative",
    thoughtFacts: prior, origin: { messageId: 1, step: "origin", quote: prior.thought } };
  const recent = [{ messageId: 1, user: Object.values(prior).join(". "), reply: "А теперь?" }];
  for (const [field, text, step] of [["thought", "Я лишняя", "evidence"], ["event", "Подруга не пришла", "thought"]]) {
    const plan = await planCardWork({ ...input, recent, messageId: 2, threads: [thread],
      linkedFlow: thread.id, guidedMethod: thread.flowId, text }, {
      base: "https://example.test", model: "test", apiKey: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        authorRequest: { intent: "continue_thought", quote: text }, moves: [], ending: "open",
        thoughtEvidence: { ...prior, [field]: text, reframe: null },
      }) } }] }),
    });
    assert.equal(plan.thoughtStep, step);
    assert.equal(plan.thoughtFacts?.counterexample, undefined);
    assert.equal(plan.thoughtFacts?.thought, field === "thought" ? text : undefined);
  }
});

test("entering review on a plan does not assert an outcome or erase later worsening", () => {
  const planned = "Я решила попробовать короткую прогулку";
  const waiting = applyReflectionTurn(session, { id: session[0].id, step: "result", action: "step", resultKind: "plan", quote: planned },
    { at, text: planned, messageId: 2, reply: "Договорились.", linkedMessageId: 1 }).threads;
  assert.equal(waiting[0].step, "result");
  assert.equal(waiting[0].reportedOutcome, undefined);
  const text = "Я погуляла. Сил стало ещё меньше.";
  const result = applyReflectionTurn(waiting, { id: session[0].id, step: "result", action: "step", resultKind: "outcome", quote: "Я погуляла" },
    { at, text, messageId: 3, reply: "Как ты сейчас?", linkedMessageId: 2 }).threads[0];
  assert.equal(result.reportedOutcome, text);
  assert.equal(result.status, "active");
});
