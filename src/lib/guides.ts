import type { Metadata } from "next";
import { LANDING_ORIGIN, LANDING_OG_IMAGE } from "./landing-seo";

export const guideIndex = {
  path: "/guides/",
  title: "Статьи о дневнике эмоций",
  description: "Как вести дневник эмоций, развивать эмоциональный интеллект, разобраться в ссоре и подготовиться к встрече с психологом. Разборы с примерами записей.",
  image: "/landing/chapters/overview.webp",
};

export const blogIndex = {
  path: "/blog/",
  title: "Блог о чувствах, отношениях и поддержке",
  description: "Что делать, когда некому выговориться, хочется написать бывшему или стыдно за давний разговор. Примеры из жизни, упражнения и дневник эмоций в Between.",
  image: "/landing/og.png",
};

export const posts = {
  talk: {
    path: "/blog/nekomu-vygovoritsya/",
    title: "Что делать, если хочется выговориться, а некому?",
    shortTitle: "Некому выговориться",
    description: "Как попросить близкого просто послушать, что написать первым сообщением и куда обратиться, если сейчас все спят. Примеры фраз для начала разговора.",
    image: "/landing/og.png",
  },
  breakup: {
    path: "/blog/kak-perezhit-rasstavanie/",
    title: "Как пережить расставание с любимым человеком?",
    shortTitle: "Как пережить расставание",
    description: "Днём ты справляешься, а вечером выходишь из метро и по привычке открываешь ваш чат. Что поможет в такие моменты и как пережить первый вечер в одиночестве?",
    image: "/landing/og.png",
  },
  ex: {
    path: "/blog/hochu-napisat-byvshemu/",
    title: "Хочу написать бывшему. Стоит ли это делать?",
    shortTitle: "Хочу написать бывшему",
    description: "Уже набрала «Привет, как ты?» и смотришь на кнопку отправки. Три вопроса, которые помогут решить, чего ты ждёшь от ответа и как поступить, если он промолчит.",
    image: "/landing/og.png",
  },
  shame: {
    path: "/blog/stydno-za-proshloe/",
    title: "Как перестать вспоминать неловкие моменты и стыдиться?",
    shortTitle: "Стыдно за прошлое",
    description: "Разговор закончился неделю назад, а ты всё ещё подбираешь слова. Как понять, нужно ли извиниться, и перестать ругать себя за одну неудачную фразу.",
    image: "/landing/og.png",
  },
  delay: {
    path: "/blog/kak-perestat-otkladyvat-dela/",
    title: "Как перестать откладывать дела на потом?",
    shortTitle: "Откладываю всё на потом",
    description: "Четыре способа начать одно и то же письмо, когда страшно получить отказ, непонятно, с чего начать, или просто нет сил. Примеры маленьких шагов на сегодня.",
    image: "/landing/og.png",
  },
  automatic: {
    path: "/blog/avtomaticheskiy-dnevnik-emotsiy/",
    title: "Как Between ведёт дневник эмоций автоматически",
    shortTitle: "Автоматический дневник эмоций",
    description: "Как вести дневник эмоций онлайн в Between без ручного заполнения. Пример записи из переписки с ботом и обзор недели, который помогает заметить повторения.",
    image: "/landing/og.png",
  },
} as const;

export const journalGuides = {
  eq: {
    path: "/guides/kak-razvit-emotsionalnyy-intellekt/",
    title: "Как развить эмоциональный интеллект с помощью дневника эмоций",
    shortTitle: "Как развивать эмоциональный интеллект",
    description: "Как тренировать EQ в дневнике Between: различать смешанные чувства, проверять догадки и выбирать ответ. Пример записи и три исследования о письменной рефлексии.",
    image: "/landing/chapters/overview.webp",
  },
  emotions: {
    path: "/guides/dnevnik-emotsiy/",
    title: "Дневник эмоций — как вести, шаблон и пример заполнения",
    shortTitle: "Как вести дневник эмоций",
    description: "Как вести дневник эмоций с нуля. Шаблон из трёх вопросов, пример заполнения за день и способ сравнить записи за неделю, чтобы заметить, что повторяется.",
    image: "/landing/chapters/events.webp",
  },
  worry: {
    path: "/guides/trevoga-pered-snom/",
    title: "Тревога перед сном: что записать, когда мысли ходят по кругу",
    shortTitle: "Тревога перед сном",
    description: "Как записать тревожную мысль перед сном, отделить вопрос на завтра от догадки и вернуться к нему утром. Разбираем на примере рабочего сообщения.",
    image: "/landing/chapters/overview.webp",
  },
  anger: {
    path: "/guides/pochemu-sryvayus-na-blizkih/",
    title: "Почему я срываюсь на близких и как заметить злость раньше?",
    shortTitle: "Почему я срываюсь на близких",
    description: "На примере ссоры за ужином разбираем, где возникла злость, кому хотелось ответить и как взять паузу. Вопросы для дневника и фразы для разговора.",
    image: "/landing/chapters/feelings.webp",
  },
  therapy: {
    path: "/guides/mezhdu-sessiyami/",
    title: "Что записывать между сессиями с психологом",
    shortTitle: "Записи между сессиями с психологом",
    description: "Что записать сразу после важного разговора, как выбрать тему для встречи с психологом и что сохранить после сессии. Пример заметки и вопросы для размышления.",
    image: "/landing/chapters/insights.webp",
  },
} as const;

export const guides = { ...posts, ...journalGuides };
export type GuideTopic = keyof typeof guides;

export function guideUpdated(topic: GuideTopic) {
  if (topic === "automatic" || topic === "emotions") return "2026-12-28";
  return topic in posts ? "2026-12-27" : "2026-12-18";
}

export function guideMetadata(key?: GuideTopic | "blog"): Metadata {
  const { path, title, description } = key === "blog" ? blogIndex : key ? guides[key] : guideIndex;
  return {
    title: { absolute: title.length > 51 ? title : `${title} — Between` }, description,
    alternates: { canonical: path },
    openGraph: { type: key && key !== "blog" ? "article" : "website", locale: "ru_RU", siteName: "Between",
      title, description, url: LANDING_ORIGIN + path, images: [LANDING_OG_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [LANDING_OG_IMAGE] },
  };
}

export function guideSchema(topic: GuideTopic) {
  const guide = guides[topic];
  const url = LANDING_ORIGIN + guide.path;
  const organization = { "@type": "Organization", name: "Between", url: LANDING_ORIGIN + "/" };
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Article", "@id": url + "#article", mainEntityOfPage: url, url, inLanguage: "ru",
        headline: guide.title, description: guide.description, image: LANDING_ORIGIN + guide.image,
        dateModified: guideUpdated(topic), author: { ...organization, url: LANDING_ORIGIN + "/about/" }, publisher: organization },
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Between", item: LANDING_ORIGIN + "/" },
        { "@type": "ListItem", position: 2, name: "Блог", item: LANDING_ORIGIN + blogIndex.path },
        { "@type": "ListItem", position: 3, name: guide.shortTitle, item: url },
      ] },
    ],
  };
}
