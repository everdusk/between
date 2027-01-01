import { diaryTerms } from "./diary-search-terms";
import { outsideSpeech } from "./companion-outcome";
import type { AddressGender } from "./companion-address";

// Fallback for generated text, including messages queued before the style change.
export function companionDisplayText(text: string) {
  return text.replaceAll("—", "–");
}

// Someone else's joke plus an ambiguous reaction is weak evidence of wanting the bot to join in.
export function ambiguousReportedJoke(text: string) {
  const reported = /(?<!\p{L})(?:шутит|шутят|пошутил[аи]?|подшучивает|подшучивают|подколол[аи]?|подкалывает)(?!\p{L})/iu;
  const mixed = /(?:смешно[^.!?\n]{0,20}до сл[её]з|(?:очень|так|так-то|так прям|прямо?) смешно[.!…]|обхохочешься|ну спасибо|хоть плачь)/iu;
  const enjoyed = /[😂🤣😄]|(?<!\p{L})(?:я|мы|оба|обе)\s+(?:(?:от души|реально|так)\s+)?(?:хохотал|ржал|рассмеял|смеял)|мне (?:правда |реально )?понравил/iu;
  return reported.test(text) && mixed.test(text) && !enjoyed.test(text);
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

export const asksForResponse = /(?:помоги|дай|давай|подскажи|посоветуй|расскажи|покажи|объясни|отвлеки|что делать|как быть|хочу (?:совета|разобрать))/iu;

// Check direct speech only. A question reported from someone else isn't a request.
export const asksForExplanation = /(?:^|[.!?…]\s*)(?:(?:а|ну|теперь|тогда|пожалуйста)[,\s]+)*(?:(?:можешь|можете) (?:объяснить|пояснить)|объясни(?:те|шь)?|поясни(?:те|шь)?|(?:почему|отчего)(?![-‑‐]то(?!\p{L}))|как так|хочу понять)(?!\p{L})/iu;

export const asksToBeHeard = (text: string) =>
  /(?:просто (?:хочу[, ]+)?(?:выговориться|пожаловаться|пожалуюсь|поворчать|рассказать|чтобы .{1,35}понял)|просто (?:по|вы)?слушай|без советов|(?<!\p{L})не нужны советы|(?<!не\s)(?<!\p{L})(?:хочу|хотелось бы|мне бы|мне нужно)[, ]+чтобы (?:ты|вы) (?:просто|только) послушал[аи]?(?!\p{L})|не (?:надо|нужно|хочу) советов|ничего решать сейчас не хочется|сейчас (?:не хочу советов|хочу,? чтобы .{1,35}понял))/iu.test(text) &&
  !/(?:но|теперь|вс[её]-таки) [^.!?]{0,40}(?:помоги|дай|что мне делать)|(?:потом|теперь|лучше|вместо этого)[, ]+(?:давай переключимся|отвлеки меня)/iu.test(text);

// A direct request for an explanation can coexist with a listening preference.
// Do not treat a rhetorical "why" or a quoted question as that request.
export function explicitExplanationAfterBoundary(direct: string) {
  const parts = direct.split(/[,;.!?…\n]+/u).map(part => part.trim());
  const boundary = parts.findLastIndex(asksToBeHeard);
  if (boundary < 0) return false;
  const ask = parts.findLastIndex(part =>
    /^(?:(?:а|теперь|тогда|ну|только|просто|пожалуйста)\s+)*(?:(?:можешь|можете) (?:объяснить|пояснить)|объясни(?:те|шь)?|поясни(?:те|шь)?|хочу понять)(?!\p{L})/iu.test(part));
  if (ask < boundary || (ask === boundary && !/без советов/iu.test(parts[ask]))) return false;
  return !parts.slice(ask + 1).some(part =>
    /^(?:(?:хотя|вс[её][- ]таки|лучше)\s+)*(?:нет|не (?:надо|нужно|объясняй(?:те)?)|передумал[аи]?|отбой)$/iu.test(part));
}

export function hasSuggestionCue(previousReply?: string) {
  return !!previousReply &&
    /(?<!\p{L})(?:можно|может,\s+(?:стоит|(?!быть)\p{L}+ть(?:ся)?)|попробуй(?:те)?|если хочется|можешь|я бы предложил[аи]?|попроси(?:те)?)(?!\p{L})/iu.test(previousReply);
}

export function declinesCompanionSuggestion(message: string, previousReply?: string) {
  return Boolean(hasSuggestionCue(previousReply) &&
    /^(?:(?:нет|ну|но)[, ]+)*(?:я\s+)?(?:не\s+(?:буду|стану|хочу|могу)|мне\s+не\s+подходит|это\s+не\s+вариант)(?!\p{L})/iu.test(message.trim()));
}

const outcomeFiller = diaryTerms("итоге наконец хорошо здорово рад рада значит получается ого ох отлично все сам сама всё-таки таки всё же");

// «Пришлось подождать» can confirm «пришлось ждать». Other verb prefixes may change the event.
const normalizeAgreement = (value: string) => value.toLowerCase().replaceAll("ё", "е")
  .replace(/(?<!\p{L})подождать(?!\p{L})/gu, "ждать");

/** A short agreement repeating only details the companion has already acknowledged. */
export function confirmsPreviousRemark(text: string, previousReply?: string) {
  if (!previousReply || previousReply.includes("?") || text.includes("?")) return false;
  const agreement = /^(?:ну\s+)?(?:да|ага|угу|точно|именно|вот именно)(?=$|[,!.…\s])/iu.exec(text.trim());
  if (!agreement) return false;
  const rest = text.trim().slice(agreement[0].length).trim();
  if (/(?:^|[^\p{L}])(?:не|но|только|зато|а|теперь|помоги|подскажи)(?!\p{L})/iu.test(rest)) return false;
  const terms = [...diaryTerms(normalizeAgreement(rest))];
  const previous = diaryTerms(normalizeAgreement(previousReply));
  if (!terms.length) return !/\p{L}/u.test(rest);
  return terms.length <= 4 && terms.every(term => previous.has(term));
}

const outcomeMarker = /(?<!\p{L})(?:в итоге|в конце концов|наконец-то|^ну вс[её])(?!\p{L})/iu;
export function reportsConversationEnding(line: string) {
  return outcomeMarker.test(line.split(/[.!?]/u, 1)[0]) &&
    /(?<!\p{L})\p{L}{2,}(?:л[аи]?|лся|лась|лось|лись)(?!\p{L})/iu.test(line);
}

// In a closing acknowledgment the model can append the very fact both speakers
// just confirmed. Keep its own reaction if the entire clause is redundant.
export function trimAgreementEcho(reply: string, message: string) {
  const parts = /^(да уж|ну да|эх|ох|увы|фух|уф|ага|угу|м-да|да)([,.!…])\s+(?:да,\s+)?([\p{L}\p{M} -]+?)[.!…]*(\s*[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]+)?$/iu.exec(reply.trim());
  if (!parts) return reply;
  const [, reaction, punctuation, clause, emoji] = parts;
  const words = (value: string) => normalizeAgreement(value).replace(/(?<!\p{L})все равно(?!\p{L})/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const known = new Set(words(message));
  const auxiliaryEcho = /^(?:пришлось|приходилось)$/iu.test(clause.trim());
  if ((!auxiliaryEcho && diaryTerms(clause).size < 2) || !words(clause).every(word => known.has(word))) return reply;
  return reaction + (punctuation === "," ? "." : punctuation) + (emoji ?? "");
}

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

// A tentative reading is useful when it links something the person said to
// a new thought. Compare against all their turns, not the last sentence alone.
export function emptyTentativeReply(reply: string, userTurns: string[]) {
  const body = /^(?:похоже|кажется|видимо|судя по всему)[, ]+([^.!?？…]+)[.!… ]*$/iu.exec(reply.trim())?.[1];
  if (!body) return false;
  const source = userTurns.join(" ");
  if (copiesConversation(body, userTurns) || echoesCompanionOutcome(body, source)) return true;
  const known = diaryTerms(source);
  const parts = body.split(/,\s+(?:а|но|хотя|зато|потому что|поэтому|даже если|когда|ведь)\s+|\s+[—–]\s+/iu);
  if (parts.length < 2) return true;
  const terms = parts.map(part => [...diaryTerms(part)].filter(t => t.length > 3 && !outcomeFiller.has(t)));
  return !terms.some(part => part.some(t => known.has(t))) ||
    !terms.some(part => {
      const added = part.filter(t => !known.has(t)).length;
      return added >= 2 && added * 2 > part.length;
    });
}

// A long clause lifted from either speaker can sound like listening while adding nothing.
// Only inspect unquoted prose. Deliberate quotations and requested drafts have other uses.
export function copiesConversation(reply: string, sources: string[]) {
  const words = (value: string) => value.toLowerCase().replace(/ё/gu, "е").match(/[\p{L}\p{N}]+/gu) ?? [];
  const passages = sources.map(source => " " + words(source).join(" ") + " ");
  const sourceTerms = sources.map(diaryTerms);
  return reply.split(/«[^»]*»|"[^"]*"|[.!?…]/u).some(sentence => {
    const tokens = words(sentence);
    for (let start = 0; start + 7 <= tokens.length; start++) {
      const phrase = " " + tokens.slice(start, start + 7).join(" ") + " ";
      if (passages.some(passage => passage.includes(phrase))) return true;
    }
    // Russian inflection and a switch from "I" to "you" can conceal a near-verbatim recap.
    const terms = [...diaryTerms(sentence)];
    return terms.length >= 4 && sourceTerms.some(source =>
      terms.filter(term => source.has(term)).length >= Math.ceil(terms.length * 0.8));
  });
}

// A judgment wrapped around a known outcome can escape whole-sentence overlap checks.
export function restatesOutcome(reply: string, message: string) {
  const opening = reply.trim().split(/[.!…\n]/u, 1)[0];
  if (/[?？«»"]|(?:^|\s)(?:если|возможно|можно|стоит|важно|вправе|вместо|попробуй|не значит|не означает)(?!\p{L})/iu.test(opening)) return false;
  const [frame, detail, extra] = opening.split(/:\s+|\s+[–—]\s+/u);
  if (!frame || !detail || extra !== undefined) return false;
  const source = diaryTerms(message);
  const known = (word: string) => source.has(word);
  const subject = [...diaryTerms(frame)].filter(word => word.length > 3);
  if (!subject.some(word => word.length >= 5 && known(word))) return false;
  // A near-verbatim subject followed only by an appraisal of its severity.
  if (subject.filter(known).length >= Math.max(3, subject.length - 1) &&
      /^(?:(?:это|и|правда|действительно|очень|реально|прямо?|такая|так)\s+)*(?:тяж[её]л\p{L}*|дорог\p{L}*|больно|неприятно|обидно)(?:\s+\p{L}+)?$/iu.test(detail.trim())) return true;
  // A paraphrase often ends in the original consequence after a contrast.
  const tail = detail.split(/,\s+(?:а|но|и)\s+/iu).at(-1)!;
  const terms = [...diaryTerms(tail)];
  return terms.length >= 2 && terms.filter(known).length >= Math.max(2, terms.length - (tail === detail ? 1 : 2));
}

// Two different phrasings of reassurance can be the same conversational move.
// Structured writers sometimes include the continuation in the first field as well.
export function joinCompanionParts(first: string, second: string) {
  const opening = first.trim();
  const continuation = second.trim();
  if (!opening || !continuation) return opening || continuation;
  if (opening === continuation || opening.endsWith(" " + continuation) || opening.endsWith("\n" + continuation)) return opening;
  if (continuation.startsWith(opening + " ") || continuation.startsWith(opening + "\n")) return continuation;
  return opening + " " + continuation;
}

// Drop an unsupported gendered agreement when the writer already supplied the rest of the answer.
export function trimUnsupportedAddress(reply: string, gender?: AddressGender) {
  const match = /^Ты (прав|права)(?:[,.:!?…]+\s+)(\p{L})([\s\S]*)$/iu.exec(reply);
  if (!match || (match[1].toLowerCase() === "права" ? "feminine" : "masculine") === gender) return reply;
  return match[2].toLocaleUpperCase("ru") + match[3];
}

// Track only the author's openings. A sigh inside a quote or a word isn't a tic.
const sigh = /^\s*[оу]х+(?=[,!.…—\s]|$)/iu;
export function recentSigh(recent: readonly { reply: string }[]) {
  return recent.slice(-5).some(turn => sigh.test(turn.reply));
}

// A new conversation has no prior opening to compare with. Let the speaker
// set the register before allowing a sigh. Keep standalone and quoted words.
export function spaceReplySigh(reply: string, recent: readonly { reply: string }[], message: string) {
  if (!sigh.test(reply) || message.includes(reply.trim())) return reply;
  if (!recentSigh(recent) && (recent.length || sigh.test(message))) return reply;
  const rest = /^\s*[оу]х+(?:,|[!.…]+)\s+([а-яё][\s\S]*)$/iu.exec(reply)?.[1];
  if (!rest || /^(?:уж|и|ты)(?!\p{L})/iu.test(rest) || !/(?:\p{L}\s+\p{L}|\p{L}{5})/u.test(rest)) return reply;
  return rest[0].toUpperCase() + rest.slice(1);
}

// A new reply can start with the exact sentence the person just received.
export function trimRepeatedOpening(reply: string, previous: string) {
  const first = /^([^.!?…\n]+[.!?…]+)\s+(\S[\s\S]*)$/u.exec(reply.trim());
  if (!first || first[1].split(/\s+/u).length < 3) return reply;
  return previous.trim().startsWith(first[1]) ? first[2] : reply;
}

export function expressesSympathy(line: string) {
  return /(?:^|[.!…]\s+)(?:(?:ох|эх)[, ]+)?(?:мне (?:очень |так |правда )?жаль|(?:очень )?сочувствую|как (?:же )?больно)(?!\p{L})/iu.test(line);
}

// Compare the speaker's own reaction across sentences, ignoring emphasis.
// Leave condolences to repeatsReassurance: a new loss can merit sympathy again.
export function personalReactions(reply: string) {
  const reactions = new Set<string>();
  const head = /(?:^|[.!?…\n]\s*)(?:(?:и|а|но|ой|ох|эх|да|вот|как)[,\s]+)*(меня|мне|я)\s+(?:(?:очень|так|прямо?|тоже|это|особенно|правда|действительно|искренне|даже|сильно|же)\s+)*(\p{L}+)(?!\p{L})/giu;
  for (const [, subject, word] of outsideSpeech(reply.toLowerCase()).matchAll(head)) {
    if (subject === "меня" ? /^\p{L}{3,}ло$/u.test(word) :
        subject === "мне" ? /^(?:обидно|радостно|грустно|приятно|тепло)$/u.test(word) :
        /^(?:рада|радуюсь|восхищаюсь|горжусь|растрогана)$/u.test(word)) {
      reactions.add(word);
    }
  }
  return reactions;
}

export function repeatsReactionOnly(parts: string[], prior: ReadonlySet<string>, message: string) {
  const [lead, ...rest] = parts.map(part => part.trim());
  if (!lead || !/,\s*(?:что|как|насколько)(?!\p{L})/iu.test(lead)) return false;
  if (rest.some(part => !/^(?:мне )?жаль,\s*что\s/iu.test(part))) return false;
  if (![...personalReactions(lead)].some(word => prior.has(word))) return false;
  // A repeated opening can introduce a genuinely new implication.
  const reason = [...diaryTerms(lead.slice(lead.indexOf(",") + 1))];
  const known = diaryTerms(message);
  return reason.length >= 2 && reason.every(term => known.has(term));
}

export function repeatsReassurance(reply: string, previous: string) {
  const normalizesShame = /(?:нечего стыдиться|не стыдно|ничего (?:постыдного|стыдного|предосудительного)|(?:не за что|не стоит) (?:себя )?стыдить|стыдиться (?:нечего|не нужно))/iu;
  if (normalizesShame.test(reply) && normalizesShame.test(previous)) return true;
  // A second version of the same short consolation can share the beginning
  // and the distinctive final word even if its modifiers changed completely.
  if (reply.includes("?")) return false;
  // Formulaic consolation can repeat. A new loss may deserve its own response.
  if (expressesSympathy(previous) && expressesSympathy(reply) &&
      /(?:^|[.!…]\s+)(?:мне (?:очень |так |правда )?жаль|(?:очень )?сочувствую|как (?:же )?больно)[.!…\s]*$/iu.test(reply) &&
      reply.split(/\s+/u).length <= 12) return true;
  const opening = (line: string): string[] => line.toLowerCase().split(/[.!?…]/u)[0].match(/\p{L}+/gu) ?? [];
  const current = opening(reply), prior = opening(previous);
  return current.length >= 4 && current.length <= 12 && prior.length >= 4 &&
    current.at(-1)!.length >= 5 && current.at(-1) === prior.at(-1) &&
    current[0] === prior[0] && current[1] === prior[1] &&
    current.filter(word => prior.includes(word)).length >= Math.ceil(current.length / 2);
}

// Generic praise can wrap nearly the whole user message without copying seven consecutive words.
export function appraisesByRepeating(reply: string, message: string) {
  const first = reply.trim().split(/[.!?…]/u)[0];
  if (!/(?:^класс|^здорово|^как здорово|звуч[аи]т)(?=$|[,\s])/iu.test(first)) return false;
  const source = diaryTerms(message);
  const echoed = [...diaryTerms(first)].filter(term => source.has(term)).length;
  return echoed >= 3 && echoed >= source.size * 0.6;
}

const offersAnotherCause = /(?<!\p{L})или\s+[^.!?…]{0,40}(?:друг(?:о|ая|ие|их)\p{L}*|отдельно|что-то ещё|ч[её]м-то ещё)[^.!?…]*\?/iu;

// High-confidence shortcut for a feeling with no subject or explanation. Other wording is routed semantically.
export function unqualifiedMood(text: string) {
  return /^(?:(?:а|но|вообще|если честно|на самом деле|сегодня|сейчас|просто|как[- ]то|мне|я|очень|немного)[, ]+)*(?:тревожно|страшно|грустно|печально|одиноко|тоскливо|не по себе|волнуюсь|тревожусь|переживаю)(?:[, ]+(?:почему[- ]то|как[- ]то|сегодня|сейчас|мне|немного))*[.!…\s]*$/iu.test(text.trim());
}

export function assumesTopicLink(reply: string, message: string, previous: string) {

  if (!previous || !unqualifiedMood(message)) return false;
  const current = diaryTerms(message);
  const old = diaryTerms(previous);
  return (reply.match(/[^.!?…]+[.!?…]*/gu) ?? []).some(sentence => {
    if (offersAnotherCause.test(sentence)) return false;
    if (/(?:за (?:этой |твоей |всей этой )?шуткой|(?:пряч|скрыва)\p{L}*[^.!?]{0,30}(?:за шутк|за юмор)|(?:шутк|юмор)\p{L}*[^.!?]{0,25}(?:скрыва|пряч))/iu.test(sentence)) return true;
    if (/даже (?:в (?:такой|этот) (?:вечер|момент|день)|при этом)/iu.test(sentence)) return true;
    if (!/(?:даже|хотя|несмотря|вс[её] равно|не отменя|не обязан|не помога|не убира|не отпуска|из-за|связ[а-яё]* с )/iu.test(sentence)) return false;
    return [...diaryTerms(sentence)].some(term => old.has(term) && !current.has(term));
  });
}

export function trimChatOpening(reply: string, suggested: unknown, message: string) {
  const parts = /^([^.!?…\n]+?(?:[.!…]+|\p{Extended_Pictographic}\uFE0F?))\s+(\S[\s\S]*)$/u.exec(reply.trim());
  if (!parts) return reply;
  if (!/[.!…]$/u.test(parts[1]) && !/^\p{Lu}/u.test(parts[2])) return reply;
  const tautology = /(?<!\p{L})(\p{L}{3,})(?:\s+сегодня)?\s*[–—-]?\s*(?:это\s+)?просто\s+\1(?!\p{L})/iu.exec(parts[1]);
  const echoesOwnWord = tautology && diaryTerms(message).has([...diaryTerms(tautology[1])][0]);
  const firstTerms = [...diaryTerms(parts[1])];
  const userTerms = diaryTerms(message);
  const sharedTerms = firstTerms.filter(term => userTerms.has(term)).length;
  const endsWithWish = sharedTerms >= 2 && /^приятного(?: аппетита| хруста)?[.!🙂😊😋🤍🍪\s]*$/iu.test(parts[2]);
  const repeatsBeforeClarification = offersAnotherCause.test(parts[2].match(/^[^.!?…]+\?/u)?.[0] ?? "") &&
    firstTerms.length > 0 && sharedTerms >= firstTerms.length * 0.6;
  const restatesContrast = /(?:обычно|а (?:тут|здесь|сегодня|теперь)|а в этот раз)/iu.test(parts[1]) &&
    sharedTerms >= 4 && sharedTerms >= firstTerms.length * 0.75;
  const plainClause = (s: string) => s.trim().toLowerCase().replace(/^[аи]\s+/u, "").replace(/[.!…]+$/u, "").trim();
  const clause = plainClause(message);
  const verbatimLead = parts[1].endsWith(".") && clause.includes(" ") && plainClause(parts[1]) === clause;
  if (suggested !== parts[1] && !verbatimLead && !echoesOwnWord && !endsWithWish && !repeatsBeforeClarification && !restatesContrast && !appraisesByRepeating(parts[1], message)) return reply;
  if (/[«»"\d]/u.test(parts[1]) || /^(?:поэтому|иначе|ведь|зато|именно поэтому)(?!\p{L})/iu.test(parts[2])) return reply;
  return parts[2].replace(/^Но (?:он[ао]?|это) не отменяет(?!\p{L})/u, "Это не отменяет");
}
// Keep a self-contained expression of care when the only text after its colon
// is a recap of the speaker's own words. Never trim questions, advice or quotes.
export function trimListeningRecap(reply: string, userTurns: string[]) {
  const pair = /^((?:ох,? |ах,? )?(?:как (?:больно|обидно|одиноко|тяжело)|мне (?:очень )?жаль|это (?:правда |очень )?(?:больно|обидно|тяжело))[^.!?:«»\n]{0,40}):\s+([^.!?«»"\n]+)[.!…]*$/iu.exec(reply.trim());
  if (!pair) return reply;
  const details = [...diaryTerms(pair[2])];
  const known = diaryTerms(userTurns.join(" "));
  if (details.length < 4 || details.filter(term => known.has(term)).length < details.length * 0.8) return reply;
  return pair[1] + ".";
}

// A recap can stitch together both speakers' earlier turns. Only flag it when
// the person is asking for the floor or turning towards something else.
export function replaysOldContext(reply: string, message: string, history: string[]) {
  const current = diaryTerms(message);
  const previous = new Set(history.flatMap(text => [...diaryTerms(text)]));
  return reply.split(/[.!?…]+/u).some(sentence => {
    const terms = [...diaryTerms(sentence)];
    const old = terms.filter(term => previous.has(term) && !current.has(term)).length;
    return old >= 3 && old >= terms.length * 0.6;
  });
}

export function repeatsSettledClause(reply: string, message: string, previous: string) {
  if (!reportsConversationEnding(previous)) return false;
  const details = (text: string) => [...diaryTerms(text)].filter(term => !outcomeFiller.has(term));
  // Only the clause reporting the outcome is settled. Earlier context
  // and a different event in the next sentence can still need exploration.
  const first = previous.split(/[.!?]/u, 1)[0];
  const outcome = new Set(details(first.slice(first.lastIndexOf(",", first.search(outcomeMarker)) + 1)));
  if (outcome.size < 2 || details(message).filter(term => outcome.has(term)).length >= 2) return false;
  return reply.split(/[,.!?…]+|\s+(?:хотя|но|зато)\s+/iu).some(clause => {
    const terms = details(clause);
    return terms.length >= 2 && terms.every(term => outcome.has(term));
  });
}

export const asksForShortDraft = (text: string) =>
  /(?:одну|1)\s+(?:короткую )?фразу|фразу на (?:один )?короткий абзац|(?:помоги|как) (?:это )?сказать коротко|коротко (?:сформулируй|напиши)|напиши(?:те)? (?:одно )?короткое сообщение/iu.test(text);

export function leavesTaskReminderInDraft(text: string) {
  return /(?:^|[«".!?]\s*)(?:привет[!. ,]+)?(?:я )?напомню|(?<!\p{L})я [^.!?«»"]{0,55}(?:звоню|позвоню|проверю|перепроверю|напомню)(?!\p{L})/iu.test(text);
}

export const declinesQuestions = /(?:вопросов (?:мне |сейчас )?не (?:надо|нужно)|не (?:рас)?спрашива(?:й|йте)(?!\p{L})|без (?:лишних |уточняющих )?вопросов|не (?:хочу|надо|нужно) (?:мне |сейчас |пока |никаких )*вопросов|не задава(?:й|йте) (?:мне |сейчас |пока |никаких )*вопросов)/iu;

export function companionQuestionPlan(message: string) {
  const amount = /(?:^|\s)(один|одного|пару|два|двух|две|три|четыре|пять|[1-9])\s+(?:(?:коротк\p{L}*|точн\p{L}*|уточняющ\p{L}*|разн\p{L}*) )?(?:формулировк\p{L}* )?вопрос\p{L}*/iu.exec(message)?.[1]?.toLowerCase();
  const numbers: Record<string, number> = { один: 1, одного: 1, пару: 2, два: 2, двух: 2, две: 2, три: 3, четыре: 4, пять: 5 };
  const several = /(?:какие|несколько|подборк\p{L}*)\s+(?:уточняющих |коротких |разных )?вопрос\p{L}*/iu.test(message);
  const max = amount ? Math.min(numbers[amount] ?? Number(amount), 5) : several ? 3 : 1;
  const listening = asksToBeHeard(message);
  const declined = declinesQuestions.test(message.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, ""));
  const draft = !listening && !amount && !several && asksForShortDraft(message);
  return { max: listening || declined || draft ? 0 : max, quotes: Boolean(amount || several), draft };
}

export function limitCompanionQuestions(text: string, plan: ReturnType<typeof companionQuestionPlan>, priority = -1) {
  if (plan.draft) {
    const suggested = /^(?:(?:вот (?:вариант|фраза)|фраза для [а-яё ]{2,24}|попробуй так|можно (?:так|(?:сказать|написать)(?: так)?)):\s*)?(«[^»]+»|"[^"\n]+")/iu.exec(text.trim())?.[1];
    if (suggested) return suggested;
  }
  const visible = (plan.quotes ? text : text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"\n]*"/gu, quote => quote.replace(/[^\n]/gu, " ")))
    .replace(/(?<=\d)\.(?=\d)/gu, " ");
  const pieces: string[] = [];
  let start = 0;
  let questions = 0;
  for (const match of visible.matchAll(/[.!?…]+[»”"]*|\n+/gu)) {
    const end = match.index + match[0].length;
    if (!match[0].includes("?")) pieces.push(text.slice(start, end));
    else {
      if (plan.max === 1 && priority >= 0 ? questions === priority : questions < plan.max)
        pieces.push(text.slice(start, end));
      questions++;
    }
    start = end;
  }
  if (questions <= plan.max) return text;
  return (pieces.join("") + text.slice(start)).trim().replace(/[:«\s]+$/gu, "");
}

const obsceneWord = /(?<!\p{L})(?:(?:на|по|до|ни|о|за|не)?ху[йяеёию]\p{L}*|(?:рас|раз|на|от|до|при|за)?пизд\p{L}*|(?:[вс]ъ|подъ|разъ|за|на|отъ|про|вы|до|пере|по|у)?[её]б(?:[аеиёнуы]|л[а-яё])\p{L}*|бля(?:д\p{L}*|ть)?)(?!\p{L})/iu;

// A question or suggestion can turn a passing illustration into an assignment.
// Only use a short example independently present in the current message.
// Acknowledging a detail, or asking about the stated goal, is fine.
export function centersExample(reply: string, message: string, focus: unknown, retry = false) {
  if (!focus || typeof focus !== "object" || !("example" in focus) || typeof focus.example !== "string") return false;
  const terms = diaryTerms(focus.example);
  if (!terms.size || terms.size > 3) return false;
  const current = diaryTerms(message);
  const goal = diaryTerms("goal" in focus && typeof focus.goal === "string" ? focus.goal : "");
  const example = [...terms];
  if (!example.every(term => current.has(term) && !goal.has(term))) return false;
  if (retry) {
    const words = diaryTerms(reply);
    return example.every(term => words.has(term));
  }
  return (reply.match(/[^.!?…？]+[.!?…？]?/gu) ?? []).some(sentence => {
    const words = diaryTerms(sentence);
    if (!example.every(term => words.has(term))) return false;
    // Mentioning an example while describing a wider concern is not a
    // suggestion to act on the example. Keep questions and direct tasks.
    const advice = /(?:^|[\s,:])(?:можно|попробуй(?:те)?|предложи(?:те)?|попроси(?:те)?|стоит|давай(?:те)?)(?=\s)/iu;
    // Asking for assistance with the current situation isn't an assignment
    // to change the illustrative object. Don't displace an explicit goal.
    const assistance = /(?:^|[, ]+)можно попросить (?:[а-яё-]+ ){0,3}(?:помочь|помощи) с(?:о)? [а-яё-]+[.!…]*$/iu;
    if (!goal.size && !("obstacle" in focus && focus.obstacle) && !/[?？]/u.test(sentence) &&
        assistance.test(sentence.trim()) && !advice.test(sentence.trim().replace(assistance, " "))) return false;
    const sharing = /(?<!\p{L})(?:стоит|можно)\s+(?:рассказать|упомянуть|объяснить|сказать)(?!\p{L})/iu;
    if (sharing.test(sentence) && !advice.test(sentence.replace(sharing, " ")) && !/[?？]/u.test(sentence)) {
      const detail = sentence.split(/,\s*(?:что|как|почему)\s+/iu).slice(1).join(" ");
      const context = diaryTerms(detail);
      const requirement = /(?<!\p{L})(?:надо|нужно|следует|долж(?:ен|на|но|ны))(?!\p{L})/iu;
      if (context.size && !requirement.test(detail) && !example.some(term => context.has(term))) return false;
    }
    if (advice.test(sentence)) return true;
    // An illustration can be context for a question about its personal
    // meaning. Keep questions about the object itself under the guard.
    const open = /^\s*(?:а\s+)?(?:что|как)\s/iu.test(sentence);
    if (open && /(?<!\p{L})(?:в (?:словах|сообщении|отзыве|фразе|ответе)|прозвучало|отозвал\p{L}*|воспринял[аи]?)(?!\p{L})/iu.test(sentence)) return false;
    return /[?？]$/u.test(sentence) && !/(?<!\p{L})(?:кто|кого|кому|кем|ком|чь[яёиею]|чьего|чьей|чьём)(?!\p{L})/iu.test(sentence);
  });
}

export function brokenCompanionReply(text: string, userText: string) {
  if (/\b(?:reflectionOnly|respondTo|reactionEvidence|discoveryBasis|ownJoy|nextFocus|constraintContext|alreadySaid|observation|shortReaction|askNow|askInstead|contextGap|storyFocus|storyQuestion|storyAnchor|newDetail|concern|occasion|gesture)\b["'*`»”’\s]*:/iu.test(text)) return true;
  if (/(?:^\s*|[.!?…]\s+|["'*`«“‘{])(?:remaining|known|missing|person|move)\b["'*`»”’\s]*:/imu.test(text) ||
      /\bremaining\s*:\s*\{/iu.test(text)) return true;
  // A writer may copy its private field into a visible turn, including on a plain retry.
  if (/^\s*\{?\s*["'\x60]?(?:inquiry|hypothesis|add|focus|goal|example|opening|obstacle|obstacleQuote|known|missing|care|how|stillBlocked|relief|strainQuote|nextTurn|usedCards|noCardReason|personalUpdates|discussionTopicId|reasoning)["'\x60]?\s*:/imu.test(text)) return true;
  // Check visible speech before excluding quotations. Diary records retain the original.
  if (obsceneWord.test(text)) return true;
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
