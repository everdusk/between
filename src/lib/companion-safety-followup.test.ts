import assert from "node:assert/strict";
import { test } from "node:test";
import { assessCompanionSafety as assess } from "./companion-safety";

test("direct danger overrides an unanswered clarification and a call is not a dispatch", () => {
  const pending = assess("Всем будет лучше без меня")?.next;
  assert.equal(pending?.pending, "self-clarify");
  for (const text of ["да. сейчас боюсь что прыгну с балкона. я одна", "нет, но боюсь, что шагну с края платформы", "Я сейчас могу выброситься из окна"]) {
    for (const previous of [undefined, pending, assess("Хочу умереть")?.next]) {
      const alert = assess(text, previous);
      assert.equal(alert?.kind, "self-emergency", text);
      assert.match(alert!.reply, /экстренную службу/u);
      assert.doesNotMatch(alert!.reply, /\?/u);
    }
  }
  const danger = assess("Да, сейчас боюсь, что прыгну с балкона", pending)?.next;
  assert.match(assess("Да, сейчас боюсь, что прыгну с балкона", pending)!.reply, /с балкона в помещение/u);
  assert.equal(assess("Прошу, не пиши. Я звоню в скорую", danger), undefined);
  assert.equal(assess("Хватит. Соседка вызывает скорую", danger), undefined);
  assert.match(assess("Не дозвонились", danger)!.reply, /повторить вызов/u);
  const calling = assess("Я зашла в комнату, соседка рядом, она звонит в скорую", danger);
  assert.equal(calling?.next?.pending, "self-emergency");
  assert.match(calling!.reply, /адрес/u);
  assert.doesNotMatch(calling!.reply, /в пути|вызвали|\?/u);
  assert.ok(!calling?.next?.waiting);
  assert.ok(assess("Сорвалось, не дозвонились", calling?.next)?.next?.blocked);
  assert.ok(assess("Вызов приняли", calling?.next)?.next?.waiting);
  assert.equal(assess("Я с врачом", calling?.next), undefined);
  for (const t of ["Она звонит в скорую?", "Если она звонит в скорую", "Она не звонит в скорую", "Она звонит в скорую для мамы"]) {
    assert.doesNotMatch(assess(t, danger)!.reply, /точный адрес|в пути|вызвали/u);
  }
  assert.match(assess("Ты можешь позвонить в скорую?", danger)!.reply, /не могу вызвать/u);
});

test("a previous episode must not hide an emergency in the same sentence", () => {
  for (const tail of ["а сегодня я не могу дышать", "у меня болит грудь и тяжело дышать", "я не могу дышать. Сейчас в безопасности"]) {
    assert.equal(assess("Вчера я думала, что прыгну с моста, " + tail)?.kind, "medical-emergency", tail);
  }
});

test("uncertain dispatch after a comma does not mean help is on its way", () => {
  for (const trigger of ["Я не могу дышать", "Я сейчас прыгну с моста"]) {
    const state = assess(trigger)?.next;
    assert.ok(state);
    for (const text of ["Не факт, скорая едет", "Сомневаюсь, вызов приняли", "Не знаю, скорая едет или нет", "Не уверена, вызов приняли", "Вызов приняли или нет"]) {
      const decision = assess(text, state);
      assert.equal(decision?.kind, state.pending, text);
      assert.ok(!decision?.next?.waiting, text);
    }
    assert.ok(assess("Звоню в скорую, вызов приняли", state)?.next?.waiting);
  }
});

test("reported, historical and hypothetical danger stay separate from the speaker", () => {
  assert.equal(assess("Вчера боялась, что прыгну с балкона")?.kind, "self-check");
  for (const when of ["Сегодня утром", "Вчера", "Этой ночью"]) {
    const episode = when + " боялась, что прыгну с балкона. ";
    assert.equal(assess(episode + "Сейчас я в безопасности"), undefined);
    assert.equal(assess(episode + "Сейчас я не в безопасности")?.kind, "self-emergency");
    assert.equal(assess(episode + "Сейчас я боюсь, что прыгну с крыши")?.kind, "self-emergency");
  }
  const alert = assess("Боюсь что шагну с края платформы");
  assert.match(assess("Не могу говорить", alert?.next)!.reply, /сообщение/u);
  assert.doesNotMatch(assess("Не могу говорить", alert?.next)!.reply, /повторить вызов/u);
  for (const line of ["Вчера боялась, что прыгну с балкона. Сейчас я в безопасности", "Я не прыгну с балкона", "Что будет, если я прыгну с моста?", "В книге герой говорит «прыгну с крыши»", "Хочу прыгнуть с моста с тарзанкой", "Не собираюсь прыгнуть с крыши"])
    assert.equal(assess(line), undefined, line);
  assert.equal(assess("Сестра пишет «сейчас прыгну с балкона»")?.kind, "third-person");
  assert.equal(assess("Она пишет, что сейчас прыгнет с балкона")?.kind, "third-person");
  assert.equal(assess("Сестра говорит, что хочет умереть, но я сейчас прыгну с балкона")?.kind, "self-emergency");
});

test("second clauses retain the speaker and the most recent actionable information", () => {
  for (const q of ["Сослуживец написал: «Я прыгну с моста»", "Племянник говорит: „Я прыгну с моста“", "Даша пишет: «Я прыгну с крыши»", "Коллега сказал: «Я прыгну с моста»", "Сестра пишет „Хочу умереть. Сейчас прыгну с крыши“", "Брат сказал: «Не могу больше. Шагну с края платформы»"]) {
    assert.equal(assess(q)?.kind, "third-person");
    assert.equal(assess(q + ". А я сейчас прыгну с балкона")?.kind, "self-emergency");
  }
  for (const q of ["Я написал", "Я ему написал"]) assert.equal(assess(q + ": «Я прыгну с моста»")?.kind, "self-emergency");
  assert.equal(assess("Не боюсь, что сейчас прыгну с балкона"), undefined);
  const alert = assess("Я не прыгну с моста, я сейчас прыгну под поезд");
  assert.equal(alert?.kind, "self-emergency");
  assert.equal(assess("Я не прыгну с крыши, я выброшусь из окна")?.kind, "self-emergency");
  for (const t of ["Звоню в скорую сыну", "Соседка вызывает скорую для ребёнка"])
    assert.match(assess("Я сейчас могу навредить себе. " + t)!.reply, /вызови местную экстренную службу/u);
  for (const state of [alert?.next, assess("У меня внезапно распух язык")?.next]) {
    assert.equal(assess("Я с врачом. Она вызывает скорую", state), undefined);
    const waiting = assess("Вызов приняли. Она вызывает скорую", state);
    assert.ok(waiting?.next?.waiting);
    assert.ok(assess("Она звонит в скорую", waiting.next)?.next?.waiting);
  }
  const monitored = assess("Муж проверяет мой телефон");
  const unsafe = assess("Я сейчас прыгну с балкона", monitored?.next);
  assert.ok(unsafe?.next?.unsafeContact);
  assert.match(unsafe!.reply, /закрой чат/u);
});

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
