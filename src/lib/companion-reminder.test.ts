import assert from "node:assert/strict";
import { test } from "node:test";
import { nextCompanionReminder, parseCompanionReminder } from "./companion-reminder";
import { dispatchCompanionReminders, saveCompanionReminder } from "./companion-reminder-server";
import { sendMaxReminder } from "./max-bot";
import undici from "undici";
import type { Redis } from "@upstash/redis";

const now = Date.parse("2026-12-04T08:30:00Z");
const iso = (value: number | undefined) => value === undefined ? undefined : new Date(value).toISOString();

test("personal timer requests reach the queue and a runner checks for due items", async () => {
  let scanned = false;
  const redis = { eval: async () => 1, zrange: async () => { scanned = true; return []; } } as unknown as Redis;
  const input = { owner: "test", chat: 1, id: 2, epoch: "test", now };
  assert.equal((await dispatchCompanionReminders(redis)).sent, 0);
  assert.equal(scanned, true);
  assert.match(await saveCompanionReminder(redis, { ...input, text: "Напомни завтра в 12:00 позвонить." }) ?? "", /Напоминание №2/);
  assert.equal(await saveCompanionReminder(redis, { ...input, text: "Давай поговорим." }), undefined);
});

test("MAX and Telegram never share deliveries, even with one journal and identical numeric IDs", async () => {
  const hashes = new Map<string, string>();
  const queues = new Map<string, Map<string, number>>();
  function queue(key: string) {
    if (!queues.has(key)) queues.set(key, new Map());
    return queues.get(key)!;
  }
  const epoch = "current";
  const redis = {
    set: async () => "OK", get: async () => epoch,
    hget: async (key: string, field: string) => hashes.get(key + "/" + field),
    zrange: async (key: string, _: number, end: number) => [...queue(key)].filter(([, due]) => due <= end).map(([m]) => m),
    zscore: async (key: string, member: string) => queue(key).get(member),
    zrem: async (key: string, member: string) => queue(key).delete(member),
    eval(script: string, keys: string[], args: string[]) {
      if (script.includes("'HEXISTS'")) {
        hashes.set(keys[0] + "/" + args[0], args[1]);
        queue(keys[1]).set(args[3], Number(args[2]));
      } else if (script.includes("local current=")) {
        const key = keys[1] + "/" + args[1];
        if (args[3]) {
          hashes.set(key, args[3]);
          queue(keys[2]).set(args[4], Number(args[5]));
        } else {
          hashes.delete(key);
          queue(keys[2]).delete(args[4]);
        }
      } else if (![6, 2].includes(keys.length)) throw Error("Unexpected operation");
      return 1;
    },
  } as unknown as Redis;
  const input = { owner: "web:w123", chat: 123, id: 45, epoch, now };
  await saveCompanionReminder(redis, { ...input, text: "Напомни завтра в 12:00 про поездку" });
  await saveCompanionReminder(redis, { ...input, channel: "max", text: "Напоминай каждый день в 12:00 про зарядку" });
  const sent: string[] = [];
  function tick(channel: "max" | "telegram", time: number, status: "sent" | "unknown" | "retry" = "sent") {
    return dispatchCompanionReminders(redis, {
      channel, now: time,
      resolveOwner: async () => { assert.equal(channel, "telegram"); return input.owner; },
      deliver: async (chat, text) => { sent.push([channel, chat, text].join("/")); return status; },
    });
  }
  const noon = Date.parse("2026-12-05T09:00:00Z");
  queue("between:max-reminders:due").set("web:w123|123|45", noon);
  queue("between:telegram-reminders:due").set("max:123|123|45", noon);
  assert.equal((await tick("max", noon)).skipped, 1);
  assert.equal((await tick("telegram", noon)).skipped, 1);
  assert.deepEqual(sent, ["max/123/про зарядку", "telegram/123/про поездку"]);
  assert.equal((await tick("max", noon)).sent, 0);
  assert.equal((await tick("max", noon + 86_400_000)).sent, 1);
  assert.equal((await tick("telegram", noon + 86_400_000)).sent, 0);
  const later = noon + 2 * 86_400_000;
  await saveCompanionReminder(redis, { ...input, now: later - 60_000, channel: "max", id: 46, text: "Напомни сегодня в 12:00 про встречу" });
  assert.equal((await tick("max", later, "unknown")).uncertain, 2);
  assert.equal((await tick("max", later + 120_000)).sent, 0);
  assert.equal((await tick("max", later + 86_400_000, "retry")).retry, 1);
  assert.equal((await tick("max", later + 86_400_000 + 120_000)).sent, 1);
  assert.equal(sent.at(-1), "max/123/про зарядку");
});

test("MAX sends once to the private user and distinguishes blocking, rejection and a lost response", async t => {
  const previous = process.env.MAX_BOT_TOKEN;
  process.env.MAX_BOT_TOKEN = "test";
  t.after(() => {
    if (previous === undefined) delete process.env.MAX_BOT_TOKEN;
    else process.env.MAX_BOT_TOKEN = previous;
  });
  const replies = [Response.json({ message: { body: { mid: "mid.test" } } }),
    Response.json({ code: "chat.denied" }, { status: 403 }), Response.json({ success: false }, { status: 429 }),
    new Response(null, { status: 504 }), new Response(null, { status: 200 })];
  const requests: unknown[] = [];
  t.mock.method(undici, "fetch", async (url: string, init: RequestInit) => {
    requests.push([new URL(url).search, JSON.parse(String(init.body)), !!init.signal]);
    const response = replies.shift();
    if (!response) throw Error("network");
    return response;
  });
  const statuses = ["sent", "blocked", "retry", "unknown", "unknown", "unknown"];
  for (const status of statuses) {
    assert.equal(await sendMaxReminder(123, "встреча"), status);
  }
  assert.deepEqual(requests, Array(statuses.length).fill(["?user_id=123", { text: "🔔 встреча" }, true]));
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
