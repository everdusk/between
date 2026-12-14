export const invitation = /(?:хочешь|хотите|давай(?:те)?|можем|могу|можно|будешь|будете|интересно ли)[^.!?\n]{0,190}(?:вернуться к (?:разбору|теме|обсуждению|мысли)|продолжить (?:разбор|обсуждение|упражнение)|подум|разобр|разбер|вопрос|поговор|обсуд|посмотр|попроб|придум|разлож|провер)[^.!?\n]{0,190}\?/iu;
export const affirmative = /^(?:да(?:[, ]+(?:давай(?:те)?|хочу|конечно|соглас[её]н|согласна))?|давай(?:те)?|ага|угу|хочу|можно|конечно|хорошо|ок(?:ей)?|соглас[её]н|согласна|(?:я )?не против)[.!… ]*$/iu;
const consentToDiscuss = /^(?:(?:да|ага|ок(?:ей)?|хорошо|конечно)[, ]+)?(?:(?:давай(?:те)?|можем) (?:попробуем|попробовать|подумаем|подумать|разбер[её]м(?:ся)?|разобраться|начн[её]м|начать|обсудим|обсудить|поговорим|поговорить)|(?:я )?хочу (?:разобраться|подумать|попробовать)|мне хотелось бы)(?: (?:эту тему|это|об этом|про это|в этом|с этим(?: сравнением| вопросом)?|с этой (?:темой|ситуацией|мыслью)|подробнее))?(?=$|[.!…]|[, ]+мне это(?!\p{L}))/iu;
export const decline = /^(?:нет[, ]+(?:спасибо|давай(?:те)? (?:о|про)\s)(?=$|[\p{L},.!… ])|(?:я )?не хочу сейчас(?=$|[,.!… ])|(?:(?:нет[, ]+)?(?:я )?(?:пока )?не готов[аы]?|нет(?:[, ]+(?:не хочу|не надо))?|не сейчас|не сегодня|давай(?:те)? потом|(?:пока )?не хочу|не надо)[.!… ]*$)/iu;
const postpones = /^(?:(?:да[, ]+)?давай(?:те)? (?:попробуем |подумаем |разбер[её]мся |начн[её]м )?(?:(?:чуть )?(?:потом|позже)|в другой раз|с другой ситуацией)|в другой раз)(?=$|[, .!?])/iu;
const postponesAfterYes = /^(?:да|ок(?:ей)?|хорошо|давай(?:те)?)(?=$|[\s,.!:…])[^.!?]{0,110}(?:но не (?:сейчас|сегодня)|(?:но|только) (?:чуть )?(?:потом|позже|в другой раз|сначала)|(?:сначала|сейчас|пока)[^.!?]{0,42}выговориться|(?:но|только) без (?:разбора|вопросов|упражнений))/iu;
// Use the very same request for the timing check and for consent. Match
// the discussion verb, not unrelated actions with the same prefix.
const discussionRequest = /(?:^|[.!?…]\s*)(?:(?:да|а|ну|теперь|вс[её] же|я)[, ]+)*(?:(?:хочу|готов[аы]?|давай(?:те)?|можем|можно|помоги(?:те)?) (?:мне |снова |теперь |вс[её] же |уже |сейчас )*(?:вернуться|продолжить|обсудить|разобрать(?:ся)?|поговорить|проверить мысль)|(?:давай(?:те)? )?(?:верн[её]мся|продолжим|обсудим|разбер[её]м(?:ся)?|поговорим))(?!\p{L})/iu;
function postponedDiscussion(line: string) {
  const request = discussionRequest.exec(line);
  if (!request) return false;
  const rest = line.slice(request.index + request[0].length).split(/[.!?…]/u, 1)[0];
  return /(?:^|[\s,])(?:завтра|позже|потом|в другой раз)(?!\p{L})/iu.test(rest);
}
export const defers = (line: string) => postpones.test(line) || postponedDiscussion(line) ||
  postponesAfterYes.test(line.replace(/[.!?…]+\s+/gu, " ")) ||
  line.split(/[.!?…]+/u).slice(1).some(part => decline.test(part.trim()));
export const accepts = (line: string) => !defers(line) && (affirmative.test(line) ||
  (consentToDiscuss.test(line) && !/(?:не хочу|не надо|не сейчас|не сегодня|другую тему|но без)/iu.test(line)));

// Planner-proposed returns still need consent. A bare yes must refer to a
// recent invitation. A direct request can reopen a paused thread later.
export function returnConsent(text: string, offered: boolean) {
  const direct = text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, "").trim();
  if (!direct || defers(direct) || decline.test(direct) ||
      /(?:^|[\s,])(?:не (?:надо|будем|давай|продолж|верн)|не (?:хочу|готов[аы]?)(?:$|[.!…]| (?:продолж|обсуж|разбир|возвращ))|давай не|без вопросов|не сейчас|не сегодня|хватит|отложим|обсудим другое|другую тему)/iu.test(direct)) return "stop";
  if (offered && accepts(direct)) return "resume";
  if (affirmative.test(direct)) return "stop";
  return discussionRequest.test(direct) ? "resume" : "invite";
}
