import { applyReviewVerdict, recordReview, reviewChangeAnswer, reviewChangeId, visiblePilotTopic } from "./theme-review";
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
import { diarySearchSubject, diaryTerms } from "./diary-search-terms";
import type { ExchangeTags } from "./companion-memory-tags";
import type { CompanionSafetyState } from "./companion-safety";

export type CompanionTurn = {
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
type ConversationNote = Pick<JournalEntry, "id" | "updatedAt">;
export type CompanionState = {
  testerInstructions?: TesterInstructions;
  name?: string;
  nameMessageId?: number;
  personalMemory?: PersonalMemory;
  personalRuleQuestion?: PersonalRuleQuestion;
  address?: string;
  gender?: AddressGender;
  genderSource?: "request" | "self";
  intake?: Intake;
  recent: Turn[];
  pastExchanges?: Turn[];
  lastExchangeId?: number;
  safety?: CompanionSafetyState;
  reflections?: ReflectionThread[];
  followUp?: { text: string; due: string; messageId?: number };
  conversation?: { lastTurnAt: string; notes: ConversationNote[] };
};

const exchangeMemoryLimit = 240;

export function searchableCompanionTurns(state?: Pick<CompanionState, "recent" | "pastExchanges"> | null) {
  const turns = [...state?.pastExchanges ?? [], ...state?.recent ?? []];
  return [...new Map(turns.flatMap(turn => turn.messageId && turn.searchable !== false && !turn.retryOf &&
    turn.user.trim() && turn.reply.trim() ? [[turn.messageId, turn] as const] : [])).values()].slice(-exchangeMemoryLimit);
}

export function appendCompanionTurn(state: CompanionState, turn: Turn, keepHistory: boolean) {
  const recent = [...state.recent, turn];
  if (keepHistory && recent.length > 6) {
    state.pastExchanges = searchableCompanionTurns({ pastExchanges: state.pastExchanges, recent: recent.slice(0, -6) });
  }
  state.recent = recent.slice(-6);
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
  const days = new Map<string, { feelings: Set<Feeling>; note?: JournalEntry }>();
  for (const entry of store.entries) {
    if (entry.date < firstDay || entry.date > today || deleted.has(entry.id)) continue;
    if (!entry.feelings.length && !entry.body.trim()) continue;
    const day = days.get(entry.date) ?? { feelings: new Set<Feeling>(), note: undefined };
    for (const feeling of entry.feelings) day.feelings.add(feeling);
    if (entry.body.trim() && (!day.note || entry.createdAt > day.note.createdAt)) day.note = entry;
    days.set(entry.date, day);
  }
  if (!days.size) return;
  const dated = [...days].sort(([a], [b]) => b.localeCompare(a));
  return {
    from: firstDay, through: today,
    days: dated.map(([date, day]) => ({ date, feelings: [...day.feelings] })),
    excerpts: dated.flatMap(([date, day]) => day.note ? [{ date, text: day.note.body.trim().slice(0, 220) }] : []).slice(0, 3),
  };
}

const dreamWord = /^(?:сны|снов|снам|снах|снами|сновиден[а-я]*|(?:при)?сн(?:ится|ятся|ился|илась|илось|ились|иться))$/u;
const dreamCue = /(?<![а-я])(?:во сне|сны|снов|снах|сновиден[а-я]*|(?:при)?сн(?:ится|ятся|ился|илась|илось|ились|иться)|(?:тревожный|страшный|неприятный|странный) сон)(?![а-я])/iu;
const recurringDream = /(?<![а-я])(?:опять|снова|постоянно|часто|не впервые|не первый раз)\s+(?:мне\s+)?(?:при)?сн/iu;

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

export function companionContext(
  store: TherapyStore,
  text: string,
  previous?: Turn,
  currentNotes: ConversationNote[] = [],
  earlierTurns: Turn[] = [],
  semantic?: DiarySearchMatches,
  topicFirst = false,
) {
  const terms = topicFirst ? diaryTerms : words;
  const query = terms(text);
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
  const { topic: focused, endOfTopics } = discussionTopic(active, text, previous, terms);
  if (!focused && /^(?:да|нет|точно|угу|спасибо|ага|понятно)[.! ]*$/iu.test(text.trim()) &&
      (!topicFirst || !previous?.user))
    return { topics: active.map(compactTopic), notes: [] };
  const browse = /(?:^|[^а-яё])(?:тем(?:ы|ам|ами|ах|у)|к терапии|на подумать)(?![а-яё])/iu.test(text);
  const recall =
    /(?:вспомни|что я (?:писал|рассказывал)|мои (?:записи|темы)|мы обсуждали)/iu.test(
      text,
    );
  const prior = terms(topicFirst ? diarySearchSubject(text, previous?.user) ?? "" : previous?.user ?? "");
  const score = (body: string) =>
    [...terms(body)].reduce(
      (n, w) => n + (query.has(w) ? 4 : 0) + (prior.has(w) ? (topicFirst ? 2 : 1) : 0),
      0,
    );
  const entries = store.entries.filter(
    (e) => e.body.trim() && !store.droppedEntryIds?.includes(e.id),
  );
  const currentIds = new Set(currentNotes.map((note) => note.id));
  const mentionsDream = dreamCue.test(text);
  const legacyQuery = topicFirst ? words(text) : query;
  const legacyPrior = topicFirst ? words(diarySearchSubject(text, previous?.user) ?? "") : prior;
  const legacyScore = (body: string) => [...words(body)].reduce(
    (sum, word) => sum + (legacyQuery.has(word) ? 4 : 0) + (legacyPrior.has(word) ? 1 : 0), 0);
  const ranked = entries
    .map(e => {
      const body = e.body + " " + (e.reflection?.insight ?? "");
      const lexicalRank = score(body);
      const semanticRank = semantic?.entries.has(e.id) ? 10 : 0;
      const legacyRank = (topicFirst ? legacyScore(body) : lexicalRank) + semanticRank;
      return { e, rank: Math.max(lexicalRank + semanticRank, legacyRank * 0.8), legacyRank };
    })
    .sort(
      (a, b) => b.rank - a.rank || b.e.createdAt.localeCompare(a.e.createdAt),
    );
  const priorDreamNotes = mentionsDream
    ? ranked.filter(({ e }) => !currentIds.has(e.id) && dreamCue.test(e.body))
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
  for (const id of currentIds) hits.add(id);
  for (const id of priorDreamIds) hits.add(id);
  const rankedById = new Map(ranked.map(entry => [entry.e.id, entry.rank]));
  const matches = visible
    .map((t) => {
      const linked = topicFirst ? entriesForTheme(t, entries, store.themeLinks) : [];
      const linkedRank = linked.reduce((best, entry) => Math.max(best, rankedById.get(entry.id) ?? 0), 0);
      return {
        t, linked,
        rank: score(t.title + " " + t.summary) +
          (semantic?.topicIds.has(t.id) ? 12 : 0) +
          (topicFirst
            ? score(t.title) + Math.min(12, linkedRank * 0.6)
            : store.themeLinks.some((l) => l.themeId === t.id && hits.has(l.entryId)) ? 8 : 0),
      };
    })
    .filter((item) => recall || item.rank > 0)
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
        history: t.review?.filter(e => e.text).slice(-2).map(e => e.text!.slice(0, 220)),
      };
    });
  const chosen = new Map<string, JournalEntry>();
  for (const entry of entries) {
    if (currentIds.has(entry.id)) chosen.set(entry.id, entry);
  }
  const sourceThemes = browse || focused
    ? [...matches.map(m => m.t), ...active.filter(t => !detailed.has(t.id))]
    : matches.map(m => m.t);
  const sourceTopics = new Map<string, string[]>();
  const sources = focused ? [focused, ...sourceThemes.filter(t => t.id !== focused.id)] : sourceThemes;
  function addIndependentNotes(limit: number) {
    for (const entry of priorDreamNotes) chosen.set(entry.id, entry);
    const independent = ranked.filter(item => recall || (bridge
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
    for (const { e } of ranked.filter(item => (recall || item.rank > 0) &&
      !priorDreamIds.has(item.e.id)).slice(0, 3 - priorDreamNotes.length)) chosen.set(e.id, e);
  }
  const selectedTopics = sources.slice(0, topicFirst && !browse ? (focused ? 3 : 2) : 5);
  if (bridge && !selectedTopics.some(t => t.id === bridge.id)) selectedTopics.push(bridge);
  for (const t of selectedTopics) {
    const linked = matches.find(match => topicFirst && match.t.id === t.id)?.linked
      ?? entriesForTheme(t, entries, store.themeLinks);
    const ids = new Set(linked.map(e => e.id));
    const bridgeNote = t.id === bridge?.id && semantic?.relatedEntryId;
    const linkedRanked = ranked.filter(r => ids.has(r.e.id));
    if (bridgeNote) linkedRanked.sort((a, b) => Number(b.e.id === bridgeNote) - Number(a.e.id === bridgeNote));
    const selected = linkedRanked.slice(0, t.id === focused?.id ? 6 : t.id === bridge?.id ? 1 : topicFirst && !browse ? 2 : 1);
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
    notes: [...chosen.values()].map((e) => ({
      id: e.id,
      date: e.date,
      topicIds: sourceTopics.get(e.id),
      text: priorDreamIds.has(e.id)
        ? priorDreamExcerpt(e.body, semantic?.entries.get(e.id))
        : (semantic?.entries.get(e.id) ?? e.body).slice(0, 650),
      ...(currentIds.has(e.id) && { currentConversation: true }),
      feelings: e.feelings,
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
  const declinesSaving = /(?:не для дневника|не (?:записывай|запиши|сохраняй|сохрани|запоминай|запомни|(?:надо|нужно) (?:записывать|сохранять|запоминать)))(?!\p{L})/iu;
  if (current && declinesSaving.test(current.text)) return [];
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
      if (!previous.messageId || !text.trim() || declinesSaving.test(text)) return;
      turns.push({ messageId, text: text.slice(0, 1500), previousReply: previousReply.slice(0, 900),
        previousMessageId: previous.messageId });
      related.add(messageId);
    }
    for (let i = originIndex + 1; i < recent.length; i++) {
      const later = recent[i];
      const previous = recent[i - 1];
      if (declinesSaving.test(later.user)) {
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
    topicId: data.discussionTopicId === null ? null
      : context.topics.find(t => t.status === "active" && t.id === data.discussionTopicId)?.id
        ?? context.discussionTopicId,
    usedCards: data.usedCards as unknown,
    noCardReason: data.noCardReason as unknown,
    notes,
    progressAnswer,
    recallTags: data.recallTags as unknown,
    reflectionUpdate: data.reflectionUpdate as unknown,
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
  const additions = direct ? [{ ...notes[0], quote: direct }] : notes;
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
