import { defers } from "./companion-consent";

// A quotation in a question, a rejected interpretation or a plan cannot
// certify an outcome. Check the assertion around the span, not just the
// substring nominated by the model. An unrelated later question is fine.
const uncertain = /(?:^|[^\p{L}])(?:если бы|а если|вдруг|может быть|наверно|наверное|пока не знаю|не уверена?|я бы|я не (?:говорил[аи]?|сказал[аи]?|утверждал[аи]?|писал[аи]?|решил[аи]?)|(?:ещ[её]|пока|так и) (?:ничего )?не (?:пробовал[аи]?|сделал[аи]?|начал[аи]?|решил[аи]?|получилось)|(?:не помогло|не вышло|не получилось)[, ]+хочу (?:попробовать|продолжить))(?!\p{L})/iu;
const pending = /^(?:(?:ну|ладно|да|я|тогда|завтра|позже|сегодня|потом|теперь|точно)[, ]+)*(?:попробую|собираюсь|сделаю|планирую|постараюсь|хочу попробовать|буду|обещаю|думаю попробовать|не пробовал[аи]?)(?!\p{L})/iu;
const acknowledgment = /^(?:да|ага|хорошо|нет|ок(?:ей)?|ладно|понятно|спасибо|угу|не знаю|не сейчас|наверное|звучит неплохо)[,.!… ]*$/iu;

// Keep the full assertion with its qualifiers. A positive substring inside a
// denial must not be stored as something the person actually did.
export function outcomeStatement(text: string, span: string) {
  const quote = span.trim();
  if (!quote || acknowledgment.test(quote) || pending.test(quote) || defers(text.trim())) return;
  const masked = text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, s => " ".repeat(s.length));
  const at = masked.indexOf(quote);
  if (at < 0 || masked.indexOf(quote, at + quote.length) >= 0) return;
  const before = masked.slice(0, at).split(/[.!?…\n]/u).at(-1)!;
  const after = masked.slice(at + quote.length).match(/^[^.!?…\n]*[.!?…]?/u)?.[0] ?? "";
  const clause = text.slice(at - before.length, at + quote.length + after.length).trim();
  if (clause.length > 280 || /[?？]/u.test(clause) || uncertain.test(clause) || pending.test(clause)) return;
  if (/(?:^|\s)(?:не|никогда не|ни разу не)\s*$/iu.test(before) ||
      /^(?:(?:ну|а|я|мы|ладно|да)[, ]+)*(?:спасибо за|давай(?:те)?|завтра|послезавтра|через (?:час|день|неделю)|на следующей неделе|попробуем|можно ли|не (?:стал[аи]?|сделал[аи]?|пробовал[аи]?|отправил[аи]?|выходил[аи]?))(?!\p{L})/iu.test(clause)) return;
  if (/(?:^|\s)(?:завтра|послезавтра|хочу (?:обсудить|поговорить|разобрать|попробовать)|планирую|собираюсь|собираемся|на следующей неделе)(?!\p{L})/iu.test(clause)) return;
  // A brief report often separates the attempt from its effect with a full
  // stop. Preserve the wording rather than guessing how an effect is named.
  const tail = text.slice(at + quote.length + after.length).trimStart();
  const aside = /[?？\n]|(?:^|\s)(?:кстати|отдельно|ещ[её] вопрос|другая тема|теперь про|а (?:вот )?(?:про|насч[её]т)|не записывай)(?!\p{L})/iu;
  const report = tail && !aside.test(tail) ? clause + " " + tail : clause;
  return report.length <= 280 ? report : clause;
}

export function outcomeEvidence(text: string, span: string) {
  return Boolean(outcomeStatement(text, span));
}
