import type { JournalEntry, TherapyStore } from "./types";

/** These messages can matter in conversation but have no standalone diary content. */
export function isCompanionDialogueFragment(value: string) {
  const text = value.trim().replace(/\s+/gu, " ");
  if (!text || text.length > 200) return false;
  return /^(?:(?:да|нет|угу|ага|понятно|точно|пожалуй|ок(?:ей)?|не знаю|не помню|спасибо|вот это|это оно|так и есть|вс[её] так|может быть|наверное)[,\s.!?…]*)+$/iu.test(text) ||
    /^(?:подскажи[,:]\s*|а )?(?:как|где|когда|можно ли) (?:мне )?(?:обновить(?:ся)?|перезагрузить|перезапустить|открыть|проверить|исправить|удалить|сохранить|поменять|изменить)(?: (?:это|его|её|ее|бота|чат|(?:мини[- ]?)?приложение|страницу|запись|настройки))?[.!?…]*$/iu.test(text) ||
    /^(?:обновить|перезагрузить|перезапустить|открыть|поменять|изменить) (?:бота|чат|(?:мини[- ]?)?приложение|страницу|настройки)[.!?…]*$/iu.test(text) ||
    /^(?:(?:нет|уточню)[,:]\s*)?(?:он|она|это)\s+(?:девочка|мальчик|женщина|мужчина|самка|самец)[.!?…]*$/iu.test(text) ||
    /^(?:(?:нет|уточню)[,:]\s*)?(?:[\p{L}-]+ ){0,3}не (?:девочка|мальчик|женщина|мужчина|самка|самец)[,!;.]\s+(?:(?:он|она|это|а)\s+)?(?:девочка|мальчик|женщина|мужчина|самка|самец)[.!?…]*$/iu.test(text) ||
    /^(?:я )?(?:скорее |пока |лучше )?(?:в стороне хочу остаться|хочу остаться в стороне|останусь в стороне)[.!…]*(?:\s*[,]?\s*(?:но )?(?:не знаю|не понимаю)[, ]+как (?:их|его|её|ее|это)(?!\p{L})[\p{L}\s,.!?…]*)?$/iu.test(text) ||
    /^(?:а )?(?:что делать|что дальше|почему так|как быть|давай дальше|давай другую тему|давай к следующей теме|попробуй (?:ещё|еще) раз|скажи (?:иначе|проще)|я (?:не это|это не) имел[аи]? в виду)[.!?…]*$/iu.test(text);
}

export function companionEntryMessageId(entry: JournalEntry) {
  if (entry.source !== "bot") return;
  const match = /^companion-tg-(\d+)-\d+$/u.exec(entry.id);
  if (match) return Number(match[1]);
}

export function visibleJournalEntry(entry: JournalEntry) {
  return entry.companionVisibility !== "context";
}

export const declinesDiaryMemory = (text: string) =>
  /(?:не для дневника|не (?:записывай|запиши|сохраняй|сохрани|запоминай|запомни|(?:надо|нужно) (?:записывать|сохранять|запоминать)))(?!\p{L})/iu.test(text);

/** Project the visible diary without writing over its source notes or theme history. */
export function visibleJournal(store: TherapyStore): TherapyStore {
  const hidden = new Set(store.entries.filter(entry => !visibleJournalEntry(entry)).map(entry => entry.id));
  if (!hidden.size) return store;
  const affected = new Set(store.themeLinks.filter(link => hidden.has(link.entryId)).map(link => link.themeId));
  const themeLinks = store.themeLinks.filter(link => !hidden.has(link.entryId));
  const themes = store.themes.flatMap(theme => {
    const quotes = theme.quotes.filter(quote => !hidden.has(quote.entryId));
    const review = theme.review?.filter(event => !hidden.has(event.entryId ?? "") && !hidden.has(event.beforeId ?? ""));
    const lostSource = affected.has(theme.id) || quotes.length !== theme.quotes.length || review?.length !== theme.review?.length;
    if (!lostSource) return [theme];
    const sources = new Set([...quotes.map(quote => quote.entryId), ...themeLinks.filter(link => link.themeId === theme.id).map(link => link.entryId)]);
    if (!sources.size && !theme.manual && !theme.outcome && !review?.length) return [];
    return [{ ...theme, quotes, review, count: Math.max(sources.size, theme.manual ? 1 : 0) }];
  });
  return { ...store, entries: store.entries.filter(visibleJournalEntry), themes, themeLinks };
}
