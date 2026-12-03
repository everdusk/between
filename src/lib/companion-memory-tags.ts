export type ExchangeTags = {
  user: string[];
  assistant: string[];
  hypothesis?: { tag: string; quote: string };
  confirmed?: { tag: string; exchangeId: number };
};

function concept(raw: unknown) {
  if (typeof raw !== "string") return "";
  const text = raw.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");
  return text.length <= 56 && /^[\p{L}]{2,}(?:[ -][\p{L}]{2,}){0,3}$/u.test(text) ? text : "";
}

function concepts(raw: unknown) {
  return Array.isArray(raw) ? [...new Set(raw.slice(0, 6).map(concept).filter(Boolean))].slice(0, 3) : [];
}

export function readExchangeTags(raw: unknown, reply: string): ExchangeTags {
  const tags = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const hypothesis = tags.hypothesis && typeof tags.hypothesis === "object"
    ? tags.hypothesis as Record<string, unknown> : {};
  const tag = concept(hypothesis.tag);
  const quote = typeof hypothesis.quote === "string" ? hypothesis.quote.trim() : "";
  const sentences = reply.trim().split(/(?<=[.!?…])\s+|\n+/u);
  const last = sentences.at(-1) ?? "";
  const questions = (reply.match(/\?/gu) ?? []).length;
  const hedged = sentences.filter(sentence =>
    /^(?:похоже|возможно|кажется|может быть|мне кажется)[, ][^.!?\n]+[.!…]?$/iu.test(sentence));
  const confirmationQuestion = /^(?:это так|верно|правильно ли я понял[аи]?|я правильно понял[аи]?|откликается)\?$/iu.test(last);
  const proposition = questions === 1 && !confirmationQuestion ? last
    : hedged.length === 1 && ((!questions && last === hedged[0]) ||
      (questions === 1 && confirmationQuestion && sentences.at(-2) === hedged[0]))
      ? hedged[0] : undefined;
  return {
    user: concepts(tags.user),
    assistant: concepts(tags.assistant),
    ...(tag && quote.length >= 12 && quote.length <= 220 && proposition?.includes(quote) &&
      !/(?:^|\s)(?:или|либо)(?:\s|$)/iu.test(proposition) &&
      { hypothesis: { tag, quote } }),
  };
}

export const confirmsOneHypothesis = (text: string) =>
  /^(?:да|ага|угу|точно|так и есть|это оно|вот именно|в точку|откликается|(?:вот )?это откликается|да[, ]+(?:точно|именно|так и есть|это про это|откликается))[.!… ]*$/iu.test(text.trim());
