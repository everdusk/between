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

test("short onboarding accepts six goals and free text with an optional tour", () => {
  for (const goal of ["situation","self","stress","listen","diary","look",undefined]) {
    const { state,send,tap,start }=journey();
    const hello=start();
    assert.equal(hello.welcomeSticker,true);
    assert.match(hello.text,/10 ответов бесплатно/);
    assert.equal(start().welcomeSticker,undefined);
    assert.ok(send("Мне 17")?.rows);
    assert.match(tap("ci:welcome:info")!.text,/КПТ.*|GPT/);
    assert.equal(state.intake?.adultConfirmed,undefined);
    assert.match(tap("ci:welcome:adult")!.text,/В каком роде/);
    assert.match(tap("ci:gender:f")!.text,/ник/);
    assert.equal(state.gender,"feminine");
    assert.equal(state.genderSource,"request");
    assert.ok(send("Мне грустно"));
    assert.equal(state.name,undefined);
    const choice=send("Ира",6)!;
    assert.equal(state.nameMessageId,6);
    assert.equal(state.intake?.age,undefined);
    assert.match(choice.text,/Ира, а что/);
    assert.equal(choice.rows?.length,6);
    assert.equal(tap("ci:reason:toString")?.text, "");
    if (goal) {
      const next=tap("ci:reason:"+goal)!;
      assert.equal(next.mark,"goal");
      assert.ok(next.text);
      assert.equal(start().text,next.text);
      assert.equal(tap("ci:reason:look")?.text,"");
    }
    assert.equal(state.intake?.goal,goal);
    assert.equal(send("Мне тревожно из-за работы",9),null);
    assert.equal(state.intake?.step,"done");
    assert.equal(state.intake?.about,undefined);
    assert.equal(tap("ci:done:tour")?.rows,undefined);
    assert.equal(send("Я здесь"),null);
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
  state.intake = { version: 2, adultConfirmed:true, step: "reason" };
  assert.match(send("Не хочу говорить об этом, спасибо.")!.text, /остановимся/);
  assert.equal(state.intake.paused, true);
  for (const text of ["Не хочу продолжать знакомство, я передумала.", "Не хочу продолжать разговор. Мне пора.", "Не хочу говорить о себе. Стоп."]) {
    state.intake = { version: 2, adultConfirmed:true, step: "reason" };
    assert.match(send(text)!.text, /остановимся/);
  }
  state.intake = { version: 2, adultConfirmed:true, step: "reason" };
  assert.equal(send("Не хочу рассказывать о себе, но мне страшно идти на работу"), null);
  assert.equal(state.intake.step, "done");
});

test("old skip/chat buttons cannot open chat, refusals pause until /start", () => {
  for (const step of ["welcome", "gender", "name", "therapy", "reason"] as const) {
    const { state, send, tap, start } = journey();
    state.intake = { version: 2, step, adultConfirmed:true };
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

test("old unfinished forms need an adult confirmation and /start clears pause",()=>{
  for (const step of ["gender","name","age","profile","about","therapy","reason","methods","privacy"] as const) {
    const {state,start,tap}=journey();
    state.intake={version:2,step,paused:true,age:17};
    assert.match(start().text,/для взрослых/);
    assert.equal(state.intake.step,"welcome");
    assert.match(tap("ci:welcome:adult")!.text,/В каком роде/);
  }
});

test("inferred address does not skip the explicit choice. An existing profile can resume",()=>{
  const {state,start, tap}=journey();
  start();
  state.gender="feminine";
  state.genderSource="self";
  assert.match(tap("ci:welcome:adult")!.text,/В каком роде/);
  state.genderSource="request";
  state.name="Лена";
  state.intake={version:2,step:"age",age:17};
  start();
  assert.match(tap("ci:welcome:adult")!.text,/Лена, а что/);
  assert.equal(state.intake.age,undefined);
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
  assert.match(hello!.text, /ИИ-психолог/);
  assert.equal(hello!.welcomeSticker, true);
  assert.deepEqual(state.intake, { version: 2, step: "welcome", age: 31, about: "Учусь музыке" });
  assert.equal(state.name, "Лена");
  assert.equal(state.recent.length, 1);
  assert.equal(advanceCompanionIntake(state, { text: "", start: true })?.welcomeSticker, undefined);
  assert.match(advanceCompanionIntake(state, { text: "", action: "ci:welcome:tour" })!.text, /КПТ/);
});
