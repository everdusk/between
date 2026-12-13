import type { CompanionReplyTarget } from "./companion-reply";
import { diaryTerms } from "./diary-search-terms";

const factKinds = ["interest", "preference", "habit", "trait", "relationship", "children", "work", "life", "episode", "coping"] as const;
type FactKind = (typeof factKinds)[number];
type MemoryKind = FactKind | "rule";

type MemoryUpdate = {
  kind: MemoryKind;
  key: string;
  text: string;
  remove?: boolean;
};

type MemoryItem = Omit<MemoryUpdate, "remove"> & {
  messageId: number; requestMessageId?: number; observedOn?: string; topicId?: string; scopeMessageId?: number;
};
export type PersonalMemory = MemoryItem[];
type WordKind = "слово" | "фразу" | "выражение";
export type PersonalRuleQuestion = { wordKind: WordKind; messageId: number; at: string };
type RuleReply = { reply: string; update?: MemoryUpdate; clarify?: WordKind };

const maxText = 180;
const maxFacts = 60;
const maxRules = 32;
const wordRulePrefix = "лексический запрет ";
const personalRequest = /^(?:пожалуйста[, ]+)?(?:запомни|сохрани)(?: это)? обо мне(?:\s*[:,—–-]\s*|\s+)(.+)$/iu;
const declinesMemory = /(?:не для (?:дневника|памяти)|не (?:записывай|запиши|запоминай|запомни|сохраняй|сохрани|(?:надо|нужно) (?:записывать|запоминать|сохранять)))(?!\p{L})/iu;
const singleTurn = /^(?:сейчас|в этот раз|в этом ответе|на этот раз|для этого ответа)(?!\p{L})|(?:[, ]|^)(?:только сейчас|только в этот раз|в этом ответе|на этот раз)(?:[.!?,… ]|$)/iu;

const normalized = (text: string) => text.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const isExperience = (kind: MemoryKind) => kind === "episode" || kind === "coping";
const itemId = ({ kind, key }: { kind: MemoryKind; key: string }) => (isExperience(kind) ? "experience" : kind) + ":" + key;
const isKind = (kind: unknown): kind is MemoryKind => kind === "rule" || factKinds.some(value => value === kind);

export function explicitPersonalMemory(text: string) {
  return declinesMemory.test(text) ? "" : (personalRequest.exec(text.trim())?.[1]?.trim() ?? "");
}

export function requestedName(text: string) {
  const name = /^(?:(?:пожалуйста[, ]+)?(?:зови|называй) меня|меня зовут)\s+([\p{L}][\p{L}\p{N}_-]*(?: [\p{L}][\p{L}\p{N}_-]*)?)[.!…]*$/iu.exec(text.trim())?.[1];
  return name && name.length <= 50 && !/^как /iu.test(name) ? name : undefined;
}

export function explicitPersonalRule(text: string, replyTo?: CompanionReplyTarget): RuleReply | undefined {
  const line = text.trim().replace(/^пожалуйста[, ]+/iu, "").replace(/[, ]+пожалуйста[.!…]*$/iu, "").replace(/[.!…]+$/u, "");
  const profanity = /^(?:не матерись|перестань материться|не ругайся матом|без мата|(?:не используй|не употребляй) мат(?:ерные слова)?)$/iu;
  if (profanity.test(line)) return { update: { kind: "rule", key: "мат", text: "Не матерись." }, reply: "Хорошо, буду писать без мата." };
  if (/^(?:можно снова материться|можешь снова материться|мат больше не запрещ[её]н)$/iu.test(line))
    return { update: { kind: "rule", key: "мат", text: "", remove: true }, reply: "Хорошо, уберу это ограничение." };
  const avoid = /^(?:(?:больше )?не (?:используй|употребляй|пиши)(?: больше)?|(?:перестань|прекрати) (?:использовать|употреблять|говорить|писать))\s+(?:(это|эту)\s+)?(слово|фразу|выражение)(?:\s*[: ]\s*(.+))?$/iu.exec(line);
  if (!avoid) return;
  const wordKind = avoid[2].toLowerCase() as WordKind;
  const chosen = avoid[3]?.trim() || (avoid[1] && replyTo?.author === "assistant" ? replyTo.quote?.trim() : undefined);
  const phrase = chosen?.replace(/^[«"“]|[»"”]$/gu, "").trim();
  if (!phrase || phrase.length > 70 || /[\r\n]/u.test(phrase) || !normalized(phrase) ||
      (wordKind === "слово" && !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(phrase)))
    return { reply: "Какое именно слово или выражение больше не использовать?", clarify: wordKind };
  return {
    update: { kind: "rule", key: wordRulePrefix + normalized(phrase), text: "Не используй «" + phrase + "»." },
    reply: "Хорошо, больше не буду так писать.",
  };
}

export function clarifiedPersonalRule(question: PersonalRuleQuestion, text: string, at: string) {
  const elapsed = Date.parse(at) - Date.parse(question.at);
  const answer = text.trim().replace(/[.!…]+$/u, "");
  if (!(elapsed >= 0 && elapsed < 30 * 60_000) ||
      /^(?:да|нет|забей|ладно|потом|неважно|спасибо|привет|хорошо|не знаю|не надо)$/iu.test(answer)) return;
  if (!/^(?:слово|фразу|выражение)\s+/iu.test(answer) && !/^[«"“].+[»"”]$/u.test(answer) &&
      !(question.wordKind === "слово" && /^\p{L}[\p{L}_-]*$/u.test(answer))) return;
  const rule = explicitPersonalRule("не используй " + question.wordKind + " " + answer.replace(/^(?:слово|фразу|выражение)\s+/iu, ""));
  return rule?.update ? rule : undefined;
}

export function readPersonalUpdates(raw: unknown, message: string, memory: PersonalMemory = []): MemoryUpdate[] {
  if (!Array.isArray(raw) || declinesMemory.test(message) || message.length > 8000) return [];
  const ownWords = message.replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu, match => " ".repeat(match.length));
  const direct = explicitPersonalMemory(message);
  const updates: MemoryUpdate[] = [];
  for (const candidate of raw.slice(0, 4)) {
    if (!candidate || !isKind(candidate.kind) || typeof candidate.key !== "string" || typeof candidate.quote !== "string") continue;
    const { kind } = candidate;
    const key = normalized(candidate.key);
    let quote = candidate.quote.trim();
    // Keep an omitted first-person subject with the cited clause when the extractor
    // selected an inflected verb in the middle of the person's own sentence.
    if (isExperience(kind) && quote && !message.includes(quote) && message.toLowerCase().includes(quote.toLowerCase())) {
      const offset = message.toLowerCase().indexOf(quote.toLowerCase());
      quote = message.slice(offset, offset + quote.length);
    }
    let start = message.indexOf(quote);
    const subject = isExperience(kind) && start > 0 ? /(?<!\p{L})я\s+$/iu.exec(ownWords.slice(0, start)) : null;
    if (subject) {
      start -= subject[0].length;
      quote = message.slice(start, start + quote.length + subject[0].length);
    }
    if (!key || key.length > 52 || !quote || quote.length > maxText || start < 0) continue;
    const remove = candidate.remove === true;
    if (remove) {
      if (!/^(?:пожалуйста[, ]+)?(?:забудь|удали из памяти|больше не нужно|можешь снова)(?:\s|[,.:])/iu.test(message.trim()) ||
          !memory.some(item => item.kind === kind && item.key === key)) continue;
    } else if (kind === "rule") {
      if (singleTurn.test(message.trim()) ||
          (start > 0 && !/(?:^|[.!?;…]\s*|пожалуйста[, ]+)$/iu.test(message.slice(0, start))) ||
          ownWords[start] !== quote[0] ||
          !/^(?:пожалуйста[, ]+)?(?:не\s|пиши(?:те)?\s|отвечай(?:те)?\s|говори(?:те)?\s|обращай(?:ся|тесь)\s|давай(?:те)?\s|мне не нравится,? (?:как|что|когда) ты\s|(?:прекрати|перестань|хватит|больше не|прошу)\s|без\s)/iu.test(quote) ||
          /(?:это|этот|эту|такое)\s+(?:слово|фраз[ау]|выражение)|\bhttps?:\/\//iu.test(quote)) continue;
      if (key === "мат" || key.startsWith(wordRulePrefix)) continue; // Reserved for exact directives.
    } else {
      let impliedSelfReport = false;
      if (isExperience(kind)) {
        const ending = /[.!?…？]/u.exec(message.slice(start + quote.length))?.[0];
        if (ownWords.slice(start, start + quote.length) !== quote || /[?？]/u.test(quote) ||
            (!/[.!…]$/u.test(quote) && (ending === "?" || ending === "？"))) continue;
        if (/^(?:я\s+)?(?:буду|собираюсь|попробую|планирую|если бы|вдруг)\s/iu.test(quote)) continue;
        // A feeling on its own doesn't tell us which strategy caused it. Nor does
        // a clipped quotation turn a conditional plan into an observed outcome.
        if (/^(?:я )?(?:теперь |уже |сейчас |вроде |немного |сразу )?(?:мне )?(?:стало |было |стало немного )?(?:чуть |намного |немного )?(?:легче|лучше|хуже|спокойнее|тяжелее|проще|страшнее|отпустило)[.!… ]*$/iu.test(quote) ||
            /(?:^|[\s,])(?:если|может быть|вдруг|планирую|собираюсь|надеюсь|попробую)[, ]+[^.!?…]*$/iu.test(message.slice(0, start)) ||
            /^(?:я )?(?:если|может быть|надеюсь|думаю,? что|хочу попробовать) /iu.test(quote)) continue;
        // In Russian a reply can start with a past-tense action and omit "я".
        impliedSelfReport = start === 0 && /^\p{L}{2,}л(?:а|ся|ась)?\s/iu.test(quote) &&
          !/(?<!\p{L})(?:он|она|ему|ей|они|им)(?!\p{L})/iu.test(quote);
      }
      if (/^(?:забудь|удали из памяти)/iu.test(message.trim()) ||
          (!impliedSelfReport && !(ownWords[start] === quote[0] && /(?:^|[^\p{L}])(?:я|мне|меня|мой|моя|мо[иеё]|у меня|люблю|не люблю|работаю|занимаюсь|предпочитаю|увлекаюсь|обожаю)(?!\p{L})/iu.test(ownWords.slice(start, start + quote.length))) &&
            !direct.includes(quote))) continue;
      if (/\bhttps?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[ ()-]*){8,}/iu.test(quote)) continue;
    }
    updates.push({ kind, key, text: quote, ...(remove && { remove }) });
  }
  return updates;
}

export function applyPersonalUpdates(memory: PersonalMemory = [], updates: MemoryUpdate[], messageId: number, requestMessageId?: number,
  source?: { date: string; topicId?: string | null; priorMessageId?: number }): PersonalMemory {
  if (!updates.length || !Number.isSafeInteger(messageId) || messageId < 1) return memory;
  const byKey = new Map(memory.map(item => [itemId(item), item]));
  let ruleCount = memory.filter(item => item.kind === "rule").length;
  let changed = false;
  for (const { kind, key, text, remove } of updates) {
    const id = itemId({ kind, key });
    const previous = byKey.get(id);
    if (previous && previous.messageId > messageId) continue;
    if (remove) {
      if (!byKey.delete(id)) continue;
      if (kind === "rule") ruleCount--;
    } else {
      if (!previous && kind === "rule" && ruleCount >= maxRules) continue;
      if (!previous && kind === "rule") ruleCount++;
      byKey.delete(id);
      const observed = isExperience(kind) && source;
      const quoteTerms = observed && new Set(subjectTerms(text));
      const scopeMessageId = quoteTerms && subjectTerms(key).some(word => !quoteTerms.has(word))
        ? previous?.scopeMessageId ?? previous?.messageId ?? source?.priorMessageId : undefined;
      byKey.set(id, { kind, key, text, messageId, ...(requestMessageId && { requestMessageId }),
        ...(observed && { observedOn: observed.date, ...(observed.topicId && { topicId: observed.topicId }) }),
        ...(scopeMessageId && { scopeMessageId }) });
    }
    changed = true;
  }
  if (!changed) return memory;
  const items = [...byKey.values()];
  return [...items.filter(item => item.kind !== "rule").slice(-maxFacts), ...items.filter(item => item.kind === "rule")];
}

// An emotion or a generic request for help is not evidence that the situation recurred.
const generalTerms = diaryTerms("стало становится помочь помогать помощь помогло помогает грустно тревожно тревога страшно легче лучше хуже плохо тяжело хорошо чувство настроение делать сказать думать день вечер время ситуация человек прошлый случай бывает обычно очень совсем нравится люблю");
function subjectTerms(text: string) {
  return [...diaryTerms(text)].filter(word => !generalTerms.has(word)).map(word => word.replace(/^(.{3,})а$/u, "$1"));
}

export function personalMemoryContext(memory: PersonalMemory | undefined, text: string, previousText = "", linkedTopicId?: string) {
  if (!memory?.length) return;
  const continuation = /(?:в прошлый раз|в этом я ошиб|я тебя поправлю|хочу уточнить|об этом|с этим|мне тогда помог)/iu.test(text);
  const query = new Set(subjectTerms(text));
  if (continuation) for (const word of subjectTerms(previousText)) query.add(word);
  const facts = memory.filter(item => item.kind !== "rule").map(item => {
    const keyMatches = subjectTerms(item.key).filter(word => query.has(word)).length;
    const matches = subjectTerms(item.text).filter(word => query.has(word)).length;
    const sameTopic = linkedTopicId && item.topicId === linkedTopicId;
    return { item, relevance: (sameTopic ? 4 : 0) + keyMatches * 2 + matches };
  }).filter(hit => hit.relevance > 0).sort((a, b) => b.relevance - a.relevance || b.item.messageId - a.item.messageId)
    .slice(0, 4).map(({ item: { kind, key, text, observedOn } }) => ({ kind, key, text, ...(observedOn && { observedOn }) }));
  const rules = memory.filter(item => item.kind === "rule").map(({ key, text }) => ({ key, text }));
  return { facts, rules };
}

export function recalledPersonalExperience(text: string, memory: ReturnType<typeof personalMemoryContext>) {
  const experiences = memory?.facts.filter(fact => isExperience(fact.kind));
  if (!experiences?.length) return;
  const sentences = text.trim().split(/(?<=[.!?…])\s+/u);
  const question = sentences.at(-1) ?? "";
  if (!/[?？]$|^(?:напомни|помнишь)/iu.test(question) ||
      !/(?<!\p{L})(?:что|чем|как|какой|какая|какое|какие)(?!\p{L})/iu.test(question) ||
      !/(?<!\p{L})(?:мне|меня|я|мной)(?!\p{L})/iu.test(question) ||
      !/(?<!\p{L})(?:помог(?:ло|ал[аои]?)|сработал[аои]?|выручал?[аои]?|справил(?:ась|ся)|пробовал[аи]?)(?!\p{L})/iu.test(question) ||
      /(?:помоги|посоветуй|как (?:мне )?(?:быть|поступить)|что (?:мне )?(?:теперь |сейчас )?(?:сделать|делать|попробовать))/iu.test(text) ||
      sentences.slice(0, -1).some(sentence => sentence.endsWith("?"))) return;
  return { subject: question, sources: experiences.map(fact => ({ text: fact.text, mentionedAt: fact.observedOn })) };
}

export function personalMemoryReply(memory: PersonalMemory | undefined, name: string | undefined, text: string) {
  const line = text.trim().replace(/[.!?…]+$/u, "");
  const listFacts = /^(?:что ты обо мне помнишь|что ты помнишь обо мне|что ты обо мне знаешь)$/iu.test(line);
  const listRules = /^(?:мои настройки общения|какие у тебя мои правила общения|какие мои правила общения ты помнишь)$/iu.test(line);
  if (!listFacts && !listRules) return;
  const items = (memory ?? []).filter(item => (item.kind === "rule") === listRules);
  const lines = [...(listFacts && name ? ["Как к тебе обращаться: " + name] : []),
    ...items.slice().reverse().map(item => item.kind === "episode"
      ? "• В отдельном случае" + (item.observedOn ? " (" + item.observedOn + ")" : "") + ": " + item.text : "• " + item.text)];
  if (!lines.length) return listRules ? "Пока нет сохранённых настроек общения." : "Пока у меня нет сохранённых фактов о тебе.";
  const heading = listRules ? "Твои настройки общения\n\n" : "Что я помню о тебе\n\n";
  const visible: string[] = [];
  let length = heading.length;
  for (const item of lines) {
    if (length + item.length > 3600) break;
    length += item.length + 1;
    visible.push(item);
  }
  return heading + visible.join("\n") + (visible.length < lines.length ? "\n\nЗдесь показаны последние сохранённые факты." : "");
}
