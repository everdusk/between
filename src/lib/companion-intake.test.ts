import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceCompanionIntake, greetAfterIntake } from "./companion-intake";
import { emptyCompanion } from "./companion-memory";

function journey() {
  const state = emptyCompanion();
  const send = (text: string, messageId?: number) => advanceCompanionIntake(state, { text, messageId });
  const tap = (action: string) => advanceCompanionIntake(state, { text:"", action });
  const start = () => advanceCompanionIntake(state, { text:"", start:true })!;
  return { state, send, tap, start };
}

test("all steps require an answer and the first request becomes a normal conversational turn", () => {
  for (const withPsychologist of [true, false]) {
    const { state, send, tap, start } = journey();
    const hello = start();
    assert.equal(hello.welcomeSticker, true);
    assert.equal(start().welcomeSticker, undefined);
    assert.match(hello.text, /слева от поля ввода/);
    assert.match(hello.text, /сама отмечаю настроение.*вручную/);
    assert.doesNotMatch(hello.text, /journal|сеанс|модел|сразу/iu);
    assert.deepEqual(hello.rows, [[{ text:"Давай познакомимся", data:"ci:welcome:tour" }]]);
    assert.ok(send("Мне грустно")?.rows);
    assert.match(tap("ci:welcome:tour")!.text, /КПТ/);
    assert.match(send("Можно показать записи психологу?")!.text, /со своего телефона/);
    const privacy = tap("ci:methods:next")!;
    assert.match(privacy.text, /GPT/);
    assert.doesNotMatch(privacy.text, /Luna|Tunnel|сервис передаёт|покороче/);
    const address = tap("ci:privacy:next")!;
    assert.equal(address.text, "В каком роде к тебе обращаться?");
    assert.deepEqual(address.rows, [[{ text: "В женском", data: "ci:gender:f" }, { text: "В мужском", data: "ci:gender:m" }]]);
    tap("ci:gender:f");
    assert.equal(state.gender, "feminine");
    assert.equal(state.genderSource, "request");
    assert.ok(send("Мне грустно"));
    assert.equal(state.name, undefined);
    assert.match(send("Ира", 6)!.text, /Ира!.*\n\nПодскажи/);
    assert.equal(state.nameMessageId, 6);
    assert.match(send("140")!.text, /цифрами/);
    assert.equal(send("Мне 29 лет", 7)?.mark, "age25");
    assert.equal(state.intake?.age, 29);
    assert.match(start().text, /психологом/);
    const result = withPsychologist ? tap("ci:therapy:yes")! : send("Нет")!;
    assert.equal(result.mark, withPsychologist ? "withPsychologist" : "withoutPsychologist");
    if (withPsychologist) {
      assert.match(result.sessionTip!, /«Сеансы» в «Аккаунте».*«Обзоре».*между встречами/);
      assert.doesNotMatch(result.sessionTip!, /включи|что привело/);
    } else assert.equal(result.sessionTip, undefined);
    assert.doesNotMatch(result.text, /Аккаунте|Сеансы|расписание/);
    assert.match(result.text, /что привело.*тревожно.*грустно.*нервничаешь/);
    assert.equal(tap("ci:therapy:no")?.text, "");
    assert.equal(send("Мне тревожно из-за работы", 9), null);
    assert.equal(state.intake?.step, "done");
    assert.equal(state.intake?.about, undefined);
    assert.equal(tap("ci:done:tour")?.rows, undefined);
    assert.equal(send("Я здесь"), null);
  }
});

test("the first chat greeting respects preferences and works for a nameless legacy profile", () => {
  const state = { ...emptyCompanion(), name: "Ли" };
  assert.equal(greetAfterIntake("Ли, как же тяжело. Что случилось?", state, "Мне грустно"), "Привет, Ли!\n\nКак же тяжело. Что случилось?");
  assert.equal(greetAfterIntake("Ли. Что случилось?", state, "Мне грустно"), "Привет, Ли!\n\nЧто случилось?");
  assert.equal(greetAfterIntake("Ли… Что случилось?", state, "Мне грустно"), "Привет, Ли!\n\nЧто случилось?");
  const about = "Аня, по словам директора, сама просила перевод.";
  assert.equal(greetAfterIntake(about, { ...state, name: "Аня" }, "Моя коллега Аня уходит"), "Привет, Аня!\n\n" + about);
  assert.equal(greetAfterIntake("Лиза, спасибо!", state, "Поговорим?"), "Привет, Ли!\n\nЛиза, спасибо!");
  assert.equal(greetAfterIntake("Ли, давай.", state, "Без обращения по имени"), "Привет!\n\nДавай.");
  assert.equal(greetAfterIntake("Привет! Как здорово!", state, "Я победила"), "Привет, Ли!\n\nКак здорово!");
  assert.equal(greetAfterIntake("Привет, Ли 🤍 Расскажешь?", state, "Мне грустно"), "Привет, Ли!\n\n🤍 Расскажешь?");
  assert.equal(greetAfterIntake("Это обидно.", emptyCompanion(), "Обидно"), "Привет!\n\nЭто обидно.");
  assert.equal(greetAfterIntake("Давай.", state, "Не называй меня по имени. Поговорим?"), "Привет!\n\nДавай.");
  assert.equal(greetAfterIntake("Давай.", state, "Давай без приветствий"), "Давай.");
  state.personalMemory = [{ kind: "rule", key: "лексический запрет ли", text: "Не используй «Ли».", messageId: 1 }];
  assert.equal(greetAfterIntake("Давай.", state, "Поговорим?"), "Привет!\n\nДавай.");
});

test("a boundary about the profile can coexist with a first request", () => {
  const { state, send } = journey();
  state.intake = { version: 2, step: "reason" };
  assert.match(send("Не хочу говорить об этом, спасибо.")!.text, /остановимся/);
  assert.equal(state.intake.paused, true);
  for (const text of ["Не хочу продолжать знакомство, я передумала.", "Не хочу продолжать разговор. Мне пора.", "Не хочу говорить о себе. Стоп."]) {
    state.intake = { version: 2, step: "reason" };
    assert.match(send(text)!.text, /остановимся/);
  }
  state.intake = { version: 2, step: "reason" };
  assert.equal(send("Не хочу рассказывать о себе, но мне страшно идти на работу"), null);
  assert.equal(state.intake.step, "done");
});

test("old skip/chat buttons cannot open chat, refusals pause until /start", () => {
  for (const step of ["welcome", "methods", "privacy", "gender", "name", "age", "therapy", "reason"] as const) {
    const { state, send, tap, start } = journey();
    state.intake = { version: 2, step };
    assert.doesNotMatch(JSON.stringify(start()), /Сразу к разговору|Пропустить/);
    for (const value of ["chat", "skip"]) assert.ok(tap("ci:" + step + ":" + value));
    assert.equal(state.intake.step, step);
    assert.match(send("Не хочу указывать пол")!.text, /остановимся/);
    assert.match(send("Нет")!.text, /паузе/);
    tap("ci:therapy:no");
    assert.equal(state.intake.step, step);
    assert.equal(state.name, undefined);
    start();
    assert.equal(state.intake.paused, undefined);
  }
});

test("do not use a previous profile answer as a new qualification", () => {
  const { state, send, tap } = journey();
  state.intake = { version: 2, step: "about" };
  assert.match(send("Нет")!.text, /психологом/);
  assert.equal(state.intake.step, "therapy");
  state.intake = { version: 2, step: "profile" };
  assert.match(tap("ci:profile:fill")!.text, /В каком роде/);
});

test("old pilot data and finished conversations survive migration", () => {
  const state = { ...emptyCompanion(), name: "Лена", intake: { step: "done" as const, topic: "Сон" } };
  assert.equal(advanceCompanionIntake(state, { text: "Привет" }), null);
  assert.equal(state.name, "Лена");
  assert.equal(state.intake.topic, "Сон");
});

test("an explicit restart replays the welcome and sticker while keeping the profile and conversation", () => {
  const state = emptyCompanion();
  state.intake = { version: 2, step: "done", age: 31, about: "Учусь музыке" };
  state.intake.paused = true;
  state.name = "Лена";
  state.recent.push({ user: "Привет", reply: "Привет!" });
  const hello = advanceCompanionIntake(state, { text: "", start: true, restartIntake: true });
  assert.match(hello!.text, /слева/);
  assert.equal(hello!.welcomeSticker, true);
  assert.deepEqual(state.intake, { version: 2, step: "welcome", age: 31, about: "Учусь музыке" });
  assert.equal(state.name, "Лена");
  assert.equal(state.recent.length, 1);
  assert.equal(advanceCompanionIntake(state, { text: "", start: true })?.welcomeSticker, undefined);
  assert.match(advanceCompanionIntake(state, { text: "", action: "ci:welcome:tour" })!.text, /КПТ/);
});
