import { getRedis } from "./redis";
import { landingReport, landingStep } from "./landing-funnel";
import type { BotMilestone } from "./analytics-model";
import type { RequestTopic } from "./audience-model";
import { analyticsDedupToken, analyticsRedis } from "./analytics";
import {
  analyticsCount,
  analyticsDedupKey,
  analyticsQuiet,
  reportDaySpan,
  statsWindow,
} from "./analytics-model";
import { weekdayShort } from "./dates";
import { ONBOARD_HOURS } from "./onboarding";
import { feelingLabel } from "./messages";
import { PICKER_FEELINGS, type Feeling, DEFAULT_TIME_ZONE } from "./types";
import { todayInTimeZone } from "./zoned";

const DEDUP_TTL_SEC = 3 * 24 * 60 * 60;
const COUNTER_TTL_SEC = 400 * 24 * 60 * 60;

const DAY_KEYS = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-10", "2026-01-11"];

const STEP_MARKS = ["start", "yes", "no", "days", "time", "mood", "note"] as const;
const WEEKDAY_MARKS = DAY_KEYS.map((_, index) => `wd${index}`);
const HOUR_MARKS = ONBOARD_HOURS.map((hour) => `h${String(hour).padStart(2, "0")}`);
const FEELING_MARKS = PICKER_FEELINGS.map((_, index) => `f${index}`);
// Only closed categories go into shared counters. Never use a profile value as a Redis key.
const ages = { under18: "до 18", age18: "18–24", age25: "25–34", age35: "35–44", age45: "45+" };
const needs = {
  write: "подобрать слова", witness: "выговориться", connect: "поделиться", orient: "сориентироваться",
  explore: "разобраться", steady: "успокоиться", explain: "получить объяснение", act: "решить, что делать",
  distract: "отвлечься", chat: "поболтать", unknown: "не определён",
} satisfies Record<import("./companion-turn").ConversationNeed | "unknown", string>;
const intakeLabels = {
  adult: "Подтверждение 18+", goal: "Выбор цели",
  hello: "Приветствие", tour: "Знакомство", how: "Как это работает", profile: "Профиль",
  female: "женский", male: "мужской", named: "Имя", ...ages,
  withPsychologist: "да", withoutPsychologist: "нет", request: "Первый запрос", ...needs,
};
export type IntakeMark = keyof typeof intakeLabels;
const milestones: Partial<Record<string, BotMilestone | "adult" | "goal">> = {
  adult: "adult", goal: "goal", hello: "onboarding_welcome", tour: "onboarding_tour", how: "onboarding_methods",
  profile: "onboarding_profile", gender: "onboarding_gender", named: "onboarding_name",
  age: "onboarding_age", therapy: "onboarding_therapy", request: "onboarding_complete",
};
const intakeMarks = Object.keys(intakeLabels) as IntakeMark[];
type IntakeCounts = Record<IntakeMark, number>;
function intakeCounts(value: (mark: IntakeMark) => number): IntakeCounts {
  return Object.fromEntries(intakeMarks.map(mark => [mark, value(mark)])) as IntakeCounts;
}
const ALL_MARKS = [...intakeMarks, ...STEP_MARKS, ...WEEKDAY_MARKS, ...HOUR_MARKS, ...FEELING_MARKS];
const MARK_SET = new Set<string>(ALL_MARKS);

type CounterRedis = {
  eval: (script: string, keys: string[], args: string[]) => Promise<unknown>;
};

export type BotFunnelChoice =
  | { step: "intake"; mark: IntakeMark }
  | { step: "start" | "yes" | "no" | "note" }
  | { step: "days"; days: number[] }
  | { step: "time"; hour: number }
  | { step: "mood"; feeling: Feeling };

export type BotFunnelCounts = {
  intake: IntakeCounts;
  start: number;
  yes: number;
  no: number;
  days: number;
  time: number;
  mood: number;
  note: number;
  weekdays: number[];
  hours: number[];
  feelings: number[];
};

export type BotFunnelReport = {
  windowDays: number;
  totals: BotFunnelCounts;
  today: BotFunnelCounts;
  messengers: { telegram: BotFunnelCounts; max: BotFunnelCounts };
};

export function emptyBotFunnel(): BotFunnelCounts {
  return {
    intake: intakeCounts(() => 0),
    start: 0,
    yes: 0,
    no: 0,
    days: 0,
    time: 0,
    mood: 0,
    note: 0,
    weekdays: DAY_KEYS.map(() => 0),
    hours: ONBOARD_HOURS.map(() => 0),
    feelings: PICKER_FEELINGS.map(() => 0),
  };
}

export function funnelCounterKey(day: string, messenger: "telegram" | "max", mark: string): string {
  return `between:analytics:funnel:${day}:${messenger}:${mark}`;
}

/** Counter names for one committed answer. Toggles are not answers. */
export function marksForChoice(choice: BotFunnelChoice): string[] {
  if (choice.step === "intake") {
    if (!Object.hasOwn(intakeLabels, choice.mark)) return [];
    return Object.hasOwn(needs, choice.mark) ? ["request", choice.mark] : [choice.mark];
  }
  if (choice.step === "days") {
    const days = [...new Set(choice.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort(
      (a, b) => a - b,
    );
    return ["days", ...days.map((day) => `wd${day}`)];
  }
  if (choice.step === "time") {
    const hour = ONBOARD_HOURS.find((item) => item === choice.hour);
    return hour == null ? ["time"] : ["time", `h${String(hour).padStart(2, "0")}`];
  }
  if (choice.step === "mood") {
    const index = PICKER_FEELINGS.findIndex((item) => item === choice.feeling);
    return index < 0 ? ["mood"] : ["mood", `f${index}`];
  }
  return [choice.step];
}

function countsFrom(raw: (number | string | null)[]): BotFunnelCounts {
  const counts = emptyBotFunnel();
  const value = (mark: string) => analyticsCount(raw[ALL_MARKS.indexOf(mark)]);
  counts.intake = intakeCounts(value);
  counts.start = value("start");
  counts.yes = value("yes");
  counts.no = value("no");
  counts.days = value("days");
  counts.time = value("time");
  counts.mood = value("mood");
  counts.note = value("note");
  counts.weekdays = WEEKDAY_MARKS.map((mark) => value(mark));
  counts.hours = HOUR_MARKS.map((mark) => value(mark));
  counts.feelings = FEELING_MARKS.map((mark) => value(mark));
  return counts;
}

export function addBotFunnel(left: BotFunnelCounts, right: BotFunnelCounts): BotFunnelCounts {
  return {
    intake: intakeCounts(mark => left.intake[mark] + right.intake[mark]),
    start: left.start + right.start,
    yes: left.yes + right.yes,
    no: left.no + right.no,
    days: left.days + right.days,
    time: left.time + right.time,
    mood: left.mood + right.mood,
    note: left.note + right.note,
    weekdays: left.weekdays.map((count, index) => count + (right.weekdays[index] ?? 0)),
    hours: left.hours.map((count, index) => count + (right.hours[index] ?? 0)),
    feelings: left.feelings.map((count, index) => count + (right.feelings[index] ?? 0)),
  };
}

function sumRows(rows: { counts: BotFunnelCounts }[]): BotFunnelCounts {
  return rows.reduce((sum, row) => addBotFunnel(sum, row.counts), emptyBotFunnel());
}

export async function recordBotFunnel(
  redis: CounterRedis,
  input: {
    userId: number | string;
    messenger: "telegram" | "max";
    day: string;
    pepper: string;
    choice: BotFunnelChoice;
  },
): Promise<BotMilestone | "adult" | "goal" | undefined> {
  const dedupKey = analyticsDedupKey(input.day);
  if (input.choice.step === "intake") {
    const { mark } = input.choice;
    const marks = marksForChoice(input.choice);
    if (!marks.length) return;
    // One first answer per question, even when the tour is replayed with other choices.
    const step = Object.hasOwn(ages, mark) ? "age" : mark === "male" || mark === "female" ? "gender"
      : mark === "withPsychologist" || mark === "withoutPsychologist" ? "therapy" : marks[0];
    const token = analyticsDedupToken(input.pepper, `${input.messenger}:${input.userId}:intake:${step}:${input.day}`);
    const added = await countOnce(redis, dedupKey, token, marks.map(key => funnelCounterKey(input.day, input.messenger, key)));
    return added ? milestones[step] : undefined;
  }
  for (const mark of marksForChoice(input.choice)) {
    if (!MARK_SET.has(mark)) continue;
    const token = analyticsDedupToken(
      input.pepper,
      `${input.messenger}:${input.userId}:funnel:${mark}:${input.day}`,
    );
    const added = await countOnce(redis, dedupKey, token, [funnelCounterKey(input.day, input.messenger, mark)]);
    if (added && mark === "start") return "bot_start";
  }
}

async function countOnce(redis: CounterRedis, dedup: string, token: string, keys: string[]) {
  const result = await redis.eval(
    `if redis.call("SADD",KEYS[1],ARGV[1]) == 0 then return 0 end
     redis.call("EXPIRE",KEYS[1],ARGV[2])
     for i=2,#KEYS do
       redis.call("INCR",KEYS[i])
       redis.call("EXPIRE",KEYS[i],ARGV[3])
     end
     return 1`,
    [dedup, ...keys], [token, String(DEDUP_TTL_SEC), String(COUNTER_TTL_SEC)],
  );
  return Number(result) === 1;
}

export async function loadBotFunnel(redis: Pick<import("./analytics").AnalyticsRedis, "mget">, now = new Date()): Promise<BotFunnelReport> {
  const today = todayInTimeZone(DEFAULT_TIME_ZONE, now);
  const { reportDays } = reportDaySpan();
  const days = statsWindow(today, reportDays);
  const keys: string[] = [];
  for (const messenger of ["telegram", "max"] as const) {
    for (const day of days) {
      for (const mark of ALL_MARKS) keys.push(funnelCounterKey(day, messenger, mark));
    }
  }
  const raw = keys.length ? await redis.mget(...keys) : [];
  const width = ALL_MARKS.length;
  const read = (offset: number) =>
    days.map((day, index) => ({
      day,
      counts: countsFrom(raw.slice(offset + index * width, offset + (index + 1) * width)),
    }));
  const telegramRows = read(0);
  const maxRows = read(days.length * width);
  const todayOf = (rows: { day: string; counts: BotFunnelCounts }[]) =>
    rows.find((row) => row.day === today)?.counts ?? emptyBotFunnel();
  return {
    windowDays: days.length,
    totals: addBotFunnel(sumRows(telegramRows), sumRows(maxRows)),
    today: addBotFunnel(todayOf(telegramRows), todayOf(maxRows)),
    messengers: { telegram: sumRows(telegramRows), max: sumRows(maxRows) },
  };
}

function choiceList(parts: string[]): string {
  return parts.length ? ` — ${parts.join(", ")}` : "";
}

function intakeLines(counts: IntakeCounts): string[] {
  if (!Object.values(counts).some(Boolean)) return [];
  function split(group: Partial<typeof intakeLabels>) {
    return choiceList((Object.keys(group) as IntakeMark[]).filter(key => counts[key])
      .map(key => intakeLabels[key] + " " + counts[key]));
  }
  return [
    `Приветствие ${counts.hello} → Подтвердили 18+ ${counts.adult} · Выбрали цель ${counts.goal}`,
    `Пол ${counts.female + counts.male} (Ж ${counts.female}, М ${counts.male}) · Имя ${counts.named}`,
    "Возраст " + (counts.under18 + counts.age18 + counts.age25 + counts.age35 + counts.age45) + split(ages),
    `Занимаются с психологом · да ${counts.withPsychologist}, нет ${counts.withoutPsychologist}`,
    `Первый запрос ${counts.request} (оценка ИИ)` + split(needs),
  ];
}

function funnelLines(counts: BotFunnelCounts): string[] {
  const therapist = counts.yes + counts.no;
  const therapistSplit = [
    counts.yes ? `да ${counts.yes}` : "",
    counts.no ? `нет ${counts.no}` : "",
  ].filter(Boolean);
  const days = counts.weekdays.flatMap((count, index) =>
    count > 0 ? [`${weekdayShort(DAY_KEYS[index], "ru")} ${count}`] : [],
  );
  const hours = counts.hours.flatMap((count, index) =>
    count > 0 ? [`${String(ONBOARD_HOURS[index]).padStart(2, "0")}:00 ×${count}`] : [],
  );
  const feelings = counts.feelings
    .map((count, index) => ({ count, index }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((item) => `${feelingLabel("ru", PICKER_FEELINGS[item.index])} ${item.count}`);
  return [
    `Старт ${counts.start}`,
    ...intakeLines(counts.intake),
    ...(therapist || counts.days || counts.time || counts.mood ? [
      `Терапевт ${therapist}${choiceList(therapistSplit)}`,
      `Дни ${counts.days}${choiceList(days)}`,
      `Время ${counts.time}${choiceList(hours)}`,
      `Настроение ${counts.mood}${choiceList(feelings)}`,
    ] : []),
    `Заметка ${counts.note}`,
  ];
}

function hasAnswers(counts: BotFunnelCounts): boolean {
  return (
    Object.values(counts.intake).some(Boolean) ||
    counts.start + counts.yes + counts.no + counts.days + counts.time + counts.mood + counts.note > 0
  );
}

/** The quiz as one funnel. Empty until somebody answers. */
export function formatBotFunnel(report: BotFunnelReport): string {
  if (!hasAnswers(report.totals)) return "";
  const lines = [`Воронка бота, ${report.windowDays} дн.`, ...funnelLines(report.totals)];
  const today = report.today;
  const todayParts = [
    today.start ? `старт ${today.start}` : "",
    today.yes + today.no ? `терапевт ${today.yes + today.no}` : "",
    today.days ? `дни ${today.days}` : "",
    today.time ? `время ${today.time}` : "",
    today.mood ? `настроение ${today.mood}` : "",
    today.note ? `заметка ${today.note}` : "",
  ].filter(Boolean);
  if (todayParts.length) lines.push(`Сегодня: ${todayParts.join(", ")}`);
  const telegram = report.messengers.telegram.start;
  const max = report.messengers.max.start;
  if (telegram > 0 && max > 0) lines.push(`Telegram ${telegram} · MAX ${max}`);
  return lines.join("\n");
}

/** The funnel block for `/stats`. Blank until the first answer. */
export async function botFunnelBlock(now = new Date()): Promise<string> {
  const redis = analyticsRedis();
  if (!redis) return "";
  try {
    const [main, landing] = await Promise.all([
      loadBotFunnel(redis, now), landingReport(redis, todayInTimeZone(DEFAULT_TIME_ZONE, now)).catch(() => ""),
    ]);
    return [formatBotFunnel(main), landing].filter(Boolean).join("\n\n");
  } catch {
    return "";
  }
}

/** One person, one answer, one day. A repeated tap does not move the funnel. */
export async function trackBotFunnel(input: {
  goal?: import("./intake-goals").IntakeGoal;
  recurring?: boolean;
  topics?: RequestTopic[];
  userId: number | string;
  messenger: "telegram" | "max";
  choice: BotFunnelChoice;
  username?: string | null;
}): Promise<void> {
  if (
    analyticsQuiet({
      username: input.username,
      userId: input.userId,
      messenger: input.messenger,
      owners: process.env.ANALYTICS_OWNERS,
    })
  ) {
    return;
  }
  const redis = getRedis();
  const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if (!redis || !pepper) return;
  try {
    const milestone = await recordBotFunnel(redis, {
      ...input,
      day: todayInTimeZone(DEFAULT_TIME_ZONE),
      pepper,
    });
    if (input.choice.step === "start") {
      await landingStep(input.messenger, input.userId, "restart", pepper);
    } else if (milestone && input.choice.step === "intake") {
      await landingStep(input.messenger, input.userId, milestone, pepper, undefined,
        { mark: input.choice.mark, topics: input.topics, goal:input.goal, recurring:input.recurring });
    }
  } catch {
    // The reply is already decided. A missed counter can wait for the next answer.
  }
}
