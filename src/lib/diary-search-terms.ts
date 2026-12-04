import { stemmer } from "@orama/stemmers/russian";

const stopWords = new Set(`
  вот вообще все вчера да даже давай для его ее еще если есть зачем здесь или как какая какие какой
  когда которая который кто куда либо любой меня мне мной мною могу может можно мои мой моя надо
  нам наш него нее нет ним них ничего но она они оно опять откуда почему по-прежнему пока
  потому потом правда просто прямо сама сами сам себе себя сегодня сейчас снова совсем тоже
  скорее тогда того только том точно туда уже угу хочу чем что чтобы это этого этой этом этот эту
`.trim().split(/\s+/u));

export function diaryTerms(text: string) {
  const words = text.normalize("NFC").toLowerCase().replace(/ё/gu, "е").match(/[а-яa-z]{3,}|\d+[kк]?/gu) ?? [];
  return new Set(words.filter(word => !stopWords.has(word)).map(word => /^[а-я]+$/u.test(word) ? stemmer(word) : word));
}

export function diarySearchSubject(text: string, previous?: string) {
  const continuation = /^(?:после\s+(?:этого|того|отказа|разговора)|из-за\s+(?:этого|того)|в\s+(?:этот|тот)\s+раз)(?:\s|[,!.?]|$)/iu.test(text.trim());
  if (!previous || (diaryTerms(text).size > 3 && !continuation)) return;
  return previous.slice(0, 280);
}

export function diaryRecallSubject(text: string) {
  const topic = /(?:что (?:ты )?помнишь|что я (?:писал[аи]?|рассказывал[аи]?)|что мы обсуждали)\s+(?:про|о|об|по теме)\s+([^?!\n]+)/iu.exec(text)?.[1]?.trim();
  if (topic && diaryTerms(topic).size) return topic;
}
