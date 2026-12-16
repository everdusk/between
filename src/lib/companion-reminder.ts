import { resolveTimeZone, zonedParts } from "./zoned";

type Cadence = "once" | "daily" | "weekdays" | "weekends" | "weekly";
export type CompanionReminderSchedule = { hour: number; minute: number; timeZone: string; cadence: Cadence; weekday?: number };
type ReminderCommand =
  | { kind: "list" }
  | { kind: "cancel"; id: number }
  | { kind: "help"; reason: "time" | "schedule" | "text" | "past" | "cancel" }
  | { kind: "create"; text: string; schedule: CompanionReminderSchedule; due: number };

const dayMs = 86_400_000;
const weekdays = [
  ["воскресенье", "воскресеньям"], ["понедельник", "понедельникам"],
  ["вторник", "вторникам"], ["среду", "средам"], ["четверг", "четвергам"],
  ["пятницу", "пятницам"], ["субботу", "субботам"],
];
const repeating = /(?<![\p{L}\p{N}])(?:каждый день|ежедневно|по будням|по выходным|кажд(?:ый|ую|ое)\s+(?:воскресенье|понедельник|вторник|среду|четверг|пятницу|субботу)|по\s+(?:воскресеньям|понедельникам|вторникам|средам|четвергам|пятницам|субботам))(?!\p{L})/iu;
const relativeDate = /(?<!\p{L})(сегодня|завтра|послезавтра)(?!\p{L})/iu;
const namedDay = /(?<!\p{L})(?:в|на)\s+(воскресенье|понедельник|вторник|среду|четверг|пятницу|субботу)(?!\p{L})/iu;
const months = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const exactDate = new RegExp("(?<![\\p{L}\\p{N}])(\\d{1,2})\\s+(" + months.join("|") + ")(?:\\s+(20\\d{2})(?:\\s+года)?)?(?!\\p{L})", "iu");
const numericDate = /(?<![\p{L}\d.])(?:в\s+)?(\d{1,2})\.(\d{1,2})(?:\.(20\d{2}))?(?![\p{L}\d]|\.\d)/iu;
const unsupportedSchedule = /(?<!\p{L})(?:кажд(?:ый|ую|ое|ые)|раз в (?:неделю|месяц)|через\s+(?:(?:\d+|одну|два|две|три|пол)\s+)?(?:секунд|минут|час|день|дн[яе]|недел|месяц|год)\p{L}*|по (?:утрам|вечерам|ночам)|в следующ(?:ий|ую|ее))(?!\p{L})/iu;
const atTime = /(?<![\p{L}\p{N}])(?:(?:часов\s+)?в\s+([01]?\d|2[0-3])(?::([0-5]\d))?|([01]?\d|2[0-3]):([0-5]\d))(?:\s+час(?:а|ов)?)?(?:\s+(утра|дня|вечера|ночи))?(?![\p{L}\d:]|\.\d)/giu;

export function parseCompanionReminderManagement(input: string): ReminderCommand | undefined {
  const text = input.trim().replace(/\s+/gu, " ");
  if (/^(?:покажи(?:те)?\s+)?(?:мои|активные) напоминания[.!?]?$/iu.test(text)) return { kind: "list" };
  const cancel = /^отмени(?:те)?(?: мне)? напоминание(?:\s+(?:№\s*|номер\s+)?(\d{1,12}))?[.!?]?$/iu.exec(text);
  if (cancel) return cancel[1] ? { kind: "cancel", id: Number(cancel[1]) } : { kind: "help", reason: "cancel" };
}

function dayKey(date: string, offset: number) {
  return new Date(Date.parse(date + "T00:00:00Z") + offset * dayMs).toISOString().slice(0, 10);
}

function localInstant(day: string, schedule: CompanionReminderSchedule) {
  const { hour, minute, timeZone } = schedule;
  const target = Date.parse(day + "T" + clockLabel(hour, minute) + ":00Z");
  // Both offsets must be tried when clocks go back. The first occurrence wins.
  const candidates = [-dayMs, 0, dayMs].map(delta => {
    const sample = target + delta;
    const local = zonedParts(new Date(sample), timeZone);
    const offset = Date.parse(local.dateKey + "T" + clockLabel(local.hour, local.minute) + ":00Z") - sample;
    return target - offset;
  }).filter(candidate => {
    const local = zonedParts(new Date(candidate), timeZone);
    return local.dateKey === day && local.hour === hour && local.minute === minute;
  });
  return candidates.length ? Math.min(...candidates) : undefined;
}

export function nextCompanionReminder(schedule: CompanionReminderSchedule, after: number, explicitDay?: string) {
  const day = zonedParts(new Date(after), schedule.timeZone).dateKey;
  for (let offset = 0; offset < (explicitDay ? 1 : 15); offset++) {
    const candidate = explicitDay ?? dayKey(day, offset);
    const weekday = new Date(candidate + "T00:00:00Z").getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    if (schedule.cadence === "weekdays" && weekend || schedule.cadence === "weekends" && !weekend ||
        schedule.cadence === "weekly" && weekday !== schedule.weekday) continue;
    const due = localInstant(candidate, schedule);
    if (due !== undefined && due > after) return due;
  }
}

// An event time in a question about an earlier decision is not a request
// to notify. Ambiguous questions stay in chat and never create queue entries.
export function reminderParts(input: string) {
  const match = /^(напомни(?:те)?(?: мне)?\s+[^!?\n]+?[.!…\n])\s*((?:а )?(?:сейчас|ещ[её]|заодно|пока|теперь|кстати)\s+[\s\S]+)$/iu.exec(input.trim());
  if (!match || !/(?:[?？]|помоги|расскажи|напиши|подскажи|объясни|сформулируй)/iu.test(match[2])) return;
  return { command: match[1].trim(), conversation: match[2].trim() };
}

function recallQuestion(rest: string) {
  const line = rest.replace(/^[\s,:]+/u, "");
  return /^(?:(?:о|об|с|у|на|для|в|во|к|ко|про|от|из-за) )?(?:ч[её]м|что мы|что я|когда|кому|куда|кто|кем|кого|како\p{L}*|как|сколько|зачем|почему|где)(?!\p{L})/iu.test(line) ||
    /^(?:мы|я|ты) (?:в итоге |уже |вчера )?(?:решил|говорил|писал|обещал|обсуждал|договорил|просил|планировал)/iu.test(line) ||
    (/[?？]/u.test(line) && /(?:^|[\s,])(?:я|мы|ты|он[аи]?|или|ли|что|когда|где|во сколько)(?!\p{L})/iu.test(line));
}

export function parseCompanionReminder(input: string, now: number, timeZone?: string | null): ReminderCommand | undefined {
  const management = parseCompanionReminderManagement(input);
  if (management) return management;
  const text = input.trim().replace(/\s+/gu, " ");
  const command = /^(?:пожалуйста[, ]+)?(напомни(?:те)?|напоминай(?:те)?|поставь(?:те)? напоминание)(?=\s|[:,.!?]|$)/iu.exec(text);
  if (!command) return;
  let rest = text.slice(command[0].length).replace(/^[\s,:]+/u, "").replace(/^мне(?:\s+|$)/iu, "");
  if (/^напомни(?:те)?$/iu.test(command[1]) && recallQuestion(rest)) return;
  const times = [...rest.matchAll(atTime)];
  if (times.length !== 1) return { kind: "help", reason: "time" };
  const time = times[0];
  const originalHour = Number(time[1] ?? time[3]);
  const minute = Number(time[2] ?? time[4] ?? 0);
  const period = time[5]?.toLowerCase();
  if (period && (originalHour > 12 || originalHour === 0)) return { kind: "help", reason: "time" };
  const hour = period === "вечера" || period === "дня" ? originalHour % 12 + 12
    : period === "ночи" || period === "утра" ? originalHour % 12 : originalHour;
  rest = rest.replace(time[0], " ");
  const repeatingMatch = repeating.exec(rest);
  const date = relativeDate.exec(rest);
  const weekdayDate = namedDay.exec(rest);
  const monthDate = exactDate.exec(rest);
  const numberDate = numericDate.exec(rest);
  const calendarDate = monthDate ?? numberDate;
  if ([repeatingMatch, date, weekdayDate, monthDate, numberDate].filter(Boolean).length > 1)
    return { kind: "help", reason: "schedule" };
  const recurrence = repeatingMatch?.[0].toLowerCase();
  const weekday = recurrence ? weekdays.findIndex(forms => forms.some(form => recurrence.endsWith(" " + form))) : -1;
  const cadence: Cadence = weekday >= 0 ? "weekly" : recurrence === "по будням" ? "weekdays"
    : recurrence === "по выходным" ? "weekends" : recurrence ? "daily" : "once";
  if (repeatingMatch) rest = rest.replace(repeatingMatch[0], " ");
  if (date) rest = rest.replace(date[0], " ");
  if (weekdayDate) rest = rest.replace(weekdayDate[0], " ");
  if (calendarDate) rest = rest.replace(calendarDate[0], " ");
  if ((cadence === "once" && /^напоминай/iu.test(command[1])) ||
      unsupportedSchedule.test(rest) || repeating.test(rest) || namedDay.test(rest) ||
      relativeDate.test(rest) || exactDate.test(rest) || numericDate.test(rest) ||
      ((recurrence || weekdayDate) && /(?<!\p{L})(?:и|или)\s+(?:понедельник(?:ам)?|вторник(?:ам)?|сред[уа]м?|четверг(?:ам)?|пятниц[уа]м?|суббот[уа]м?|воскресенье|воскресеньям)(?!\p{L})/iu.test(rest)))
    return { kind: "help", reason: "schedule" };
  const task = rest.trim().replace(/^[\s,.:;]+|[\s,.:;]+$/gu, "").replace(/\s+,/gu, ",").replace(/\s+/gu, " ");
  if (!task || task.length > 500) return { kind: "help", reason: "text" };
  const tz = resolveTimeZone(timeZone);
  const schedule = { hour, minute, timeZone: tz, cadence, ...(weekday >= 0 && { weekday }) };
  const localDay = zonedParts(new Date(now), tz).dateKey;
  const dateOffset = date?.[0].toLowerCase() === "сегодня" ? 0 : date?.[0].toLowerCase() === "завтра" ? 1 : 2;
  let explicitDay = date ? dayKey(localDay, dateOffset) : undefined;
  if (weekdayDate) {
    const weekday = weekdays.findIndex(forms => forms[0] === weekdayDate[1].toLowerCase());
    const weekdaySchedule = { ...schedule, cadence: "weekly" as const, weekday };
    const due = nextCompanionReminder(weekdaySchedule, now);
    return due === undefined ? { kind: "help", reason: "past" } : { kind: "create", text: task, schedule, due };
  }
  if (calendarDate) {
    const month = (monthDate ? String(months.indexOf(monthDate[2].toLowerCase()) + 1) : calendarDate[2]).padStart(2, "0");
    const day = calendarDate[1].padStart(2, "0");
    const inYear = month + "-" + day;
    const year = calendarDate[3] ?? String(Number(localDay.slice(0, 4)) + Number(inYear < localDay.slice(5)));
    explicitDay = year + "-" + inYear;
    const valid = new Date(explicitDay + "T00:00:00Z");
    if (!Number.isFinite(valid.getTime()) || valid.toISOString().slice(0, 10) !== explicitDay)
      return { kind: "help", reason: "schedule" };
  }
  const due = nextCompanionReminder(schedule, now, explicitDay);
  return due === undefined ? { kind: "help", reason: "past" } : { kind: "create", text: task, schedule, due };
}

function clockLabel(hour: number, minute: number) {
  return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
}

export function companionReminderTime(schedule: CompanionReminderSchedule, due: number) {
  const local = zonedParts(new Date(due), schedule.timeZone);
  const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: schedule.timeZone }).format(due);
  const first = date + " в " + clockLabel(local.hour, local.minute);
  const patterns = { once: "", daily: "Каждый день", weekdays: "По будням", weekends: "По выходным",
    weekly: "По " + (weekdays[schedule.weekday ?? 0]?.[1] ?? "") };
  return schedule.cadence === "once" ? first
    : patterns[schedule.cadence] + " в " + clockLabel(schedule.hour, schedule.minute) + ". Ближайшее " + first;
}
