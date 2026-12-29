import { declinesDiaryMemory } from "./companion-diary-entry";
import type { CompanionTurn } from "./companion-memory";
import { outsideSpeech } from "./companion-outcome";
import { deliveredSafetyQuestion } from "./companion-safety";

// One-turn guidance only. The method, safety and memory remain independent.
const focusKinds = ["share_loss", "missing_information", "feared_outcome", "chosen_goal"] as const;
export type TrialFocus = { kind: typeof focusKinds[number]; quote: string; goal?: string };
export const trialFocusField = {
  type: ["object", "null"], additionalProperties: false, required: ["kind", "quote", "goal"],
  description: "Что изменилось в current по сравнению с recent? share_loss — просто скучает или говорит, чего не хватает. missing_information — хочется узнать конкретный факт или чужое желание, о котором можно лишь гадать. feared_outcome — главное теперь страх, как пережить возможный исход. chosen_goal — уже выбрал, чем хочет заняться или чего хочет для себя, но что-то снова мешает. Выбери последнее по смыслу. Для другой темы, совета без запроса при отказе, границы контакта, опасности или отсутствия оснований — null.",
  properties: {
    kind: { type: "string", enum: focusKinds },
    quote: { type: "string", description: "Короткая дословная цитата из current, подтверждающая выбор." },
    goal: { type: ["string", "null"], description: "Для chosen_goal возьми собственное намерение человека вместе с глаголом желания из current или recent. Если сейчас снова мешает привычное действие, проверь, чему человек хотел посвятить это время в предыдущей реплике. При сомнении или отказе — null." },
  },
};

// A model can select a positive fragment inside a denial. Require the
// speaker's own affirmative clause and check what came after it.
function affirmedGoal(goal: string, history: string[]) {
  const index = history.findLastIndex(text => text.includes(goal));
  if (index < 0 || !/\p{L}/u.test(goal)) return false;
  const text = history[index];
  const at = text.indexOf(goal);
  if (text.lastIndexOf(goal) !== at) return false;
  const before = text.slice(0, at).split(/[.!?…\n]/u).at(-1)!;
  const rest = text.slice(at + goal.length);
  const clause = before + goal + (rest.match(/^[^.!?…\n]*[?？]?/u)?.[0] ?? "");
  // Accept a direct first-person declaration. A subordinate clause in
  // someone else's opinion, or attributed speech without quotes, is unsafe.
  const intent = /(?:хочу|мне хочется|выбираю|собираюсь|планирую|буду|пойду|решила?)(?!\p{L})/iu;
  const claim = clause.split(/,\s*(?:но|хотя) /iu).find(part => part.includes(goal)) ?? clause;
  const verb = goal.match(intent);
  if (!verb || verb.index === undefined || intent.test(goal.slice(verb.index + verb[0].length))) return false;
  const marker = claim.indexOf(goal) + verb.index;
  if (marker !== claim.search(intent) ||
      !/^(?:(?:а|и|но|ну|я|теперь|сегодня|только|сейчас|просто|очень|вечером|пока|так|всё-таки)[,\s]+)*$/iu.test(claim.slice(0, marker).trimStart())) return false;
  if (/[?？]|(?<!\p{L})(?:не|если|может|вдруг|бы|ли|наверное?|думаю|передумала?)(?!\p{L})/iu.test(claim)) return false;
  return ![rest, ...history.slice(index + 1)].some(retractsGoal);
}

const retractsGoal = (line: string) =>
  /(?<!\p{L})(?:передумала?|отменяю|оставим|расхотелось|отказаться|отказал(?:ся|ась)|не (?:хочу|хочется|буду|собираюсь|решила?|надо|уверена?))(?!\p{L})/iu.test(line);

export function readTrialFocus(raw: unknown, current: string, recent: { user: string }[]): TrialFocus | undefined {
  if (!raw || typeof raw !== "object" || !("kind" in raw) || !("quote" in raw)) return;
  const kind = focusKinds.find(k => k === raw.kind);
  const quote = typeof raw.quote === "string" ? raw.quote.trim() : "";
  const own = outsideSpeech(current);
  if (!kind || quote.length < 4 || quote.length > 300 || !own.includes(quote)) return;
  if (kind !== "chosen_goal") return { kind, quote };
  const goal = "goal" in raw && typeof raw.goal === "string" ? raw.goal.trim() : "";
  const history = recent.slice(-3).map(t => outsideSpeech(t.user));
  if (goal.length >= 4 && goal.length <= 300 && !declinesDiaryMemory(current) &&
      !history.some(declinesDiaryMemory) && affirmedGoal(goal, [...history, own])) {
    return { kind, quote, goal };
  }
}

// Only this free conversation is eligible for a recap. Never search the
// diary, infer topics from the assistant's suggestions or restore closed ones.
export function sinceTrialBoundary(turns: CompanionTurn[]) {
  const end = turns.findLastIndex(t => t.trialBoundary || t.offeredConversationChoice ||
    t.stoppedExploring || deliveredSafetyQuestion(t.reply) || declinesDiaryMemory(t.user));
  return turns.slice(end + 1);
}

export function trialSources(turns: CompanionTurn[]) {
  const recent = sinceTrialBoundary(turns);
  const start = recent.findLastIndex(turn => turn.trialResetBefore);
  return recent.slice(Math.max(start, 0))
    .filter(t => t.trialTurn && !t.trialService && !t.rehearsal && !t.authorTask && !t.retryOf)
    .map(t => t.user.slice(0, 600));
}

// A temporary index into this trial's user turns, never a stored conclusion.
// Keep the full source alongside a match so a qualifier or negation survives.
export const trialReturnField = {
  type: ["object", "null"], additionalProperties: false,
  description: "Если current возвращает к прежней задаче после примера или тренировки, выбери дословные цитаты. При смене цели, отказе, исправлении или неясной связи null.",
  required: ["now", "task", "obstacle", "tried", "result"],
  properties: {
    now: { type: "string", description: "Ссылка на задачу в current" },
    task: { type: "string", description: "Что конкретно хотел сделать, из trialHistory" },
    obstacle: { type: ["string", "null"], description: "Что мешало, из trialHistory" },
    tried: { type: ["string", "null"], description: "Что сам пробовал, из trialHistory" },
    result: { type: ["string", "null"], description: "Как получилось, из trialHistory" },
  },
};

export function readTrialReturn(raw: unknown, history: string[], current: string) {
  if (!raw || typeof raw !== "object" || declinesDiaryMemory(current)) return;
  const data = raw as Record<string, unknown>;
  function matches(source: string, value: unknown) {
    return typeof value === "string" && value.trim().length >= 5 &&
      source.includes(value.trim()) && outsideSpeech(source).includes(value.trim());
  }
  if (!matches(current, data.now)) return;
  const source = (key: string) => history.findLast(line => matches(line, data[key]));
  const task = source("task");
  if (!task || [...history.slice(history.lastIndexOf(task)), current].some(retractsGoal)) return;
  const seen = new Set([task]);
  function extra(key: string) {
    const line = source(key);
    if (!line || seen.has(line)) return;
    seen.add(line);
    return line;
  }
  return { task, obstacle: extra("obstacle"), tried: extra("tried"), result: extra("result") };
}

export const openTopicsField = {
  type: "array", items: { type: "string" },
  description: "Только когда человек перескакивал между самостоятельными трудностями и несколько ещё актуальны. Из trialHistory и current возьми по одной короткой дословной цитате человека на каждую такую тему, до трёх. Последней ставь ту, о которой речь сейчас. Если она неясна, нет двух открытых проблем, человек уже справился, заканчивает разговор, просто делится, просит сменить тему или ограничился конкретным заданием — []. Уточнения и разные чувства из одной истории считаются одной темой. Исключи закрытое, отложенное по просьбе, исправленные сведения и чужие слова.",
};

// A quote must come from the speaker. Do not count repetitions or a
// substring of the same evidence as a second concern.
export function openTrialTopics(raw: unknown, history: string[], current: string, continuation?: string) {
  if (!Array.isArray(raw)) return;
  const ownCurrent = outsideSpeech(current);
  const ownContinuation = continuation && outsideSpeech(continuation);
  const sources = [...history.map(outsideSpeech), ownCurrent];
  const topics: string[] = [];
  for (const item of raw) {
    const quote = typeof item === "string" ? item.trim() : "";
    if (quote.length < 4 || quote.length > 300 || !sources.some(text => text.includes(quote))) continue;
    if (!topics.some(q => q.includes(quote) || quote.includes(q))) topics.push(quote);
  }
  const focus = topics.findLast(q => ownCurrent.includes(q)) ?? topics.findLast(q => ownContinuation?.includes(q));
  if (topics.length >= 2 && focus) return [...topics.filter(q => q !== focus).slice(-2), focus];
}
