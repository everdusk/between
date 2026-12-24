import { createHash } from "node:crypto";
import { parseDateKey, weekKey } from "./dates";
import { therapyWindow } from "./session-summary";
import type { CompanionState } from "./companion-memory";
import type { JournalEntry, TherapyStore } from "./types";

export const forgetCommand = (text: string) => /^забудь[.!]?$/iu.test(text.trim());

type Contribution = { entryId: string; hash: string; length: number; addedFeelings: JournalEntry["feelings"] };
export type ExchangeEffects = { contributions: Contribution[]; replyId?: number; stickerId?: number };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// Keep fingerprints, rather than another copy of private diary text.
export function exchangeEffects(before: JournalEntry[], changed: JournalEntry[]): ExchangeEffects {
  const contributions: Contribution[] = [];
  for (const entry of changed) {
    const old = before.find(item => item.id === entry.id);
    if (old && !entry.body.startsWith(old.body + "\n\n")) continue;
    const added = old ? entry.body.slice(old.body.length + 2) : entry.body;
    if (added) contributions.push({ entryId: entry.id, hash: digest(added), length: added.length,
      addedFeelings: entry.feelings.filter(feeling => !old?.feelings.includes(feeling)) });
  }
  return { contributions };
}

function withoutContribution(body: string, part: Contribution) {
  let start = 0;
  while (start < body.length) {
    const end = start + part.length;
    if ((end === body.length || body.startsWith("\n\n", end)) && digest(body.slice(start, end)) === part.hash)
      return [body.slice(0, start).replace(/\n\n$/u, ""), body.slice(end).replace(/^\n\n/u, "")].filter(Boolean).join("\n\n");
    const separator = body.indexOf("\n\n", start);
    if (separator < 0) break;
    start = separator + 2;
  }
}

export function forgetExchange(store: TherapyStore, state: CompanionState, id: number, effects: ExchangeEffects | null, at: string, original?: string) {
  const prefix = "companion-tg-" + id + "-";
  const owned = (value?: string) => Boolean(value?.startsWith(prefix));
  const selected = state.recent.find(t => t.messageId === id) ?? state.pastExchanges?.find(t => t.messageId === id);
  const source = original || selected?.user;
  const removed = new Set<string>(), changed = new Set<string>(), weeks = new Set<string>();
  let needsReview = false;
  const entries = store.entries.flatMap(entry => {
    let part = effects?.contributions.find(c => c.entryId === entry.id);
    // Legacy appends have no fingerprint. Require both a review link and a verbatim passage.
    const legacyAppend = !effects && store.themes.some(t => t.review?.some(e => e.entryId === entry.id && e.id.startsWith("detail:" + prefix)));
    if (!part && !owned(entry.id) && !legacyAppend) return [entry];
    if (!part && !effects && source) {
      const paragraphs = entry.body.split("\n\n").filter(p => p && source.includes(p));
      if (paragraphs.length === 1) part = { entryId: entry.id, hash: digest(paragraphs[0]), length: paragraphs[0].length, addedFeelings: [] };
    }
    const body = part && withoutContribution(entry.body, part);
    if (body === undefined) { needsReview = true; return [entry]; }
    changed.add(entry.id);
    weeks.add(weekKey(parseDateKey(entry.date)));
    if (store.weekPreps.length) weeks.add(therapyWindow(store.sessions, store.entries, entry.date, new Date(entry.createdAt), store.sessionPlan).weekKey);
    if (!body) { removed.add(entry.id); return []; }
    return [{ ...entry, body, updatedAt: at, feelings: entry.feelings.filter(f => !part?.addedFeelings.includes(f)) }];
  });
  const themeLinks = store.themeLinks.filter(l => !removed.has(l.entryId));
  const forgotten = new Set(store.forgottenTopicItems);
  let reviewChanged = false;
  const themes = store.themes.flatMap(t => {
    const quotes = t.quotes.filter(q => !removed.has(q.entryId) && (!changed.has(q.entryId) || entries.some(e => e.id === q.entryId && e.body.includes(q.text))));
    const review = t.review?.filter(e => e.sourceMessageId !== id && !e.sourceMessageIds?.includes(id) && !removed.has(e.entryId ?? "") && !removed.has(e.beforeId ?? "") &&
      !e.id.startsWith("detail:" + prefix) && !e.id.split(":").some(owned));
    const lostLink = store.themeLinks.some(l => l.themeId === t.id && removed.has(l.entryId));
    for (const e of t.review ?? []) if (!review?.includes(e)) {
      forgotten.add(e.id);
      reviewChanged = true;
    }
    if (!lostLink && quotes.length === t.quotes.length && review?.length === t.review?.length) return [t];
    const count = new Set([...themeLinks.filter(l => l.themeId === t.id).map(l => l.entryId), ...quotes.map(q => q.entryId)]).size;
    if (!count && !t.manual && !t.outcome && !review?.length) {
      forgotten.add(t.id);
      for (const alias of t.mergedIds ?? []) forgotten.add(alias);
      return [];
    }
    return [{ ...t, quotes, review, count, updatedAt: at }];
  });
  const nextStore = { ...store, entries, themes, themeLinks,
    ...(forgotten.size && { forgottenTopicItems: [...forgotten] }),
    droppedEntryIds: [...new Set([...(store.droppedEntryIds ?? []), ...removed])],
    judgeSettled: store.judgeSettled.filter(s => ![...changed].some(entryId => s.startsWith("2:" + entryId + ":"))),
    weekPreps: store.weekPreps.map(w => weeks.has(w.weekKey) ? { ...w, briefText: undefined, briefStamp: undefined,
      patternText: undefined, patternStamp: undefined, reviewSummary: undefined, clearedSummaryAt: at, updatedAt: at } : w),
  };
  const forgetTurns = (turns: CompanionState["recent"]) => turns.filter(t =>
    t.messageId !== id && !t.recalledMessageIds?.includes(id)).map(t => {
    const quoted = t.replyTo && (t.replyTo.messageId === id || (effects?.replyId && t.replyTo.messageId === effects.replyId) ||
      (effects?.stickerId && t.replyTo.messageId === effects.stickerId) ||
      (t.replyTo.text && [source, selected?.reply].some(s => s?.includes(t.replyTo!.text))));
    const retried = t.retryOf && (t.retryOf === source || t.retryOf === selected?.user);
    const confirmed = t.tags?.confirmed?.exchangeId === id;
    return {
      ...t,
      ...((quoted || retried) && { replyTo: undefined, retryOf: undefined }),
      ...(confirmed && { tags: { ...t.tags!, confirmed: undefined } }),
    };
  });
  const recent = forgetTurns(state.recent);
  const pastExchanges = state.pastExchanges && forgetTurns(state.pastExchanges);
  const follow = state.followUp?.messageId === id;
  const name = state.nameMessageId === id;
  const personalMemory = state.personalMemory?.filter(item => item.messageId !== id && item.requestMessageId !== id && item.scopeMessageId !== id);
  const ruleQuestion = state.personalRuleQuestion?.messageId === id;
  const age = state.intake?.ageMessageId === id;
  const about = state.intake?.aboutMessageId === id;
  const personalChanged = name || age || about || ruleQuestion || personalMemory?.length !== state.personalMemory?.length;
  const reflections = state.reflections?.filter(thread => !thread.sourceIds.includes(id));
  const reflectionChanged = reflections?.length !== state.reflections?.length;
  const nextState = { ...state, pendingDelivery: undefined, recent, ...(follow && { followUp: undefined }),
    ...(state.diaryBatch && { diaryBatch: { ...state.diaryBatch,
      turns: state.diaryBatch.turns.filter(t => t.id !== id) } }),
    ...(pastExchanges && { pastExchanges }),
    ...(state.intake && (age || about) && { intake: { ...state.intake,
      ...(age && { age: undefined, ageMessageId: undefined }), ...(about && { about: undefined, aboutMessageId: undefined }),
    } }),
    ...(name && { name: undefined, nameMessageId: undefined }),
    ...(ruleQuestion && { personalRuleQuestion: undefined }),
    ...(personalChanged && { personalMemory }),
    ...(reflectionChanged && { reflections }),
    ...(state.conversation && { conversation: { ...state.conversation, notes: state.conversation.notes.filter(n => !changed.has(n.id)) } }) };
  return { store: nextStore, state: nextState, needsReview, follow, journalChanged: changed.size > 0 || reviewChanged,
    found: Boolean(effects || selected || changed.size || reviewChanged || needsReview || personalChanged || reflectionChanged) };
}
