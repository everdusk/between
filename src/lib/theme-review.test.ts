import assert from "node:assert/strict";
import { it } from "node:test";
import { matchReviewOwner } from "./review-owner";
import {
  applyReviewVerdict,
  archivedForEntry,
  checkInTopic,
  readReview,
  recordReview,
  reviewChangeId,
  reviewFacts,
  reviewPdfText,
  reviewReportStamps,
  unreviewedChanges,
  verifyReview,
  visibleDiscussedTopic,
  visiblePilotTopic,
} from "./theme-review";
import { addManualTheme, dismissTheme, discussTheme, modelRequestStamp, type JudgeVerdict } from "./themes";
import { emptyStore, type JournalEntry } from "./types";
import { mergeStores } from "./journal-api";
import { normalizeStore } from "./migrate";

const theme = addManualTheme(
  [],
  "Ошибки на работе",
  "2026-10-20",
  "2026-10-20T12:00:00Z",
)[0];
const note = (id: string, date: string, body: string): JournalEntry => ({
  id,
  date,
  createdAt: date + "T12:00:00Z",
  updatedAt: date + "T12:00:00Z",
  body,
  feelings: [],
  tags: [],
  source: "app",
});
const old = note("old", "2026-10-20", "Я боялась ошибиться.");
const fresh = note("new", "2026-11-23", "После ошибки я вернулась к задаче.");
const other = note("other", "2026-11-23", "Мы поссорились с подругой.");

it("keeps removed topics out of Discussed even when they were previously discussed or resolved", () => {
  const closedAt = "2026-11-03T08:00:00Z";
  const removedAt = "2026-11-24T08:00:00Z";
  const discussed = discussTheme([theme], theme.id, true, closedAt)[0];
  const resolved = recordReview(theme, {
    id: "resolution",
    kind: "resolved",
    text: "Я поговорила с командой.",
    at: closedAt,
  });
  assert.equal(visibleDiscussedTopic(discussed, true), true);
  assert.equal(visibleDiscussedTopic(resolved, true), true);
  assert.equal(visibleDiscussedTopic(resolved), false);
  assert.equal(visiblePilotTopic(resolved), true);

  const removed = [theme, discussed, resolved].map(item => dismissTheme([item], item.id, removedAt)[0]);
  const persisted = normalizeStore({ ...emptyStore(), themes: removed })!.themes;
  assert.equal(persisted.length, 3);
  for (const item of persisted) {
    assert.equal(item.dismissedAt, removedAt);
    assert.equal(visibleDiscussedTopic(item, true), false);
    assert.equal(visiblePilotTopic(item), false);
    assert.equal(archivedForEntry(item, fresh), false);
  }
  const olderRemoval = { ...removed[1], dismissedAt: undefined };
  assert.equal(visibleDiscussedTopic(olderRemoval, true), false);
  assert.equal(visiblePilotTopic(olderRemoval), false);
});
it("enrols just the signed owner and keeps the original numeric identity after a handle changes", async () => {
  let id: string | null = null;
  const ledger = {
    read: async () => id,
    bind: async (candidate: string) => {
      id ??= candidate;
    },
  };
  const actor = {
    telegramUserId: 1,
    telegramUsername: "aliatorovskaia",
    messenger: "telegram" as const,
  };
  assert.equal(
    await matchReviewOwner({ ...actor, messenger: "web" }, ledger),
    false,
  );
  assert.equal(
    await matchReviewOwner({ ...actor, telegramUsername: "someone" }, ledger),
    false,
  );
  assert.equal(await matchReviewOwner(actor, ledger), true);
  assert.equal(
    await matchReviewOwner({ ...actor, telegramUserId: 2 }, ledger),
    false,
  );
  assert.equal(
    await matchReviewOwner(
      { ...actor, messenger: "web", telegramUsername: "newname" },
      ledger,
    ),
    true,
  );
  assert.equal(
    await matchReviewOwner({ ...actor, telegramUserId: null }, ledger),
    false,
  );
  assert.equal(
    await matchReviewOwner(actor, {
      ...ledger,
      read: async () => {
        throw Error();
      },
    }),
    false,
  );
});
it("requires an answer to archive, snoozes Yes for fourteen days, and preserves reflections through sync", () => {
  assert.equal(checkInTopic([theme], "2026-11-03")?.id, theme.id);
  const at = "2026-11-03T08:00:00Z";
  const yes = recordReview(theme, { id: "yes", kind: "still", at });
  assert.equal(yes.status, "active");
  assert.equal(checkInTopic([yes], "2026-11-16"), undefined);
  assert.equal(checkInTopic([yes], "2026-11-17")?.id, theme.id);
  assert.equal(
    recordReview(theme, { id: "no", kind: "resolved", text: "  ", at }),
    theme,
  );
  const archived = recordReview(theme, {
    id: "no",
    kind: "resolved",
    text: "Я поговорила с командой.",
    at,
  });
  assert.equal(archived.dismissed, true);
  assert.equal(archived.status, "archived");
  const merged = mergeStores(
    { ...emptyStore(), themes: [archived] },
    { ...emptyStore(), themes: [yes] },
  );
  assert.deepEqual(
    normalizeStore(merged)
      ?.themes[0].review?.map((e) => e.id)
      .sort(),
    ["no", "yes"],
  );
});
it("returns archived topics only for new, evidenced recurrences and keeps a positive example in the archive", () => {
  const archived = dismissTheme([theme], theme.id, "2026-11-01T10:00:00Z")[0];
  const state = {
    themes: [{ ...archived, outcome: "Я поговорила с командой." }],
    links: [],
  };
  const verdict: JudgeVerdict = {
    matchTheme: theme.id,
    newTheme: null,
    confidence: 0.94,
    intensity: 8,
    quote: fresh.body,
    reason: "",
    relevant: true,
    archiveRelation: "returned",
  };
  assert.equal(
    applyReviewVerdict(state, old, { ...verdict, quote: old.body }).touchedId,
    null,
  );
  assert.equal(
    applyReviewVerdict(state, fresh, { ...verdict, quote: "выдумка" }).state,
    state,
  );
  assert.equal(
    applyReviewVerdict(state, fresh, { ...verdict, archiveRelation: undefined })
      .state,
    state,
  );
  const improved = applyReviewVerdict(state, fresh, {
    ...verdict,
    archiveRelation: "improved",
  }).state;
  assert.equal(improved.themes[0].status, "archived");
  assert.equal(improved.links[0].entryId, fresh.id);
  const returned = applyReviewVerdict(state, fresh, verdict).state;
  assert.equal(returned.themes[0].status, "active");
  assert.equal(returned.themes[0].dismissed, false);
  assert.equal(returned.themes[0].dismissedAt, undefined);
  assert.equal(returned.themes[0].review?.[0].text, state.themes[0].outcome);
});
it("keeps independent entries in scope and rejects a fabricated comparison or reversed chronology", () => {
  const links = [old, fresh].map((e) => ({
    themeId: theme.id,
    entryId: e.id,
    confidence: 1,
  }));
  const facts = reviewFacts(
    [old, fresh, other],
    [fresh, other],
    [theme],
    links,
    theme,
  );
  assert.deepEqual(facts.notes.map((n) => n.id).sort(), [
    "new",
    "old",
    "other",
  ]);
  const change = {
    theme: theme.id,
    before: old.id,
    after: fresh.id,
    beforeQuote: old.body,
    afterQuote: fresh.body,
    text: "После ошибки вы вернулись к задаче.",
    question: "Что помогло вернуться?",
  };
  const report = readReview(
    JSON.stringify({
      lines: [
        { entries: ["other"], text: other.body },
        { entries: ["invented"], text: "нет" },
      ],
      changes: [
        change,
        { ...change, before: "other" },
        { ...change, before: "new", after: "old" },
      ],
      question: "Всё ещё тревожит?",
    }),
    facts,
  )!;
  assert.deepEqual(report.changes, [change]);
  assert.equal(report.lines.length, 1);
});

it("summarizes only a legacy answer linked to the exact observation and preserves completed summaries in sync", () => {
  const ids = { theme: theme.id, before: old.id, after: fresh.id };
  const links = [old, fresh].map(entry => ({ themeId: theme.id, entryId: entry.id, confidence: 1 }));
  const answer = { id: reviewChangeId(old.id, fresh.id) + ":tg:23", kind: "note" as const, at: fresh.createdAt,
    entryId: fresh.id, beforeId: old.id, text: "Может быть, потому что я заранее попросила коллегу помочь." };
  const observed = recordReview(theme, { id: "observed", kind: "observed", at: fresh.createdAt,
    entryId: fresh.id, beforeId: old.id, question: "Что помогло вернуться?" });
  const answered = recordReview(observed, answer);
  const change = { ...ids, beforeQuote: old.body, afterQuote: fresh.body,
    text: "В этот раз удалось вернуться к задаче.", question: "Что помогло вернуться?",
    conclusion: "Возможно, помогло заранее попросить коллегу о помощи." };
  const output = JSON.stringify({ lines: [], changes: [change] });
  const factsFor = (topic: typeof theme) => reviewFacts([old, fresh], [fresh], [topic], links);
  assert.deepEqual(factsFor(answered).answeredChanges, [{ ...ids, question: change.question, answer: answer.text }]);
  assert.deepEqual(readReview(output, factsFor(answered))?.changes, [change]);
  assert.equal(readReview(output, factsFor(observed))?.changes[0].conclusion, undefined);
  const beforeAnswer = reviewReportStamps("week", "ru", factsFor(observed));
  const withAnswer = factsFor(answered);
  const afterAnswer = reviewReportStamps("week", "ru", { ...withAnswer, notes: [...withAnswer.notes].reverse() });
  assert.equal(afterAnswer.evidence, beforeAnswer.evidence);
  assert.notEqual(afterAnswer.full, beforeAnswer.full);
  const summarized = recordReview(observed, { ...answer, text: change.conclusion, success: change.text, sourceMessageIds: [23] });
  assert.deepEqual(factsFor(summarized).answeredChanges, [{ ...ids, question: change.question, answer: change.conclusion }]);
  const merged = mergeStores({ ...emptyStore(), themes: [summarized] }, { ...emptyStore(), themes: [answered] });
  assert.equal(merged.themes[0].review?.find(event => event.id === answer.id)?.text, change.conclusion);
});

it("keeps a title-free success with two real quotes and rejects an old or fabricated success", () => {
  const links = [old, fresh].map(entry => ({ themeId: theme.id, entryId: entry.id, confidence: 1 }));
  const facts = reviewFacts([old, fresh], [fresh], [theme], links);
  const change = {
    theme: theme.id, before: old.id, after: fresh.id, beforeQuote: old.body, afterQuote: fresh.body,
    question: "Что помогло вернуться к задаче?", text: "Вы вернулись к задаче после ошибки.",
  };
  const wrap = (changes: unknown[]) => JSON.stringify({
    lines: [{ entries: [fresh.id], text: change.text }], changes,
  });
  assert.deepEqual(readReview(wrap([
    { ...change, beforeQuote: undefined },
    { ...change, afterQuote: "Я уверена в себе" },
    { ...change, text: "Успехи" },
  ]), facts)?.changes, []);
  const raw = wrap([{ ...change, text: "## Успехи\n**Успехи**: " + change.text + "\n## Успехи" }]);
  assert.deepEqual(readReview(raw, facts), { lines: [], changes: [change], question: "" });
  const saved = { stamp: reviewReportStamps("week", "ru", facts).full, text: raw };
  assert.ok(reviewPdfText(saved, facts, [theme], "Успехи", "week", "ru").startsWith("Успехи\n\n" + change.text));
  assert.equal(reviewPdfText(saved, { ...facts, checkIn: theme.id }, [theme], "Успехи", "week", "ru"), "");
  const legacy = { ...saved, text: wrap([{ ...change, afterQuote: undefined }]) };
  assert.ok(!reviewPdfText(legacy, facts, [theme], "Успехи", "week", "ru").includes("Успехи"));
});

it("deduplicates the same improvement across themes and respects a saved dismissal", () => {
  const alternate = note("earlier", "2026-10-28", "После ошибки я отложила работу.");
  const later = note("latest", "2026-11-24", "Я спокойно закончила работу, хотя допустила ошибку.");
  const sibling = { ...theme, id: "sibling", title: "Тревога из-за ошибок", lastSeen: fresh.date };
  const links = [old, alternate, fresh, later].flatMap(entry =>
    [theme, sibling].filter(t => t.id === theme.id || entry.id !== later.id)
      .map(t => ({ themeId: t.id, entryId: entry.id, confidence: 1 })),
  );
  const facts = reviewFacts([old, alternate, fresh, later], [fresh, later], [theme, sibling], links);
  // Shared before entries can be present in both topics. The visible event remains singular.
  const change = {
    theme: theme.id, before: alternate.id, after: fresh.id, beforeQuote: alternate.body, afterQuote: fresh.body,
    text: "В этот раз удалось вернуться к работе после ошибки.", question: "Что помогло вернуться?",
  };
  const separate = { ...change, after: later.id, afterQuote: later.body, text: "Вы закончили работу спокойно." };
  const raw = JSON.stringify({ lines: [], changes: [
    change,
    { ...change, theme: sibling.id, text: "Вы продолжили работу после ошибки." },
    separate,
  ] });
  const report = readReview(raw, facts)!;
  assert.deepEqual(report.changes, [change, separate]);
  const seen = recordReview(sibling, {
    id: reviewChangeId(old.id, fresh.id) + ":seen", kind: "seen", at: fresh.createdAt,
    entryId: fresh.id, beforeId: old.id, afterQuote: fresh.body,
  });
  assert.deepEqual(unreviewedChanges(report.changes, [theme, seen]), [separate]);
  const saved = { stamp: reviewReportStamps("week", "ru", facts).full, text: raw };
  const pdf = reviewPdfText(saved, facts, [theme, seen], "Успехи", "week", "ru");
  assert.ok(pdf.includes(separate.text));
  assert.ok(!pdf.includes(change.text));
});

it("keeps distinct changes from a journal entry that mentions two themes", () => {
  const sibling = { ...theme, id: "help", title: "Просьбы о помощи" };
  const before = { ...old, body: old.body + " Промолчала, хотя нужна была помощь.", createdAt: fresh.createdAt };
  const after = { ...fresh, body: fresh.body + " И попросила помощи." };
  const links = [before, after].flatMap(entry => [theme, sibling]
    .map(t => ({ themeId: t.id, entryId: entry.id, confidence: 1 })));
  const facts = reviewFacts([before, after], [after], [theme, sibling], links);
  const base = { before: before.id, after: after.id, question: "Что помогло?" };
  const work = { ...base, theme: theme.id, beforeQuote: old.body, afterQuote: fresh.body, text: "Вернулись к работе после ошибки." };
  const ask = { ...base, theme: sibling.id, beforeQuote: "Промолчала, хотя нужна была помощь.", afterQuote: "попросила помощи", text: "Удалось попросить помощи." };
  const report = readReview(JSON.stringify({ lines: [], changes: [work, ask] }), facts)!;
  assert.deepEqual(report.changes, [work, ask]);
  // An answer to a change is keyed by its theme and note pair.
  const samePair = readReview(JSON.stringify({ lines: [], changes: [work, { ...ask, theme: theme.id }] }), facts);
  assert.deepEqual(samePair?.changes, [work]);
  const seen = recordReview(theme, {
    id: reviewChangeId(before.id, after.id) + ":seen", kind: "seen", at: after.createdAt,
    entryId: after.id, beforeId: before.id, afterQuote: work.afterQuote,
  });
  assert.deepEqual(unreviewedChanges(report.changes, [seen, sibling]), [ask]);
  assert.deepEqual(unreviewedChanges([{ ...ask, theme: theme.id }], [seen]), []);
});

it("withholds unapproved progress despite real quotations and keeps unrelated observations", async () => {
  const worse = { ...fresh, body: "После ошибки опять всё бросила." };
  const links = [old, worse].map(entry => ({ themeId: theme.id, entryId: entry.id, confidence: 1 }));
  const facts = reviewFacts([old, worse, other], [worse, other], [theme], links);
  const lines = [{ text: other.body, entries: [other.id] }];
  const claim = {
    theme: theme.id, before: old.id, after: worse.id, beforeQuote: old.body, afterQuote: worse.body,
    text: "После ошибки вы вернулись к задаче.", question: "Что помогло вернуться?",
  };
  const text = JSON.stringify({ lines, changes: [claim] });
  const result = await verifyReview(text, facts, async input => {
    assert.deepEqual(JSON.parse(input), { lines: [{ index: 0, text: other.body, notes: [other.body] }], changes: [{
      index: 0, before: old.body, after: worse.body, beforeQuote: old.body, afterQuote: worse.body,
      text: claim.text, question: claim.question,
    }] });
    return '{"approvedLines":[0],"approved":[]}';
  });
  assert.deepEqual(result, { checked: true, report: { lines, changes: [], question: "" } });
  assert.deepEqual(await verifyReview(text, facts, async () => { throw Error("offline"); }),
    { checked: false, report: { lines: [], changes: [], question: "" } });
  assert.deepEqual(await verifyReview(text, facts, async () => '{"approvedLines":[0],"approved":["0",1]}'), { ...result, checked: false });
  const genuine = { ...claim, afterQuote: fresh.body };
  const validFacts = reviewFacts([old, fresh, other], [fresh, other], [theme], links);
  const verified = await verifyReview(JSON.stringify({
    lines, changes: [{ ...genuine, text: "Вы полностью избавились от страха ошибок." }, genuine],
  }), validFacts, async () => '{"approvedLines":[0],"approved":[1]}');
  assert.deepEqual(verified?.report.changes, [genuine]);
});

it("keeps explicitly noticed progress from one real note and preserves the answer and dismissal", async () => {
  const entry = {
    ...fresh,
    body: "Небольшой прогресс. Сегодня совсем чуть-чуть волновалась, ожидая оценку задания.",
  };
  const link = { entryId: entry.id, themeId: theme.id, confidence: 1 };
  const facts = reviewFacts([entry], [entry], [theme], [link]);
  const change = {
    theme: theme.id, before: null, after: entry.id, beforeQuote: null, afterQuote: entry.body,
    text: "В этот раз вы меньше волновались, пока ждали оценку задания.",
    question: "Что помогло спокойнее ждать оценки?",
  };
  const output = (changes: unknown[]) => JSON.stringify({ lines: [], changes });
  let candidates: unknown;
  const checked = await verifyReview(output([change]), facts, async input => {
    candidates = JSON.parse(input);
    return '{"approved":[0]}';
  });
  assert.deepEqual(candidates, { lines: [], changes: [{ index: 0, before: null, beforeQuote: null, after: entry.body,
    afterQuote: entry.body, text: change.text, question: change.question }] });
  assert.deepEqual(checked?.report.changes, [change]);
  assert.deepEqual(readReview(output([{ ...change, beforeQuote: undefined }]), facts)?.changes, []);
  assert.deepEqual(readReview(output([{ ...change, afterQuote: "Я перестала бояться оценок" }]), facts)?.changes, []);
  const neutral = { ...entry, body: "Сегодня ждала оценку задания. Чувствовала себя спокойно." };
  const neutralFacts = reviewFacts([neutral], [neutral], [theme], [link]);
  const rejected = await verifyReview(output([{ ...change, afterQuote: neutral.body }]), neutralFacts, async () => '{"approved":[]}');
  assert.deepEqual(rejected?.report.changes, []);
  const saved = { stamp: reviewReportStamps("week", "ru", facts).full, text: JSON.stringify(checked?.report) };
  assert.equal(reviewPdfText(saved, facts, [theme], "Успехи", "week", "ru"), "Успехи\n\n" + change.text + " (" + entry.date + ")");
  const id = reviewChangeId(null, entry.id);
  const observed = recordReview(theme, { id: "observed::" + entry.id, kind: "observed", at: entry.createdAt, entryId: entry.id });
  const answered = recordReview(observed, { id, kind: "note", at: entry.createdAt, entryId: entry.id,
    text: "Я знала, что хорошо подготовила работу." });
  const updatedFacts = reviewFacts([entry], [entry], [answered], [link]);
  assert.equal(updatedFacts.answeredChanges?.[0].answer, "Я знала, что хорошо подготовила работу.");
  assert.equal(updatedFacts.answeredChanges?.[0].before, null);
  const seen = recordReview(answered, { id: id + ":seen", kind: "seen", at: entry.createdAt, entryId: entry.id });
  assert.deepEqual(unreviewedChanges([change], [seen]), []);
});

it("checks weekly topics even without successes, keeping meaningful one-off topics and allowing an empty week", async () => {
  const mundane = note("detail", fresh.date, "Уточнила, что собака мальчик.");
  const pleasant = note("tidy", fresh.date, "Порадовалась, что на кухне чисто.");
  const doubt = note("doubt", fresh.date, "Сдала работу и защитила идею, а гордости нет. Почему я всё считаю мелочью?");
  const current = [mundane, pleasant, doubt];
  const facts = reviewFacts(current, current, [], []);
  const lines = [
    { text: "Уточнили пол собаки.", entries: [mundane.id] },
    { text: "Порадовались чистой кухне.", entries: [pleasant.id] },
    { text: "Трудно порадоваться за себя даже после удачной защиты.", entries: [doubt.id] },
    { text: "Совсем другая тема", entries: [old.id] },
  ];
  const raw = JSON.stringify({ lines, changes: [] });
  const verified = await verifyReview(raw, facts, async input => {
    assert.deepEqual(JSON.parse(input), { lines: lines.slice(0, 3).map((line, index) => ({
      index, text: line.text, notes: [current[index].body],
    })), changes: [] });
    return '{"approvedLines":[2],"approved":[]}';
  });
  assert.deepEqual(verified, { checked: true, report: { lines: [lines[2]], changes: [], question: "" } });
  assert.deepEqual(await verifyReview(raw, facts, async () => '{"approvedLines":[],"approved":[]}'),
    { checked: true, report: { lines: [], changes: [], question: "" } });
  assert.deepEqual(await verifyReview(raw, facts, async () => '{"approvedLines":[99],"approved":[]}'),
    { checked: false, report: { lines: [], changes: [], question: "" } });
});

it("regenerates old weekly topics and keeps previously checked successes for the same entries", () => {
  const links = [old, fresh].map(entry => ({ themeId: theme.id, entryId: entry.id, confidence: 1 }));
  const facts = reviewFacts([old, fresh, other], [fresh, other], [theme], links);
  const change = {
    theme: theme.id, before: old.id, after: fresh.id, beforeQuote: old.body, afterQuote: fresh.body,
    question: "Что помогло вернуться?", text: "Вы вернулись к работе после ошибки.",
  };
  const { evidence, full } = reviewReportStamps("week", "ru", facts);
  const legacy = evidence + modelRequestStamp("a", "", 0, "[]");
  assert.notEqual(legacy, full);
  const text = JSON.stringify({ lines: [{ entries: [other.id], text: other.body }], changes: [change] });
  assert.equal(reviewPdfText({ stamp: legacy, text }, facts, [theme], "Успехи", "week", "ru"),
    "Успехи\n\n" + change.text + " (" + old.date + " → " + fresh.date + ")");
});
