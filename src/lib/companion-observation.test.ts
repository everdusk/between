import test from "node:test";
import assert from "node:assert/strict";
import { commitCardWork, planCardWork, resolveCardWork, type CardWorkInput } from "./companion-card-work";
import { applyReflectionTurn, type ReflectionThread } from "./companion-flow";
import { outcomeEvidence, outcomeStatement } from "./companion-outcome";

const at = "2026-12-16T08:00:00Z";
function input(text: string, messageId: number, threads: ReflectionThread[] = []): CardWorkInput {
  return { text, messageId, at, threads, recent: [{ user: "", reply: "", messageId: messageId - 1 }] };
}
function start(card: string, quote: string) {
  return resolveCardWork(input(quote, 1), [{ action: "start", card, quote, phase: "work", caseId: "new" }]).changes[0];
}
const move = (t: ReflectionThread, quote: string, action = "finish") =>
  ({ action, card: t.flowId, quote, phase: "review", id: t.id, caseId: t.caseId });
function options(proposed: object, approved: string[]) {
  const request: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const value = body.response_format.type === "json_object" ? { approved } : proposed;
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
  };
  return { base: "https://example.invalid", model: "test", apiKey: "test", request };
}

test("an informal experiment needs a fresh forecast and a reviewed, delivered method before becoming a thread", async () => {
  const card = "cbt-experiment";
  const forecast = "Ожидаю, что все сразу заметят акцент.";
  for (const [quote, delivered, approved, expected] of [
    [forecast, true, true, 1], [forecast, false, true, 0], [forecast, true, false, 0],
    ["Могу отправить запись.", true, true, 0], ["Она сказала «ожидаю, что все заметят акцент».", true, true, 0],
  ] as const) {
    const current = input(quote, 2);
    current.recent[0] = { user: "Как проверить?", reply: "Чего ожидаешь?", deliveredMethods: delivered ? [card] : [], at };
    const plan = await planCardWork(current, options({ ending: "open", moves: [
      { action: "step", card, id: "", caseId: "new", continuation: true, quote, phase: "work" },
    ] }, approved ? [card] : []));
    assert.equal(plan.changes.length, expected, quote + "/" + delivered + "/" + approved);
    if (expected) {
      assert.equal(plan.changes[0].origin.quote, forecast);
      assert.equal(plan.changes[0].reportedOutcome, undefined);
      assert.equal(plan.changes[0].status, "active");
    }
  }
});

test("declining more suggestions pauses the current exercise even without a planner move", () => {
  const initial = start("cbt-experiment", "Мне страшно показывать запись.");
  for (const text of ["Выключила музыку. Другого занятия не предлагай.", "Больше ничего не советуй"]) {
    const plan = resolveCardWork(input(text, 2, [initial]), []);
    assert.equal(plan.changes[0]?.status, "paused");
  }
});

test("a quoted observation survives another turn and a restart until the participant compares it", async () => {
  const initial = start("cbt-experiment", "Боюсь, что редактор первым делом скажет про заголовок.");
  const sent = "Отправил ему первую страницу.";
  const tried = resolveCardWork(input(sent, 2, [initial]), [move(initial, sent, "step")]);
  const active = commitCardWork([initial], tried, "Что он ответил?", [initial.flowId]);
  const reported = "Есть ответ! «А продолжение уже написано?»";
  const key = "finish/" + initial.id;
  const plan = await planCardWork(input(reported, 3, active), options({
    ending: "settled", authorRequest: { intent: "resolved", quote: reported }, moves: [move(initial, reported)],
  }, [key]));
  assert.equal(plan.ending, "open");
  assert.notEqual(plan.authorIntent, "resolved");
  assert.equal(plan.cues[0]?.action, "step");
  const stored = commitCardWork(active, plan, "Ответ пришёл.", []);
  assert.deepEqual(stored[0].evidence.map(e => e.quote), [sent, reported]);
  assert.deepEqual(stored[0].observation, { messageId: 3, quote: reported, kind: "feedback" });
  assert.equal(stored[0].reportedOutcome, undefined);
  assert.equal(stored[0].status, "active");
  assert.deepEqual(commitCardWork(stored, plan, "Повтор", []), stored);
  const question = "А что отсюда следует?";
  const next = resolveCardWork(input(question, 4, stored), [move(initial, question, "step")]);
  assert.ok(next.cues[0].known.includes(reported));
  const reopened = JSON.parse(JSON.stringify(commitCardWork(stored, next, "А ты как думаешь?", [initial.flowId])));
  const conclusion = "Мой прогноз не сбылся.";
  const finish = await planCardWork(input(conclusion, 5, reopened),
    options({ moves: [move(initial, conclusion)], ending: "settled" }, [key]));
  const [done] = commitCardWork(reopened, finish, "Поняла.", []);
  assert.equal(done.status, "done");
  assert.equal(done.reportedOutcome, conclusion);
  assert.equal(done.observation?.quote, reported);
  assert.equal(resolveCardWork(input(conclusion, 5, [initial]), [move(initial, conclusion)]).changes.length, 0);
});

test("a suggestion, future intention, generic relief and reported speech do not prove a specific result", () => {
  const t = start("act-anchor", "Хочу попробовать.");
  for (const [text, quote] of [
    ["Я обдумаю это после работы.", "обдумаю это"], ["Такого вообще не было.", "было"],
    ["Это твоя идея.", "идея"], ["Он решил поехать.", "решил поехать"],
    ["Он написал «я уже сделал»", "я уже сделал"], ["Мне стало спокойнее.", "стало спокойнее"],
    ["Она сказала, что ей стало легче.", "стало легче"], ["Теперь проще.", "Теперь проще."],
  ]) {
    const plan = resolveCardWork(input(text, 2, [t]), [move(t, quote)]);
    assert.equal(commitCardWork([t], plan, "Я слушаю.", [])[0].status, "active", text);
  }
  const text = "Сестра ответила: «Я не пробовала. А ты?»";
  assert.equal(outcomeStatement(text, text), text);
  const nested = "«Я не пробовала. А ты?»";
  assert.equal(outcomeStatement(text, nested), text);
  assert(!outcomeEvidence(text, nested));
  assert.equal(outcomeStatement("Я ответила: " + nested, nested), undefined);
  assert.equal(outcomeStatement("Она не ответила: " + nested, nested), undefined);
  const attributed = "Есть ответ! " + nested;
  const check = start("cbt-experiment", "Боюсь, что получу отказ.");
  const report = resolveCardWork(input(attributed, 2, [check]), [move(check, nested, "step")]);
  assert.equal(report.changes[0]?.observation?.quote, attributed);
  assert.equal(report.changes[0]?.observation?.kind, "feedback");
  assert.equal(outcomeEvidence(text, text), false);
  assert.equal(outcomeStatement(text, "Я не пробовала"), undefined);
});

test("a clipped verb cannot certify a denied action or an undecided future step", () => {
  const thread = start("practical-step", "Хочу понять, что делать дальше.");
  for (const [text, quote] of [
    ["Нет, я не делала этого.", "делала этого"],
    ["В итоге я ничего не отправила.", "отправила"],
    ["Я отправлю.", "отправлю"],
    ["Я всё ещё об этом думаю.", "думаю"],
    ["Сейчас я позвоню коллеге.", "позвоню коллеге"],
    ["Над этим пока размышляю.", "размышляю"],
  ]) {
    for (const span of [text, quote]) {
      assert.equal(outcomeEvidence(text, span), false, text);
      assert.deepEqual(resolveCardWork(input(text, 2, [thread]), [move(thread, span)]).changes, []);
    }
  }
  const attempted = "Попробовала, но ничего не получилось.";
  assert.equal(outcomeStatement(attempted, attempted), attempted);
  assert.equal(outcomeEvidence("Я отправила письмо.", "отправила письмо"), true);
});

test("a negative experience can be heard without starting a new exercise or recording improvement", async () => {
  const t = start("cbt-activity", "Попробую вернуться к музыке.");
  const action = "Сыграла пару тактов.";
  const text = action + " Мне стало грустнее.";
  const plan = await planCardWork(input(text, 2, [t]), options({
    ending: "settled", moves: [move(t, action)],
  }, ["finish/" + t.id]));
  const [saved] = commitCardWork([t], plan, "Жаль, что так вышло.", []);
  assert.equal(plan.worsening, text);
  assert.equal(saved.step, t.step);
  assert.equal(saved.observation?.kind, "worse");
  assert.equal(saved.evidence.at(-1)?.quote, text);
  assert.equal(saved.status, "active");
  const noCard = await planCardWork(input(text, 2), options({ moves: [], ending: "open" }, []));
  assert.equal(noCard.worsening, text);
  assert.deepEqual(noCard.changes, []);
  const stable = await planCardWork(input(action + " Мне не стало хуже.", 2), options({ moves: [], ending: "open" }, []));
  assert.equal(stable.worsening, undefined);
  const native = { ...t, caseId: undefined, flowId: "flow-activation", step: "trial" };
  const event = { text, at, messageId: 2, linkedMessageId: 1, reply: "Поняла.", topicEnding: "settled" as const };
  const reported = applyReflectionTurn([native], move(native, action), event);
  assert.equal(reported.threads[0].reportedOutcome, text);
  assert.equal(reported.threads[0].status, "active");
  assert.equal(reported.conversationOffer, undefined);
  assert.deepEqual(applyReflectionTurn(reported.threads, move(native, action), event).threads, reported.threads);
});

test("direct and fallback suggestions share the same listening boundary and local exception", async () => {
  const card = "judgment";
  for (const [text, accepted] of [
    ["Просто послушай. Не знаю, что делать.", false],
    ["Без советов. Она спросила «можешь объяснить?»", false],
    ["Просто послушай. Объясни, откуда эта тревога.", true],
    ["Просто послушай. Объясни, откуда эта тревога. Хотя нет, не надо.", false],
    ["Он сказал «без советов». Боюсь, что меня осудят.", true],
  ] as const) {
    const proposed = { action: "use", card, phase: "work", quote: text };
    for (const moves of [[proposed], []]) {
      const plan = await planCardWork(input(text, 2), options({ ending: "open", moves, newCard: proposed }, [card]));
      assert.equal(plan.cues.length, Number(accepted), text);
      assert.deepEqual(plan.changes, []);
    }
  }
});

test("parallel reports stay on their respective lines and an older plan cannot undo a pause", () => {
  const first = start("cbt-activity", "Попробую выйти во двор.");
  const second = start("act-anchor", "Попробую опереться о стену.");
  const threads = [first, second];
  const a = "Погуляла, мне стало легче.";
  const b = "Прислонилась к стене, стало хуже.";
  const plan = resolveCardWork(input(a + " " + b, 2, threads), [move(first, a), move(second, b)]);
  const saved = commitCardWork(threads, plan, "Поняла.", []);
  assert.deepEqual(saved.map(t => [t.status, t.reportedOutcome]), [["done", a], ["active", b]]);
  const ambiguous = resolveCardWork(input(a, 2, threads), [move(first, a), move(second, a)]);
  assert.deepEqual(ambiguous.changes, []);
  const late = resolveCardWork(input(a, 3, threads), [move(first, a)]);
  const pause = resolveCardWork(input("На этом закончим", 2, threads), []);
  const stopped = commitCardWork(threads, pause);
  assert.equal(stopped[0].status, "paused");
  assert.deepEqual(commitCardWork(stopped, late), stopped);
});
