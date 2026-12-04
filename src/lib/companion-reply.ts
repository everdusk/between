import { diaryTerms } from "./diary-search-terms";

// Fallback for generated text, including messages queued before the style change.
export function companionDisplayText(text: string) {
  return text.replaceAll("—", "–");
}

// Gemma occasionally repeats the tail of a Russian noun inside a single word.
// Restrict the repair to long suffixes; deliberate repetitions like «еле-еле» are valid.
export function cleanGeneratedReply(text: string, userText: string) {
  return companionDisplayText(text).replace(
    /(?<![\p{L}\p{N}_])([а-яё]+?)([а-яё]?[ае]ни(?:е|я|ю|ем|и|й|ям|ями|ях))\2(?![\p{L}\p{N}_])/giu,
    (word, stem: string, ending: string) => userText.includes(word) ? word : stem + ending,
  );
}

export function companionProductFeedback(text: string) {
  return /(?<!\p{L})(?:как (?:я|мне) тебя (?:могу )?показать|хочу тебя научить (?:общаться|отвечать|разговаривать)|(?:твои|твой|твой последний) ответ\p{L}*[^.!?]{0,40}(?:крив\p{L}*|ошиб\p{L}*|бред\p{L}*|уныл\p{L}*|хуже)|ты[^.!?]{0,65}(?:криво|плохо|сухо|скучно) (?:отвечаешь|разговариваешь|пишешь))/iu.test(text);
}

export const asksToBeHeard = (text: string) =>
  /(?:просто (?:хочу[, ]+)?(?:выговориться|пожаловаться|пожалуюсь|рассказать|чтобы .{1,35}понял)|просто (?:по)?слушай|без советов|ничего решать сейчас не хочется|сейчас (?:не хочу советов|хочу,? чтобы .{1,35}понял))/iu.test(text) &&
  !/(?:но|теперь|вс[её]-таки) [^.!?]{0,40}(?:помоги|дай|что мне делать)/iu.test(text);

export function declinesCompanionSuggestion(message: string, previousReply?: string) {
  return Boolean(previousReply &&
    /(?<!\p{L})(?:можно|попробуй(?:те)?|если хочется|можешь|я бы предложил[аи]?|попроси(?:те)?)(?!\p{L})/iu.test(previousReply) &&
    /^(?:(?:нет|ну|но)[, ]+)*(?:я\s+)?(?:не\s+(?:буду|стану|хочу|могу)|мне\s+не\s+подходит|это\s+не\s+вариант)(?!\p{L})/iu.test(message.trim()));
}

const outcomeFiller = diaryTerms("итоге наконец хорошо здорово рад рада значит получается ого ох отлично все сам сама");

export function echoesCompanionOutcome(reply: string, message: string) {
  const detail = (text: string) => [...diaryTerms(text)].filter(term => !outcomeFiller.has(term));
  const factual = new Set(detail(message));
  return reply.split(/[.!?…]+/u).some(sentence => {
    const terms = detail(sentence);
    if (!terms.length) return false;
    const shared = terms.filter(term => factual.has(term)).length;
    return shared === terms.length || (shared >= 3 && shared / terms.length >= 0.8);
  });
}

export const asksForShortDraft = (text: string) =>
  /(?:одну|1)\s+(?:короткую )?фразу|фразу на (?:один )?короткий абзац|(?:помоги|как) (?:это )?сказать коротко|коротко (?:сформулируй|напиши)|напиши(?:те)? (?:одно )?короткое сообщение/iu.test(text);

export function leavesTaskReminderInDraft(text: string) {
  return /(?:^|[«".!?]\s*)(?:привет[!. ,]+)?(?:я )?напомню|(?<!\p{L})я [^.!?«»"]{0,55}(?:звоню|позвоню|проверю|перепроверю|напомню)(?!\p{L})/iu.test(text);
}

export function companionQuestionPlan(message: string) {
  const amount = /(?:^|\s)(один|одного|пару|два|двух|две|три|четыре|пять|[1-9])\s+(?:(?:коротк\p{L}*|точн\p{L}*|уточняющ\p{L}*|разн\p{L}*) )?(?:формулировк\p{L}* )?вопрос\p{L}*/iu.exec(message)?.[1]?.toLowerCase();
  const numbers: Record<string, number> = { один: 1, одного: 1, пару: 2, два: 2, двух: 2, две: 2, три: 3, четыре: 4, пять: 5 };
  const several = /(?:какие|несколько|подборк\p{L}*)\s+(?:уточняющих |коротких |разных )?вопрос\p{L}*/iu.test(message);
  const max = amount ? Math.min(numbers[amount] ?? Number(amount), 5) : several ? 3 : 1;
  const listening = asksToBeHeard(message);
  const draft = !listening && !amount && !several && asksForShortDraft(message);
  return { max: listening || draft ? 0 : max, quotes: Boolean(amount || several), draft };
}

export function limitCompanionQuestions(text: string, plan: ReturnType<typeof companionQuestionPlan>) {
  if (plan.draft) {
    const suggested = /^(?:(?:вот (?:вариант|фраза)|фраза для [а-яё ]{2,24}|попробуй так|можно (?:так|(?:сказать|написать)(?: так)?)):\s*)?(«[^»]+»|"[^"\n]+")/iu.exec(text.trim())?.[1];
    if (suggested) return suggested;
  }
  const visible = (plan.quotes ? text : text.replace(/«[^»]*»|"[^"\n]*"/gu, quote => quote.replace(/[^\n]/gu, " ")))
    .replace(/(?<=\d)\.(?=\d)/gu, " ");
  const pieces: string[] = [];
  let start = 0;
  let questions = 0;
  for (const match of visible.matchAll(/[.!?…]+[»”"]*|\n+/gu)) {
    const end = match.index + match[0].length;
    if (!match[0].includes("?") || ++questions <= plan.max) pieces.push(text.slice(start, end));
    start = end;
  }
  if (questions <= plan.max) return text;
  return (pieces.join("") + text.slice(start)).trim().replace(/[:«\s]+$/gu, "");
}

export function brokenCompanionReply(text: string, userText: string) {
  const prose = cleanGeneratedReply(text, userText)
    .replace(/https?:\/\/[^\s<>]+/giu, "")
    .replace(/«([^»]+)»/gu, (quote, content: string) => userText.includes(content) ? "" : quote);
  if (/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\u00AC\uFFFD]/u.test(prose)) return true;
  if (/(?<!\p{L})(?:(?:сам|рад|[а-яё]{2,}(?:л|ен|ан|ат|ов))\((?:а|ась)\)|должен\(на\))(?!\p{L})/iu.test(prose)) return true;
  if (/(?<!\p{L})([а-яё]{3,})[\s,]+\1[\s,]+\1(?!\p{L})/iu.test(prose)) return true;
  if (/(?:стоп|погоди)[,. ]+[^.!?]{0,42}(?:я запутал|я повторил|это я запутал)/iu.test(prose)) return true;
  if (/(?:перевед\p{L}*|по-английск\p{L}*|на английск\p{L}*)/iu.test(userText)) return false;
  const userWords = new Set(userText.toLowerCase().match(/[a-z][a-z0-9-]*/gu) ?? []);
  const stray = (word: string) => !userWords.has(word) && !/^(?:between|telegram|vpn|pdf|api|json|npm|github)$/u.test(word);
  if (!/\p{Script=Cyrillic}/u.test(prose) && /\p{Script=Cyrillic}/u.test(userText) &&
      [...prose.toLowerCase().matchAll(/\b[a-z]{2,}\b/gu)].filter(([word]) => stray(word)).length >= 3) return true;
  return [...prose.matchAll(/\p{Script=Cyrillic}[,\s]+([a-z]{3,}(?:[ \t]+[a-z]{2,})*)(?=[.!?…;,]|$|\s+\p{Script=Cyrillic})/gu)]
    .some(([, phrase]) => phrase.split(/\s+/u).some(stray));
}

export type TelegramReplyMessage = {
  message_id: number;
  chat: { id: number };
  from?: { id: number; is_bot?: boolean };
  text?: string;
  caption?: string;
  forward_origin?: unknown;
};

export type CompanionReplyTarget = {
  author: "user" | "assistant";
  messageId: number;
  text?: string;
  quote?: string;
};

type PreviousTurn = {
  user: string;
  reply: string;
  retryOf?: string;
  replyTo?: { author: "user" | "assistant"; text: string };
};

export function retryContext(text: string, target?: CompanionReplyTarget, turn?: PreviousTurn) {
  const line = text.toLowerCase().replace(/ё/g, "е").trim().replace(/[.!?…]+$/u, "").trim();
  if (!/^(?:и |ну )?(?:пожалуйста[, ]+)?(?:попробуй(?:те)? (?:ответить )?еще раз(?: (?:на этот вопрос ответить|ответить на этот вопрос|ответить))?|еще раз попробуй(?:те)?(?: ответить)?|ответь(?:те)? (?:еще раз|заново|по-другому)(?: на этот вопрос)?)(?:[, ]+пожалуйста)?$/u.test(line)) return;
  const selected = target?.quote ?? target?.text;
  const original = target?.author === "user" ? selected
    : turn?.retryOf ?? (turn?.replyTo?.author === "user" ? turn.replyTo.text : turn?.user);
  return {
    original,
    previousAnswer: target?.author === "assistant" ? selected : turn?.reply,
  };
}

export function telegramReplyTarget(message: {
  chat: { id: number };
  from?: { id: number };
  reply_to_message?: TelegramReplyMessage;
  quote?: { text: string; is_manual?: boolean };
}): CompanionReplyTarget | undefined {
  const original = message.reply_to_message;
  if (!original?.from || original.forward_origin || original.chat.id !== message.chat.id ||
      message.from?.id !== message.chat.id) return;
  const author = original.from.is_bot ? "assistant" : "user";
  if (author === "user" && original.from.id !== message.from.id) return;
  let text = original.text ?? original.caption;
  if (author === "assistant") {
    text = text?.replace(/\n\n(?:Карточки(?: ответа)? · [^\n]+|Ответ без карточек)$/u, "");
  }
  const quote = message.quote?.is_manual && message.quote.text;
  return {
    author, messageId: original.message_id,
    ...(text && { text: text.slice(0, 4096) }),
    ...(quote && text?.includes(quote) && { quote: quote.slice(0, 1024) }),
  };
}
