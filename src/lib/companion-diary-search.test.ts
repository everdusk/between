import assert from "node:assert/strict";
import { test } from "node:test";
import { diarySearchSources, rankDiarySearch } from "./companion-diary-search";
import { appendCompanionTurn, companionContext, emptyCompanion, searchableCompanionTurns, type CompanionTurn } from "./companion-memory";
import { confirmsOneHypothesis, readExchangeTags } from "./companion-memory-tags";
import { forgetExchange } from "./companion-forget";
import { addManualTheme } from "./themes";
import { emptyStore, type JournalEntry } from "./types";

const date = "2026-12-01", at = date + "T08:00:00Z";
const response = "Может, и с правками к домашке, и с личной работой был важен страх критики?";
const tags = readExchangeTags({
  user: ["Личный проект", "практикум"],
  assistant: ["страх критики"],
  hypothesis: { tag: "страх критики", quote: "был важен страх критики?" },
}, response);

test("a tag on the assistant's one clear hypothesis can be confirmed without tagging every vague yes", () => {
  assert.deepEqual(tags, {
    user: ["личный проект", "практикум"],
    assistant: ["страх критики"],
    hypothesis: { tag: "страх критики", quote: "был важен страх критики?" },
  });
  assert.equal(readExchangeTags({ hypothesis: tags.hypothesis }, "Это страх критики или тревога за результат?").hypothesis, undefined);
  assert.equal(readExchangeTags({ hypothesis: tags.hypothesis }, "Это уже известно.").hypothesis, undefined);
  assert.equal(readExchangeTags({ hypothesis: { tag: "страх критики", quote: "тебя пугает оценка близких" } },
    "Похоже, тебя пугает оценка близких.").hypothesis?.tag, "страх критики");
  assert.equal(readExchangeTags({ hypothesis: { tag: "страх критики", quote: "тебя пугает оценка близких" } },
    "Похоже, тебя пугает оценка близких. Я правильно поняла?").hypothesis?.tag, "страх критики");
  assert.ok(confirmsOneHypothesis("Да, именно."));
  assert.ok(confirmsOneHypothesis("Вот это откликается."));
  assert.ok(!confirmsOneHypothesis("Да, но я про другое"));
});

test("recall connects a new course update to a distinct diary topic via a confirmed older exchange", () => {
  const prompt = "В практикуме показываю домашку и принимаю доработки. А свой проект хрупкий: страшно показывать близким.";
  const parent: CompanionTurn = { user: prompt, reply: response, messageId: 10, at, tags };
  const confirmation: CompanionTurn = { user: "да", reply: "Поняла, это важно.", messageId: 12, at,
    tags: { user: [], assistant: [], confirmed: { tag: "страх критики", exchangeId: 10 } } };
  const store = emptyStore();
  const project = addManualTheme([], "Страшно показывать свой проект", date, at)[0];
  const sample: JournalEntry = { id: "project-note", body: "Проект для меня хрупкий, боюсь критики и поэтому пока не показываю его близким.",
    source: "app", date, createdAt: at, updatedAt: at, tags: [], feelings: [] };
  store.entries.push(sample);
  store.themes.push(project);
  store.themeLinks.push({ themeId: project.id, entryId: sample.id, confidence: 1 });
  const state = { ...emptyCompanion(), pastExchanges: [parent, confirmation] };
  const turns = searchableCompanionTurns(state);
  const message = "Я снова не волновалась из-за домашки, хотя вернули на доработку.";
  const docs = diarySearchSources(store, [], turns);
  const search = rankDiarySearch(store, docs, {}, message, undefined, turns);
  assert.equal(search?.relatedTopicId, project.id);
  assert.equal(search?.relatedEntryId, sample.id);
  const match = search?.exchanges?.find(exchange => exchange.confirmed);
  assert.equal(match?.user, "да");
  assert.equal(match?.confirmed?.quote, "был важен страх критики?");
  assert.equal(match?.confirmed?.earlierUser, prompt);
  const context = companionContext(store, message, undefined, [], [], search, true);
  assert.ok("relatedTopicId" in context);
  assert.equal(context.notes.find(note => note.id === sample.id)?.text, sample.body);

  const forgotten = forgetExchange(store, state, 10, null, at);
  const remaining = searchableCompanionTurns(forgotten.state);
  assert.ok(forgotten.found);
  assert.equal(remaining.find(turn => turn.messageId === 12)?.tags?.confirmed, undefined);
  assert.ok(!diarySearchSources(store, [], remaining).some(doc => doc.kind === "exchange" && doc.text.includes("страх критики")));
  const updated = rankDiarySearch(store, diarySearchSources(store, [], remaining), {}, message, undefined, remaining);
  assert.equal(updated?.relatedTopicId, undefined);
});

test("retains a bounded archive without expanding the immediate conversation", () => {
  const state = emptyCompanion();
  for (let id = 1; id <= 270; id++) appendCompanionTurn(state, {
    messageId: id, at, user: "Реплика", reply: "Ответ", searchable: id !== 265,
  }, true);
  assert.equal(state.recent.length, 6);
  const memory = searchableCompanionTurns(state);
  assert.equal(memory.length, 240);
  assert.ok(memory.some(turn => turn.messageId === 264));
  assert.ok(!memory.some(turn => turn.messageId === 265));
});
