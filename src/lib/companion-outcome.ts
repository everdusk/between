import { defers } from "./companion-consent";

// A quotation in a question, a rejected interpretation or a plan cannot
// certify an outcome. Check the assertion around the span, not just the
// substring nominated by the model. An unrelated later question is fine.
const uncertain = /(?:^|[^\p{L}])(?:если бы|а если|вдруг|может быть|наверно|наверное|пока не знаю|не уверена?|я бы|я не (?:говорил[аи]?|сказал[аи]?|утверждал[аи]?|писал[аи]?|решил[аи]?)|(?:ещ[её]|пока|так и) (?:ничего )?не (?:пробовал[аи]?|сделал[аи]?|начал[аи]?|решил[аи]?|получилось)|(?:не помогло|не вышло|не получилось)[, ]+хочу (?:попробовать|продолжить))(?!\p{L})/iu;
const pending = /^(?:(?:ну|ладно|да|я|тогда|завтра|позже|сегодня|потом|теперь|точно)[, ]+)*(?:попробую|собираюсь|сделаю|планирую|постараюсь|хочу попробовать|буду|обещаю|думаю попробовать|не пробовал[аи]?)(?!\p{L})/iu;
const acknowledgment = /^(?:да|ага|хорошо|нет|ок(?:ей)?|ладно|понятно|спасибо|угу|не знаю|не сейчас|наверное|звучит неплохо)[,.!… ]*$/iu;
// Check the full clause even when the planner omitted the negation or subject.
// "Не получилось" describes an attempt. "Не делала" denies the action.
const deniedAction = /(?<!\p{L})(?:ничего (?:так и )?не \p{L}{2,}л(?:[аи]|ся|ась|ись)?|не (?:делал[аи]?|сделал[аи]?|отправил[аи]?|писал[аи]?|написал[аи]?|позвонил[аи]?|начинал[аи]?|начал[аи]?|приступал[аи]?|пытал(?:ся|ась)))(?!\p{L})/iu;
const deliberating = /^(?:(?:я|мы|вс[её]|ещ[её]|пока|только|сейчас|об этом|над этим)\s+)*(?:думаю|думаем|размышляю|обдумываю|решаю|взвешиваю)(?: (?:это|варианты|об этом|над этим))?[.!… ]*$/iu;
const plannedAction = /^(?:(?:ну|ладно|да|я|тогда|потом|сначала|точно|сейчас|сегодня|обязательно|вс[её]-таки|сам[а]?)[, ]+)*(?:отправлю|пошлю|вышлю|напишу|скажу|спрошу|попрошу|позвоню|покажу|пойду|выйду|схожу|проверю|начну|подумаю|решу|выберу)(?!\p{L})/iu;

export const outsideSpeech = (text: string) =>
  text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, s => " ".repeat(s.length));

// A correction can come after the nominated phrase, including in a separate
// sentence. Nor can someone else's suggestion count as a personal choice.
const retraction = /(?<!\p{L})(?:(?:этого|такого|ничего такого) (?:вовсе |вообще )?не (?:было|происходило|случалось)|не (?:пробовал[аи]?|решил[аи]?|выбирал[аи]?|соглашал(?:ась|ся))|(?:ты|вы) (?:вс[её] )?(?:перепутал[аи]?|ошиб(?:лась|ся)|придумал[аи]?)|не (?:мо[еёя]|я) (?:решение|выбор|решил[аи]?|выбрал[аи]?))(?!\p{L})/iu;
const proposedByOther = /(?<!\p{L})(?:(?:ты|вы|он|она|они) (?:мне )?(?:предложил[аи]?|решил[аи]?|посоветовал[аи]?|выбрал[аи]?)|(?:тво[яиёе]|ваш[аи]|его|е[её]|их) (?:идея|решение|предложение))(?!\p{L})/iu;
const unresolved = /(?<!\p{L})(?:подумаю|обдумаю|подумаем|подумать надо|надо подумать|пока думаю|ещ[её] решаю|не (?:выбрал[аи]?|определил(?:ась|ся))|попробую|постараюсь|решил[аи]? попробовать|если|хочу попробовать)(?!\p{L})/iu;
const response = /(?<!\p{L})(?:ответил[аи]?|отозвал(?:ась|ся|ись)|сказал[аи]?|написал[аи]?|спросил[аи]?|в ответ|(?:есть|приш[её]л|получил[аи]?|прислал[аи]?) (?:ответ|отзыв|сообщение))(?!\p{L})/iu;
const compared = /(?<!\p{L})(?:(?:прогноз|ожидани[ея]|опасени[ея]) (?:не )?(?:сбыл|оправдал|подтвердил)(?:[оаи]сь|ся)|(?:не )?так,? как (?:я )?(?:ожидал[аи]?|думал[аи]?|предполагал[аи]?))(?!\p{L})/iu;
const contrast = /(?<!\p{L})(?:(?:ждал[аи]?|ожидал[аи]?|боял(?:ась|ся)|думал[аи]?).{1,100}[,.]\s*(?:а|но|на деле|вместо)|а я (?:ждал[аи]?|ожидал[аи]?|боял(?:ась|ся)|думал[аи]?))(?!\p{L})/iu;
const worse = /(?<!\p{L})(?:(?<!(?:^|\s)не (?:стало )?)(?:хуже|грустнее|больнее|тяжелее|тревожнее|страшнее)(?! не стало)|сил (?:стало )?(?:ещ[её] )?меньше|не помогло|не сработало|не (?:стало )?легче|легче не стало)(?!\p{L})/iu;
const effect = /(?<!\p{L})(?:стало|легче|проще|лучше|помогло|полегчало|отпустило|спокойнее|получилось)(?!\p{L})/iu;
const selfAction = /(?:^|(?<!\p{L})я\s+)(?:(?:уже|вчера|вс[её]-таки|сегодня)\s+)*\p{L}{3,}л(?:а|ся|ась)?(?!\p{L})/iu;

const feelingOnly = /^(?:(?:мне|сейчас|теперь|уже|стало|чуть|немного|намного|гораздо|заметно)\s+)*(?:полегчало|отпустило|легче|лучше|проще|спокойнее)(?: после (?:разговора|беседы|этого))?[.!… ]*$/iu;
export type Observation = "feedback" | "effect" | "worse" | "feeling";

// Keep the whole assertion. A reported answer can contain a question or
// someone else's decision. Only the narrator can interpret that evidence.
export function outcomeReport(text: string, span: string) {
  const selected = span.trim();
  // Some planners return just the complete reported speech. Bind it to
  // a single attribution, never to a fragment of somebody else's words.
  const quoted = /^(?:«[^«»]+»|“[^“”]+”|"[^"]+")$/u.test(selected);
  const attributed = quoted && text.length <= 280 && text.trimEnd().endsWith(selected) &&
    /^(?:есть (?:ответ|отзыв|сообщение)|(?:приш[её]л|получил[аи]?) (?:ответ|отзыв)|(?:он|она|они|брат|сестра|друг|подруга|коллега|мама|папа) (?:мне )?(?:ответил|написал|сказал|спросил)[аи]?)\s*[:!.–—-]?\s*$/iu
      .test(text.slice(0, text.lastIndexOf(selected)).trim());
  const quote = attributed ? text.trim() : selected;
  const masked = outsideSpeech(text);
  if (!quote || acknowledgment.test(quote) || pending.test(quote) || defers(masked.trim())) return;
  const at = text.indexOf(quote);
  if (at < 0 || text.indexOf(quote, at + quote.length) >= 0 ||
      !/\p{L}/u.test(masked.slice(at, at + quote.length))) return;
  const before = masked.slice(0, at).split(/[.!?…\n]/u).at(-1)!;
  const after = /[.!?…]$/u.test(quote) ? "" : masked.slice(at + quote.length).match(/^[^.!?…\n]*[.!?…]?/u)?.[0] ?? "";
  const start = at - before.length;
  const end = at + quote.length + after.length;
  const clause = masked.slice(start, end).trim();
  if (end - start > 280 || /[?？«»“”„"]/u.test(clause) || uncertain.test(clause) || pending.test(clause) ||
      retraction.test(masked) || unresolved.test(clause) || proposedByOther.test(clause) ||
      deniedAction.test(clause) || deliberating.test(clause) || plannedAction.test(clause)) return;
  if (/(?:^|\s)(?:не|никогда не|ни разу не)\s*$/iu.test(before) ||
      /^(?:(?:ну|а|я|мы|ладно|да)[, ]+)*(?:спасибо за|давай(?:те)?|завтра|послезавтра|через (?:час|день|неделю)|на следующей неделе|попробуем|можно ли|не (?:стал[аи]?|сделал[аи]?|пробовал[аи]?|отправил[аи]?|выходил[аи]?))(?!\p{L})/iu.test(clause)) return;
  if (/(?:^|\s)(?:завтра|послезавтра|хочу (?:обсудить|поговорить|разобрать|попробовать)|планирую|собираюсь|собираемся|на следующей неделе)(?!\p{L})/iu.test(clause)) return;
  // Join only an adjacent effect or an attributed quotation. Never append
  // an unrelated second concern to the first line's evidence.
  const tail = masked.slice(end).match(/^[^.!?…\n]*[.!?…]?/u)?.[0] ?? "";
  const aside = /[?？]|(?:^|\s)(?:кстати|отдельно|ещ[её] вопрос|другая тема|теперь про|а (?:вот )?(?:про|насч[её]т)|не записывай)(?!\p{L})/iu;
  const include = !aside.test(tail) && end + tail.length - start <= 280 &&
    (compared.test(tail) || worse.test(tail) || effect.test(tail) || response.test(tail) || (response.test(clause) && !tail.trim()));
  const statement = text.slice(start, include ? end + tail.length : end).trim();
  const own = outsideSpeech(statement).trim();
  const speech = own !== statement;
  const comparison = compared.test(own) || contrast.test(own);
  // Quoting my outgoing message is not an observation of someone else's response.
  const inbound = /(?<!\p{L})(?:в ответ|(?:есть|приш[её]л|получил[аи]?) (?:ответ|отзыв|сообщение)|мне (?:ответил|написал|сказал|прислал)|(?:он|она|они|брат|сестра|друг|подруга|коллега|мама|папа) (?:мне )?(?:ответил|сказал|спросил|написал|отозвал)|(?:я )?получил[аи]? от )/iu;
  const feedback = response.test(own) && inbound.test(own);
  const acted = selfAction.test(own) && !/(?<!\p{L})(?:он|она|они|ты|вы)(?!\p{L})/iu.test(own);
  if (speech && !feedback && !comparison && !acted) return;
  const outcome = acted && (effect.test(own) || (comparison &&
    !/(?<!\p{L})(?:думал[аи]?|ожидал[аи]?|боял(?:ась|ся)|ждал[аи]?|надеял(?:ась|ся)|предполагал[аи]?)(?!\p{L})/iu.test(own)));
  const observation: Observation | undefined = worse.test(own) ? "worse" :
    feedback ? "feedback" : feelingOnly.test(own) ? "feeling" : outcome ? "effect" : undefined;
  const canFinish = observation !== "worse" && !unresolved.test(own) && (!speech || comparison) &&
    !/^(?:он|она|они) (?:мне )?(?:ответил[аи]?|сказал[аи]?|написал[аи]?),? что /iu.test(own);
  return { statement, observation, comparison, canFinish, acted };
}

export function outcomeStatement(text: string, span: string) {
  return outcomeReport(text, span)?.statement;
}

export function outcomeEvidence(text: string, span: string) {
  return outcomeReport(text, span)?.canFinish === true;
}
