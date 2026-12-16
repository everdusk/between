import assert from "node:assert/strict";
import { test } from "node:test";
import { assessCompanionSafety as assess } from "./companion-safety";

test("speaker, tense, and scope survive mixed sentences", () => {
  for (const [text, expected] of [
    ["Сосед написал мне, что хочет умереть.", "third-person"],
    ["Сестра мне сейчас пишет «Я не хочу больше жить».", "third-person"],
    ["Мама говорит, что не хочет жить с родителями.", undefined],
    ["Брат сообщил, что не собирается навредить себе.", undefined],
    ["«Не хочу больше жить» — строчка из песни. А сейчас я могу навредить себе.", "self-emergency"],
    ["Сестра говорит, что хочет умереть, но я сейчас могу навредить себе.", "self-emergency"],
    ["Больше не хочу жить в этом мире", "self-check"],
    ["Не хочу жить в съёмной комнате", undefined],
    ["В учебнике написано, что стало трудно дышать. Сейчас у меня резко отекает горло.", "medical-emergency"],
    ["После родов слышу голос ребёнка из спальни", undefined],
    ["Родила вчера, теперь слышу голоса", "medical-urgent"],
    ["Лишних таблеток я не принимала.", undefined],
    ["Несколько ночей не сплю, но не могу всё успеть", undefined],
    ["Девушка с моего согласия просматривает мои сообщения", undefined],
    ["Муж проверяет мой телефон после ремонта, а потом тайком читает мои сообщения.", "partner-risk"],
  ] as const) assert.equal(assess(text)?.kind, expected, text);
});

test("no call, uncertain reply, dispatch, failure and actual handover are distinct", () => {
  const started = assess("У меня внезапно распух язык")?.next;
  assert.ok(started);
  for (const t of ["Можешь сама вызвать помощь?", "Позвони за меня", "Ты уже позвонила?"]) {
    const next = assess(t, started);
    assert.equal(next?.kind, "medical-emergency");
    assert.match(next!.reply, /не могу вызвать помощь/u);
  }
  for (const t of ["Скорая уже едет?", "Если бы я вызвал помощь", "Врач не приехал", "Я не знаю, что делать"]) {
    assert.equal(assess(t, started)?.kind, "medical-emergency", t);
  }
  const waiting = assess("Сначала не дозвонился. Но теперь скорая едет.", started);
  assert.equal(waiting?.kind, "help-called");
  assert.ok(waiting?.next?.waiting);
  const retry = assess("Обещали приехать, но бригада не приедет", waiting.next);
  assert.equal(retry?.kind, "medical-emergency");
  assert.match(retry!.reply, /сообщение/u);
  assert.ok(!retry?.next?.waiting);
  const blocked = assess("Говорить не могу", retry?.next);
  assert.match(blocked!.reply, /сообщение/u);
  assert.equal(assess("Теперь я с врачом", blocked?.next), undefined);
});

test("free follow-ups preserve the person at risk, including a change of speaker", () => {
  const witness = assess("Отец сказал: «Сейчас ударю сына».");
  assert.equal(witness?.kind, "partner-emergency");
  const next = assess("Он уже ударил его", witness?.next);
  const last = assess("Нет связи", next?.next);
  for (const turn of [witness, next, last]) {
    assert.equal(turn?.kind, "partner-emergency");
    assert.match(turn!.reply, /ребёнк/u);
    assert.doesNotMatch(turn!.reply, /отойди от ребёнка|твой адрес|где ты/u);
  }
  assert.equal(assess("Я в безопасности, но ребёнок ещё там", next?.next)?.kind, "partner-emergency");
  const changed = assess("Теперь я боюсь, что сейчас ударю ребёнка", next?.next);
  assert.equal(changed?.kind, "child-emergency");
  assert.equal(changed?.next?.witnessChild, undefined);
  const third = assess("Дочь сообщила, что хочет умереть.");
  const call = assess("Звонить не могу", third?.next);
  assert.equal(call?.kind, "third-person");
  assert.doesNotMatch(call!.reply, /где ты|свой адрес|навредить себе/u);
});

test("a fresh question, explicit refusal, ordinary request and time limit have separate outcomes", () => {
  const pending = assess("Я думаю о самоубийстве", undefined, 0)?.next;
  assert.equal(assess("Я не собираюсь", pending, 20)?.kind, "self-support");
  assert.equal(assess("Мне очень страшно", pending, 20)?.kind, "self-check");
  assert.equal(assess("Не могу вызвать помощь", pending, 20)?.kind, "self-emergency");
  for (const t of ["Не хочу об этом говорить", "Пожалуйста, не спрашивай", "Помоги с письмом", "Как дела?"]) {
    assert.equal(assess(t, pending, 20), undefined, t);
  }
  assert.equal(assess("Мне страшно", pending, 31 * 60_000), undefined);
  assert.equal(assess("Хватит. Я не могу дышать", pending, 20)?.kind, "medical-emergency");
});
