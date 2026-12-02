import { isReviewJournal } from "./review-owner";
import { archivedForEntry, applyReviewVerdict, reviewFacts, reviewPdfText } from "./theme-review";
import { translate } from "./messages";
import { weekKey } from "./dates";
import type { LocaleId } from "./i18n";
import { mergeStores } from "./journal-api";
import { loadUserStore, saveUserStore } from "./redis";
import { entryInWindow, observationWindow } from "./session-summary";
import {
  applyVerdict,
  clipPattern,
  dedupComparison,
  fallbackVerdict,
  judgeFacts,
  judgeStamp,
  mergeThemes,
  modelRequestStamp,
  parseDedupHit,
  parseJudgeVerdict,
  patternFacts,
  patternFromThemes,
  patternKey,
  patternReplyUsable,
  patternVersionCurrent,
  pendingJudgeEntries,
  rankedThemes,
  type ThemeState,
} from "./themes";
import { emptyStore, type SessionTheme, type ThemeLink, type TherapyStore } from "./types";

/** Notes judged for one file. The hourly job cannot walk a whole journal. */
const SESSION_SHEET_JUDGE_CAP = 4;

export type SessionSheet = {
  themes: SessionTheme[];
  links: ThemeLink[];
  patternText: string;
  reviewText?: string;
  /** Judge stamps handled for this file. The week tab skips these notes. */
  judged: string[];
  judgedEntryIds: string[];
  patternStamp: string;
  /** Compare before saving so a completed PDF job cannot replace a newer week paragraph. */
  patternBase?: { stamp?: string; text: string };
  weekKey: string;
  /** False when the paragraph was already on the week. */
  freshPattern: boolean;
};

export type SessionSheetAsk = (input: {
  facts: string;
  stamp: string;
  kind: "judge" | "dedup" | "pattern" | "reviewJudge";
}) => Promise<{ text: string | null }>;

async function defaultAsk(
  userId: string,
  locale: LocaleId,
  input: Parameters<SessionSheetAsk>[0],
): Promise<{ text: string | null }> {
  const { completeBrief } = await import("@/app/api/brief/route");
  const result = await completeBrief({
    userId,
    facts: input.facts,
    stamp: input.stamp,
    locale,
    kind: input.kind,
  });
  return { text: result.text };
}

/**
 * Pattern and backlog for the session file.
 * `rememberSessionSheet` stores the result so the week tab does not ask again.
 */
export async function prepareSessionSheet(
  store: TherapyStore,
  locale: LocaleId,
  todayKey: string,
  now: Date,
  userId: string,
  ask?: SessionSheetAsk,
): Promise<SessionSheet> {
  const pilot = await isReviewJournal(userId);
  const run = ask ?? ((input) => defaultAsk(userId, locale, input));
  const period = observationWindow(store.sessions, store.entries, todayKey, now, store.profile?.therapy === false ? null : store.sessionPlan);
  const weekEntries = store.entries.filter((entry) => entryInWindow(entry, period));
  let state: ThemeState = {
    themes: [...(store.themes ?? [])],
    links: [...(store.themeLinks ?? [])],
  };
  const pending = pendingJudgeEntries(weekEntries, store.judgeSettled ?? [], period.days).slice(
    0,
    SESSION_SHEET_JUDGE_CAP,
  );
  const judged: string[] = [];
  const judgedEntryIds: string[] = [];
  for (const entry of pending) {
    const stamp = judgeStamp(entry);
    judged.push(stamp);
    judgedEntryIds.push(entry.id);
    let text: string | null = null;
    try {
      const archived=pilot ? state.themes.filter(t=>archivedForEntry(t,entry)) : [];
      const facts = judgeFacts(state.themes, entry, archived);
      text = (await run({
        facts,
        stamp: modelRequestStamp("j", stamp, 0, facts),
        kind: archived.length ? "reviewJudge" : "judge",
      })).text;
    } catch {
      text = null;
    }
    const verdict = text ? parseJudgeVerdict(text) : null;
    const applied = pilot ? applyReviewVerdict(state,entry,verdict ?? fallbackVerdict(entry)) : applyVerdict(
      state,
      entry,
      verdict ?? fallbackVerdict(entry),
      now.toISOString(),
      userId,
    );
    state = applied.state;
    let focus = verdict ? applied.touchedId : null;
    for (let pass = 0; pass < 2 && focus; pass += 1) {
      const theme = state.themes.find(
        (item) => item.id === focus && item.status === "active" && !item.dismissed,
      );
      if (!theme || theme.manual) break;
      const { candidates, facts } = dedupComparison(theme, state);
      if (candidates.length === 0) break;
      let dedupText: string | null = null;
      try {
        dedupText = (await run({
          facts,
          stamp: modelRequestStamp("d", stamp, pass, facts),
          kind: "dedup",
        })).text;
      } catch {
        dedupText = null;
      }
      const hit = dedupText ? parseDedupHit(dedupText) : null;
      if (!hit || hit.confidence < 0.85 || !candidates.some((candidate) => candidate.id === hit.themeId)) break;
      state = mergeThemes(state, hit.themeId, focus, hit.title, now.toISOString());
      focus = hit.themeId;
    }
  }

  const sessionDates = store.sessions.map((session) => session.date);
  const agenda = rankedThemes(state.themes, todayKey, sessionDates);
  const prep =
    store.weekPreps.find((item) => item.weekKey === period.weekKey) ??
    store.weekPreps.find((item) => item.weekKey === weekKey(now));
  const stored = prep?.patternText ? clipPattern(0, prep.patternText) : "";
  const facts = patternFacts(agenda, { entries: store.entries, links: state.links, dayKeys: period.days });
  const patternStamp = patternKey(agenda, locale, facts);
  const carried = {
    themes: state.themes,
    links: state.links,
    judged,
    judgedEntryIds,
    patternStamp,
    patternBase: { stamp: prep?.patternStamp, text: stored },
    weekKey: period.weekKey,
  };
  if(pilot && prep?.reviewSummary){
    const facts = reviewFacts(store.entries, weekEntries, state.themes, state.links);
    const text = reviewPdfText(prep.reviewSummary, facts, state.themes, translate(locale, "reviewSuccesses"), period.weekKey, locale);
    if (text) return { ...carried, patternText: "", reviewText: text, freshPattern: false };
  }
  if (pending.length === 0 && prep?.patternStamp === patternStamp && patternReplyUsable(stored)) {
    return { ...carried, patternText: stored, freshPattern: false };
  }

  let pattern = "";
  if (facts.trim()) {
    try {
      const text = (await run({
        facts,
        stamp: patternStamp,
        kind: "pattern",
      })).text;
      const clipped = text ? clipPattern(0, text) : "";
      if (patternReplyUsable(clipped)) pattern = clipped;
    } catch {
      pattern = "";
    }
  }
  return {
    ...carried,
    patternText: pattern || stored || patternFromThemes(agenda),
    // A failed refresh can show the previous paragraph, but must not mark it as upgraded.
    freshPattern: Boolean(pattern) || !stored,
  };
}

/** Writes the sheet onto a journal without dropping notes the tab saved in the meantime. */
export function applySessionSheet(store: TherapyStore, sheet: SessionSheet, now: Date): TherapyStore {
  const settled = new Set(store.judgeSettled ?? []);
  const freshIds = new Set(
    sheet.judgedEntryIds.filter((id, index) => {
      const entry = store.entries.find((item) => item.id === id);
      return Boolean(entry && sheet.judged[index] === judgeStamp(entry) && !settled.has(judgeStamp(entry)));
    }),
  );
  const themeIds = new Set(
    sheet.links.filter((link) => freshIds.has(link.entryId)).map((link) => link.themeId),
  );
  const patch = emptyStore();
  patch.themes = sheet.themes.filter((theme) => themeIds.has(theme.id));
  patch.themeLinks = sheet.links.filter((link) => freshIds.has(link.entryId));
  patch.judgeSettled = sheet.judged.filter((_, index) => freshIds.has(sheet.judgedEntryIds[index] ?? ""));
  const prep = store.weekPreps.find((item) => item.weekKey === sheet.weekKey);
  const existing = prep?.patternText ? clipPattern(0, prep.patternText) : "";
  if (
    sheet.freshPattern &&
    patternReplyUsable(sheet.patternText) &&
    (!patternReplyUsable(existing) || !patternVersionCurrent(prep?.patternStamp) ||
      (Boolean(sheet.patternBase) && prep?.patternStamp === sheet.patternBase?.stamp && existing === sheet.patternBase?.text))
  ) {
    patch.weekPreps = [
      {
        ...(prep ?? { weekKey: sheet.weekKey, talkNotes: "" }),
        weekKey: sheet.weekKey,
        updatedAt: now.toISOString(),
        patternText: sheet.patternText,
        patternStamp: sheet.patternStamp,
      },
    ];
  }
  return mergeStores(store, patch);
}

/** Keeps the formed sheet on the journal. A missed write still lets the file go out. */
export async function rememberSessionSheet(owner: string, sheet: SessionSheet, now = new Date()): Promise<void> {
  try {
    const fresh = await loadUserStore(owner);
    await saveUserStore(owner, applySessionSheet(fresh, sheet, now));
  } catch {
    // The tab forms the sheet later if this write does not land.
  }
}
