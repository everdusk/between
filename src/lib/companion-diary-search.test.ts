import assert from "node:assert/strict";
import { test } from "node:test";
import { diarySearchSources, rankDiarySearch } from "./companion-diary-search";
import { diaryGeminiDimensions, embedDiaryGemini } from "./diary-gemini-embedding";
import { appendCompanionTurn, companionContext, emptyCompanion, searchableCompanionTurns, type CompanionTurn } from "./companion-memory";
import { confirmsOneHypothesis, readExchangeTags } from "./companion-memory-tags";
import { forgetExchange } from "./companion-forget";
import { withdrawRecall } from "./companion-memory";
import { addManualTheme } from "./themes";
import { emptyStore, type JournalEntry } from "./types";

test("withdrawal includes the start of the current conversation outside the recent window", () => {
  const state = emptyCompanion();
  for (let i=1;i<=10;i++) appendCompanionTurn(state, {
    messageId: i, user: "Тема " + i, reply: "Спасибо", ...(i === 2 && {startedNewContext:true as const}),
  }, true);
  withdrawRecall(state, "Не запоминай весь разговор");
  assert.deepEqual(searchableCompanionTurns(state).map(t => t.messageId),[1]);
});

test("withdrawn exchanges cannot be searched before or after rotating to past exchanges", () => {
  for (const linked of [true, false]) {
    const state = emptyCompanion();
    const add = (n: number) => appendCompanionTurn(state, {
      messageId: n, user: n === 2 ? "Я скрываю переезд" : "Про работу " + n, reply: "Поняла",
    }, true);
    add(1); add(2);
    if (!linked) withdrawRecall(state, "Не сохраняй предыдущее");
    for (let n = 3; n < 11; n++) add(n);
    if (linked) withdrawRecall(state, "Не запоминай это", 2, true);
    const history = searchableCompanionTurns(state);
    assert.ok(history.some(t => t.messageId === 1));
    assert.ok(!history.some(t => t.messageId === 2));
    assert.ok(!JSON.stringify(state.pastExchanges).includes("переезд"));
    assert.ok(!diarySearchSources(emptyStore(), [], history).some(d => d.text.includes("переезд")));
  }
});

const date = "2026-12-01", at = date + "T08:00:00Z";

test("Gemini retrieval withholds borderline competing notes and ignores stale or E5 vectors", () => {
  const store = emptyStore();
  for (const [id, body] of [
    ["nightmare", "После дурного сна помогает включить лампу."],
    ["waking", "Проснулась от кошки, которая царапала дверь."],
  ]) {
    store.entries.push({ id, body, date, createdAt: at, updatedAt: at, source: "app", tags: [], feelings: [] });
  }
  const sources = diarySearchSources(store, []);
  const vector = (cosine: number, dimensions = diaryGeminiDimensions) => {
    const data = Buffer.alloc(dimensions * 4);
    data.writeFloatLE(cosine, 0);
    data.writeFloatLE(Math.sqrt(1 - cosine ** 2), 4);
    return data.toString("base64");
  };
  const query = "Опять кошмар.";
  const index = (near: number, other: number) => ({
    [sources[0].key]: { digest: sources[0].digest, vector: vector(near) },
    [sources[1].key]: { digest: sources[1].digest, vector: vector(other) },
  });
  const selected = (vectors: ReturnType<typeof index>) => rankDiarySearch(store, sources, vectors, query, vector(1), [], "gemini");
  assert.equal(selected(index(0.75, 0.73))?.entries.size, 0);
  const confident = index(0.75, 0.67);
  assert.ok(rankDiarySearch(store, sources, confident, query, vector(1), [], "gemini")?.entries.has("nightmare"));
  confident[sources[0].key].vector = vector(0.99, 384);
  assert.equal(selected(confident)?.entries.size, 0);
  confident[sources[0].key] = { digest: "different-text", vector: vector(0.99) };
  assert.equal(selected(confident)?.entries.size, 0);
  const uncertain = selected(index(0.65, 0.67));
  assert.equal(uncertain?.restrictLooseRecall, true);
  assert.deepEqual(companionContext(store, "Проснулась среди ночи.", undefined, [], [], uncertain, true).notes, []);
});

test("Gemini requires a private route and one independent vector per input", async () => {
  const embedding = Array.from({ length: diaryGeminiDimensions }, () => 1);
  const result = await embedDiaryGemini(["a", "b"], "passage", "test-key", async (input, init) => {
    assert.equal(input, "https://api.aitunnel.ru/v1/embeddings");
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.input, ["title: none | text: a", "title: none | text: b"]);
    assert.equal(body.provider.data_collection, "deny");
    return Response.json({ data: [{ index: 1, embedding }, { index: 0, embedding }] });
  });
  assert.equal(result.encoded.length, 2);
  await assert.rejects(embedDiaryGemini(["a", "b"], "query", "test-key", async () =>
    Response.json({ data: [{ index: 0, embedding }] })), /diary_gemini_count/u);
  await assert.rejects(embedDiaryGemini(["a"], "query", "test-key", async () =>
    new Response(null, { status: 503 })), /diary_gemini_http_503/u);
});

test("the external index excludes hidden notes and turns explicitly kept out of memory", () => {
  const store = emptyStore();
  store.entries.push({
    id: "hidden", body: "Этот обрывок не входит в дневник.", date, createdAt: at, updatedAt: at, source: "bot",
    tags: [], feelings: [], companionVisibility: "context",
  });
  const turns = [{ messageId: 1, user: "Не запоминай эту часть разговора.", reply: "Хорошо." },
    { messageId: 2, user: "Я переделала презентацию.", reply: "Что помогло собраться?" }];
  const sources = diarySearchSources(store, [], turns, true);
  assert.deepEqual(sources.map(source => source.id), ["2"]);
});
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
