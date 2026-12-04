import { visibleJournalEntry } from "./companion-diary-entry";
import { addDays, formatLongDate } from "./dates";
import { feelingValence, SLOT_LABELS } from "./feelings";
import { checkinSlotForHour } from "./onboarding";
import type { CheckinSlot, Feeling, JournalEntry, TherapyStore } from "./types";
import { zonedParts } from "./zoned";

const slots = ["morning", "day", "evening"] as const;
// Keep polls in their own part of the day and away from the 17:00 follow-up and the 21:00 nudge.
const allowedHours: Record<CheckinSlot, number[]> = {
  morning: [9, 10, 11], day: [12, 13, 14, 15, 16], evening: [18, 19, 20],
};
type MoodMark = { date: string; feelings: Feeling[]; slot?: CheckinSlot; hour?: number };
type MoodPattern = { slot: CheckinSlot; observedDays: number; difficultDays: number;
  comparableDays: number; comparableDifficultDays: number; otherDifficultDays: number; hour?: number };

function isMoodMark(entry: JournalEntry, dropped: Set<string>) {
  // Bot-generated labels may be useful for browsing, but do not infer a person's routine from them.
  return entry.source !== "bot" && entry.feelings.length > 0 && !dropped.has(entry.id) && visibleJournalEntry(entry);
}

function marksBetween(store: TherapyStore, from: string, through: string, timeZone?: string | null): MoodMark[] {
  const dropped = new Set(store.droppedEntryIds);
  return store.entries.filter(entry => entry.date >= from && entry.date <= through && isMoodMark(entry, dropped)).map(entry => {
    const mark = { date: entry.date, feelings: entry.feelings };
    // Saving a free-form entry on a date does not identify the time its mood describes.
    if (entry.source !== "checkin" || !entry.slot) return mark;
    const time = Date.parse(entry.createdAt);
    const local = Number.isFinite(time) ? zonedParts(new Date(time), timeZone) : undefined;
    // Only use the answer hour when the poll was answered in its own part of the day and has not been edited.
    const hour = local?.dateKey === entry.date && checkinSlotForHour(local.hour) === entry.slot &&
      entry.createdAt === entry.updatedAt ? local.hour : undefined;
    return { ...mark, slot: entry.slot, hour };
  });
}

function summarizeTiming(marks: MoodMark[], requireTimely: boolean) {
  const bySlot = new Map(slots.map(slot => [slot, new Map<string, Set<Feeling>>()]));
  for (const mark of marks) {
    if (!mark.slot || (requireTimely && mark.hour === undefined)) continue;
    const days = bySlot.get(mark.slot)!;
    const feelings = days.get(mark.date) ?? new Set<Feeling>();
    mark.feelings.forEach(feeling => feelings.add(feeling));
    days.set(mark.date, feelings);
  }
  const summary = slots.map(slot => {
    const dates = bySlot.get(slot)!;
    const difficult = [...dates].filter(([, values]) => (feelingValence([...values]) ?? 0) < 0).map(([date]) => date).sort();
    return { slot, observedDays: dates.size, difficult, rate: dates.size ? difficult.length / dates.size : 0 };
  });
  return summary.map(row => {
    // Compare with the other parts of those same days when possible, and count each day only once.
    const other = new Map<string, Set<Feeling>>();
    for (const slot of slots) if (slot !== row.slot) for (const [date, feelings] of bySlot.get(slot)!) {
      if (!bySlot.get(row.slot)!.has(date)) continue;
      const previous = other.get(date) ?? new Set<Feeling>();
      feelings.forEach(feeling => previous.add(feeling));
      other.set(date, previous);
    }
    const otherDifficultDays = [...other.values()].filter(values => (feelingValence([...values]) ?? 0) < 0).length;
    const comparableDifficult = row.difficult.filter(date => other.has(date)).length;
    const difference = other.size ? (comparableDifficult - otherDifficultDays) / other.size : 0;
    const spread = row.difficult.length > 0 && row.difficult.at(-1)! >= addDays(row.difficult[0], 10);
    const failed = { observedDays: row.observedDays < 5, comparableDays: other.size < 4,
      difficultDays: row.difficult.length < 3, rate: row.rate < 0.6, difference: difference < 0.25, spread: !spread };
    return { ...row, comparableDays: other.size, comparableDifficultDays: comparableDifficult, otherDifficultDays, difference, failed };
  });
}

function findPattern(marks: MoodMark[]): MoodPattern | undefined {
  const [recurring] = summarizeTiming(marks, true).filter(row => !Object.values(row.failed).some(Boolean))
    .sort((a, b) => b.difference - a.difference || b.observedDays - a.observedDays);
  if (!recurring) return;

  const observed = marks.filter(mark => mark.slot === recurring.slot && recurring.difficult.includes(mark.date) &&
    mark.hour !== undefined && (feelingValence(mark.feelings) ?? 0) < 0);
  const times = allowedHours[recurring.slot].map(hour => ({
    hour,
    exact: new Set(observed.filter(mark => mark.hour === hour).map(mark => mark.date)).size,
    nearby: new Set(observed.filter(mark => Math.abs(mark.hour! - hour) <= 1).map(mark => mark.date)).size,
  })).sort((a, b) => b.nearby - a.nearby || b.exact - a.exact || a.hour - b.hour);
  const strongest = times[0];
  return {
    slot: recurring.slot, observedDays: recurring.observedDays, difficultDays: recurring.difficult.length,
    comparableDays: recurring.comparableDays, comparableDifficultDays: recurring.comparableDifficultDays,
    otherDifficultDays: recurring.otherDifficultDays,
    ...(strongest.nearby >= 3 && strongest.exact >= 2 ? { hour: strongest.hour } : {}),
  };
}

export function moodTimingAudit(store: TherapyStore, today: string, timeZone?: string | null) {
  const from = addDays(today, -41);
  const through = addDays(today, -1);
  const marks = marksBetween(store, from, through, timeZone);
  const recorded = summarizeTiming(marks, false);
  return {
    from, through, markDays: new Set(marks.map(mark => mark.date)).size,
    untimedDays: new Set(marks.filter(mark => !mark.slot).map(mark => mark.date)).size,
    timelyDays: new Set(marks.filter(mark => mark.hour !== undefined).map(mark => mark.date)).size,
    slots: summarizeTiming(marks, true).map(({ difficult, ...slot }, index) => ({
      ...slot, difficultDays: difficult.length, allPollDays: recorded[index].observedDays,
      allDifficultPollDays: recorded[index].difficult.length,
      spanDays: difficult.length ? Math.round((Date.parse(difficult.at(-1)!) - Date.parse(difficult[0])) / 86_400_000) : null,
    })),
  };
}

export function companionMoodHistory(store: TherapyStore, today: string, timeZone?: string | null) {
  const from = addDays(today, -41);
  const marks = marksBetween(store, from, today, timeZone);
  if (!marks.length) return;
  const days = new Map<string, Set<Feeling>>();
  for (const { date, feelings } of marks) {
    const values = days.get(date) ?? new Set<Feeling>();
    feelings.forEach(feeling => values.add(feeling));
    days.set(date, values);
  }
  // A new entry today must not move this same day's planned check-in.
  const pattern = findPattern(marks.filter(mark => mark.date < today));
  return {
    from, through: today, daysWithMarks: days.size,
    recent: [...days].sort(([a], [b]) => b.localeCompare(a)).slice(0, 8)
      .map(([date, feelings]) => ({ date, feelings: [...feelings] })),
    ...(pattern && { pattern }),
  };
}

export function moodCheckinHours(store: TherapyStore, today: string, timeZone?: string | null) {
  if (!store.notify.moodPolls) return;
  const pattern = companionMoodHistory(store, today, timeZone)?.pattern;
  if (!pattern ||
    (store.notify.moodFrequency === "evening" && pattern.slot !== "evening")) return;
  return { [pattern.slot]: pattern.hour ?? allowedHours[pattern.slot][0] } as Partial<Record<CheckinSlot, number>>;
}

const dateMonths = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");
const moodQuestion = /^(?:(?:подскажи(?:те)?|скажи(?:те)?|напомни(?:те)?|посмотри(?:те)?|покажи(?:те)?)[,\s]+)?(?:какое (?:у меня )?(?:было )?настроение|каким было мо[её] настроение|как я себя чувствовал[аи]?|что я чувствовал[аи]?|что я отмечал[аи]? (?:по настроению|из чувств))(?!\p{L})/iu;
const namedDate = new RegExp(`(?:^|\\s)(\\d{1,2})\\s+(${dateMonths.join("|")})(?:\\s+(\\d{4}))?(?!\\p{L})`, "iu");

export function asksMoodHistory(text: string) {
  return moodQuestion.test(text.trim());
}

function askedMoodDate(text: string, today: string, dateOnly: boolean) {
  const iso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/u.exec(text);
  const numeric = /(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?!\d)/u.exec(text);
  const named = namedDate.exec(text);
  const isBare = (matched: string) => /^(?:за|на)?\s*[.!?]*$/iu.test(text.replace(matched, "").trim());
  if (iso || numeric || named) {
    if (dateOnly && !isBare((iso ?? numeric ?? named)![0])) return;
    const day = iso?.[3] ?? numeric?.[1] ?? named?.[1];
    const month = iso?.[2] ?? numeric?.[2] ?? String(dateMonths.indexOf(named![2].toLowerCase()) + 1);
    const year = iso?.[1] ?? numeric?.[3] ?? named?.[3];
    const suffix = `-${month.padStart(2, "0")}-${day!.padStart(2, "0")}`;
    const guessed = today.slice(0, 4) + suffix;
    const date = year ? year + suffix : guessed > today ? String(Number(today.slice(0, 4)) - 1) + suffix : guessed;
    const parsed = new Date(date + "T12:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
  }
  const match = /(?:^|[^\p{L}])(позавчера|вчера|сегодня)(?!\p{L})/iu.exec(text);
  if (dateOnly && (!match || !isBare(match[0]))) return;
  const relative = match?.[1].toLowerCase();
  return relative ? addDays(today, relative === "позавчера" ? -2 : relative === "вчера" ? -1 : 0) : undefined;
}

export function moodHistoryReply(store: TherapyStore, text: string, today: string, timeZone?: string | null, awaitingDate = false) {
  const direct = asksMoodHistory(text);
  if (!direct && !awaitingDate) return;
  const date = askedMoodDate(text.trim(), today, !direct);
  if (date === null) return { text: "Не получилось разобрать дату. Напиши её, например, «12 ноября».", awaitingDate: true };
  if (!date) return direct && !/\sкогда\s/iu.test(text)
    ? { text: "За какой день посмотреть отметки настроения?", awaitingDate: true } : undefined;
  const when = formatLongDate(date, "ru");
  const marks = marksBetween(store, date, date, timeZone);
  if (!marks.length) return { text: `За ${when} отметок настроения нет.` };
  const bySlot = [...slots, undefined].flatMap(slot => {
    const feelings = [...new Set(marks.filter(mark => mark.slot === slot).flatMap(mark => mark.feelings))];
    return feelings.length ? [slot ? `${SLOT_LABELS[slot]}: ${feelings.join(", ")}` : feelings.join(", ")] : [];
  });
  return { text: `Отметки настроения за ${when}\n${bySlot.join("\n")}` };
}
