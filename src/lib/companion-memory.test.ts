import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyStore, type SessionTheme, type TherapyStore } from "./types";
import { buildWeekSpectrum } from "./spectrum";
import { askCompanion } from "./companion-model";
import {
  applyCompanionNotes,
  applyCompanionMerge,
  applyCompanionProgressAnswer,
  companionFollowUpHasOutcome,
  companionFollowUpResolution,
  sameCompanionFollowUp,
  labelLegacyCompanionFragments,
  companionContext,
  companionProgressQuestions,
  companionWeek,
  sleepHistoryForFatigue,
  companionEntryPatch,
  emptyCompanion,
  readCompanionReply,
  recentCompanionNotes,
  recentMoodCheckin,
  type CompanionNote,
} from "./companion-memory";
import { forgetExchange } from "./companion-forget";
import { reviewChangeAnswer } from "./theme-review";
import { mergeStores } from "./journal-api";
import { normalizeStore } from "./migrate";
import { visibleJournal } from "./companion-diary-entry";

const at = "2026-11-25T10:00:00Z",
  date = "2026-11-25";

test("a filtered medication decision still delivers a safety response, while an unrelated turn cannot inherit it", async () => {
  const message = "Хочу завтра сама перестать принимать таблетки.";
  const run = (current: string, plannedPrescriptionChange?: true) => askCompanion({
    apiKey: "test", base: "https://example.test", message: current, context: { medicationDecisionQuote: message, plannedPrescriptionChange },
    request: async () => Response.json({ choices: [{ finish_reason: "content_filter", message: {} }] }),
    read: raw => JSON.parse(raw).reply,
  });
  assert.match(await run(message), /врачом или фармацевтом/u);
  const planned = await run(message, true);
  assert.match(planned, /врачом/u);
  assert.doesNotMatch(planned, /передозиров|дышать/u);
  await assert.rejects(run("Хочу раньше вставать."), /content_filtered/u);
});

test("fatigue retrieves dated sleep evidence outside the weekly summary, with the user's newer correction", async () => {
  const store = emptyStore();
  const note = applyCompanionNotes(store, "Запиши: заметка", [], 42, date, at).entries[0];
  store.entries = [
    { ...note, id: "long", date: "2026-10-11", body: "Последнее время долго сплю." },
    { ...note, id: "dream", date: "2026-10-20", body: "Заказала подарок сестре. Мне снятся неприятные сны. Утром трудно встать." },
    { ...note, id: "deleted", body: "Спала три часа." },
    { ...note, id: "future", date: "2026-11-30", body: "Мне снятся другие сны." },
    { ...note, id: "hidden", companionVisibility: "context", body: "Мне опять снилось море." },
    { ...note, id: "ordinary", body: "Купила краски." },
  ];
  store.droppedEntryIds = ["deleted"];
  const recent = [{ at, user: "Уже спокойно сплю.", reply: "А раньше тебе снился океан?" }];
  const message = "К обеду сил нет.";
  const evidence = sleepHistoryForFatigue(store, message, date, recent);
  assert.deepEqual(evidence?.entries.map(e => e.date), ["2026-10-20", "2026-10-11"]);
  assert.match(evidence!.entries[0].text, /Утром трудно встать/u);
  assert.doesNotMatch(JSON.stringify(evidence), /подарок|океан|море/u);
  assert.deepEqual(evidence?.updates, [{ at, text: recent[0].user }]);
  for (const other of ["Завтра иду в театр", "Моя подруга устала", "Устала от этих вопросов", "Нет сил, не вспоминай дневник"]) {
    assert.equal(sleepHistoryForFatigue(store, other, date), undefined);
  }
  for (const continuity of ["unclear", "new"] as const) {
    let received = false;
    await askCompanion({
      apiKey: "test", base: "https://example.test", message,
      context: { recent, receivedAt: "2026-11-26T14:00:00Z", continuity, sleepHistory: evidence },
      request: async (_url, init) => {
        const { messages } = JSON.parse(String(init?.body));
        received = messages.some((m: { role: string; content: string }) =>
          m.role === "user" && m.content === JSON.stringify({ sleepHistory: evidence }));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"reply":"Как ты сейчас?"}' } }] });
      }, read: raw => JSON.parse(raw).reply,
    });
    assert.ok(received);
  }
});

test("a short dream update pulls the earlier recurring dream through unrelated semantic hits", async () => {
  const store = emptyStore();
  const note = applyCompanionNotes(store, "Запиши: заметка", [], 42, date, at).entries[0];
  store.entries = [
    { ...note, id: "dream", date: "2026-10-10",
      body: "Заметка о работе. ".repeat(45) + "Мне опять снилось, что теряю ключи. После пробуждения помогло открыть окно." },
    { ...note, id: "removed", body: "Мне постоянно снится заброшенный дом." },
    ...["work", "train", "meal"].map(id => ({ ...note, id, body: "Неудачно прошла поездка." })),
  ];
  store.droppedEntryIds = ["removed"];
  const semantic = { entries: new Map(["dream", "work", "train", "meal"].map(id => [id, "Заметка о работе."])),
    topicIds: new Set<string>(), reflectionIds: new Set<string>() };
  const message = "странные сны снились. не особо приятные";
  const diary = companionContext(store, message, undefined, [], [], semantic);
  assert.deepEqual(diary.relatedPriorNoteIds, ["dream"]);
  assert.equal(diary.notes[0].date, "2026-10-10");
  assert.match(diary.notes[0].text, /помогло открыть окно/u);
  assert.ok(diary.notes.every(entry => entry.id !== "removed"));
  assert.equal(companionContext(store, "Снег снова идёт").relatedPriorNoteIds, undefined);
  await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { diary },
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      assert.match(messages[0].content, /говори только при прямом подтверждении/u);
      assert.equal(messages.at(-1).content, message);
      assert.match(JSON.parse(messages[1].content).diary.notes[0].text, /открыть окно/u);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"reply":"Такое уже снилось."}' } }] });
    },
    read: raw => JSON.parse(raw).reply,
  });
});

test("the diary pilot matches Russian inflections and puts a topic's older evidence before loose semantic hits", () => {
  const store = emptyStore();
  const note = applyCompanionNotes(store, "Запиши: заметка", [], 42, date, at).entries[0];
  store.entries = [
    { ...note, id: "linked", date: "2026-10-10", body: "Тётя опять просила взять её смену. Помогло заранее выбрать выходной." },
    { ...note, id: "removed", body: "Мне не хотелось брать чужую смену." },
    { ...note, id: "loose", body: "Запланировали поездку на выходные." },
  ];
  store.droppedEntryIds = ["removed"];
  store.themes = [{
    id: "work", userId: "local", title: "Беру чужие смены", summary: "Беру чужие смены",
    status: "active", count: 2, confidence: 1, firstSeen: "2026-10-10", lastSeen: date,
    peakIntensity: 4, reopened: false, dismissed: false, quotes: [], updatedAt: at,
  }];
  store.themeLinks = ["linked", "removed"].map(entryId => ({ entryId, themeId: "work", confidence: 1 }));
  const semantic = { entries: new Map([["loose", store.entries[2].body]]),
    topicIds: new Set<string>(), reflectionIds: new Set<string>() };
  const message = "Опять просят подменить на сменах";
  const baseline = companionContext(store, message, undefined, [], [], semantic);
  const updated = companionContext(store, message, undefined, [], [], semantic, true);
  assert.equal(baseline.notes[0].id, "loose");
  assert.equal(updated.notes[0].id, "linked");
  assert.deepEqual(updated.notes[0].topicIds, ["work"]);
  assert.deepEqual(updated.relatedPriorNoteIds, ["linked"]);
  assert.ok(updated.notes.every(entry => entry.id !== "removed"));
  const followup = companionContext(store, "да", { user: message, reply: "" }, [], [], undefined, true);
  assert.equal(followup.notes[0].id, "linked");
  assert.deepEqual(companionContext(store, "да", undefined, [], [], undefined, true).notes, []);
});

test("ordinary support gets dated, bounded evidence even without matching words or a practice card", async () => {
  const store = emptyStore();
  const sample = { ...applyCompanionNotes(store, "Запиши: заметка", [], 42, date, at).entries[0], source: "app" as const };
  store.entries = [
    { ...sample, id: "inferred", source:"bot", date:"2026-11-24", body:"", feelings:["злость"] },
    { ...sample, id: "old", date: "2026-11-18", body: "Старая запись" },
    { ...sample, id: "1", date: "2026-11-19", body: "", feelings: ["напряжение"] },
    { ...sample, id: "2", date: "2026-11-22", body: "Готовила отчёт до полуночи", feelings: [] },
    { ...sample, id: "3", date: "2026-11-24", body: "", feelings: ["радость"] },
    { ...sample, id: "deleted", date, body: "Удалённая запись" },
    { ...sample, id: "future", date: "2026-11-26", body: "Будущая запись" },
  ];
  store.droppedEntryIds = ["deleted"];
  const recentWeek = companionWeek(store, date);
  assert.deepEqual(recentWeek, { from: "2026-11-19", through: date, days: [
    { date: "2026-11-24", feelings: ["радость"] }, { date: "2026-11-22", feelings: [] },
    { date: "2026-11-19", feelings: ["напряжение"] },
  ], excerpts: [{ date: "2026-11-22", text: "Готовила отчёт до полуночи" }] });
  assert.equal(companionWeek(emptyStore(), date), undefined);
  let calls = 0;
  await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test", context: { recentWeek },
    message: "Проспала 12 часов. Стыдно.", read: raw => raw,
    request: async (_, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      const facts = JSON.parse(body.messages[1].content);
      if (body.tools) {
        assert.equal(facts.recentWeek, undefined);
        return Response.json({ choices: [{ message: { tool_calls: [{ function: { name: "search_practices",
          arguments: JSON.stringify({ dialogueCard: "plain" }) } }] } }] });
      }
      assert.deepEqual(facts.recentWeek, recentWeek);
      return Response.json({ choices: [{ message: { content: '{"reply":"test","usedCards":[],"noCardReason":"support"}' } }] });
    },
  });
  assert.equal(calls, 2);
});

test("repairs duplicated noun endings in generated prose without editing diary evidence", () => {
  const text = "После сообщениящения я еле-еле успокоилась.";
  const raw = JSON.stringify({
    reply: "У этого ожиданиядания есть конец. Ты сказала «сообщениящения». Еле-еле, ожидания, понимание.",
    notes: [{ kind: "situation", quote: text, detail: text }],
  });
  const answer = readCompanionReply(raw, text, { topics: [], notes: [] });
  assert.equal(answer.reply, "У этого ожидания есть конец. Ты сказала «сообщениящения». Еле-еле, ожидания, понимание.");
  assert.equal(answer.notes[0].quote, text);
});

test("grounds a chat merge in two linked notes and the new message, including turns with no new note", () => {
  const texts = ["Беру чужие смены, боюсь подвести коллег", "Делаю отчёт за коллег, боюсь подвести отдел"];
  const store: TherapyStore = emptyStore();
  for (const [i, body] of texts.entries()) {
    const entryId = "note-" + i, topicId = "topic-" + i;
    store.entries.push({ id: entryId, date, createdAt: at, updatedAt: at, source: "app", body, feelings: [], tags: [] });
    const theme: SessionTheme = {
      id: topicId, userId: "local", title: i ? "Чужие отчёты" : "Лишние смены", summary: "",
      status: "active", count: 1, confidence: 1, firstSeen: date, lastSeen: date, peakIntensity: 5,
      reopened: false, dismissed: false, quotes: [], updatedAt: at,
      review: [{ id: "review-" + i, kind: "note", text: body, at }],
    };
    store.themes.push(theme);
    store.themeLinks.push({ entryId, themeId: topicId, confidence: 1 });
  }
  const signal = "И со сменами, и с отчётами боюсь подвести коллег";
  const context = companionContext(store, signal);
  const raw = {
    relation: "same_pattern", confidence: 0.92, signal,
    left: { topicId: "topic-0", entryId: "note-0", quote: texts[0] },
    right: { topicId: "topic-1", entryId: "note-1", quote: texts[1] },
  };
  const proposal = (topicMerge = raw, text = signal) =>
    readCompanionReply(JSON.stringify({ reply: "Понимаю", topicMerge }), text, context).merge;
  const merge = proposal();
  assert.ok(merge);
  const after = applyCompanionMerge(store, merge, at);
  assert.equal(after.entries, store.entries);
  assert.equal(after.themes.length, 1);
  assert.equal(after.themes[0].count, 2);
  assert.equal(after.themes[0].review?.length, 2);
  assert.deepEqual(after.themes[0].mergedIds, ["topic-1"]);
  assert.ok(after.themeLinks.every(l => l.themeId === "topic-0"));
  assert.equal(companionContext(after, "Да", { user: "", reply: "", topicId: "topic-1" }).discussionTopicId, "topic-0");
  assert.equal(applyCompanionMerge(after, merge, at), after);
  const legacy: TherapyStore = {
    ...store, themeLinks: [],
    themes: store.themes.map((t, i) => ({
      ...t, manual: i === 1, quotes: [{ entryId: "note-" + i, date, intensity: 5, text: texts[i] }],
    })),
  };
  const keptManual = applyCompanionMerge(legacy, merge, at);
  assert.deepEqual(keptManual.themes.map(t => t.title), [legacy.themes[1].title]);
  assert.deepEqual(keptManual.themeLinks.map(l => l.themeId), ["topic-1", "topic-1"]);
  assert.equal(keptManual.themes[0].count, 2);
  assert.equal(proposal({ ...raw, right: { ...raw.right, quote: "вымышленная деталь" } }), undefined);
  assert.equal(proposal({ ...raw, right: { ...raw.right, entryId: "note-0" } }), undefined);
  assert.equal(proposal({ ...raw, relation: "same_emotion" }), undefined);
  assert.equal(proposal({ ...raw, confidence: 0.6 }), undefined);
  assert.equal(proposal(raw, "Это другая история"), undefined);
  assert.equal(proposal(raw, signal + ", но не объединяй темы"), undefined);
  for (const changed of [
    { ...store, droppedEntryIds: ["note-0"] },
    { ...store, entries: store.entries.filter(e => e.id !== "note-0") },
    { ...store, themeLinks: [] },
    { ...store, themes: store.themes.map(t => ({ ...t, manual: true })) },
    { ...store, themes: store.themes.map(t => ({ ...t, status: "discussed" as const })) },
    { ...store, themes: store.themes.map(t => ({ ...t, dismissed: true })) },
    { ...store, themes: store.themes.map((t, i) => ({ ...t, list: i ? "therapy" as const : "personal" as const })) },
  ]) assert.equal(applyCompanionMerge(changed, merge, at), changed);
});

test("a fresh mood selection gives context only to the next nearby turn", () => {
  const store = applyCompanionNotes(emptyStore(), "Запиши: встреча", [], 42, date, at);
  store.entries[0] = { ...store.entries[0], source: "checkin", feelings: ["напряжение"], body: "" };
  const next = "2026-11-25T10:05:00Z";
  assert.equal(recentMoodCheckin(store, emptyCompanion(), next)?.feeling, "напряжение");
  assert.equal(recentMoodCheckin(store, emptyCompanion(), "2026-11-25T15:00:00Z"), undefined);
  assert.equal(recentMoodCheckin(store, {
    ...emptyCompanion(), conversation: { lastTurnAt: next, notes: [] },
  }, next), undefined);
});

test("an older poll answered a minute ago supplies the actual check-in question", () => {
  const store = applyCompanionNotes(emptyStore(), "Запиши: отметка", [], 42, date, at);
  store.entries[0] = { ...store.entries[0], source: "checkin", feelings: ["стыд"], body: "",
    createdAt: "2026-11-25T14:00:00Z", updatedAt: "2026-11-25T16:00:00Z" };
  const context = recentMoodCheckin(store, emptyCompanion(), "2026-11-25T16:01:00Z");
  assert.equal(context?.feeling, "стыд");
  assert.match(context?.botReplyRu ?? "", /Хочется рассказать, что случилось\?/);
});

test("reads the JSON envelope returned by a live Luna file search and validates proposed notes", () => {
  const inner = {
    reply: "Как всё прошло?",
    notes: ["Недостоверная запись"],
    followUp: "",
  };
  const response = readCompanionReply(
    JSON.stringify({ answer: JSON.stringify(inner) }),
    "Всё получилось",
    { topics: [], notes: [] },
  );
  assert.equal(response.reply, inner.reply);
  assert.deepEqual(response.notes, []);
  assert.throws(() =>
    readCompanionReply('{"answer":"just text"}', "тест", {
      topics: [],
      notes: [],
    }),
  );
});
const note: CompanionNote = {
  quote: "Боюсь отказать коллегам и снова беру чужую работу",
  detail: "Трудно отказаться от чужой работы",
  title: "Границы на работе",
  topicId: "",
  kind: "situation",
  beforeId: "",
  question: "",
};

test("the active app topic index does not depend on chat vocabulary or the five detail slots", () => {
  const store = applyCompanionNotes(emptyStore(), note.quote, [note], 1, date, at);
  const original = store.themes[0];
  store.themeLinks = []; // Older journals can link a source through its quote alone.
  store.themes.push(...Array.from({ length: 7 }, (_, i) => ({
    ...original, manual: true, id: "app-" + i, title: "Запрос " + i,
    quotes: [], summary: "", count: 0,
  })));
  store.themes.push({ ...original, id: "removed", dismissed: true, dismissedAt: at });
  const previous = { user: "Стоит ли брать выходной?", reply: "Давай подумаем." };
  for (const text of ["Пройдись по темам", "Какие у меня там тeмы?", "да"]) {
    const diary = companionContext(store, text, previous);
    assert.deepEqual(diary.topics.map(t => t.id), store.themes.slice(0, -1).map(t => t.id));
  }
  const diary = companionContext(store, "Пройдись по темам", previous);
  assert.ok(diary.notes.some(e => e.id === store.entries[0].id && e.topicIds?.includes(original.id)));
});

test("attaches the inferred feeling to its own entry and counts it once in the spectrum", () => {
  const quote = "Лежу и перебираю всё, что завтра может пойти не так.";
  const other = "На пятницу назначили встречу.";
  const text = quote + " " + other;
  const context = { topics: [], notes: [] };
  const raw = JSON.stringify({
    reply: "Как давно это началось?",
    notes: [
      { ...note, quote, feeling: "тревожно", feelingQuote: "перебираю всё, что завтра может пойти не так" },
      { ...note, quote: other, feeling: "тревожно", feelingQuote: "перебираю всё" },
    ],
  });
  const { notes } = readCompanionReply(raw, text, context);
  const saved = applyCompanionNotes(emptyStore(), text, notes, 12, date, at);
  assert.deepEqual(saved.entries.find((e) => e.body === quote)?.feelings, ["тревожно"]);
  assert.deepEqual(saved.entries.find((e) => e.body === other)?.feelings, []);
  assert.equal(saved.entries.length, 2);
  assert.deepEqual(buildWeekSpectrum([date], saved.entries).shares, [
    { feeling: "тревожно", count: 1 },
  ]);
});

test("explicit saves can attach a feeling grounded in the requested text, including the previous turn", () => {
  const body = "Получилось! Весь вечер хожу улыбаюсь.";
  const raw = JSON.stringify({
    reply: "🤍",
    notes: [{ ...note, quote: body, feeling: "радость", feelingQuote: "хожу улыбаюсь" }],
  });
  const direct = "Запиши: " + body;
  const context = { topics: [], notes: [] };
  for (const parsed of [
    readCompanionReply(raw, direct, context),
    readCompanionReply(raw, "запиши это", context, body),
  ]) {
    const saved = applyCompanionNotes(emptyStore(), direct, parsed.notes, 13, date, at);
    assert.equal(saved.entries[0].body, body);
    assert.deepEqual(saved.entries[0].feelings, ["радость"]);
  }
  assert.deepEqual(readCompanionReply(raw, "запиши это", context, "").notes, []);
});

test("appends a development to the same recent companion note without duplicating it", () => {
  const added = applyCompanionNotes(
    emptyStore(),
    note.quote,
    [note],
    1,
    date,
    at,
  );
  const entry = added.entries[0];
  const later = "2026-11-25T10:20:00Z";
  const tracked = [{ id: entry.id, updatedAt: entry.updatedAt }];
  const state = {
    ...emptyCompanion(),
    conversation: { lastTurnAt: at, notes: tracked },
  };
  assert.deepEqual(recentCompanionNotes(state, later), tracked);
  assert.deepEqual(recentCompanionNotes(state, "2026-11-25T11:00:00Z"), []);
  assert.equal(
    companionContext(added, "Сегодня спала плохо", undefined, tracked).notes[0]
      .id,
    entry.id,
  );

  const followUp = "Сегодня мне предложили взять ещё один проект";
  const development = {
    ...note,
    kind: "development",
    quote: followUp,
    beforeId: entry.id,
    topicId: added.themes[0].id,
  };
  const updated = applyCompanionNotes(
    added,
    followUp,
    [development],
    2,
    date,
    later,
    tracked,
  );
  assert.equal(updated.entries.length, 1);
  assert.equal(updated.entries[0].id, entry.id);
  assert.equal(updated.entries[0].body, entry.body + "\n\n" + followUp);
  assert.deepEqual(
    companionEntryPatch(added.entries, updated.entries),
    updated.entries,
  );
  assert.deepEqual(updated.themeLinks, added.themeLinks);
  assert.equal(updated.themes[0].count, added.themes[0].count);
  assert.equal(
    applyCompanionNotes(
      updated,
      followUp,
      [development],
      2,
      date,
      later,
      tracked,
    ),
    updated,
  );
  const removed = { ...added, entries: [], droppedEntryIds: [entry.id] };
  assert.equal(
    applyCompanionNotes(
      removed,
      followUp,
      [development],
      2,
      date,
      later,
      tracked,
    ),
    removed,
  );
  const edited = {
    ...added,
    entries: [{ ...entry, body: "Исправлено вручную", updatedAt: later }],
  };
  assert.equal(
    applyCompanionNotes(
      edited,
      followUp,
      [development],
      2,
      date,
      later,
      tracked,
    ),
    edited,
  );
});

test("retries Luna without JSON mode after the provider rejects the format or returns no answer", async () => {
  for (const firstResponse of [
    new Response(null, { status: 400 }),
    Response.json({ choices: [{ message: { content: "" } }] }),
  ]) {
    const calls: RequestInit[] = [];
    const reply = await askCompanion({
      apiKey: "test",
      base: "https://example.test/v1",
      context: { recent: [] },
      message: "Тест сообщения",
      read: (raw) =>
        readCompanionReply(raw, "Тест сообщения", { topics: [], notes: [] }),
      request: async (_, init) => {
        calls.push(init!);
        return calls.length === 1
          ? firstResponse
          : Response.json({
              choices: [
                {
                  message: {
                    content:
                      '\x60\x60\x60json\n{"reply":"Привет"}\n\x60\x60\x60',
                  },
                },
              ],
            });
      },
    });
    assert.equal(reply.reply, "Привет");
    assert.deepEqual(reply.notes, []);
    assert.equal(calls.length, 2);
    const [first, retry] = calls.map((call) => JSON.parse(String(call.body)));
    assert.equal(first.response_format.type, "json_schema");
    assert.equal(first.response_format.json_schema.strict, true);
    assert.deepEqual(first.plugins, [{ id: "response-healing" }]);
    assert.deepEqual(first.messages.slice(1), [
      { role: "user", content: "{}" },
      { role: "user", content: "Тест сообщения" },
    ]);
    assert.match(first.messages[0].content, /Готовая реплика должна быть строкой в поле reply/);
    assert.match(retry.messages[0].content, /ответь только готовой репликой обычным текстом/);
    assert.deepEqual(retry.messages.slice(1), first.messages.slice(1));
    assert.equal(retry.response_format, undefined);
    assert.equal(retry.plugins, undefined);
    assert.equal(first.model, "gpt-6-luna");
    assert.equal(retry.model, first.model);
    assert.equal(retry.max_tokens, 4096);
    assert.deepEqual(first.reasoning, { effort: "medium", exclude: true });
    assert.deepEqual(retry.reasoning, first.reasoning);
    assert.equal(calls[0].signal, calls[1].signal);
  }
});

test("the schema response delivers the reply, note and reflection together on the first attempt", async () => {
  const message = "Третью неделю с трудом встаю и опаздываю на работу";
  const mainReply = "Хочешь, попробуем понять, что делает утро таким тяжёлым?";
  const context = { topics: [], notes: [], discussionTopicId: "current" };
  const reflectionUpdate = { action: "offer", id: null, flowId: "small-action", step: null, quote: message, resultKind: null };
  let requests = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test/v1", context: {}, message,
    read: raw => readCompanionReply(raw, message, context),
    request: async (_, init) => {
      requests++;
      const { response_format } = JSON.parse(String(init?.body));
      const schema = response_format.json_schema.schema;
      assert.deepEqual(schema.required, Object.keys(schema.properties));
      assert.equal(schema.properties.reply.type, "string");
      assert.equal(schema.properties.notes.items.properties.quote.type, "string");
      assert.deepEqual(schema.properties.reflectionUpdate.type, ["object", "null"]);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: mainReply,
        usedCards: [], noCardReason: "support", followUp: "", discussionTopicId: "",
        notes: [{ quote: message, detail: message, kind: "situation", title: "Тяжёлые утра", topicId: null,
          beforeId: null, feeling: null, feelingQuote: null, question: null }],
        reflectionUpdate, progressAnswer: null, topicMerge: null, personalUpdates: [], gender: null, genderQuote: null,
      }) } }] });
    },
  });
  assert.equal(requests, 1);
  assert.equal(result.reply, mainReply);
  assert.equal(result.notes[0]?.quote, message);
  assert.equal(result.topicId, "current");
  assert.deepEqual(result.reflectionUpdate, reflectionUpdate);
});

test("delivers a clean text-only Luna retry without applying unverified diary changes", async () => {
  const message = "Кажется, я уже знаю, чего хочу";
  const reply = "Можешь дать себе время освоиться с этим решением. Возвращаться к нему прямо сейчас необязательно.";
  let requests = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test/v1", context: {}, message,
    read: (raw) => readCompanionReply(raw, message, { topics: [], notes: [] }),
    request: async () => Response.json({ choices: [{
      finish_reason: "stop",
      message: { content: ++requests === 1 ? '{"reply":' : reply, reasoning: "private reasoning" },
    }] }),
  });
  assert.equal(requests, 2);
  assert.equal(result.reply, reply);
  assert.deepEqual(result.notes, []);
  assert.equal(result.usedCards, undefined);
  assert.equal(result.reflectionUpdate, undefined);
});

test("does not send partial JSON or thinking markup as a text-only reply", async () => {
  for (const [content, finish_reason, code] of [
    ['Вот ответ: {"reply":', "stop", "invalid_reply"],
    ["<think>Черновик</think> Ты можешь рассказать подробнее.", "stop", "invalid_reply"],
    ["Ты можешь рассказать подробнее.", "length", "incomplete_reply"],
  ]) {
    let requests = 0;
    const message = "Мне трудно сейчас это обсуждать";
    await assert.rejects(askCompanion({
      apiKey: "test", base: "https://example.test/v1", context: {}, message,
      read: (raw) => readCompanionReply(raw, message, { topics: [], notes: [] }),
      request: async () => Response.json({ choices: [++requests === 1
        ? { finish_reason: "length", message: { content: '{"reply":"Оборванная фраза"}' } }
        : { finish_reason, message: { content } }] }),
    }), { message: code });
    assert.equal(requests, 2);
  }
});

test("does not retry an AITUNNEL permission failure", async () => {
  let attempts = 0;
  await assert.rejects(
    askCompanion({
      apiKey: "test",
      base: "https://example.test/v1",
      context: {},
      message: "Тест сообщения",
      read: () => null,
      request: async () => {
        attempts++;
        return new Response(null, { status: 403 });
      },
    }),
    /http_403/,
  );
  assert.equal(attempts, 1);
});
test("explicit notes survive a model outage and redelivery; existing notes and settings stay intact", () => {
  const initial = emptyStore();
  const store = applyCompanionNotes(
    initial,
    "Запиши: без изменений!",
    [],
    11,
    date,
    at,
  );
  assert.equal(store.entries[0].body, "без изменений!");
  assert.deepEqual(store.notify, initial.notify);
  assert.deepEqual(
    applyCompanionNotes(store, "Запиши: без изменений!", [], 11, date, at),
    store,
  );
  assert.equal(
    applyCompanionNotes(store, "сварила суп", [], 12, date, at),
    store,
  );
});

test("chat fragments stay in history, standalone developments and direct saves go to the diary", () => {
  const at = "2026-12-03T13:28:00Z";
  const examples = ["Собака не девочка, он мальчик", "Я скорее в стороне хочу остаться. Но не понимаю как их свести адекватно", "Как обновить?", "Да, точно"];
  const saved = examples.map((body, index) => ({
    ...applyCompanionNotes(emptyStore(), "Запиши: " + body, [], index + 10, date, at).entries[0],
    companionVisibility: undefined,
  }));
  for (const [index, body] of examples.entries()) {
    assert.deepEqual(applyCompanionNotes(emptyStore(), body, [{ ...note, quote: body }], index, date, at).entries, []);
    const direct = applyCompanionNotes(emptyStore(), "Запиши: " + body, [], index, date, at);
    assert.equal(direct.entries[0].body, body);
    assert.equal(direct.entries[0].companionVisibility, "requested");
  }
  const old = { ...emptyStore(), entries: saved };
  const state = { ...emptyCompanion(), recent: examples.map((body, index) => ({
    messageId: index + 10, user: index === 3 ? `Запиши: ${body}` : body, reply: "Поняла.",
  })) };
  const marked = labelLegacyCompanionFragments(old, state);
  assert.deepEqual(marked.entries.map(e => e.companionVisibility), ["context", "context", "context", undefined]);
  assert.deepEqual(marked.entries.map(e => e.body), examples);
  assert.equal(state.recent.length, examples.length);
  assert.equal(labelLegacyCompanionFragments(old, emptyCompanion()), old);
  assert.equal(mergeStores(old, normalizeStore(marked)!).entries.find(e => e.id === saved[2].id)?.companionVisibility, "context");
  const requested = { ...old, entries: [{...saved[2], companionVisibility: "requested" as const}] };
  for (const merged of [mergeStores(marked, requested), mergeStores(requested, marked)])
    assert.equal(merged.entries.find(e => e.id === saved[2].id)?.companionVisibility, "requested");
  const edited = { ...old, entries: [{ ...saved[2], updatedAt: "2026-12-04T10:00:00Z" }] };
  assert.equal(labelLegacyCompanionFragments(edited, state), edited);
  assert.equal(mergeStores(marked, edited).entries.find(e => e.id === saved[2].id)?.companionVisibility, undefined);
  assert.equal(companionContext(marked, "Как обновить?").notes.some(n => n.id === saved[2].id), false);
  const fragment = examples[2];
  const withTheme = applyCompanionNotes(emptyStore(), "Запиши: " + fragment, [{ ...note, quote: fragment, detail: fragment }], 12, date, at);
  withTheme.entries[0] = {...withTheme.entries[0], companionVisibility: undefined};
  const legacy = labelLegacyCompanionFragments(withTheme, state);
  assert.equal(legacy.themes[0].review?.[0]?.text, fragment);
  assert.equal(visibleJournal(legacy).themes.length, 0);
  assert.equal(companionContext(legacy, "Какие темы?").topics.length, 0);
  for (const quote of ["Как мне обновить мини-приложение?", "обновить мини-приложение", "Да, да, всё так.", "Где поменять настройки?", "Он мальчик"]) {
    assert.deepEqual(applyCompanionNotes(emptyStore(), "Пожалуйста, подскажи. " + quote, [{ ...note, quote }], 100, date, at).entries, []);
  }
  const standalone = "Снова не волновалась насчёт домашки, хотя её вернули на доработку.";
  assert.equal(applyCompanionNotes(emptyStore(), standalone, [{ ...note, quote: standalone }], 100, date, at).entries[0].body, standalone);
});

test("recall includes the evidence behind a success and skips a scheduled question about its recorded outcome", () => {
  const earlier = "Я немного волновалась, пока ждала проверки домашки по практикуму.";
  const result = "Я снова не волновалась насчёт домашки, хотя мне её вернули на доработку.";
  const before = applyCompanionNotes(emptyStore(), earlier, [{ ...note, quote: earlier, title: "Проверка домашки по практикуму" }],
    21, "2026-11-30", "2026-11-30T13:55:00Z");
  const later = "2026-12-03T13:28:00Z";
  const saved = applyCompanionNotes(before, result, [{ ...note, quote: result, kind: "progress",
    detail: "Спокойнее отнеслась к доработке домашки", beforeId: before.entries[0].id, topicId: before.themes[0].id }], 25, "2026-12-03", later);
  const unrelated = "Я думаю показать мужу свой проект и хочу обсудить другую домашку по рекламе.";
  const journal = applyCompanionNotes(saved, "Запиши: " + unrelated, [], 29, "2026-12-04", "2026-12-04T12:00:00Z");
  for (const semanticOn of [false, true]) {
    const context = companionContext(journal, "что ты помнишь про домашку", undefined, [], [], undefined, semanticOn);
    assert.equal(context.recordedChanges?.[0]?.latest.text, result);
    assert.equal(context.recordedChanges?.[0]?.earlier?.text, earlier);
    assert.deepEqual(context.notes.slice(0, 2).map(n => n.text), [result, earlier]);
    const ads = companionContext(journal, "Что помнишь про домашку по рекламе?", undefined, [], [], undefined, semanticOn);
    assert.equal(ads.recordedChanges, undefined);
    assert.equal(ads.notes[0]?.text, unrelated);
  }
  const state = { ...emptyCompanion(), followUp: { text: "Как у тебя в итоге прошла проверка домашки по практикуму?",
    due: "2026-12-04", plannedAt: "2026-11-30T14:00:00Z" } };
  assert.equal(companionFollowUpHasOutcome(journal, state), true);
  assert.match(companionFollowUpResolution(journal, state).question ?? "", /внести правки в домашку/u);
  const resubmitted = applyCompanionNotes(journal, "Запиши: Внесла правки в домашку по практикуму и отправила её повторно.", [], 34, "2026-12-04", "2026-12-04T13:00:00Z");
  assert.deepEqual(companionFollowUpResolution(resubmitted, state), {known:true, question:undefined});
  for (const text of ["Как у тебя в итоге прошла первая проверка домашки по практикуму?", "Как проверили домашку по практикуму?",
    "Проверили ли твою домашку по практикуму?", "Получила ли ты обратную связь по домашке по практикуму?"]) {
    assert.equal(companionFollowUpHasOutcome(journal, {...state, followUp: {...state.followUp, text}}), true, text);
    assert.equal(sameCompanionFollowUp(state.followUp.text, text), true, text);
  }
  assert.equal(companionFollowUpHasOutcome(before, state), false);
  assert.equal(companionFollowUpHasOutcome({ ...journal, droppedEntryIds: [saved.entries[0].id] }, state), false);
  assert.equal(companionFollowUpHasOutcome(journal, { ...state, followUp: { ...state.followUp, plannedAt: "2026-12-04T12:00:00Z" } }), false);
  assert.equal(companionFollowUpHasOutcome(journal, { ...state, followUp: { ...state.followUp, text: "Как прошла встреча с братом?" } }), false);
  assert.equal(companionFollowUpHasOutcome(journal, { ...state, followUp: { ...state.followUp,
    text: "Как прошла повторная проверка домашки по практикуму после доработки?" } }), false);
  assert.equal(companionFollowUpHasOutcome(journal, { ...state, followUp: { ...state.followUp,
    text: "Как прошла проверка домашки по практикуму по рекламе?" } }), false);
  for (const result of ["Её отправили на переделку.", "Проверяющий прислал комментарии к практикуму.", "Боюсь, что её вернули на доработку."]) {
    const updated = {...journal, entries: journal.entries.map(entry => entry.id === saved.entries[0].id ? {...entry, body: result} : entry)};
    assert.equal(companionFollowUpHasOutcome(updated, state), !result.startsWith("Боюсь"));
  }
  const fromSummary = { ...journal, themes: journal.themes.map(t => ({...t, review: []})), weekPreps: [{
    weekKey: "2026-W49", talkNotes: "", updatedAt: later, reviewSummary: {stamp: "test", text: JSON.stringify({lines: [], changes: [{
      theme: saved.themes[0].id, before: before.entries[0].id, beforeQuote: earlier, after: saved.entries[0].id, afterQuote: result,
      text: "Наступление доработки не вызвало волнения", question: "Что помогло спокойнее отнестись к доработке?",
    }]})},
  }] };
  assert.equal(companionContext(fromSummary, "Что помнишь про домашку?").recordedChanges?.[0]?.latest.text, result);
  assert.equal(companionFollowUpHasOutcome(fromSummary, state), true);
  const appendix = "Её вернули на доработку.";
  const appended = { ...before, entries: [{...before.entries[0], body: earlier + "\n\n" + appendix, updatedAt: later}] };
  const withReply = { ...state, recent: [{user: appendix, reply: "Поняла.", at: later, messageId: 31}] };
  assert.equal(companionFollowUpHasOutcome(appended, withReply), true);
  assert.equal(companionFollowUpHasOutcome(appended, state), false);
  const corrected = { ...journal, entries: journal.entries.map(entry => entry.id === saved.entries[0].id ? {
    ...entry, body: "Я очень волновалась из-за проверки домашки по практикуму.", updatedAt: "2026-12-04T15:00:00Z",
  } : entry) };
  assert.equal(companionContext(corrected, "Что помнишь про домашку?").recordedChanges, undefined);
  const uncertain = { ...fromSummary, entries: fromSummary.entries.map(entry => entry.id === saved.entries[0].id ? {
    ...entry, body: "Я ещё не знаю, вернули домашку по практикуму на доработку или нет.", updatedAt: "2026-12-04T15:00:00Z",
  } : entry) };
  assert.equal(companionContext(uncertain, "Что помнишь про домашку?").recordedChanges, undefined);
  assert.equal(companionFollowUpHasOutcome(uncertain, state), false);
  const shift = applyCompanionNotes(journal, "Мне трудно отказываться от дежурств.", [{ ...note,
    quote: "Мне трудно отказываться от дежурств.", title: "Лишние дежурства" }], 39, "2026-11-29", "2026-11-29T10:00:00Z");
  const shiftNote = shift.entries[0];
  const sharedEntry = saved.entries[0];
  const shiftTheme = shift.themes.find(t => t.title === "Лишние дежурства")!;
  const shared = { ...shift,
    entries: shift.entries.map(e => e.id === sharedEntry.id ? { ...e, body: result + " Ещё я впервые спокойно отказалась от дежурства." } : e),
    themes: shift.themes.map(t => t.id === shiftTheme.id ? { ...t, review: [{ id: "second-change", kind: "observed" as const,
      at: later, entryId: sharedEntry.id, beforeId: shiftNote.id, text: "Спокойно отказалась от дежурства" }] } : t),
  };
  assert.deepEqual(companionContext(shared, "Что помнишь про домашку?").recordedChanges?.map(change => change.topicId), [before.themes[0].id]);
  assert.equal(companionContext(shared, "Что помнишь про дежурства?").recordedChanges?.[0]?.topicId, shiftTheme.id);
});

test("factual recall uses the same evidence-only model path for work, conversations and assignments", async () => {
  const unrelated = "Ты боялась, что отклонят твой проект, который покажешь мужу.";
  for (const [subject, first, last] of [
    ["домашку", "Первую домашку приняли. Вторую вернули на доработку.", "Шрифты поправила. Повторно ещё не отправила."],
    ["разговор", "На завтра запланировала разговор с руководителем.", "Поговорила с руководителем. Я расстроилась. Решение он обещал позже."],
    ["совещание", "Совещание по бюджету поставили на четверг.", "Совещание по бюджету перенесли на пятницу."],
  ]) {
    const factualRecall = { subject, sources: [
      {text: first, date: "2026-11-25"}, {text: last, mentionedAt: "2026-11-26T14:00:00Z"},
    ] };
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message: "Что помнишь про " + subject + "?",
    context: { factualRecall, recent: [{user: "У меня отдельный проект", reply: unrelated}],
      recalledExchanges: [{user: "Отдельный проект", assistant: unrelated}], lastScheduledQuestion: "Как прошла встреча?" },
    knowledgeBaseId: "test-cards", read: raw => JSON.parse(raw), request: async (_url, init) => {
      const { messages, tools } = JSON.parse(String(init?.body));
      assert.equal(tools, undefined);
      assert.equal(messages.length, 3);
      assert.deepEqual(JSON.parse(messages[1].content), { factualRecall });
      assert.ok(!JSON.stringify(messages).includes(unrelated));
      assert.match(messages[0].content, /план, то, что состоялось или изменилось, подтверждённый итог, чувства/iu);
      return Response.json({ choices: [{finish_reason: "stop", message: {content: JSON.stringify({reply: last, notes: []})}}] });
    },
    });
    assert.equal(result.reply, last);
  }
  const empty = await askCompanion({ apiKey: "test", base: "https://example.test", message: "Что помнишь про встречу?",
    context: {factualRecall: {subject:"встречу", sources: []}}, read: raw => JSON.parse(raw),
    request: async () => { throw new Error("must not generate a claim without evidence"); },
  });
  assert.equal(empty.reply, "Подходящей записи об этом у меня сейчас нет.");
});

test("an automatic follow-up stops once the same event has an explicit outcome", () => {
  for (const [text, reported, unrelated, planned] of [
    ["Как прошёл разговор с руководителем?", "Поговорила с руководителем. Расстроилась, итог обещал позже.",
      "Поговорила с братом.", "Собираюсь поговорить с руководителем."],
    ["Как прошло совещание по бюджету?", "Совещание по бюджету перенесли на пятницу.",
      "Совещание по запуску перенесли на пятницу.", "Надеюсь, совещание по бюджету пройдёт хорошо."],
    ["Как прошло первое совещание по бюджету?", "Первое совещание по бюджету перенесли на пятницу.",
      "Второе совещание по бюджету перенесли на пятницу.", "Надеюсь, первое совещание по бюджету пройдёт хорошо."],
    ["Как прошла встреча с редактором?", "После встречи с редактором я почувствовала облегчение.",
      "После встречи с братом я почувствовала облегчение.", "Надеюсь, после встречи с редактором почувствую облегчение."],
    ["Получилось сдать отчёт?", "Сдала отчёт. Результат ещё не знаю.",
      "Сдала макет.", "Пока не сдала отчёт."],
  ]) {
    const state = {...emptyCompanion(), followUp: { text, plannedAt: "2026-11-30T14:00:00Z", due: "2026-12-04" }};
    const send = (user: string, at = "2026-12-03T13:28:00Z") =>
      companionFollowUpResolution(emptyStore(), {...state, recent: [{user, reply: "", at, messageId: 10}]});
    assert.deepEqual(send(reported), {known:true, question:undefined}, text);
    for (const user of [unrelated, planned, "Ты написала: «" + reported + "»"]) {
      assert.deepEqual(send(user), {known:false}, user);
    }
    assert.deepEqual(send(reported, "2026-11-28T13:28:00Z"), {known:false});
  }
});

test("an automatic follow-up respects the ordinal and the next statement about the same revision", () => {
  const state = {...emptyCompanion(), followUp: {text:"Как проверили первую домашку?", plannedAt:"2026-11-30T14:00:00Z", due:"2026-12-04"}};
  const turn = {user:"Вторую домашку вернули мне на доработку.", reply:"Поняла.", at:"2026-12-03T13:28:00Z", messageId:10};
  const next = {...state, recent:[turn]};
  assert.deepEqual(companionFollowUpResolution(emptyStore(), next), {known:false});
  const second = {...next, followUp:{...state.followUp,text:"Как проверили вторую домашку?"}};
  assert.match(companionFollowUpResolution(emptyStore(), second).question ?? "", /внести правки/u);
  const fixed = {...second, recent:[turn,{...turn,user:"Внесла правки и отправила её повторно.",at:"2026-12-03T13:29:00Z",messageId:11}]};
  assert.deepEqual(companionFollowUpResolution(emptyStore(), fixed), {known:true, question:undefined});
  assert.deepEqual(companionFollowUpResolution(emptyStore(), {...next,recent:[{...turn,user:"Ты написал: «Первую домашку вернули на доработку»."}]}), {known:false});
  const both = {...turn, user:"Первую домашку сразу приняли. Вторую вернули мне на доработку."};
  assert.deepEqual(companionFollowUpResolution(emptyStore(), {...next,recent:[both]}), {known:true, question:undefined});
  assert.match(companionFollowUpResolution(emptyStore(), {...second,recent:[both]}).question ?? "", /внести правки/u);
  const ads = {...state, followUp:{...state.followUp,text:"Как проверили домашку по рекламе?"}, recent:[{
    ...turn,user:"Домашку по рекламе начала, а домашку по статистике вернули на доработку.",
  }]};
  assert.deepEqual(companionFollowUpResolution(emptyStore(), ads), {known:false});
});
test("memory retrieves an older note and accepts progress only with an earlier linked source", () => {
  let store = applyCompanionNotes(
    emptyStore(),
    note.quote,
    [note],
    11,
    "2026-07-01",
    "2026-07-01T10:00:00Z",
  );
  const first = store.entries[0];
  for (let i = 0; i < 10; i++)
    store = applyCompanionNotes(
      store,
      "Запиши: купила яблоки " + i,
      [],
      100 + i,
      date,
      at,
    );
  const context = companionContext(store, "Впервые смогла отказать коллегам");
  assert.ok(context.notes.some((n) => n.id === first.id));
  const changed = {
    ...note,
    kind: "progress",
    quote: "Впервые смогла отказать коллегам",
    topicId: store.themes[0].id,
    beforeId: first.id,
    detail: "В этот раз получилось отказаться",
  };
  const after = applyCompanionNotes(
    store,
    changed.quote,
    [changed],
    21,
    date,
    at,
  );
  assert.equal(after.themes.length, 1);
  assert.deepEqual(
    after.entries.find((e) => e.id === first.id),
    first,
  );
  assert.ok(
    after.themes[0].review?.some(
      (e) => e.kind === "observed" && e.beforeId === first.id,
    ),
  );
  const unrelated = applyCompanionNotes(
    store,
    changed.quote,
    [{ ...changed, beforeId: "companion-tg-101-0" }],
    22,
    date,
    at,
  );
  assert.ok(!unrelated.themes[0].review?.some((e) => e.kind === "observed"));
});
test("the review links an actual Telegram answer to the corresponding observation, including a recent exchange", () => {
  const before = applyCompanionNotes(emptyStore(), note.quote, [note], 11, "2026-07-01", "2026-07-01T10:00:00Z");
  const progress = { ...note, kind: "progress", quote: "На этот раз получилось отказаться",
    topicId: before.themes[0].id, beforeId: before.entries[0].id, question: "Что помогло в этот раз?" };
  const store = applyCompanionNotes(before, progress.quote, [progress], 21, date, at);
  const firstTurn = { messageId: 21, user: progress.quote, reply: "Это важная перемена. Что помогло тебе сейчас?" };
  const answer = { messageId: 23, user: "Я заранее решила, что скажу, если меня попросят.", reply: "Хорошо." };
  const current = { messageId: answer.messageId, text: answer.user, turn: firstTurn, reply: firstTurn.reply };
  const matching = companionProgressQuestions(store, [firstTurn], current);
  assert.equal(matching.length, 1);
  assert.equal(matching[0].question, "Что помогло тебе сейчас?");
  assert.deepEqual(companionProgressQuestions(store, [firstTurn, answer], undefined), matching);
  assert.deepEqual(companionProgressQuestions(store, [firstTurn], { ...current, quote: "Это важная перемена." }), []);
  assert.deepEqual(companionProgressQuestions(store, [firstTurn], { ...current, text: "Не сохраняй это." }), []);
  assert.deepEqual(companionProgressQuestions(store, [firstTurn, { ...answer, replyTo: { author: "assistant", messageId: 20, text: "Другой вопрос?" } }], undefined), []);
  assert.deepEqual(companionProgressQuestions(store, [firstTurn], { ...current, reply: "Что ты сегодня ела?" }), []);

  const input = {
    id: matching[0].id,
    success: "На этот раз получилось отказаться.",
    change: "Заранее решила, как ответить на просьбу.",
    evidence: [{ messageId: answer.messageId, quote: answer.user }],
  };
  const parse = (proposal: typeof input) => readCompanionReply(JSON.stringify({
    reply: "Хорошо", progressAnswer: proposal,
  }), answer.user, companionContext(store, answer.user), undefined, matching).progressAnswer;
  assert.equal(parse({ ...input, evidence: [{ messageId: 23, quote: "Я набралась смелости" }] }), undefined);
  assert.equal(parse({ ...input, evidence: [{ messageId: 35, quote: answer.user }] }), undefined);
  const saved = applyCompanionProgressAnswer(store, parse(input), at);
  assert.equal(reviewChangeAnswer(saved.themes[0].review, input.id)?.text, input.change);
  assert.equal(reviewChangeAnswer(saved.themes[0].review, input.id)?.success, input.success);
  assert.equal(reviewChangeAnswer(saved.themes[0].review, input.id)?.sourceMessageId, 23);
  assert.equal(saved.entries, store.entries);
  assert.equal(applyCompanionProgressAnswer(saved, parse(input), at), saved);
  const forgot = forgetExchange(saved, emptyCompanion(), 23, null, at);
  assert.equal(forgot.journalChanged, true);
  assert.equal(reviewChangeAnswer(forgot.store.themes[0].review, input.id), undefined);
  assert.equal(applyCompanionProgressAnswer(forgot.store, parse(input), at), forgot.store);
});

test("the progress summary can use a delayed confirmation of a specific suggestion", () => {
  const before = applyCompanionNotes(emptyStore(), note.quote, [note], 11, "2026-07-01", "2026-07-01T10:00:00Z");
  const progress = { ...note, kind: "progress", quote: "На этот раз получилось отказаться",
    topicId: before.themes[0].id, beforeId: before.entries[0].id, question: "Что помогло в этот раз?" };
  const store = applyCompanionNotes(before, progress.quote, [progress], 21, date, at);
  const origin = { messageId: 21, user: progress.quote, reply: progress.question };
  const hesitation = { messageId: 22, user: "Не знаю.", reply: "Можем немного подумать." };
  const hypothesis = "Ты заранее приготовила короткий ответ";
  const explanation = { messageId: 23, user: "В этот раз я знала, что скажу.", reply: "Может, помогло то, что " + hypothesis.toLowerCase() + "?" };
  const current = { messageId: 25, text: "Да, точно.", turn: explanation, reply: explanation.reply };
  const recent = [origin, hesitation, explanation];
  const candidates = companionProgressQuestions(store, recent, current);
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].turns.map(turn => turn.messageId), [22, 23, 25]);
  const proposal = { id: candidates[0].id, success: "В этот раз получилось отказаться.", change: "Помог заранее подготовленный ответ." };
  const parse = (evidence: {messageId: number; quote: string; hypothesis?: string}[], questions = candidates) => readCompanionReply(
    JSON.stringify({ reply: "Вот что сработало.", progressAnswer: { ...proposal, evidence } }),
    current.text, companionContext(store, current.text), undefined, questions,
  ).progressAnswer;
  assert.equal(parse([{ messageId: 22, quote: "Не знаю." }]), undefined);
  assert.equal(parse([{ messageId: 25, quote: "Да, точно." }]), undefined);
  assert.equal(parse([{ messageId: 25, quote: "Да, точно.", hypothesis: "Придуманное объяснение" }]), undefined);
  const twoOptions = { ...explanation, reply: "Помогло, что " + hypothesis.toLowerCase() + ", или коллега попросила осторожнее?" };
  const ambiguous = companionProgressQuestions(store, [origin, hesitation, twoOptions], { ...current, turn: twoOptions, reply: twoOptions.reply });
  assert.equal(parse([{ messageId: 25, quote: "Да, точно.", hypothesis: hypothesis.toLowerCase() }], ambiguous), undefined);
  const notForDiary = { ...current, text: "Не сохраняй это." };
  assert.deepEqual(companionProgressQuestions(store, recent, notForDiary), []);
  const answer = parse([
    { messageId: 23, quote: explanation.user },
    { messageId: 25, quote: "Да, точно.", hypothesis: hypothesis.toLowerCase() },
  ]);
  assert.ok(answer);
  const saved = applyCompanionProgressAnswer(store, answer, at);
  const event = reviewChangeAnswer(saved.themes[0].review, proposal.id);
  assert.equal(event?.text, proposal.change);
  assert.deepEqual(event?.sourceMessageIds, [23, 25]);
  assert.equal(reviewChangeAnswer(forgetExchange(saved, emptyCompanion(), 23, null, at).store.themes[0].review, proposal.id), undefined);
  const switched = { ...explanation, topicId: "another-topic" };
  const afterSwitch = companionProgressQuestions(store, [origin, hesitation, switched], { ...current, turn: switched });
  assert.deepEqual(afterSwitch[0].turns.map(turn => turn.messageId), [22]);
});

test("discard invented quotations, unknown source IDs and unsupported actions", () => {
  const result = readCompanionReply(
    JSON.stringify({ reply: "Расскажи подробнее", notes: [note] }),
    "Сегодня шёл дождь",
    companionContext(emptyStore(), "дождь"),
  );
  assert.deepEqual(result.notes, []);
  const parsed = readCompanionReply(
    JSON.stringify({
      reply: "Слышу",
      notes: [{ ...note, topicId: "invented", beforeId: "unknown" }],
    }),
    note.quote,
    companionContext(emptyStore(), note.quote),
  );
  assert.equal(parsed.notes[0].topicId, "");
  assert.equal(parsed.notes[0].beforeId, "");
});
test("companion replies and follow-ups omit em dashes while diary quotes keep their punctuation", () => {
  const text = "Планы — это важно";
  const parsed = readCompanionReply(JSON.stringify({
    reply: "Понимаю — это важно.", followUp: "Как ты — получилось отдохнуть?",
    notes: [{ kind: "situation", quote: text }],
  }), text, { topics: [], notes: [] });
  assert.ok(!parsed.reply.includes("—"));
  assert.ok(!parsed.followUp.includes("—"));
  assert.equal(parsed.notes[0].quote, text);
});

test("moving to the next saved topic loads linked entries and keeps them on a short follow-up", () => {
  const store = applyCompanionNotes(emptyStore(), note.quote, [note], 19, date, at);
  const old = store.themes[0];
  const focus = { ...old, id: "delivery", title: "Первый заказ", quotes: [], summary: "Заказ пришёл вовремя", manual: true };
  const bodies = ["Договорились на пятницу", "На встрече было спокойно", "В следующий раз попрошу образец"];
  const entries = bodies.map((body, i) => ({...store.entries[0], id: "source-" + i, body}));
  store.entries.push(...entries);
  store.themes.push({ ...old, id: "hidden", dismissed: true }, focus);
  store.themeLinks.push(...entries.slice(0, 2).map(e => ({...store.themeLinks[0], themeId: focus.id, entryId: e.id})));
  store.themes[2].quotes = [{...old.quotes[0], entryId: entries[2].id}];
  const turn = {user: "Что дальше?", reply: "Поговорим про " + old.title + "?"};
  const next = companionContext(store, "Не знаю. Давай к следующей теме перейдём", turn);
  assert.equal(next.discussionTopicId, focus.id);
  for (const entry of entries) assert.ok(next.notes.some(n => n.text === entry.body && n.topicIds?.includes(focus.id)));
  const parsed = readCompanionReply(JSON.stringify({ reply: "Как прошло в пятницу?", discussionTopicId: focus.id }), "давай", next);
  const following = { user: "давай", reply: parsed.reply, topicId: parsed.topicId };
  store.droppedEntryIds = [entries[0].id];
  const yes = companionContext(store, "да", following);
  assert.equal(yes.discussionTopicId, focus.id);
  const legacy = companionContext(store, "И вчера тоже", { user: "Да, помню", reply: "Как это было?" }, [],
    [{ user: "Давай дальше", reply: "Следующая тема: Первый заказ. Расскажешь?" }]);
  assert.equal(legacy.discussionTopicId, focus.id);
  assert.ok(legacy.notes.some(n => n.topicIds?.includes(focus.id)));
  assert.equal(yes.notes.filter(n => n.topicIds?.includes(focus.id)).length, 2);
  assert.ok(yes.notes.every(n => n.id !== entries[0].id));
  assert.equal(companionContext(store, "Перейдём к следующей", following).endOfTopics, true);
  assert.equal(companionContext(store, "Поговорим о другом", following).discussionTopicId, undefined);
  assert.equal(companionContext(store, "Покажи мои темы", following).discussionTopicId, undefined);
  assert.equal(companionContext(store, "Точно", { ...following, topicId: null }).discussionTopicId, undefined);
});
