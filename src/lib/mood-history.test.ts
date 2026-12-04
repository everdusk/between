import assert from "node:assert/strict";
import { test } from "node:test";
import { askCompanion } from "./companion-model";
import { digestAction, duePoll, pollsOwed } from "./digest";
import { companionMoodHistory, moodCheckinHours, moodHistoryReply } from "./mood-history";
import { emptyStore, type Feeling, type JournalEntry } from "./types";

const today = "2026-12-04";
const zone = "Europe/Moscow";
const observedDays = ["2026-11-12", "2026-11-16", "2026-11-20", "2026-11-24", "2026-11-28"];

function mark(date: string, utcHour: string, feeling: Feeling, patch: Partial<JournalEntry> = {}): JournalEntry {
  const at = `${date}T${utcHour}:00:00Z`;
  return { id: `${date}-${utcHour}`, date, createdAt: at, updatedAt: at, source: "app",
    body: "", tags: [], feelings: [feeling], ...patch };
}
function recurringDay() {
  const store = emptyStore();
  store.entries = observedDays.flatMap(date => [
    mark(date, "13", "тревожно", { source: "checkin", slot: "day" }),
    mark(date, "07", "спокойно", { source: "checkin", slot: "morning" }),
  ]);
  return store;
}

test("repeated hard afternoons move the existing day poll to the local hour with corroborating marks", () => {
  const store = recurringDay();
  const history = companionMoodHistory(store, today, zone)!;
  assert.equal(history.pattern?.slot, "day");
  assert.equal(history.pattern?.observedDays, 5);
  assert.equal(history.pattern?.otherDifficultDays, 0);
  assert.equal(history.pattern?.hour, 16);
  const hours = moodCheckinHours(store, today, zone);
  assert.deepEqual(hours, { day: 16 });
  const common = { dateKey: today, store, alreadySent: false, hours };
  assert.equal(digestAction({ ...common, localHour: 14 }).type, "skip");
  assert.deepEqual(digestAction({ ...common, localHour: 16 }), { type: "poll", slot: "day" });
  assert.equal(duePoll({ ...common, hour: 15 }), "morning");
  assert.equal(duePoll({ ...common, hour: 16 }), "day");
  const pending = [{ slot: "day" as const, sent: false, answered: false }];
  const person = { slots: pending, moodPolls: true, blocked: false, pollsOpen: true, reduced: false, hours };
  assert.deepEqual(pollsOwed({ ...person, hour: 15 }), []);
  assert.deepEqual(pollsOwed({ ...person, hour: 16 }), pending);
  store.entries.push(mark(today, "13", "спокойно", { source: "checkin", slot: "day" }));
  assert.deepEqual(moodCheckinHours(store, today, zone), hours);
  assert.equal(digestAction({ ...common, localHour: 16 }).type, "skip");
  assert.equal(duePoll({ ...common, hour: 16 }), "morning");
});

test("insufficient data, repeated entries on one day, evening-only and disabled polls leave the schedule alone", () => {
  const store = recurringDay();
  assert.equal(moodCheckinHours({ ...store, entries: store.entries.slice(0, 4) }, today, zone), undefined);
  assert.equal(moodCheckinHours({ ...store, entries: store.entries.flatMap(entry =>
    [...Array(5)].map(() => ({ ...entry, date: observedDays[0] }))) }, today, zone), undefined);
  assert.equal(moodCheckinHours({ ...store, notify: { ...store.notify, moodFrequency: "evening" } }, today, zone), undefined);
  assert.equal(moodCheckinHours({ ...store, notify: { ...store.notify, moodPolls: false } }, today, zone), undefined);
  assert.equal(moodCheckinHours({ ...store, entries: store.entries.map(entry => ({ ...entry, feelings: ["грусть"] })) }, today, zone), undefined);
});

test("old check-in clicks and backdated entries cannot establish a precise difficult hour", () => {
  const store = recurringDay();
  store.entries = store.entries.map(entry => entry.feelings[0] === "тревожно"
    ? { ...entry, source: "checkin", slot: "day", createdAt: entry.date + "T18:00:00Z" } : entry);
  assert.equal(companionMoodHistory(store, today, zone)?.pattern?.hour, undefined);
  assert.equal(moodCheckinHours(store, today, zone), undefined);
  store.entries = store.entries.map(entry => entry.feelings[0] === "тревожно"
    ? { ...entry, source: "app", slot: undefined, createdAt: today + "T13:00:00Z" } : entry);
  assert.equal(moodCheckinHours(store, today, zone), undefined);
  store.entries = observedDays.flatMap(date => [mark(date, "13", "тревожно"),
    mark(date, "07", "спокойно", { source: "checkin", slot: "morning" })]);
  assert.equal(companionMoodHistory(store, today, zone)?.daysWithMarks, 5);
  assert.equal(moodCheckinHours(store, today, zone), undefined);
});

test("a dated question reads actual old marks and can say that the diary has no data", () => {
  const store = emptyStore();
  store.entries = [
    mark("2026-10-12", "07", "спокойно", { source: "checkin", slot: "morning" }),
    mark("2026-10-12", "13", "стыд", { source: "bot" }),
    mark("2026-10-12", "16", "злость"),
    mark("2026-12-03", "18", "усталость", { source: "checkin", slot: "day" }),
  ];
  store.droppedEntryIds = ["2026-10-12-16"];
  const response = moodHistoryReply(store, "Скажи, какое у меня было настроение 12 октября?", today, zone)!.text;
  assert.match(response, /12 октября 2026.*\nутро: спокойно/u);
  assert.doesNotMatch(response, /стыд|злость/u);
  assert.match(moodHistoryReply(store, "Как я себя чувствовала вчера?", today, zone)!.text, /день: усталость/u);
  assert.match(moodHistoryReply(store, "Каким было моё настроение 25.11?", today, zone)!.text, /отметок настроения нет/u);
  assert.match(moodHistoryReply(store, "Как я себя чувствовала 31 февраля?", today, zone)!.text, /не получилось разобрать дату/iu);
  assert.equal(moodHistoryReply(store, "Я не знаю, как я себя чувствовала вчера.", today, zone), undefined);
  assert.equal(moodHistoryReply(store, "Как я себя чувствовала?", today, zone)?.awaitingDate, true);
  assert.match(moodHistoryReply(store, "за 12 октября", today, zone, true)!.text, /утро: спокойно/u);
  assert.equal(moodHistoryReply(store, "12 октября", today, zone), undefined);
  assert.equal(moodHistoryReply(store, "Вчера опять не выспалась.", today, zone, true), undefined);
});

test("Luna gets the bounded mood history for a reply, with no history in the RAG preparation request", async () => {
  const history = companionMoodHistory(recurringDay(), today, zone)!;
  const calls: { messages: { content?: string }[]; tools?: unknown }[] = [];
  await askCompanion({
    apiKey: "test", base: "https://example.invalid", message: "Сегодня выдался сложный день",
    context: { moodHistory: history }, knowledgeBaseId: "test-kb",
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as typeof calls[number];
      calls.push(body);
      return Response.json({ choices: [{ message: body.tools
        ? { tool_calls: [{ function: { name: "search_practices", arguments: '{"dialogueCard":"plain","query":"поддержка"}' } }] }
        : { content: '{"reply":"Непростой выдался день."}' } }] });
    },
  });
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(calls[0].messages), /moodHistory|2026-11-12/u);
  assert.match(JSON.stringify(calls[1].messages), /moodHistory.*comparableDifficultDays/u);
});
