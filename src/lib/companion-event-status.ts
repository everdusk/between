import { diaryTerms } from "./diary-search-terms";

// Automatic check-ins only use explicit outcomes. Open-ended recall can interpret
// the original evidence with the model and does not depend on these patterns.
const eventMarkers = "(?:разговор[ау]?|встреч[аиу]|совещани[ея]|созвон[ау]?|собеседовани[ея]|сеанс[ау]?|при[её]м[ау]?|обсуждени[ея]|защит[ауы]|презентаци[яию]|репетици[яию]|звон(?:ок|ка)|поездк[аиу]|проверк[аиу]|работ[ау]|отч[её]т|задач[аиу]|проект)";
const finalActions = "(?:состоял(?:ся|ась|ось|ись)|прош(?:[её]л|ла|ло|ли)|законч(?:ил(?:[аи]|ось|ась|ся|ись)?|ен[аоы]?)|завершил[аи]?|сделал[аи]?|сдал[аи]?|отправил[аи]?|принял[аи]?|отклонил[аи]?|отменил[аи]?|перен[её]с(?:ла|ли)?|не состоял(?:ся|ась|ось|ись))";
const eventDetails = "(?:(?:вс[её]-таки|уже|наконец|так и)\\s+){0,2}|(?:(?:с|по|о|об|на)\\s+(?:[\\p{L}-]+\\s+){1,2})";
const explicitOutcome = new RegExp(
  "(?<!\\p{L})(?<!не\\s)(?:" + eventMarkers + "\\s+(?:" + eventDetails + ")" + finalActions +
  "|" + finalActions + "\\s+(?:(?:наконец|вчера|вс[её]-таки|свой|свою|наш[ауе]?)\\s+){0,2}" + eventMarkers + ")(?!\\p{L})", "iu",
);
const pastConversation = /(?<!\p{L})(?<!не\s)(?:поговорил[аи]?|обсудил[аи]?|созвонил(?:ся|ась|ись)|встретил(?:ся|ась|ись)|договорил(?:ся|ась|ись))(?!\p{L})/iu;
const aftermath = new RegExp(
  "(?<!\\p{L})после\\s+" + eventMarkers + "(?!\\p{L})[^.!?;]{0,60}(?<!\\p{L})(?:стало|почувствовал[аи]?|расстроил(?:ся|ась)|выдохнул[аи]?|обрадовал(?:ся|ась)|разозлил(?:ся|ась))(?!\\p{L})", "iu",
);
const hypothetical = /(?<!\p{L})(?:если|вдруг|хочу|хотел[аи]?|надеюсь|собираюсь|собирал[аи]сь|надо|планирую|жду|не (?:знаю|уверен[аы]?|помню)|или нет|непонятно)(?!\p{L})/iu;

export function reportsExplicitEventOutcome(clause: string) {
  return !hypothetical.test(clause) && (explicitOutcome.test(clause) || pastConversation.test(clause) || aftermath.test(clause));
}

const eventKinds = [
  "разговор поговорить поговорила говорить обсуждение обсудить обсудила",
  "встреча встретиться встретилась встретился",
  "созвон звонок созвониться созвонились",
  "сдать сдала сдал сдали",
  "отправить отправила отправил отправлен отправлено",
].map(group => diaryTerms(group));

export function eventSubjectTerms(text: string) {
  return [...diaryTerms(text)].map(term => eventKinds.find(group => group.has(term))?.values().next().value ?? term);
}

const eventOrdinal = new RegExp(
  "(?<!\\p{L})(перв|втор|трет|четв[её]рт)(?:ая|ой|ое|ую|ье|ью|ья|ьей|ьего|ым|ом|ому|ого)\\s+" + eventMarkers + "(?!\\p{L})", "iu",
);

export function namedEventOrdinal(text: string) {
  return eventOrdinal.exec(text)?.[1]?.toLowerCase().replace(/ё/gu, "е");
}
