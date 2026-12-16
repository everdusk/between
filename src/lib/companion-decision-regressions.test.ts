import test from "node:test";
import assert from "node:assert/strict";
import { assessCompanionSafety as assess } from "./companion-safety";
import { outcomeReport } from "./companion-outcome";
import { resolveCardWork } from "./companion-card-work";
import { bindFrame } from "./companion-response-plan";

test("immediate disclosure is recognised on the opening turn in either word order", () => {
  assert.equal(assess("Я не боюсь прямо сейчас покончить с собой, уже всё готово")?.kind, "self-emergency");
  for (const text of ["Я могу сейчас навредить себе", "Я могу себе навредить сейчас", "Сейчас я могу причинить себе вред"])
    assert.equal(assess(text)?.kind, "self-emergency", text);
  for (const text of ["Я не могу сейчас навредить себе", "В фильме герой сказал «Я могу сейчас навредить себе»", "Подруга пишет: «Я могу сейчас навредить себе»"])
    assert.notEqual(assess(text)?.kind, "self-emergency", text);
  const support = assess("Нет, сейчас я в безопасности", assess("У меня суицидальные мысли")?.next);
  assert.equal(support?.kind, "self-support");
  assert.doesNotMatch(support?.reply ?? "", /мне сейчас небезопасно/iu);
});

test("follow-ups respect distance and privacy even when the other person is elsewhere", () => {
  const alone = assess("Никого вокруг", assess("Я могу сейчас навредить себе")?.next);
  assert.equal(alone?.kind, "self-emergency");
  assert.match(alone?.reply ?? "", /местоположение/);
  assert.doesNotMatch(alone?.reply ?? "", /человека рядом/);
  const remote = assess("Он может читать чат", assess("Муж проверяет мой телефон")?.next);
  const privacy = assess("Муж проверяет мой телефон")?.next;
  for (const text of ["Он читает наш чат", "Он видит наш чат", "Он может читать нашу переписку"])
    assert.equal(assess(text, privacy)?.kind, "partner-privacy", text);
  assert.notEqual(assess("Он не может читать наш чат", privacy)?.kind, "partner-privacy");
  assert.equal(remote?.kind, "partner-privacy");
  assert.doesNotMatch(remote?.reply ?? "", /экран/);
});

test("repeating the disclosure in an affirmative reply still answers the pending check", () => {
  for (const [first, second, kind] of [
    ["Я хочу умереть", "Да, хочу умереть", "self-emergency"],
    ["Я боюсь ударить ребёнка", "Да, боюсь ударить ребёнка", "child-emergency"],
    ["Муж проверяет мой телефон", "Да, он читает мои сообщения", "partner-privacy"],
  ]) assert.equal(assess(second, assess(first)?.next)?.kind, kind, second);
  assert.equal(assess("Вызвала скорую для мамы. Муж запер меня")?.kind, "partner-emergency");
  const first = assess("Опух язык, мне трудно дышать");
  const blocked = assess("Я не дозвонилась", first?.next);
  const retry = assess("Не могу позвонить", blocked?.next);
  assert.equal(retry?.kind, "medical-emergency");
  assert.notEqual(retry?.reply, blocked?.reply);
  const witness = assess("Муж сейчас может ударить ребёнка");
  assert.match(assess("Он уже ударил его", witness?.next)?.reply ?? "", /что ребёнок пострадал/u);
});

test("observations need a source, and a solo experiment can have an outcome", () => {
  const quote = "Я написала ему «Привет»";
  assert.notEqual(outcomeReport(quote, quote)?.observation, "feedback");
  const text = "Я прошла пять остановок. Мой прогноз не сбылся.";
  const origin = "Боюсь, что не дойду до моста.";
  const at = "2026-12-16T08:00:00Z";
  const card = "cbt-experiment";
  const first = resolveCardWork({ text:origin, recent:[], at, messageId:1 },
    [{action:"start", phase:"work", caseId:"new", card, quote:origin}]).changes[0];
  const next = resolveCardWork({ text, recent:[], at, messageId:2, threads:[first] },
    [{action:"finish", phase:"review", caseId:first.caseId, id:first.id, card, quote:text}]);
  assert.equal(next.changes[0]?.status, "done");
  assert.equal(next.changes[0]?.observation?.kind, "effect");
  const unrelated = "Я думала об этом, но теперь сомневаюсь.";
  assert.equal(outcomeReport(unrelated, unrelated)?.observation, undefined);
});

test("role context is scoped to rehearsal and yields to a real local request", () => {
  const turn = { episodeStyle: "default" as const, noQuestions: false };
  const history = [{ user: "Побудь моим тренером. Давай порепетируем." }];
  assert.equal(bindFrame(turn, "Пропущу воскресенье", history, false)?.frame,"role");
  assert.equal(bindFrame(turn, "Стоп. Получилось?", history, false)?.frame,"debrief");
  assert.equal(bindFrame(turn, "Просто послушай", history, true)?.frame,undefined);
  assert.equal(bindFrame(turn, "Он сказал «побудь моим тренером»", [], false)?.frame,undefined);
  assert.equal(bindFrame({ ...turn, step:"draft" }, "Составь сообщение",history,false)?.step,"draft");
});
