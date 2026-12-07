import assert from "node:assert/strict";
import { test } from "node:test";
import { nextCompanionReminder, parseCompanionReminder } from "./companion-reminder";
import { dispatchCompanionReminders, runCompanionReminderSchedule, saveCompanionReminder } from "./companion-reminder-server";
import type { Redis } from "@upstash/redis";

const now = Date.parse("2026-12-04T08:30:00Z");
const iso = (value: number | undefined) => value === undefined ? undefined : new Date(value).toISOString();

test("the notification pause skips queued deliveries and new timers without accessing the reminder store", async () => {
  const unusedStore = new Proxy({} as Redis, { get() { throw new Error("unexpected queue access"); } });
  const input = { owner: "test", chat: 1, id: 2, epoch: "test", now };
  assert.equal((await dispatchCompanionReminders(unusedStore)).sent, 0);
  assert.deepEqual(await runCompanionReminderSchedule(), { paused: true, sent: 0, skipped: 0, retry: 0, uncertain: 0, errors: 0 });
  assert.equal(await saveCompanionReminder(unusedStore, { ...input, text: "Напомни завтра в 12:00 позвонить." }), "Напоминания сейчас отключены.");
  assert.equal(await saveCompanionReminder(unusedStore, { ...input, text: "Давай поговорим." }), undefined);
});

test("the spoken daily example keeps the quantity in the task and uses local noon", () => {
  const command = parseCompanionReminder("Напоминай мне каждый день приседать по 20 раз часов в 12 дня", now);
  assert.equal(command?.kind, "create");
  if (command?.kind !== "create") throw new Error("expected a reminder");
  assert.equal(command.text, "приседать по 20 раз");
  assert.equal(command.schedule.cadence, "daily");
  assert.equal(command.schedule.timeZone, "Europe/Moscow");
  assert.equal(iso(command.due), "2026-12-04T09:00:00.000Z");
  assert.equal(iso(nextCompanionReminder(command.schedule, command.due)), "2026-12-05T09:00:00.000Z");
});

test("supports a timed one-off or repeating weekday and asks about incomplete requests", () => {
  const once = parseCompanionReminder("Напомни завтра в 12:30 позвонить маме.", now, "Asia/Yekaterinburg");
  assert.equal(once?.kind, "create");
  if (once?.kind !== "create") throw new Error("expected a reminder");
  assert.equal(once.text, "позвонить маме");
  assert.equal(iso(once.due), "2026-12-05T07:30:00.000Z");
  const weekdays = parseCompanionReminder("напоминай по будням в 9 утра делать перерыв", now);
  assert.equal(weekdays?.kind === "create" && iso(weekdays.due), "2026-12-07T06:00:00.000Z");
  const weekly = parseCompanionReminder("напоминай каждую пятницу в 7 вечера гулять", now);
  assert.equal(weekly?.kind === "create" && iso(weekly.due), "2026-12-04T16:00:00.000Z");
  assert.deepEqual(parseCompanionReminder("Напомни сегодня в 9 позвонить маме", now), { kind: "help", reason: "past" });
  assert.deepEqual(parseCompanionReminder("Напомни позвонить маме", now), { kind: "help", reason: "time" });
  assert.deepEqual(parseCompanionReminder("Напоминай каждые два часа в 12 ходить", now), { kind: "help", reason: "schedule" });
  assert.deepEqual(parseCompanionReminder("Напомни в 12:90 позвонить маме", now), { kind: "help", reason: "time" });
  assert.deepEqual(parseCompanionReminder("Отмени напоминание №42", now), { kind: "cancel", id: 42 });
  assert.deepEqual(parseCompanionReminder("Мои напоминания", now), { kind: "list" });
  assert.equal(parseCompanionReminder("Сегодня решила приседать 20 раз в 12 дня", now), undefined);
});

test("a recurring reminder fires once during a repeated hour and resumes after a missing hour", () => {
  const schedule = { hour: 2, minute: 30, cadence: "daily" as const, timeZone: "Europe/Berlin" };
  const autumn = nextCompanionReminder(schedule, Date.parse("2026-10-24T23:00:00Z"));
  assert.equal(iso(autumn), "2026-10-25T00:30:00.000Z");
  assert.equal(iso(nextCompanionReminder(schedule, autumn!)), "2026-10-26T01:30:00.000Z");
  const spring = nextCompanionReminder(schedule, Date.parse("2026-03-28T02:00:00Z"));
  assert.equal(iso(spring), "2026-03-30T00:30:00.000Z");
});

test("honors the requested calendar date and rejects ambiguous schedules", () => {
  for (const date of ["в понедельник", "на понедельник", "7 декабря", "07.12", "в 07.12.2026"]) {
    const command = parseCompanionReminder("Напомни " + date + " в 12 позвонить маме", now, "Asia/Yekaterinburg");
    assert.equal(command?.kind === "create" && iso(command.due), "2026-12-07T07:00:00.000Z", date);
    assert.equal(command?.kind === "create" && command.text, "позвонить маме", date);
  }
  for (const date of ["31 февраля", "через неделю", "через 2 часа", "завтра 7 декабря", "по понедельникам и пятницам"]) {
    assert.deepEqual(parseCompanionReminder("Напомни " + date + " в 12 позвонить маме", now),
      { kind: "help", reason: "schedule" }, date);
  }
});
