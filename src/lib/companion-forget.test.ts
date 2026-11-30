import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCompanionNotes, companionEntryPatch, emptyCompanion, type CompanionNote } from "./companion-memory";
import { exchangeEffects, forgetCommand, forgetExchange } from "./companion-forget";
import { mergeStores } from "./journal-api";
import { emptyStore } from "./types";
import { weekKey, parseDateKey } from "./dates";

const date = "2026-11-30", at = date + "T08:00:00Z", later = date + "T09:00:00Z";
const note: CompanionNote = { quote: "Проверочная история о работе", detail: "Деталь для обсуждения",
  title: "Работа и отдых", topicId: "", kind: "situation", beforeId: "", question: "" };

test("forget is an exact command, not a conversation about forgetting", () => {
  assert.ok(forgetCommand(" Забудь! "));
  for (const text of ["не забудь", "забудь про это", "как забыть?", ""]) assert.ok(!forgetCommand(text));
});
test("forget drops an exchange, sourced note, question and derived topics even across stale sync", () => {
  const before = emptyStore();
  const store = applyCompanionNotes(before, note.quote, [note], 25, date, at);
  store.weekPreps.push({ weekKey: weekKey(parseDateKey(date)), talkNotes: "Мои планы", updatedAt: at, briefText: note.detail, briefStamp: "old" });
  const effects = { ...exchangeEffects(before.entries, store.entries), replyId: 26 };
  const state = { ...emptyCompanion(), recent: [
    { messageId: 25, user: note.quote, reply: "Ответ на историю" },
    { messageId: 27, user: "Продолжим", reply: "Хорошо", retryOf: note.quote,
      replyTo: { author: "assistant" as const, text: "Ответ на историю", messageId: 26 } }],
    followUp: { messageId: 25, text: "Что стало с историей?", due: date } };
  const result = forgetExchange(store, state, 25, effects, later);
  assert.deepEqual(result.state.recent, [{ ...state.recent[1], replyTo: undefined, retryOf: undefined }]);
  assert.equal(result.state.followUp, undefined);
  for (const journal of [result.store, mergeStores(store, result.store), mergeStores(result.store, store)]) {
    assert.equal(journal.entries.length, 0);
    assert.equal(journal.themes.length, 0);
    assert.equal(journal.themeLinks.length, 0);
    assert.equal(journal.weekPreps[0].talkNotes, "Мои планы");
    assert.equal(journal.weekPreps[0].briefText, undefined);
  }
});
test("forgetting a development removes only its passage; handles later manual edits and old turns", () => {
  const store = applyCompanionNotes(emptyStore(), note.quote, [note], 12, date, at);
  const entry = store.entries[0];
  const update = { ...note, kind: "development", quote: "Взяла выходной", beforeId: entry.id, topicId: store.themes[0].id };
  const next = applyCompanionNotes(store, update.quote, [update], 13, date, later, [entry]);
  const effects = exchangeEffects(store.entries, companionEntryPatch(store.entries, next.entries));
  next.entries[0].body += "\n\nРучное дополнение";
  for (const metadata of [effects, null]) {
    const result = forgetExchange(next, emptyCompanion(), 13, metadata, later, update.quote);
    assert.equal(result.store.entries[0].body, note.quote + "\n\nРучное дополнение");
    assert.equal(result.store.themes[0].id, store.themes[0].id);
    assert.equal(result.needsReview, false);
    assert.ok(!mergeStores(result.store, next).themes[0].review?.some(e => e.id.startsWith("detail:companion-tg-13-")));
  }
  next.entries[0].body = "Переписано вручную";
  const edited = forgetExchange(next, emptyCompanion(), 13, effects, later);
  assert.equal(edited.store.entries[0].body, next.entries[0].body);
  assert.ok(edited.needsReview);
});
