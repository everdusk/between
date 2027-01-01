import assert from "node:assert/strict";
import test from "node:test";
import { advanceCompanionIntake, type Intake } from "./companion-intake";
import { emptyCompanion } from "./companion-memory";
import { duePing, intervalMs as day, pingMessage, returnStage, type PreviousPing } from "./evening-checkin";

const start = Date.parse("2026-12-24T21:51:34Z");
const first: PreviousPing = { at: start + day + 1000, stage: "chat", count: 1, chat: 12, channel: "telegram", mid: 34 };

test("24h from activity, then 24h from confirmed send, then silence", () => {
  assert.equal(duePing(start + day, 0, "paid", null), null);
  assert.equal(duePing(start + day - 1, start, "chat", null), null);
  assert.equal(duePing(start + day, start, "chat", null), 1);
  assert.equal(duePing(first.at + day - 1, start, "chat", first), null);
  assert.equal(duePing(first.at + day, start, "chat", first), 2);
  assert.equal(duePing(first.at + 3*day, start, "chat", { ...first, count: 2 }), null);
  assert.equal(duePing(first.at + 3*day, first.at + 1, "chat", first), 1);
  assert.equal(duePing(first.at + day, start, "paid", first), null);
  assert.equal(duePing(first.at + day, start, "paywall", { ...first, stage: "paywall" }), null);
});

test("exhausted balance alone does not mean the user received a paywall", () => {
  const state = emptyCompanion();
  assert.equal(returnStage(state, false, 10, false), null);
  state.intake = { version: 2, step: "done" };
  assert.equal(returnStage(state, false, 10, false), "chat");
  assert.equal(returnStage(state, false, 1, true), "chat");
  assert.equal(returnStage(state, false, 0, false), null);
  assert.equal(returnStage(state, false, 0, true), "paywall");
  assert.equal(returnStage(state, true, 0, true), "paid");
  state.intake.paused = true;
  assert.equal(returnStage(state, true, 0, true), null);
  assert.equal(returnStage(state, false, 0, true), null);
});

test("resume exactly the outstanding question without changing the state", () => {
  const actions: [Intake["step"], Intake["step"]][] = [
    ["welcome","gender"], ["methods","gender"], ["privacy","gender"], ["gender","name"], ["therapy","reason"], ["age","gender"], ["name","gender"],
  ];
  for (const [step,next] of actions) for (const max of [true,false]) for (const repeat of [true,false]) {
    const state = emptyCompanion();
    state.intake = { step, version: 2, ...(step==="gender" && {adultConfirmed:true}), ...(step==="therapy" && {age:25}) };
    assert.equal(returnStage(state, false, 10, false), "questions");
    const prompt = pingMessage("questions",repeat,state,max,"ru");
    assert.equal(state.intake.step,step);
    const action = prompt.rows?.[0][0].data;
    assert.ok(action);
    advanceCompanionIntake(state,{ action, max, text: "" });
    assert.equal(state.intake.step,next);
  }
  for (const step of ["name","reason"] as const) {
    const state = emptyCompanion();
    state.intake = { step, version: 2, adultConfirmed:true, ...(step==="reason" && {goal:"stress" as const}) };
    const prompt = pingMessage("questions",false,state,true,"ru");
    assert.ok(prompt.text.length > 10);
    assert.equal(prompt.rows,undefined);
  }
});
