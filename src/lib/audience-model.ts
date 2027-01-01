import type { IntakeMark } from "./bot-funnel";

import { goals, type IntakeGoal } from "./intake-goals";

export const dimensions = {
  goal: goals,
  gender: { female: "Женский", male: "Мужской" },
  age: { age18: "18–24", age25: "25–34", age35: "35–44", age45: "45+" },
  therapy: { withPsychologist: "Да", withoutPsychologist: "Нет" },
  need: {
    witness: "Выговориться", connect: "Поделиться", orient: "Сориентироваться",
    explore: "Разобраться", steady: "Успокоиться", explain: "Получить объяснение",
    act: "Решить, что делать", distract: "Отвлечься", chat: "Поболтать",
    write: "Подобрать слова", unknown: "Не определено",
  },
  topic: {
    separation: "Расставание", relationship: "Отношения с партнёром",
    family: "Родители и семья", work: "Работа и выгорание", study: "Учёба",
    friends: "Дружба и окружение", lonely: "Одиночество", confidence: "Самооценка",
    money: "Деньги", change: "Переезд и перемены", multiple: "Несколько тем (старая разметка)",
    anxiety: "Тревога", sleep: "Сон", grief: "Утрата", health: "Здоровье",
    stress: "Стресс", mood: "Сниженное настроение", test: "Проверка бота",
    noise: "Бессмыслица (набор символов)", unlisted: "Новая тема (название скрыто)",
    unknown: "Не определено",
  },
} as const;
export type Dimension = keyof typeof dimensions;
export type Topic = keyof typeof dimensions.topic;
export const fields = Object.keys(dimensions) as Dimension[];

// Offline fallback for a skipped or failed planner.
const topics: [Topic, RegExp][] = [
  ["separation", /расста(?:л|н|в)|расходи[мт]|развод(?:а|е|ом|имся|иться)?(?!\p{L})|бросил[аи]? меня|меня бросил|после разрыва|(?:мой|моя|по|с) бывш/iu],
  ["relationship", /(?<!\p{L})(?:муж(?:а|у|ем)?|жен[аеуы]|пар(?:ень|нем|ня)|девушк\p{L}*|партнер\p{L}*|отношени\p{L}*|изменил[аи]?|супруг\p{L}*|влюб\p{L}*)(?!\p{L})/iu],
  ["family", /(?<!\p{L})(?:мам[аыуеой]*|пап[аыуеой]*|родител\p{L}*|доч(?:ь|к\p{L}*)|сын[ауом]*|семь[яиейю]|ребен\p{L}*|сестр\p{L}*|брат[ауом]*)(?!\p{L})/iu],
  ["work", /на работе|с работы|из-за работы|о работе|работодател|увол(?:и|ь)|начальни|коллег|выгор(?:ел|аю|ание)|карьер|ищу работу|потерял[а]? работу/iu],
  ["study", /учеб|учиться|универ|экзамен|диплом|однокласс|институт|школ[аеуы]/iu],
  ["friends", /подруг|дружб|друз[ьяе]|с другом|мой друг/iu],
  ["lonely", /одиночеств|одинок|не с кем|некому (?:рассказать|написать|выговориться)|совсем од(?:на|ин)/iu],
  ["confidence", /самооцен|неуверен\p{L}* в себе|ненавижу себя|не нравлюсь себе|не верю в себя|не принимаю себя/iu],
  ["money", /денег|деньг|финанс|кредит|ипотек|в долгах/iu],
  ["change", /переез[джа]|перееха|эмиграц|новом городе/iu],
];
export function fallbackTopics(text: string): Topic[] {
  const clean = text.toLowerCase().replaceAll("ё", "е").replace(/\s+/gu, " ");
  const found = topics.filter(([, rule]) => rule.test(clean)).map(([key]) => key);
  // A partner named in a breakup is part of that topic.
  const distinct = found.filter(key => key !== "relationship" || !found.includes("separation"));
  return distinct.length ? distinct.slice(0, 3) : ["unknown"];
}

// Stored codes remain compatible with the original single-topic records.
export type RequestTopic = Topic | `new:${string}`;
export function isRequestTopic(value: unknown): value is RequestTopic {
  return typeof value === "string" && (Object.hasOwn(dimensions.topic, value) ||
    /^new:[а-яё]{2,28}(?: [а-яё]{1,28}){0,3}$/u.test(value) && value.length <= 48);
}
export function topicLabel(value: RequestTopic) {
  return value.startsWith("new:") ? value[4].toUpperCase() + value.slice(5) : dimensions.topic[value as Topic];
}

export const adFields = ["campaign", "group", "ad", "phrase"] as const;
export type Tags = Partial<Record<typeof adFields[number], string>>;
export function adTags(value: unknown): Tags {
  const tags: Tags = {};
  if (!value || typeof value !== "object") return tags;
  for (const field of adFields) {
    const id = (value as Tags)[field];
    if (typeof id === "string" && /^[1-9]\d{0,19}$/.test(id)) tags[field] = id;
  }
  return tags;
}
export type AudienceDetails = {
  goal?: IntakeGoal;
  recurring?: boolean;
  tags?: Tags;
  direct?: boolean;
  mark?: IntakeMark;
  topics?: RequestTopic[];
};
export function category(mark: string | undefined, labels?: RequestTopic[]) {
  if (!mark) return {};
  for (const dim of fields) {
    if (dim === "goal" || dim === "topic" || !Object.hasOwn(dimensions[dim], mark)) continue;
    if (dim === "need") {
      const topics = [...new Set(labels?.filter(isRequestTopic))].slice(0, 3);
      return { need: topics.includes("noise") ? "unknown" : mark, topics: topics.length ? topics : ["unknown"] };
    }
    return { [dim]: mark };
  }
  return {};
}
