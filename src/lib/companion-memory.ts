import { applyReviewVerdict, readReview, recordReview, reviewChangeAnswer, reviewChangeId, visiblePilotTopic } from "./theme-review";
import { entriesForTheme, judgeStamp, mergeThemes } from "./themes";
import type { JournalEntry, SessionTheme, TherapyStore } from "./types";
import { PICKER_FEELINGS, type Feeling } from "./types";
import type { Intake } from "./companion-intake";
import type { TesterInstructions } from "./companion-training";
import { hasAddressEvidence, type AddressGender } from "./companion-address";
import { cleanGeneratedReply, companionDisplayText } from "./companion-reply";
import { moodCheckinReply } from "./mood-checkin";
import { addDays } from "./dates";
import { readPersonalUpdates, type PersonalMemory, type PersonalRuleQuestion } from "./companion-personal-memory";
import type { ReflectionThread } from "./companion-flow";
import type { DiarySearchMatches } from "./companion-diary-search";
import { diaryRecallSubject, diarySearchSubject, diaryTerms } from "./diary-search-terms";
import type { ExchangeTags } from "./companion-memory-tags";
import type { CompanionSafetyState } from "./companion-safety";
import { companionEntryMessageId, declinesDiaryMemory, isCompanionDialogueFragment, visibleJournal, visibleJournalEntry } from "./companion-diary-entry";
import { conflictsWithDiarySubject } from "./diary-search-subject";
import { asksAboutAssignment, assignmentNumbers, assignmentOutcomeWitnesses, assignmentRevisionQuestion, continuesAssignmentReturn, namedAssignmentNumber, reportedFirstPersonClauses } from "./companion-assignment-recall";
import { eventSubjectTerms, namedEventOrdinal, reportsExplicitEventOutcome } from "./companion-event-status";

export type CompanionTurn = {
  authorTask?: "draft" | "review_draft";
  rehearsal?: true;
  deliveredMethods?: string[];
  startedNewContext?: true;
  trialTurn?: true;
  trialService?: true;
  trialResetBefore?: true;
  trialBoundary?: true;
  breakupConversation?: boolean;
  sticker?: import("./companion-stickers").BetweenSticker;
  offeredConversationChoice?: true;
  stoppedExploring?: true;
  user: string;
  reply: string;
  progressQuestion?: string;
  topicId?: string | null;
  messageId?: number;
  at?: string;
  searchable?: boolean;
  recalledMessageIds?: number[];
  tags?: ExchangeTags;
  retryOf?: string;
  replyTo?: { author: "assistant" | "user"; text: string; messageId?: number };
};
type Turn = CompanionTurn;
export function currentConversationTurns(recent: CompanionTurn[], reference?: number) {
  const start = recent.findLastIndex(turn => turn.startedNewContext);
  if (start < 1 || (reference && recent.slice(0, start).some(turn => turn.messageId === reference))) return recent;
  return recent.slice(start);
}
type ConversationNote = Pick<JournalEntry, "id" | "updatedAt">;
export type CompanionState = {
  diaryBatch?: import("./companion-diary-episodes").DiaryBatch;
  diaryPrivateAt?: string;
  // Encrypted alongside the session, never sent to the planner. Superseded
  // on the next turn or forgotten with any exchange it could depend on.
  pendingDelivery?: { messageId: number; turn: CompanionTurn; introductory?: boolean; diary?: { turn: import("./companion-diary-episodes").DiaryTurn; owner:string; epoch:string }; reflections?: ReflectionThread[];
    followUp?: CompanionState["followUp"] };
  episodeStyle?: "default" | "no_advice";
  noQuestions?: boolean;
  testerInstructions?: TesterInstructions;
  name?: string;
  nameMessageId?: number;
  personalMemory?: PersonalMemory;
  personalRuleQuestion?: PersonalRuleQuestion;
  moodHistoryPendingAt?: string;
  address?: string;
  gender?: AddressGender;
  genderSource?: "request" | "self";
  intake?: Intake;
  recent: Turn[];
  pastExchanges?: Turn[];
  lastExchangeId?: number;
  safety?: CompanionSafetyState;
  reflections?: ReflectionThread[];
  followUp?: { text: string; due: string; messageId?: number; plannedAt?: string };
  conversation?: { lastTurnAt: string; notes: ConversationNote[] };
};

const exchangeMemoryLimit = 240;

/** A withdrawal also applies after the diary worker has consumed its queue.
 * Keep the immediate conversational context, never promote it to later recall. */
export function withdrawRecall(state: CompanionState, text: string, target?: number, linked = false) {
  const all = /(?:весь|всю|ничего|разговор|переписк|истори[юи]|тему)/iu.test(text);
  const standalone = /(?:это|предыдущ|прошл|последн)/iu.test(text) ||
    /(?:записывай|сохраняй|запоминай|для дневника)[.!?… ]*$/iu.test(text.trim());
  const ids = new Set<number>();
  if (target) ids.add(target);
  if (all) {
    for (const t of currentConversationTurns([...state.pastExchanges ?? [], ...state.recent])) {
      if (t.messageId) ids.add(t.messageId);
    }
  } else if (!linked && !target && standalone) {
    const previous = state.recent.at(-1)?.messageId;
    if (previous) ids.add(previous);
  }
  if (state.diaryBatch) {
    if (all || (!target && (standalone || linked))) delete state.diaryBatch;
    else state.diaryBatch.turns = state.diaryBatch.turns.filter(t => !ids.has(t.id));
  }
  if (!ids.size) return;
  for (const t of [...state.pastExchanges ?? [], ...state.recent]) {
    if (!t.messageId) continue;
    if (t.recalledMessageIds?.some(id => ids.has(id)) || ids.has(t.replyTo?.messageId ?? 0) ||
        ids.has(t.tags?.confirmed?.exchangeId ?? 0)) ids.add(t.messageId);
    if (ids.has(t.messageId)) {
      t.searchable = false;
      delete t.tags;
    }
  }
  if (state.pastExchanges) state.pastExchanges = searchableCompanionTurns({ recent: state.pastExchanges });
  if (state.personalMemory) state.personalMemory = state.personalMemory.filter(m =>
    !ids.has(m.messageId) && !ids.has(m.requestMessageId ?? 0) && !ids.has(m.scopeMessageId ?? 0));
  if (state.reflections) state.reflections = state.reflections.filter(t => !t.sourceIds.some(id => ids.has(id)));
  if (ids.has(state.followUp?.messageId ?? 0)) delete state.followUp;
}

export function searchableCompanionTurns(state?: Pick<CompanionState, "recent" | "pastExchanges"> | null) {
  const turns = [...state?.pastExchanges ?? [], ...state?.recent ?? []];
  return [...new Map(turns.flatMap(turn => turn.messageId && turn.searchable !== false && !turn.retryOf &&
    !declinesDiaryMemory(turn.user) && turn.user.trim() && turn.reply.trim()
    ? [[turn.messageId, turn] as const] : [])).values()].slice(-exchangeMemoryLimit);
}

export function appendCompanionTurn(state: CompanionState, turn: Turn, keepHistory: boolean, windowSize = 6) {
  state.recent = [...state.recent, turn];
  // The ten paid-for turns and the introduction fit exactly. Evict a
  // non-delivery or a free lookup first, never a topic/privacy boundary.
  if (windowSize > 6 && state.recent.length > windowSize) {
    const extra = state.recent.slice(0, -1).findIndex(t => (t.trialService || !t.reply) &&
      !t.trialResetBefore && !t.trialBoundary && !t.startedNewContext && !t.stoppedExploring &&
      !t.offeredConversationChoice && !declinesDiaryMemory(t.user));
    if (extra !== -1) {
      const removed = state.recent.splice(extra, 1);
      if (keepHistory) state.pastExchanges = searchableCompanionTurns({ pastExchanges: state.pastExchanges, recent: removed });
    }
  }
  trimCompanionHistory(state, keepHistory, windowSize);
}

export function trimCompanionHistory(state: CompanionState, keepHistory: boolean, windowSize = 6) {
  const recent = state.recent;
  if (keepHistory && recent.length > windowSize) {
    state.pastExchanges = searchableCompanionTurns({ pastExchanges: state.pastExchanges, recent: recent.slice(0, -windowSize) });
  }
  state.recent = recent.slice(-windowSize);
}

export function recentCompanionNotes(
  state: CompanionState,
  at: string,
): ConversationNote[] {
  const conversation = state.conversation;
  return conversation &&
    Date.parse(at) - Date.parse(conversation.lastTurnAt) < 30 * 60_000
    ? conversation.notes
    : [];
}

/** The first turn after a check-in can be a short answer to the mood prompt. */
export function recentMoodCheckin(store: TherapyStore, state: CompanionState, at: string) {
  const now = Date.parse(at);
  const since = Math.max(now - 30 * 60_000, Date.parse(state.conversation?.lastTurnAt ?? "") || 0);
  let latest: JournalEntry | undefined;
  for (const entry of store.entries) {
    if (entry.source !== "checkin" || !entry.feelings.length || store.droppedEntryIds?.includes(entry.id)) continue;
    const updated = Date.parse(entry.updatedAt);
    if (updated > since && updated <= now && (!latest || updated > Date.parse(latest.updatedAt))) latest = entry;
  }
  const feeling = latest?.feelings[0];
  if (!feeling) return;
  // The callback edits the Telegram poll, so its reply is absent from chat-turn history.
  return { feeling, botReplyRu: feeling === "тяжело" ? undefined : moodCheckinReply("ru", feeling) };
}

/** Dated evidence for the reply, including mood-only days that text retrieval misses. */
export function companionWeek(store: TherapyStore, today: string) {
  const firstDay = addDays(today, -6);
  const deleted = new Set(store.droppedEntryIds);
  const days = new Map<string, { feelings: Set<Feeling>; note?: JournalEntry; observations?: JournalEntry[] }>();
  for (const entry of store.entries) {
    if (entry.date < firstDay || entry.date > today || deleted.has(entry.id) || !visibleJournalEntry(entry)) continue;
    if (!entry.feelings.length && !entry.body.trim()) continue;
    const day = days.get(entry.date) ?? { feelings: new Set<Feeling>(), note: undefined, observations: [] as JournalEntry[] };
    if (entry.source !== "bot") for (const feeling of entry.feelings) day.feelings.add(feeling);
    if (entry.source === "bot" && entry.conversationMood && entry.body.includes(entry.conversationMood))
      (day.observations ??= []).push(entry);
    if (entry.body.trim() && (!day.note || entry.createdAt > day.note.createdAt)) day.note = entry;
    days.set(entry.date, day);
  }
  if (!days.size) return;
  const dated = [...days].sort(([a], [b]) => b.localeCompare(a));
  return {
    from: firstDay, through: today,
    days: dated.map(([date, day]) => ({ date, feelings: [...day.feelings],
      ...(day.observations?.length && { fromConversation: day.observations.sort((a,b) =>
        a.createdAt.localeCompare(b.createdAt)).slice(-4).map(e => e.conversationMood) }) })),
    excerpts: dated.flatMap(([date, day]) => day.note ? [{ date, text: day.note.body.trim().slice(0, 220) }] : []).slice(0, 3),
  };
}

const dreamWord = /^(?:сны|снов|снам|снах|снами|сновиден[а-я]*|(?:при)?сн(?:ится|ятся|ился|илась|илось|ились|иться))$/u;
const dreamCue = /(?<![а-я])(?:во сне|сны|снов|снах|сновиден[а-я]*|(?:при)?сн(?:ится|ятся|ился|илась|илось|ились|иться)|(?:тревожный|страшный|неприятный|странный) сон)(?![а-я])/iu;
const recurringDream = /(?<![а-я])(?:опять|снова|постоянно|часто|не впервые|не первый раз)\s+(?:мне\s+)?(?:при)?сн/iu;

const fatigueComplaint = /(?<!\p{L})(?:уста(?:л[аи]?|ю|лость|лости|лостью)|утомляюсь|вымотал(?:ась|ся)|разбит(?:а|ая|ый)|вялость|сонливость|обессилен[а]?|(?:нет|мало|совсем без|никаких) сил|сил (?:совсем |вообще )?нет|еле (?:жива[я]?|встаю)|не высыпаюсь)(?!\p{L})/iu;
const sleepWords = /(?<!\p{L})(?:сон|сном|сна|сплю|спал[аи]?|спать|проспал[аи]?|отсыпаюсь|выспал(?:ась|ся)|высыпаюсь|бессонниц\p{L}*|(?:просыпа|засыпа)\p{L}*|кошмар(?:ы|ов|ами|а)?)(?!\p{L})/iu;

/** Source excerpts for a possible connection, never a diagnosis or a new saved fact. */
export function sleepHistoryForFatigue(store: TherapyStore, message: string, today: string, turns: Turn[] = [], fatigueCard = false) {
  if ((!fatigueCard && !fatigueComplaint.test(message) && !/(?:не могу|тяжело) (?:встать|проснуться)/iu.test(message)) ||
      declinesDiaryMemory(message) || /(?:не (?:вспоминай|напоминай)|не хочу (?:говорить|обсуждать).{0,24}(?:сон|сны|кошмар))/iu.test(message)) return;
  if (!fatigueCard && /(?:устал[аи]? от|(?:подруга|друг|дочь|сын|мама|папа|он|она) (?:очень |сильно )?устал)/iu.test(message)) return;
  const since = addDays(today, -90);
  const deleted = new Set(store.droppedEntryIds);
  const related = (text: string) => dreamCue.test(text) || sleepWords.test(text);
  const entries = store.entries.filter(e => e.date >= since && e.date <= today && !deleted.has(e.id) &&
    visibleJournalEntry(e) && !declinesDiaryMemory(e.body) && related(e.body))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  if (!entries.length) return;
  // Keep the latest evidence as well as a specific dream, even when other sleep notes are newer.
  const dream = entries.find(e => dreamCue.test(e.body) || /кошмар/iu.test(e.body));
  const duration = entries.find(e => /(?:долго сплю|много сплю|сплю (?:слишком )?(?:много|долго)|час(?:а|ов)? (?:сна|сплю)|(?:сплю|проспал[аи]?|спал[аи]?) [^.!?\n]{0,20}час)/iu.test(e.body));
  const priority = [entries[0], dream, duration, ...entries.slice(0, 3)];
  const selected = [...new Set(priority.filter(e => e !== undefined))].slice(0, 3);
  const excerpt = (text: string) => {
    const sentences = text.match(/[^.!?…\n]+[.!?…]*/gu) ?? [];
    const index = Math.max(0, sentences.findIndex(s => dreamCue.test(s) || /кошмар/iu.test(s)));
    const relevant = sentences.filter((s, i) => related(s) ||
      (i === index + 1 && related(sentences[index]) && /(?:утр|просну|встать|пробужден)/iu.test(s))).join(" ").trim();
    const hit = relevant.search(dreamCue);
    const start = Math.max(0, (hit >= 0 ? hit : relevant.search(sleepWords)) - 120);
    return (start ? "…" : "") + relevant.slice(start, start + 450) + (relevant.length > start + 450 ? "…" : "");
  };
  return {
    entries: selected.map(e => ({ date: e.date, text: excerpt(e.body) })),
    updates: turns.filter(t => t.at && t.at.slice(0, 10) >= since && t.at.slice(0, 10) <= today && related(t.user) && !declinesDiaryMemory(t.user))
      .slice(-2).map(t => ({ at: t.at!, text: excerpt(t.user) })),
  };
}

function priorDreamExcerpt(body: string, semantic?: string) {
  if (semantic && dreamCue.test(semantic)) return semantic.slice(0, 650);
  const recurringAt = body.search(recurringDream);
  const start = Math.max(0, (recurringAt >= 0 ? recurringAt : body.search(dreamCue)) - 110);
  return body.slice(start, start + 650);
}

function words(text: string) {
  return new Set(
    (
      text
        .toLowerCase()
        .replace(/ё/g, "е")
        .match(/[а-яa-z]{3,}/g) ?? []
    )
      .filter(word => word.length >= 4 || dreamWord.test(word))
      .map(word => dreamWord.test(word) ? "сновидение" : word.slice(0, 5))
      .filter(
        (word) =>
          ![
            "сегод",
            "можно",
            "когда",
            "потом",
            "меня",
            "очень",
            "снова",
          ].includes(word),
      ),
  );
}

function topicText(text: string) {
  return " " + text.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\d]+/gu, " ").trim() + " ";
}

function namedTopics(text: string, active: SessionTheme[]) {
  const line = topicText(text);
  return active.filter(t => line.includes(topicText(t.title)));
}

function discussionTopic(active: SessionTheme[], text: string, previous?: Turn, terms = words) {
  const line = topicText(text);
  const named = namedTopics(text, active);
  const previousNames = previous ? namedTopics(previous.reply, active) : [];
  const last = previous?.topicId !== undefined ? active.find(t => t.id === previous.topicId || (previous.topicId && t.mergedIds?.includes(previous.topicId)))
    : previousNames.length === 1 ? previousNames[0] : undefined;
  if (/оставим (?:эту )?тему|сменим тему|поговорим о другом|не хочу (?:это |е[её] )?обсуждать/u.test(line)) return {};
  if (named.length === 1) return { topic: named[0] };
  if (/следующ[а-я]* тем|дальше по тем|друг[а-я]* тем[а-я]* из списка/u.test(line)
    || (last && /^(?:давай |перейдем )?к следующей$/u.test(line.trim()))) {
    const next = active[last ? active.indexOf(last) + 1 : 0];
    return { topic: next, endOfTopics: !next };
  }
  if (named.length || /(?:мои |по |все |список |какие )(?:темы|темам|тем )/u.test(line)) return {};
  if (/обсуди|поговори|вернемся к|про тему|к теме/u.test(line)) {
    const mentioned = terms(text);
    const candidates = active.filter(t => {
      const title = [...terms(t.title)];
      return title.length > 0 && title.every(w => mentioned.has(w));
    });
    return { topic: candidates.length === 1 ? candidates[0] : undefined };
  }
  return { topic: last };
}

function reviewSourcesCurrent(event: { at: string; entryId?: string; beforeId?: string }, notes: ReadonlyMap<string, JournalEntry>) {
  return [event.entryId, event.beforeId].every(id => {
    if (!id) return true;
    const note = notes.get(id);
    return note && Date.parse(note.updatedAt) <= Date.parse(event.at);
  });
}

/** Use the actual notes behind a recorded change, even if they rank below recent chat fragments. */
function relatedDiaryChanges(store: TherapyStore, text: string, matchEveryTerm = false) {
  const query = diaryTerms(text);
  if (!query.size) return [];
  const deleted = new Set(store.droppedEntryIds);
  const entries = store.entries.filter(entry => visibleJournalEntry(entry) && !deleted.has(entry.id));
  const notes = new Map(entries.map(entry => [entry.id, entry]));
  const themes = store.themes.filter(visiblePilotTopic);
  function match(theme: SessionTheme, beforeId: string | null, afterId: string, summary: string) {
    const after = notes.get(afterId);
    const before = beforeId ? notes.get(beforeId) : undefined;
    if (!summary.trim() || !after?.body.trim() || (beforeId && (!before?.body.trim() ||
      before.date > after.date || (before.date === after.date && Date.parse(before.createdAt) >= Date.parse(after.createdAt))))) return;
    const anchor = diaryTerms([theme.title, before?.body].filter(Boolean).join(" "));
    const evidence = diaryTerms(after.body);
    if (matchEveryTerm && [...query].some(term => !anchor.has(term) && !evidence.has(term))) return;
    const anchored = [...query].filter(term => anchor.has(term)).length;
    const matched = [...query].filter(term => evidence.has(term)).length;
    if (!matched && !anchored) return;
    const answer = reviewChangeAnswer(theme.review, reviewChangeId(before?.id ?? null, after.id));
    return { theme, before, after, anchored, matched, summary, explanation: answer?.text };
  }
  const changes = new Map<string, NonNullable<ReturnType<typeof match>>>();
  const pairKey = (themeId: string, before: string | null, after: string) => JSON.stringify([themeId, before, after]);
  for (const theme of themes) for (const event of theme.review ?? []) {
    if (event.kind !== "observed" || !event.entryId || !event.text) continue;
    const change = match(theme, event.beforeId ?? null, event.entryId, event.text);
    if (!change || !reviewSourcesCurrent(event, notes)) continue;
    changes.set(pairKey(theme.id, event.beforeId ?? null, event.entryId), change);
  }
  // Weekly Review can save the verified report before its separate observed-event sync completes.
  const summaries = store.weekPreps.filter(week => week.reviewSummary?.text)
    .sort((a, b) => b.weekKey.localeCompare(a.weekKey)).slice(0, 8);
  if (summaries.length) {
    const byId = new Map(themes.map(theme => [theme.id, theme]));
    const facts = {
      topics: themes.map(theme => ({id: theme.id, title: theme.title, entries: entriesForTheme(theme, entries, store.themeLinks).map(entry => entry.id)})),
      notes: entries.map(entry => ({id: entry.id, date: entry.date, at: entry.createdAt, text: entry.body, current: true})),
      checkIn: null,
    };
    for (const week of summaries) for (const saved of readReview(week.reviewSummary!.text, facts)?.changes ?? []) {
      const theme = byId.get(saved.theme);
      const key = pairKey(saved.theme, saved.before, saved.after);
      if (!theme || changes.has(key) || !reviewSourcesCurrent({at: week.updatedAt, entryId: saved.after,
        beforeId: saved.before ?? undefined}, notes)) continue;
      const change = match(theme, saved.before, saved.after, saved.text);
      if (change) changes.set(key, change);
    }
  }
  const anchoredEntries = new Set([...changes.values()].filter(change => change.anchored).map(change => change.after.id));
  return [...changes.values()].filter(change => change.anchored || !anchoredEntries.has(change.after.id))
    .sort((a, b) => (b.anchored * 2 + b.matched) - (a.anchored * 2 + a.matched) ||
    b.after.date.localeCompare(a.after.date) || b.after.createdAt.localeCompare(a.after.createdAt)).slice(0, 2);
}

const followUpOutcomeSignals = [
  /(?<!\p{L})(?<!не\s)(?:вернули|отправили|ушл[аои]?)\s+(?:(?:мне|е[её]|домашку|задание)\s+){0,2}на\s+(?:доработку|переделку)(?!\p{L})/iu,
  /(?<!\p{L})(?<!не\s)(?:дали|прислал[аи]?|получил[аи]?|пришл[аио])\s+(?:мне\s+)?(?:обратн\p{L}+\s+связь|оценк\p{L}+|результат\p{L}*|комментари\p{L}+)(?!\p{L})/iu,
  /(?<!\p{L})провер\p{L}*\s+(?:уже\s+)?(?:прошл[ао]|завершил\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})(?<!не\s)(?:принял[аи]?|одобрил[аи]?|отклонил[аи]?|проверил[аи]?)\s+(?:мне\s+)?(?:работу|задание|домашк\p{L}+|заявку)(?!\p{L})/iu,
  /(?<!\p{L})(?:работу|задание|домашк\p{L}+|заявку)\s+(?:(?:сразу|уже)\s+)?(?:приняли|одобрили|отклонили|проверили)(?!\p{L})/iu,
];

function reportsFollowUpOutcome(text: string) {
  return reportedFirstPersonClauses(text).some(sentence =>
    !/(?<!\p{L})(?:если|боюсь[ ,]+что|хочу[ ,]+чтобы|надеюсь|вдруг|не (?:знаю|уверен[аы]?|помню)|или нет|пока непонятно)(?!\p{L})/iu.test(sentence) &&
    (reportsExplicitEventOutcome(sentence) || followUpOutcomeSignals.some(pattern => pattern.test(sentence))));
}

const followUpQuestionWords = diaryTerms(`
  итоге прошла прошел прошло пройдёт прошли первая первый впервые проверка проверили проверил проверила проверят
  состоялся состоялась состоялось состоится получилось удалось удалось ли чем закончилось закончился пока уже
  получила получил получилась результат новость получилось случилось обратную обратная связь ответ дали пришёл
  тебя тебе тобой твой твою твоя твоей твоего твои вашу ваша ваше ваш вашей вашего вас вам вами пожалуйста
`);

function followUpSubject(text: string) {
  return [...new Set(eventSubjectTerms(text).filter(term => !followUpQuestionWords.has(term)))];
}

export function sameCompanionFollowUp(first: string, second: string) {
  if (namedAssignmentNumber(first) !== namedAssignmentNumber(second)) return false;
  if (!asksAboutAssignment(first) && !asksAboutAssignment(second) && namedEventOrdinal(first) !== namedEventOrdinal(second)) return false;
  const left = followUpSubject(first);
  const right = new Set(followUpSubject(second));
  return first === second || (left.length > 0 && left.length === right.size && left.every(term => right.has(term)));
}

export function readCompanionAsked(value: string | null | undefined) {
  if (!value) return null;
  try {
    const saved = JSON.parse(value);
    if (typeof saved?.planned === "string" && typeof saved?.sent === "string")
      return { planned: saved.planned as string, sent: saved.sent as string };
  } catch {
    // Older deliveries stored the question as plain text.
  }
  return { planned: value, sent: value };
}

/** A tentative automatic question becomes stale once the journal has matching later feedback. */
export function companionFollowUpResolution(store: TherapyStore, state: CompanionState): { known: boolean; question?: string } {
  const question = state.followUp;
  if (!question) return {known: false};
  const origin = state.recent.find(turn => turn.messageId === question.messageId) ??
    state.pastExchanges?.find(turn => turn.messageId === question.messageId);
  const planned = Date.parse(question.plannedAt ?? origin?.at ?? "");
  const from = Number.isFinite(planned) ? planned : Date.parse(question.due + "T00:00:00Z") - 4 * 86_400_000;
  const deleted = new Set(store.droppedEntryIds);
  const query = followUpSubject(question.text);
  const assignmentNumber = namedAssignmentNumber(question.text);
  const assignmentQuestion = asksAboutAssignment(question.text);
  const ordinal = assignmentQuestion ? undefined : namedEventOrdinal(question.text);
  if (!query.length) return {known: false};
  const newOutcome = (entry: JournalEntry) => visibleJournalEntry(entry) && !deleted.has(entry.id) &&
    Date.parse(entry.createdAt) > from && reportsFollowUpOutcome(entry.body);
  function sameSubject(source: string) {
    const terms = new Set(eventSubjectTerms(source));
    return query.every(term => terms.has(term)) && (!ordinal || ordinal === namedEventOrdinal(source)) && (assignmentNumber === undefined ||
      assignmentNumbers(source).has(assignmentNumber));
  }
  function outcomeWitnesses(source: string, inherited?: string) {
    return assignmentQuestion ? assignmentOutcomeWitnesses(source, query, assignmentNumber, inherited) :
      reportedFirstPersonClauses(source).filter(clause => (sameSubject(clause) || Boolean(inherited && sameSubject(clause + " " + inherited))) && reportsFollowUpOutcome(clause));
  }
  const laterTurns = [...state.pastExchanges ?? [], ...state.recent].filter(turn => turn.at && Date.parse(turn.at) > from && !turn.retryOf);
  const recentOutcomes = laterTurns.filter(turn => reportsFollowUpOutcome(turn.user));
  const scopedEntries = store.entries.filter(entry => visibleJournalEntry(entry) && !deleted.has(entry.id) && sameSubject(entry.body));
  const outcomes = [
    ...laterTurns.flatMap(turn => outcomeWitnesses(turn.user)),
    ...store.entries.flatMap(entry => {
      if (!visibleJournalEntry(entry) || deleted.has(entry.id)) return [];
      if (Date.parse(entry.createdAt) > from) return outcomeWitnesses(entry.body);
      if (!sameSubject(entry.body)) return [];
      return entry.body.split("\n\n").slice(1).filter(part =>
        reportsFollowUpOutcome(part) && recentOutcomes.some(turn => turn.user.includes(part)));
    }),
    ...relatedDiaryChanges(store, question.text).flatMap(({theme, before, after}) => newOutcome(after) ?
      outcomeWitnesses(after.body, [theme.title, before?.body].filter(Boolean).join("\n")) : []),
  ];
  if (!outcomes.length) return {known: false};
  const later = [...laterTurns.filter(turn => sameSubject(turn.user)).map(turn => turn.user),
    ...scopedEntries.filter(entry => Date.parse(entry.createdAt) > from).map(entry => entry.body)];
  const continuations = laterTurns.filter((turn, index) => {
    const previous = laterTurns[index - 1];
    const currentNumber = namedAssignmentNumber(turn.user);
    return previous && (!turn.topicId || !previous.topicId || turn.topicId === previous.topicId) &&
      (!currentNumber || currentNumber === namedAssignmentNumber(previous.user)) &&
      outcomeWitnesses(previous.user).length > 0 && continuesAssignmentReturn(previous.user, turn.user);
  }).map(turn => turn.user);
  return {known: true, question: assignmentRevisionQuestion(question.text, outcomes, later, continuations, assignmentNumber)};
}

export function companionFollowUpHasOutcome(store: TherapyStore, state: CompanionState) {
  return companionFollowUpResolution(store, state).known;
}

export function companionContext(
  journal: TherapyStore,
  text: string,
  previous?: Turn,
  currentNotes: ConversationNote[] = [],
  earlierTurns: Turn[] = [],
  semantic?: DiarySearchMatches,
  topicFirst = false,
) {
  const store = visibleJournal(journal);
  const restrictLooseRecall = semantic?.restrictLooseRecall === true;
  const terms = topicFirst ? diaryTerms : words;
  const recallSubject = diaryRecallSubject(text);
  const query = terms(recallSubject ?? text);
  const visible = store.themes.filter(visiblePilotTopic);
  const compactTopic = (t: (typeof visible)[number]) => ({
    id: t.id, title: t.title.slice(0, 160), status: t.status,
  });
  const active = visible.filter(t => t.status === "active");
  // Restore the subject of chats already in progress before topic IDs were stored.
  if (previous && previous.topicId === undefined && earlierTurns.length) {
    let prior: Turn | undefined;
    for (const turn of [...earlierTurns, previous]) {
      const named = namedTopics(turn.reply, active);
      const inferred = named.length === 1 ? named[0] : !named.length
        ? discussionTopic(active, turn.user, prior, terms).topic : undefined;
      prior = { ...turn, topicId: turn.topicId === undefined ? inferred?.id ?? null : turn.topicId };
    }
    previous = prior;
  }
  const changes = relatedDiaryChanges(store, recallSubject ?? text, Boolean(recallSubject))
    .filter(({ before, after }) => !restrictLooseRecall || semantic.entries.has(after.id) ||
      Boolean(before && semantic.entries.has(before.id)));
  const { topic, endOfTopics } = discussionTopic(active, text, recallSubject ? undefined : previous, terms);
  const progressTopic = changes[0]?.theme;
  const focused = topic ?? (recallSubject && progressTopic?.status === "active" ? progressTopic : undefined);
  if (!focused && /^(?:да|нет|точно|угу|спасибо|ага|понятно)[.! ]*$/iu.test(text.trim()) &&
      (!topicFirst || !previous?.user))
    return { topics: active.map(compactTopic), notes: [] };
  const browse = /(?:^|[^а-яё])(?:тем(?:ы|ам|ами|ах|у)|к терапии|на подумать)(?![а-яё])/iu.test(text);
  const recall =
    /(?:вспомни|что (?:ты )?помнишь|что я (?:писал|рассказывал)|мои (?:записи|темы)|мы обсуждали)/iu.test(
      text,
    );
  const broadRecall = recall && !recallSubject;
  const prior = recallSubject ? new Set<string>() : terms(topicFirst ? diarySearchSubject(text, previous?.user) ?? "" : previous?.user ?? "");
  const score = (body: string) =>
    [...terms(body)].reduce(
      (n, w) => n + (query.has(w) ? 4 : 0) + (prior.has(w) ? (topicFirst ? 2 : 1) : 0),
      0,
    );
  const entries = store.entries.filter(
    (e) => e.body.trim() && visibleJournalEntry(e) && !store.droppedEntryIds?.includes(e.id) &&
      (!restrictLooseRecall || !conflictsWithDiarySubject(text, e.body)),
  );
  const entriesById = new Map(entries.map(entry => [entry.id, entry]));
  const currentIds = new Set(recallSubject ? [] : currentNotes.map((note) => note.id));
  const mentionsDream = dreamCue.test(text);
  const legacyQuery = topicFirst ? words(recallSubject ?? text) : query;
  const legacyPrior = topicFirst && !recallSubject ? words(diarySearchSubject(text, previous?.user) ?? "") : prior;
  const legacyScore = (body: string) => [...words(body)].reduce(
    (sum, word) => sum + (legacyQuery.has(word) ? 4 : 0) + (legacyPrior.has(word) ? 1 : 0), 0);
  const allRanked = entries
    .map(e => {
      const body = e.body + " " + (e.reflection?.insight ?? "");
      const lexicalRank = score(body);
      const semanticRank = semantic?.entries.has(e.id) ? 10 : 0;
      const legacyRank = (topicFirst ? legacyScore(body) : lexicalRank) + semanticRank;
      if (restrictLooseRecall && !semanticRank) return { e, rank: 0, legacyRank: 0 };
      return { e, rank: Math.max(lexicalRank + semanticRank, legacyRank * 0.8), legacyRank };
    })
    .sort(
      (a, b) => b.rank - a.rank || b.e.createdAt.localeCompare(a.e.createdAt),
    );
  const exactTerms = recallSubject ? [...diaryTerms(recallSubject)] : [];
  const exactMatches = exactTerms.length ? allRanked.filter(({ e }) => {
    const body = diaryTerms(e.body);
    return exactTerms.every(term => body.has(term));
  }) : [];
  const ranked = exactMatches.length ? exactMatches : allRanked;
  const priorDreamNotes = mentionsDream
    ? ranked.filter(({ e }) => !currentIds.has(e.id) && dreamCue.test(e.body) &&
      (!restrictLooseRecall || semantic.entries.has(e.id)))
      .sort((a, b) => Number(recurringDream.test(b.e.body)) - Number(recurringDream.test(a.e.body)))
      .slice(0, 2).map(({ e }) => e)
    : [];
  const priorDreamIds = new Set(priorDreamNotes.map(note => note.id));
  const hits = new Set(
    ranked
      .filter((r) => r.rank > 0)
      .slice(0, 4)
      .map((r) => r.e.id),
  );
  const exactIds = new Set(exactMatches.map(({e}) => e.id));
  for (const id of currentIds) hits.add(id);
  for (const id of priorDreamIds) hits.add(id);
  const rankedById = new Map(ranked.map(entry => [entry.e.id, entry.rank]));
  const matches = visible
    .map((t) => {
      const linked = topicFirst ? entriesForTheme(t, entries, store.themeLinks) : [];
      const linkedRank = linked.reduce((best, entry) => Math.max(best, rankedById.get(entry.id) ?? 0), 0);
      if (restrictLooseRecall && !semantic.topicIds.has(t.id) && !linkedRank) return { t, linked, rank: 0 };
      return {
        t, linked,
        rank: score(t.title + " " + t.summary) +
          (semantic?.topicIds.has(t.id) ? 12 : 0) +
          (topicFirst
            ? score(t.title) + Math.min(12, linkedRank * 0.6)
            : store.themeLinks.some((l) => l.themeId === t.id && hits.has(l.entryId)) ? 8 : 0),
      };
    })
    .filter(({t, rank}) => (broadRecall || rank > 0) && (!exactIds.size ||
      entriesForTheme(t, entries, store.themeLinks).some(entry => exactIds.has(entry.id))))
    .sort((a, b) => b.rank - a.rank || b.t.lastSeen.localeCompare(a.t.lastSeen))
    .slice(0, topicFirst && !browse ? 2 : 5);
  const bridge = topicFirst && !browse && !endOfTopics
    ? visible.find(topic => topic.id === semantic?.relatedTopicId && topic.id !== focused?.id) : undefined;
  const detailed = new Set(matches.map(({ t }) => t.id));
  if (focused) detailed.add(focused.id);
  if (bridge) detailed.add(bridge.id);
  if (!topicFirst) for (const id of semantic?.topicIds ?? []) detailed.add(id);
  // Include the active index even when the request is colloquial or misspelled.
  const topics = visible
    .filter(t => browse || t.status === "active" || detailed.has(t.id))
    .map(t => {
      const topic = compactTopic(t);
      if (!browse && !detailed.has(t.id)) return topic;
      return {
        ...topic,
        summary: t.summary !== t.title ? t.summary.slice(0, 220) : undefined,
        outcome: t.outcome?.slice(0, 200),
        history: t.review?.filter(e => e.text && reviewSourcesCurrent(e, entriesById))
          .slice(-2).map(e => e.text!.slice(0, 220)),
      };
    });
  const chosen = new Map<string, JournalEntry>();
  const sourceTopics = new Map<string, string[]>();
  for (const { theme, after, before } of changes) {
    for (const entry of [after, before]) if (entry) {
      chosen.set(entry.id, entry);
      sourceTopics.set(entry.id, [...new Set([...(sourceTopics.get(entry.id) ?? []), theme.id])]);
    }
  }
  for (const { e } of exactMatches.slice(0, 3)) chosen.set(e.id, e);
  for (const entry of entries) {
    if (currentIds.has(entry.id)) chosen.set(entry.id, entry);
  }
  const sourceThemes = browse || focused
    ? [...matches.map(m => m.t), ...active.filter(t => !detailed.has(t.id))]
    : matches.map(m => m.t);
  const sources = focused ? [focused, ...sourceThemes.filter(t => t.id !== focused.id)] : sourceThemes;
  function addIndependentNotes(limit: number) {
    for (const entry of priorDreamNotes) chosen.set(entry.id, entry);
    const independent = ranked.filter(item => broadRecall || (bridge
      ? semantic?.entries.has(item.e.id) || score(item.e.body) >= 8
      : item.rank > 0));
    const directHit = independent.filter(item => item.legacyRank >= 12)
      .sort((a, b) => b.legacyRank - a.legacyRank || b.e.createdAt.localeCompare(a.e.createdAt))[0];
    if (directHit && !priorDreamIds.has(directHit.e.id)) chosen.set(directHit.e.id, directHit.e);
    const added = priorDreamNotes.length + Number(Boolean(directHit && !priorDreamIds.has(directHit.e.id)));
    for (const { e } of independent.filter(item => !chosen.has(item.e.id)).slice(0, Math.max(0, limit - added))) chosen.set(e.id, e);
  }
  if (!topicFirst) {
    for (const entry of priorDreamNotes) chosen.set(entry.id, entry);
    for (const { e } of ranked.filter(item => (broadRecall || item.rank > 0) &&
      !priorDreamIds.has(item.e.id)).slice(0, 3 - priorDreamNotes.length)) chosen.set(e.id, e);
  }
  const selectedTopics = sources.slice(0, topicFirst && !browse ? (focused ? 3 : 2) : 5);
  if (bridge && !selectedTopics.some(t => t.id === bridge.id)) selectedTopics.push(bridge);
  for (const t of selectedTopics) {
    const linked = matches.find(match => topicFirst && match.t.id === t.id)?.linked
      ?? entriesForTheme(t, entries, store.themeLinks);
    const ids = new Set(linked.map(e => e.id));
    const bridgeNote = t.id === bridge?.id && semantic?.relatedEntryId;
    const linkedRanked = ranked.filter(r => ids.has(r.e.id) &&
      (!restrictLooseRecall || r.rank > 0 || currentIds.has(r.e.id) || r.e.id === bridgeNote || t.id === focused?.id));
    if (bridgeNote) linkedRanked.sort((a, b) => Number(b.e.id === bridgeNote) - Number(a.e.id === bridgeNote));
    const selected = linkedRanked.slice(0, t.id === focused?.id ? 6 : t.id === bridge?.id ? 1 : topicFirst && !browse ? 2 : 1);
    // Keep a bounded history for a return to a named subject. Never bypass
    // exclusions or surface an unrelated topic on a loose keyword match.
    if (t.id === focused?.id && linkedRanked.some(r => r.e.id.startsWith("diary-"))) {
      const byTime = [...linkedRanked].sort((a,b) => a.e.createdAt.localeCompare(b.e.createdAt));
      const opening = byTime[0], latest = byTime.at(-1)!;
      const discovery = byTime.findLast(r => r.e.discovery && r.e.body.includes(r.e.discovery));
      const timeline = [...new Set([opening, latest, ...(discovery ? [discovery] : []), ...selected])].slice(0,6);
      selected.splice(0, selected.length, ...timeline.sort((a,b) => a.e.createdAt.localeCompare(b.e.createdAt)));
    }
    for (const { e: entry } of selected) {
      chosen.set(entry.id, entry);
      sourceTopics.set(entry.id, [...(sourceTopics.get(entry.id) ?? []), t.id]);
    }
  }
  if (topicFirst) addIndependentNotes(3);
  const related = topicFirst
    ? [...chosen.keys()].filter(id => !currentIds.has(id) && (sourceTopics.has(id) || priorDreamIds.has(id))).slice(0, 5)
    : [...priorDreamIds];
  return {
    ...(focused && { discussionTopicId: focused.id }),
    ...(bridge && { relatedTopicId: bridge.id }),
    ...(endOfTopics && { endOfTopics: true }),
    ...(related.length && { relatedPriorNoteIds: related }),
    topics,
    ...(changes.length && { recordedChanges: changes.map(({theme, before, after, summary, explanation}) => ({
      topicId: theme.id, summary: summary.slice(0, 300), ...(explanation && { explanation: explanation.slice(0, 350) }),
      earlier: before && { id: before.id, date: before.date, text: before.body.slice(0, 650) },
      latest: { id: after.id, date: after.date, text: after.body.slice(0, 650) },
    })) }),
    notes: [...chosen.values()].map((e) => ({
      id: e.id,
      date: e.date,
      topicIds: sourceTopics.get(e.id),
      text: priorDreamIds.has(e.id)
        ? priorDreamExcerpt(e.body, semantic?.entries.get(e.id))
        : (semantic?.entries.get(e.id) ?? e.body).slice(0, 650),
      ...(currentIds.has(e.id) && { currentConversation: true }),
      feelings: e.feelings,
      ...(e.discovery && e.body.includes(e.discovery) && { discovery: e.discovery }),
      reflection: e.reflection?.insight.slice(0, 180),
    })),
  };
}

export type CompanionNote = {
  feeling?: Feeling;
  quote: string;
  detail: string;
  topicId: string;
  title: string;
  kind: string;
  beforeId: string;
  question: string;
};

type ProgressTurn = {
  messageId: number;
  text: string;
  previousReply: string;
  previousMessageId: number;
};
type ProgressQuestion = {
  id: string;
  themeId: string;
  after: string;
  before: string;
  question: string;
  observation: string;
  afterText: string;
  previousConclusion?: string;
  turns: ProgressTurn[];
};
type ProgressAnswer = Omit<ProgressQuestion, "turns" | "observation" | "afterText" | "previousConclusion"> & {
  success: string;
  change: string;
  evidence: { messageId: number; quote: string; previousMessageId?: number }[];
};

export function saidProgressQuestion(reply: string, expected?: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const known = expected ? normalize(expected) : "";
  const questions = reply.match(/[^.!?\n]+\?/gu)?.map(part => part.trim()) ?? [];
  return questions.find(part => known && known === normalize(part)) ?? questions.find(part =>
    /(?:что.{0,35}(?:помогл|изменил|по-другому|иначе)|за сч[её]т чего|что сработало)/iu.test(part));
}

export function companionProgressQuestions(
  store: TherapyStore,
  recent: Turn[],
  current: { messageId: number; text: string; turn?: Turn; reply: string; quote?: string } | undefined,
): ProgressQuestion[] {
  if (current && declinesDiaryMemory(current.text)) return [];
  const dropped = new Set(store.droppedEntryIds);
  const live = new Map(store.entries.filter(entry => !dropped.has(entry.id)).map(entry => [entry.id, entry]));
  const result: ProgressQuestion[] = [];
  for (const theme of store.themes.filter(visiblePilotTopic)) for (const event of theme.review ?? []) {
    const { entryId: after, beforeId: before } = event;
    if (event.kind !== "observed" || !after || !before || !live.has(after) || !live.has(before)) continue;
    const id = reviewChangeId(before, after);
    if (theme.review?.some(item => item.id === id || item.id === id + ":seen")) continue;
    const saved = reviewChangeAnswer(theme.review, id);
    const originIndex = recent.findIndex(turn => turn.messageId && after.startsWith("companion-tg-" + turn.messageId + "-"));
    if (originIndex < 0) continue;
    const origin = recent[originIndex];
    const question = saidProgressQuestion(origin.reply, event.question) ?? origin.progressQuestion;
    if (!question) continue;
    const turns: ProgressTurn[] = [];
    const related = new Set([origin.messageId]);
    function append(previous: Turn, messageId: number, text: string, previousReply: string) {
      if (!previous.messageId || !text.trim() || declinesDiaryMemory(text)) return;
      turns.push({ messageId, text: text.slice(0, 1500), previousReply: previousReply.slice(0, 900),
        previousMessageId: previous.messageId });
      related.add(messageId);
    }
    for (let i = originIndex + 1; i < recent.length; i++) {
      const later = recent[i];
      const previous = recent[i - 1];
      if (declinesDiaryMemory(later.user)) {
        turns.length = 0;
        related.clear();
        break;
      }
      if (!later.messageId || later.retryOf || later.replyTo?.author === "user" ||
          (later.topicId && later.topicId !== theme.id && !theme.mergedIds?.includes(later.topicId)) ||
          (later.replyTo?.text && !previous.reply.includes(later.replyTo.text)) ||
          /^(?:давай другую тему|сменим тему|оставим тему|не хочу обсуждать)/iu.test(later.user.trim())) break;
      append(previous, later.messageId, later.user, later.replyTo?.text ?? previous.reply);
    }
    if (current?.turn && related.has(current.turn.messageId)) {
      const onOrigin = current.turn.messageId === origin.messageId;
      const focusedQuestion = !current.quote || question.includes(current.quote) || current.quote.includes(question);
      if (!onOrigin || (focusedQuestion && (saidProgressQuestion(current.reply, event.question) || current.turn.progressQuestion))) {
        append(current.turn, current.messageId, current.text, current.quote ?? current.turn.reply);
      }
    }
    if (!turns.length || (saved?.success && !turns.some(turn => turn.messageId > (saved.sourceMessageId ?? 0)))) continue;
    result.push({ id, themeId: theme.id, after, before, question, observation: event.text ?? "",
      afterText: live.get(after)!.body.slice(0, 520), ...(saved?.success && { previousConclusion: saved.text }), turns });
  }
  return result.sort((a, b) => b.turns.at(-1)!.messageId - a.turns.at(-1)!.messageId).slice(0, 3);
}

export function applyCompanionProgressAnswer(store: TherapyStore, answer: ProgressAnswer | undefined, at: string): TherapyStore {
  if (!answer) return store;
  const messageId = Math.max(...answer.evidence.map(item => item.messageId));
  const id = answer.id + ":tg:" + messageId;
  if (store.forgottenTopicItems?.includes(id) ||
      store.droppedEntryIds?.some(item => item === answer.after || item === answer.before) ||
      !store.entries.some(entry => entry.id === answer.after) || !store.entries.some(entry => entry.id === answer.before)) return store;
  const theme = store.themes.find(t => t.id === answer.themeId || t.mergedIds?.includes(answer.themeId));
  if (!theme || !visiblePilotTopic(theme) ||
      theme.review?.some(event => event.id === answer.id || event.id === answer.id + ":seen") ||
      !theme.review?.some(event => event.kind === "observed" && event.entryId === answer.after && event.beforeId === answer.before)) return store;
  const previous = reviewChangeAnswer(theme.review, answer.id);
  if (previous?.success && messageId <= (previous.sourceMessageId ?? 0)) return store;
  const sourceMessageIds = answer.evidence.flatMap(item => item.previousMessageId ? [item.messageId, item.previousMessageId] : [item.messageId]);
  if (sourceMessageIds.some(sourceId => store.forgottenTopicItems?.includes(answer.id + ":tg:" + sourceId))) return store;
  // Keep old saved raw answers available until the first grounded summary replaces them.
  const withoutLegacy = previous?.id === id && !previous.success
    ? { ...theme, review: theme.review?.filter(event => event !== previous) }
    : theme;
  const next = recordReview(withoutLegacy, {
    id, kind: "note", at, entryId: answer.after, beforeId: answer.before,
    question: answer.question, text: answer.change, success: answer.success, sourceMessageId: messageId, sourceMessageIds,
  });
  return next === theme ? store : { ...store, themes: store.themes.map(t => t === theme ? next : t) };
}
export function explicitNote(text: string) {
  const match =
    /^(?:пожалуйста[, ]+)?(?:запиши|сохрани|запомни)(?=\s|[:—,])(?:\s+(?:в дневник|как заметку))?\s*[:—,]?\s*([\s\S]+)$/iu.exec(
      text.trim(),
    );
  return match?.[1].trim() ?? "";
}

export function legacyCompanionCandidate(entry: JournalEntry) {
  return companionEntryMessageId(entry) !== undefined && !entry.companionVisibility &&
    entry.createdAt === entry.updatedAt && !entry.userTags?.length && !entry.reflection &&
    isCompanionDialogueFragment(entry.body);
}

export function labelLegacyCompanionFragments(store: TherapyStore, state: CompanionState | null) {
  if (!state) return store;
  const turns = new Map([...state.pastExchanges ?? [], ...state.recent].map(turn => [turn.messageId, turn.user]));
  const entries = store.entries.map(entry => {
    if (!legacyCompanionCandidate(entry)) return entry;
    const source = turns.get(companionEntryMessageId(entry));
    if (!source?.includes(entry.body) || explicitNote(source)) return entry;
    return { ...entry, companionVisibility: "context" as const };
  });
  return entries.some((entry, index) => entry !== store.entries[index]) ? { ...store, entries } : store;
}

export function companionEnvelope(raw: string) {
  const textBlock = raw
    .trim()
    .match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i);
  const parsed = JSON.parse(textBlock?.[1] ?? raw);
  // AI Tunnel can wrap the final JSON after a server-side file search.
  return (
    parsed?.reply === undefined && typeof parsed?.answer === "string"
      ? JSON.parse(parsed.answer)
      : parsed);
}

type MergeWitness = { topicId: string; entryId: string; quote: string };
type CompanionMerge = { left: MergeWitness; right: MergeWitness };

function mergeFromReply(raw: unknown, text: string, context: ReturnType<typeof companionContext>): CompanionMerge | undefined {
  if (!raw || typeof raw !== "object") return;
  const value = raw as Record<string, unknown>;
  if (value.relation !== "same_pattern" || typeof value.signal !== "string" || !value.signal.trim() ||
      !text.includes(value.signal) || typeof value.confidence !== "number" ||
      !(value.confidence >= 0.85 && value.confidence <= 1)) return;
  if (/не (?:надо |нужно |хочу )?(?:объедин|слива|соедин|записыва|сохраня)|остав[ьи].{0,35}(?:отдельно|раздельно)|не для дневника/iu.test(text)) return;
  function witness(raw: unknown): MergeWitness | undefined {
    if (!raw || typeof raw !== "object") return;
    const { topicId, entryId, quote } = raw as Record<string, unknown>;
    if (typeof topicId !== "string" || typeof entryId !== "string" || typeof quote !== "string" ||
        !quote.trim() || !context.topics.some(t => t.id === topicId && t.status === "active")) return;
    if (context.notes.some(n => n.id === entryId && n.topicIds?.includes(topicId) && n.text.includes(quote))) {
      return { topicId, entryId, quote };
    }
  }
  const left = witness(value.left), right = witness(value.right);
  if (left && right && left.topicId !== right.topicId && left.entryId !== right.entryId) return { left, right };
}

export function applyCompanionMerge(store: TherapyStore, proposal: CompanionMerge | undefined, at: string): TherapyStore {
  if (!proposal) return store;
  const topics = [proposal.left, proposal.right].map(w => {
    const topic = store.themes.find(t => t.id === w.topicId && t.status === "active" && !t.dismissed);
    if (!topic || store.droppedEntryIds?.includes(w.entryId)) return;
    if (entriesForTheme(topic, store.entries, store.themeLinks).some(e => e.id === w.entryId && e.body.includes(w.quote))) return topic;
  });
  const [a, b] = topics;
  if (!a || !b) return store;
  const [keep, drop] = [a, b].sort((x, y) => Number(!!y.manual) - Number(!!x.manual) ||
    x.firstSeen.localeCompare(y.firstSeen) || x.id.localeCompare(y.id));
  const merged = mergeThemes({ themes: store.themes, links: store.themeLinks }, keep.id, drop.id, undefined, at);
  if (merged.themes === store.themes) return store;
  return { ...store, themes: merged.themes, themeLinks: merged.links };
}

function readProgressAnswer(raw: unknown, questions: ProgressQuestion[]): ProgressAnswer | undefined {
  if (!raw || typeof raw !== "object") return;
  const proposal = raw as Record<string, unknown>;
  const candidate = questions.find(question => question.id === proposal.id);
  const success = typeof proposal.success === "string" ? proposal.success.trim().slice(0, 550) : "";
  const change = typeof proposal.change === "string" ? proposal.change.trim().slice(0, 1000) : "";
  if (!candidate || !success || !change || success === change || !Array.isArray(proposal.evidence) ||
      proposal.evidence.length < 1 || proposal.evidence.length > 3) return;

  const evidence: ProgressAnswer["evidence"] = [];
  for (const item of proposal.evidence) {
    const turn = candidate.turns.find(turn => turn.messageId === item?.messageId);
    const quote = typeof item?.quote === "string" ? item.quote.trim() : "";
    const hypothesis = typeof item?.hypothesis === "string" ? item.hypothesis.trim() : "";
    if (!turn || !quote || !turn.text.includes(quote) || evidence.some(e => e.messageId === turn.messageId)) return;
    const reply = turn.text.trim().replace(/[.!?…]+$/u, "");
    const generic = /^(?:да|ага|угу|точно|так и есть|это оно|вот именно|именно|соглас(?:ен|на)|в точку|похоже|возможно|наверное)[, ]*(?:(?:точно|так и есть|это оно|похоже|наверное|верно)[, ]*)?$/iu;
    if (/^(?:нет|не знаю|не помню|не думаю|вряд ли)[.!?… ]*$/iu.test(reply)) return;
    if (hypothesis) {
      if (hypothesis.length < 12 || !turn.previousReply.includes(hypothesis)) return;
      if (generic.test(reply) && (
        !/\p{L}/u.test(hypothesis) || hypothesis.replace(/\?$/u, "") === candidate.question.replace(/\?$/u, "") ||
        /(?:^|\s)или(?:\s|$)/iu.test(turn.previousReply) || (turn.previousReply.match(/\?/gu)?.length ?? 0) > 1
      )) return;
    } else if (generic.test(reply) || generic.test(quote.replace(/[.!?…]+$/u, ""))) return;
    evidence.push({ messageId: turn.messageId, quote, ...(hypothesis && { previousMessageId: turn.previousMessageId }) });
  }
  const { id, themeId, after, before, question } = candidate;
  return { id, themeId, after, before, question, success, change, evidence };
}

export function readCompanionReply(
  raw: string,
  text: string,
  context: ReturnType<typeof companionContext>,
  noteSource = explicitNote(text) || text,
  progressQuestions: ProgressQuestion[] = [],
  personalMemory?: PersonalMemory,
) {
  const data = companionEnvelope(raw);
  if (typeof data?.reply !== "string" || !data.reply.trim())
    throw new Error("empty companion reply");
  const notes: CompanionNote[] = [];
  const clean = (v: unknown, max: number) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const progressAnswer = readProgressAnswer(data.progressAnswer, progressQuestions);
  for (const value of Array.isArray(data.notes) ? data.notes.slice(0, 2) : []) {
    const quote = clean(value?.quote, 1200);
    if (
      !quote ||
      !noteSource.includes(quote) ||
      !["situation", "development", "progress"].includes(value.kind)
    )
      continue;
    notes.push({
      quote,
      ...(PICKER_FEELINGS.includes(value.feeling) &&
        typeof value.feelingQuote === "string" &&
        value.feelingQuote.trim() &&
        quote.includes(value.feelingQuote.trim()) && {
          feeling: value.feeling,
        }),
      detail: clean(value.detail, 400),
      kind: value.kind,
      title: clean(value.title, 80),
      topicId: context.topics.some((t) => t.id === value.topicId)
        ? value.topicId
        : "",
      beforeId: context.notes.some((n) => n.id === value.beforeId)
        ? value.beforeId
        : "",
      question: clean(value.question, 200),
    });
  }
  return {
    reply: cleanGeneratedReply(clean(data.reply, 3100), text),
    ...(typeof data.breakupConversation === "boolean" && { breakupConversation: data.breakupConversation }),
    topicId: data.discussionTopicId === null ? null
      : context.topics.find(t => t.status === "active" && t.id === data.discussionTopicId)?.id
        ?? context.discussionTopicId,
    usedCards: data.usedCards as unknown,
    noCardReason: data.noCardReason as unknown,
    notes,
    progressAnswer,
    recallTags: data.recallTags as unknown,
    reflectionUpdate: data.reflectionUpdate as unknown,
    socialSticker: data.socialSticker as unknown,
    topicEnding: data.topicEnding === "stop" || data.topicEnding === "settled" ? data.topicEnding as "stop" | "settled" : undefined,
    personalUpdates: readPersonalUpdates(data.personalUpdates, text, personalMemory),
    merge: mergeFromReply(data.topicMerge, text, context),
    followUp: companionDisplayText(clean(data.followUp, 250)),
    gender:
      (data.gender === "feminine" || data.gender === "masculine") &&
      typeof data.genderQuote === "string" &&
      data.genderQuote.trim() &&
      hasAddressEvidence(text, data.genderQuote.trim())
        ? (data.gender as CompanionState["gender"])
        : undefined,
  };
}

export function applyCompanionNotes(
  store: TherapyStore,
  text: string,
  notes: CompanionNote[],
  msgId: number,
  date: string,
  at: string,
  currentNotes: ConversationNote[] = [],
) {
  const direct = explicitNote(text);
  if (
    !direct &&
    /(?:не\s+(?:надо\s+|нужно\s+)?(?:записыва(?:й|ть)|сохраня(?:й|ть)|запомина(?:й|ть))|не для дневника)/iu.test(
      text,
    )
  )
    return store;
  if (!direct && isCompanionDialogueFragment(text)) return store;
  const additions = direct ? [{ ...notes[0], quote: direct }] : notes.filter(note =>
    note.quote.trim() && text.includes(note.quote) && !isCompanionDialogueFragment(note.quote));
  let next = store;
  for (const [i, n] of additions.entries()) {
    const body = n.quote;
    const id = "companion-tg-" + msgId + "-" + i;
    if (
      next.entries.some((e) => e.id === id) ||
      next.droppedEntryIds?.includes(id)
    )
      continue;
    if (!direct && next.entries.some((e) => e.date === date && e.body === body))
      continue;
    const continued =
      !direct && n.kind === "development"
        ? currentNotes.find((note) => note.id === n.beforeId)
        : undefined;
    if (continued) {
      const previous = next.entries.find((entry) => entry.id === continued.id);
      const original = store.entries.find((entry) => entry.id === continued.id);
      // An edit or deletion in the journal takes priority over an automatic append.
      if (
        !previous ||
        previous.companionVisibility !== undefined ||
        original?.updatedAt !== continued.updatedAt ||
        previous.body.split("\n\n").includes(body)
      )
        continue;
      const linked = next.themes.filter(
        (theme) =>
          theme.quotes.some((quote) => quote.entryId === previous.id) ||
          next.themeLinks.some(
            (link) => link.entryId === previous.id && link.themeId === theme.id,
          ),
      );
      if (
        n.topicId &&
        linked.length &&
        !linked.some((theme) => theme.id === n.topicId)
      )
        continue;
      const updated = {
        ...previous,
        body: previous.body + "\n\n" + body,
        updatedAt: at,
        feelings: n.feeling
          ? [...new Set([...previous.feelings, n.feeling])]
          : previous.feelings,
      };
      next = {
        ...next,
        entries: next.entries.map((entry) =>
          entry.id === previous.id ? updated : entry,
        ),
        judgeSettled: linked.length
          ? [...next.judgeSettled, judgeStamp(updated)]
          : next.judgeSettled,
        themes: next.themes.map((theme) =>
          linked.includes(theme) && !theme.dismissed
            ? recordReview(theme, {
                id: "detail:" + id,
                at,
                kind: "note",
                entryId: previous.id,
                text: n.detail || body,
              })
            : theme,
        ),
      };
      continue;
    }
    const entry: JournalEntry = {
      id,
      date,
      createdAt: at,
      updatedAt: at,
      body,
      source: "bot",
      ...(direct && { companionVisibility: "requested" as const }),
      feelings: n.feeling ? [n.feeling] : [],
      tags: [],
    };
    next = { ...next, entries: [entry, ...next.entries] };
    if (!n.topicId && !n.title) continue;
    const priorLinked =
      next.themeLinks.some(
        (l) => l.themeId === n.topicId && l.entryId === n.beforeId,
      ) ||
      next.themes
        .find((t) => t.id === n.topicId)
        ?.quotes.some((q) => q.entryId === n.beforeId);
    const progress =
      n.kind === "progress" &&
      priorLinked &&
      next.entries.some((e) => e.id === n.beforeId && e.createdAt < at);
    if (
      n.kind === "progress" &&
      !progress &&
      next.themes.some(
        (t) => t.id === n.topicId && (t.dismissed || t.status === "archived"),
      )
    )
      continue;
    const { state } = applyReviewVerdict(
      { themes: next.themes, links: next.themeLinks },
      entry,
      {
        relevant: true,
        quote: body.slice(0, 140),
        reason: n.detail ?? "",
        intensity: 5,
        confidence: 0.9,
        matchTheme: n.topicId || null,
        newTheme: n.title || null,
        archiveRelation: progress ? "improved" : "returned",
      },
    );
    const link = state.links.find((l) => l.entryId === id);
    if (!link) continue;
    next = {
      ...next,
      themeLinks: state.links,
      judgeSettled: [...next.judgeSettled, judgeStamp(entry)],
      themes: state.themes.map((t) =>
        t.id !== link.themeId
          ? t
          : recordReview(t, {
              id: progress
                ? "observed:" + n.beforeId + ":" + id
                : "detail:" + id,
              at,
              entryId: id,
              kind: progress ? "observed" : "note",
              text: n.detail || body,
              ...(progress && {
                beforeId: n.beforeId,
                question: n.question || "Что помогло в этот раз?",
              }),
            }),
      ),
    };
  }
  return next;
}

/** Only entries written by this companion turn, including appends. */
export function companionEntryPatch(
  previous: JournalEntry[],
  next: JournalEntry[],
) {
  const byId = new Map(previous.map((entry) => [entry.id, entry]));
  return next.filter((entry) => byId.get(entry.id) !== entry);
}

export function emptyCompanion(): CompanionState {
  return { recent: [] };
}
