import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceCompanionIntake } from "./companion-intake";
import { emptyCompanion } from "./companion-memory";

test("the first real message passes straight through, including during the tour", () => {
  for (const actions of [[], ["ci:welcome:tour"], ["ci:welcome:tour", "ci:methods:next"]]) {
    const state = emptyCompanion();
    const hello = advanceCompanionIntake(state, { text: "", start: true })!;
    assert.match(hello.text, /Сеансы/);
    assert.equal(hello.welcomeSticker, true);
    assert.equal(advanceCompanionIntake(state, { text: "", start: true })?.welcomeSticker, undefined);
    assert.deepEqual(hello.rows, [[{ text: "Давай познакомимся", data: "ci:welcome:tour" }]]);
    for (const action of actions) advanceCompanionIntake(state, { text: "", action });
    assert.equal(advanceCompanionIntake(state, { text: "Мне грустно" }), null);
    assert.equal(state.name, undefined);
    assert.equal(state.intake?.step, "done");
    assert.equal(advanceCompanionIntake(state, { text: "", action: "ci:welcome:tour" })?.text, "");
  }
});

test("optional tour and profile can be resumed or skipped question by question", () => {
  const state = emptyCompanion();
  const tap = (action: string) => advanceCompanionIntake(state, { text: "", action });
  advanceCompanionIntake(state, { text: "", start: true });
  assert.match(tap("ci:welcome:tour")!.text, /КПТ/);
  assert.match(tap("ci:methods:next")!.text, /Luna/);
  assert.match(tap("ci:privacy:next")!.text, /Какой пол/);
  tap("ci:gender:skip");
  assert.match(advanceCompanionIntake(state, { start: true, text: "" })!.text, /называть/);
  assert.equal(tap("ci:name:skip")!.text, "Подскажи, пожалуйста, сколько тебе лет?");
  tap("ci:age:skip");
  tap("ci:about:skip");
  assert.equal(state.intake?.step, "done");
  assert.equal(state.name, undefined);
  assert.equal(state.intake?.age, undefined);
  assert.equal(state.intake?.about, undefined);
});

test("profile is usable in the conversation and can be abandoned immediately", () => {
  const state = emptyCompanion();
  advanceCompanionIntake(state, { text: "", start: true });
  advanceCompanionIntake(state, { text: "", action: "ci:welcome:tour" });
  advanceCompanionIntake(state, { text: "", action: "ci:methods:next" });
  advanceCompanionIntake(state, { text: "", action: "ci:privacy:next" });
  advanceCompanionIntake(state, { text: "", action: "ci:gender:f" });
  const interrupted = structuredClone(state);
  assert.equal(advanceCompanionIntake(interrupted, { text: "Мне грустно" }), null);
  assert.equal(interrupted.name, undefined);
  const greeting = advanceCompanionIntake(state, { text: "Лена" });
  assert.equal(greeting?.text, "Приятно познакомиться, Лена! 🥰\n\nПодскажи, пожалуйста, сколько тебе лет?");
  assert.equal(advanceCompanionIntake(state, { start: true, text: "" })?.text, "Подскажи, пожалуйста, сколько тебе лет?");
  advanceCompanionIntake(state, { text: "27", messageId: 7 });
  advanceCompanionIntake(state, { text: "Учусь музыке", messageId: 8 });
  assert.equal(state.name, "Лена");
  assert.equal(state.gender, "feminine");
  assert.deepEqual([state.intake?.age, state.intake?.about, state.intake?.aboutMessageId], [27, "Учусь музыке", 8]);
  assert.equal(advanceCompanionIntake(state, { text: "Хочу поделиться" }), null);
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
  state.name = "Лена";
  state.recent.push({ user: "Привет", reply: "Привет!" });
  const hello = advanceCompanionIntake(state, { text: "", start: true, restartIntake: true });
  assert.match(hello!.text, /Сеансы/);
  assert.equal(hello!.welcomeSticker, true);
  assert.deepEqual(state.intake, { version: 2, step: "welcome", age: 31, about: "Учусь музыке" });
  assert.equal(state.name, "Лена");
  assert.equal(state.recent.length, 1);
  assert.equal(advanceCompanionIntake(state, { text: "", start: true })?.welcomeSticker, undefined);
  assert.match(advanceCompanionIntake(state, { text: "", action: "ci:welcome:tour" })!.text, /КПТ/);
});
