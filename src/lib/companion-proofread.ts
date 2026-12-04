import nspell from "nspell";
import { saidProgressQuestion } from "./companion-memory";
import { companionDisplayText } from "./companion-reply";

type Edit = { start: number; end: number; text: string };
type Reply = { reply: string; recallTags?: unknown; notes?: readonly { kind?: string; question?: string }[] };
const word = /^[а-яё]{3,32}$/u;
const meaningWords = /^(?:могу|можно|нужно|нельзя|надо|хочу|может|будет|буду|много|мало|всегда|никогда|ничего|ничто|нет|только)$/u;
const adjectiveEnding = /^([а-яё]{3,}?)(?:ый|ий|ой|ая|яя|ое|ее|ые|ие|ого|его|ому|ему|ую|юю|ым|им|ыми|ими|ых|их|ом|ем)$/u;
const endings = /^(?:дедлайн|промпт|миниапп|телеграм|вайб|пофиг)[а-яё]{0,3}$/u;
const recurringTimes = {
  утр: "по утрам", вечеров: "по вечерам", ночей: "по ночам", будней: "по будням", выходных: "по выходным",
};
let dictionary: Promise<ReturnType<typeof nspell>> | undefined;

export function companionProtectedSpans(reply: string, sources: readonly string[], isDraft: boolean, protectShortQuotes = true) {
  const spans = [...reply.matchAll(/https?:\/\/[^\s<>]+/gu)].map(match => ({start: match.index, end: match.index + match[0].length}));
  const closers: Record<string, string> = { "«": "»", "„": "“”", "“": "”", '"': '"' };
  const open: {start: number; close: string}[] = [];
  for (const match of reply.matchAll(/[«»„“”"]/gu)) {
    const mark = match[0], newest = open.at(-1);
    if (newest && newest.close.includes(mark)) {
      open.pop();
      const citation = reply.slice(newest.start + 1, match.index).replace(/^[\s.…]+|[\s.…]+$/gu, "");
      if ((!isDraft && (protectShortQuotes || citation.split(/\s+/u).length > 2)) ||
        (citation && sources.some(source => companionDisplayText(source).toLowerCase().includes(companionDisplayText(citation).toLowerCase()))))
        spans.push({start: newest.start, end: match.index + 1});
    } else if (closers[mark]) open.push({start: match.index, close: closers[mark]});
  }
  if (!isDraft) for (const quote of open) spans.push({start: quote.start, end: reply.length});
  return spans;
}

function isSmallWordEdit(from: string, to: string, spell: ReturnType<typeof nspell>) {
  if (!word.test(from) || !word.test(to) || from === to || from.slice(0, 2) !== to.slice(0, 2) ||
      meaningWords.test(from) || meaningWords.test(to) || endings.test(from) || !spell.correct(to)) return false;
  if (spell.correct(from)) {
    const stem = adjectiveEnding.exec(from)?.[1];
    return !!stem && stem === adjectiveEnding.exec(to)?.[1];
  }
  // Count two letter edits, including a missing or doubled letter in the middle.
  let distances = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (const [i, source] of Array.from(from).entries()) {
    const next = [i + 1];
    for (const [j, target] of Array.from(to).entries())
      next.push(Math.min(next[j] + 1, distances[j + 1] + 1, distances[j] + Number(source !== target)));
    distances = next;
  }
  if (distances[to.length] <= 2) return true;
  let length = 2;
  while (length < Math.min(from.length, to.length) && from[length] === to[length]) length++;
  return length === to.length && from.length - length <= 4 && /([а-яё]{2})\1/u.test(from);
}

export async function applyCompanionProofreading<T extends Reply>(
  result: T, raw: unknown, protectedSources: readonly string[], isDraft = false,
): Promise<T> {
  const { reply } = result;
  const timePhrases = [...reply.matchAll(/(?<!\p{L})(?:есть|бывает|бывают) ли (у (?:твоих|ваших|своих) (утр|вечеров|ночей|будней|выходных))(?= (?:что-(?:то|нибудь) (?:приятное|интересное)|что-(?:то|нибудь), чего (?:хочется|ты жд[её]шь|вы жд[её]те)|моменты, когда)(?![\p{L}-]))/giu)];
  const redundantObjects = [...reply.matchAll(/(?<!\p{L})(?:е[её]|его|их)\s+(ты|вы)(?=\s+боял(?:ся|ась|ись),\s+что\s+(?:отклонят|забракуют|не примут)\s+(?:тво[йюёеи]|ваш[уеи]?)\s+[а-яё-]+)/giu)];
  const fixes = Array.isArray(raw) ? raw.slice(0, 6) : [];
  if (!timePhrases.length && !redundantObjects.length && !fixes.length) return result;
  const protectedSpans = companionProtectedSpans(reply, protectedSources, isDraft);
  for (const note of result.notes ?? []) {
    if (note.kind !== "progress") continue;
    const question = saidProgressQuestion(reply, note.question);
    if (!question) continue;
    for (let start = reply.indexOf(question); start !== -1; start = reply.indexOf(question, start + question.length))
      protectedSpans.push({ start, end: start + question.length });
  }
  const edits: Edit[] = [];
  for (const match of redundantObjects) {
    const start = match.index, end = start + match[0].length;
    if (!protectedSpans.some(item => start < item.end && end > item.start)) {
      const subject = /^[А-ЯЁ]/u.test(match[0]) ? match[1][0].toUpperCase() + match[1].slice(1) : match[1];
      edits.push({start, end, text: subject});
    }
  }
  for (const match of timePhrases) {
    const start = match.index + match[0].length - match[1].length;
    const end = start + match[1].length;
    if (!protectedSpans.some(item => start < item.end && end > item.start))
      edits.push({ start, end, text: recurringTimes[match[2].toLowerCase() as keyof typeof recurringTimes] });
  }
  const spell = fixes.length ? await (dictionary ??= import("dictionary-ru")
    .then(({ default: data }) => nspell(Buffer.from(data.aff), Buffer.from(data.dic)))) : undefined;
  for (const fix of fixes) {
    if (typeof fix?.span !== "string" || fix.span.length < 5 || fix.span.length > 130 ||
        typeof fix.from !== "string" || typeof fix.to !== "string" || !spell || !isSmallWordEdit(fix.from, fix.to, spell)) continue;
    const position = reply.indexOf(fix.span);
    if (position < 0 || reply.indexOf(fix.span, position + 1) !== -1) continue;
    const matches = [...fix.span.matchAll(new RegExp("(?<![\\p{L}\\p{N}-])" + fix.from + "(?![\\p{L}\\p{N}-])", "gu"))];
    if (matches.length !== 1) continue;
    const start = position + matches[0].index;
    const end = start + fix.from.length;
    if (/[\p{L}\p{N}-]/u.test(reply[start - 1] ?? "") ||
        /[\p{L}\p{N}-]/u.test(reply[end] ?? "") ||
        [...protectedSpans, ...edits].some(item => start < item.end && end > item.start)) continue;
    edits.push({ start, end, text: fix.to });
  }
  if (!edits.length) return result;
  edits.sort((a, b) => b.start - a.start);
  const rewrite = (text: string, offset: number) => edits.reduce((updated, edit) =>
    edit.start < offset || edit.end > offset + text.length ? updated
      : updated.slice(0, edit.start - offset) + edit.text + updated.slice(edit.end - offset), text);
  const tags = result.recallTags as { hypothesis?: { quote?: unknown } } | undefined;
  const quote = tags?.hypothesis?.quote;
  const start = typeof quote === "string" && quote.trim() ? reply.indexOf(quote) : -1;
  return {
    ...result,
    reply: rewrite(reply, 0),
    ...(typeof quote === "string" && start >= 0 && reply.indexOf(quote, start + 1) === -1
      && { recallTags: { ...tags, hypothesis: { ...tags?.hypothesis, quote: rewrite(quote, start) } } }),
  };
}
