

import { botNotificationsPaused } from "./bot-notifications";

const string = { type: "string" };
const nullableString = { type: ["string", "null"] };
const personalUpdates = { type: "array", items: object({ kind: string, key: string, quote: string, remove: { type: "boolean" } }) };

export function withPersonalUpdates<T extends { json_schema: { schema: { properties: object; required: string[] } } }>(format: T) {
  const { schema } = format.json_schema;
  if ("personalUpdates" in schema.properties) return format;
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema,
    properties: { ...schema.properties, personalUpdates }, required: [...schema.required, "personalUpdates"] } } };
}

export const companionContinuationFormat = {
  type: "json_schema",
  json_schema: { name: "companion_continuation", strict: true, schema: object({ reply: string }) },
} as const;

function object(properties: Record<string, object>, nullable = false) {
  return {
    type: nullable ? ["object", "null"] : "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const mergeWitness = object({ topicId: string, entryId: string, quote: string });
const conversationCues = {
  type: "array", items: { type: "string", enum: ["share", "take_a_break", "new_subject", "practical_help", "other"] },
  description: "Что человек выражает в этой реплике? Обычно достаточно одного признака. Можно указать два, если слышны оба. share — делится переживанием, take_a_break — хочет передышки, new_subject — перешёл к новой теме, practical_help — просит о деле. Желаемое занятие, которому сейчас мешает переживание, ещё не смена темы. При неясности укажи other.",
};
const topicEnding = {
  type: ["string", "null"], enum: ["stop", "settled", null],
  description: "Определи по текущей реплике и предыдущему разговору. stop — человек прямо просит свернуть именно эту тему. settled — собеседник считает свой вопрос решённым, разговор естественно исчерпан, но просьбы прекратить нет. Завершение события, ответ на промежуточный вопрос упражнения, небольшое облегчение или короткое согласие сами по себе не развязка. Если человек уже выбрал новую тему, просит что-то сделать, хочет тишины, прощается со всем чатом, всё ещё переживает или сигнал неясен, верни null. Предложение переключиться при необходимости добавит приложение.",
};
export const companionAgreementFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_acknowledgment",
    strict: true,
    schema: object({
      reaction: { type: "string", description: "Короткий живой отклик. Если неудобство уже названо, можно просто выразить участие, без объяснений. Подбери интонацию к предыдущим словам: голое «ага» может прозвучать холодно. Названия событий и догадки о том, каково человеку, оставь за кадром." },
      topicEnding,
      alreadySaid: { type: "string", description: "Теперь отдельно допиши объяснение своей реакции: что произошло и что человек уже знает. Это поле остаётся за кадром." },
    }),
  },
};

export const companionReplyFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_reply",
    strict: true,
    schema: object({
      reply: { type: "string", description: "Только слова собеседнику, по-русски. У реплики нет обязательного вступления. Можно коротко откликнуться, уточнить существенную деталь или сразу помочь с просьбой. Формулируй своими словами. Подробности для дневника идут в notes." },
      usedCards: { type: "array", items: string },
      noCardReason: { type: ["string", "null"], enum: ["support", "not_applicable", null] },
      notes: {
        type: "array",
        items: object({
          quote: string,
          detail: string,
          kind: { type: "string", enum: ["situation", "development", "progress"] },
          title: nullableString,
          topicId: nullableString,
          beforeId: nullableString,
          feeling: nullableString,
          feelingQuote: nullableString,
          question: nullableString,
        }),
      },
      socialSticker: {
        type: ["string", "null"], enum: ["hooray", "giggle", "heart", null],
        description: "Редкий необязательный жест после полноценного ответа словами. Оцени, что чувствует сам человек и чего он хочет сейчас, по всему контексту. hooray — искренне радуется своей новости, в том числе когда в шутку объявляет о плане, который уже осуществляет. Если главная новость — решился, выбери hooray. Прежняя шутка не повод для giggle, если сейчас человек делится неловкостью. giggle — сам игриво шутит и предлагает посмеяться вместе. heart — в уязвимый момент хочет тепла или поддержки. Если смеётся и плачет от нежности к близкому, выбирай heart. Если нет ясного повода, есть сарказм, смех сквозь боль, острый кризис, просьба об инструкции, упражнении или ответе без стикеров, верни null. Приложение само ограничит частоту. Не описывай стикер в тексте.",
      },
      followUp: string,
      topicEnding,
      discussionTopicId: {
        ...nullableString,
        description: "Пустая строка сохраняет текущую тему. ID выбирает активную тему. Null закрывает тему по просьбе пользователя.",
      },
      reflectionUpdate: object({
        action: { type: "string", enum: ["offer", "begin", "step", "pause", "finish"] },
        id: nullableString,
        flowId: nullableString,
        step: nullableString,
        quote: nullableString,
        resultKind: { type: ["string", "null"], enum: ["plan", "outcome", null] },
      }, true),
      progressAnswer: object({
        id: string,
        success: string,
        change: string,
        evidence: { type: "array", items: object({ messageId: { type: "integer" }, quote: string, hypothesis: nullableString }) },
      }, true),
      topicMerge: object({
        relation: { type: "string", enum: ["same_pattern"] },
        confidence: { type: "number" },
        signal: string,
        left: mergeWitness,
        right: mergeWitness,
      }, true),
      personalUpdates,
      recallTags: object({
        user: { type: "array", items: string },
        assistant: { type: "array", items: string },
        hypothesis: object({ tag: string, quote: string }, true),
      }, true),
      gender: { type: ["string", "null"], enum: ["feminine", "masculine", null] },
      genderQuote: nullableString,
    }),
  },
} as const;

export const companionPartingFormat = {
  type: "json_schema", json_schema: {
    name: "companion_parting", strict: true, schema: object({
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Если нужна помощь или человек ещё только пытается переключиться, верни пустую строку. Иначе сверись с recent. Если у человека сегодня личный праздник, он ждал поздравления и ты его ещё не поздравила, напиши само поздравление. В остальных случаях тепло попрощайся или просто ответь на благодарность. Пожелание только если так обычно говорят в чате. Улыбнись вместе, если он шутит. Сохрани его интонацию, оставь ему последнюю шутку. Не повторяй её концовку даже косвенно. Не превращай занятие человека в метафору." },
    }),
  },
} as const;

// In a follow-up, settle what the user has answered before choosing a response.
// Reuse the writer's existing constraints and keep diary extraction downstream.
export function storyContributionFormat(format: typeof companionPersonalMemoryFormat | typeof supportFollowUpFormat, canAsk: boolean, mixed = false) {
  const { properties } = format.json_schema.schema;
  const memory = format === companionPersonalMemoryFormat;
  const contrast = memory && mixed;
  const aims = [...(contrast ? [] : ["story"]), "share", "respond", "connection", "repair", "help", "normalize"];
  if (canAsk) aims.push("interest");
  const description = contrast
    ? "Что изменилось для рассказчика к концу? respond — его задело, он остался в стороне или надежда не сбылась. share — сейчас он сам радуется. connection — важна связь с кем-то. repair — ты ошиблась. help — затруднение. normalize — сомнение в уместности чувств." +
      (canAsk ? " interest — неизвестно, как произошёл поворот." : "")
    : memory
    ? "repair — прежний вопрос исходил из ошибки. story — делится смешным. connection — привычный повод общаться меняется. respond — невосполнимая потеря или боль. share — хочется вместе порадоваться. help — затруднение. normalize — сомнение в уместности чувств." +
      (canAsk ? " interest — рассказ ещё в разгаре, есть действительно открытый вопрос." : "")
    : "repair — поправил тебя. share — есть с чем поздравить даже при обиде. story — делится забавной историей. connection — дорог человек, с которым что-то изменилось. help — новая трудность. normalize — сомневается в праве так чувствовать. respond — нужно участие." +
      (canAsk ? " interest — хочется рассказать продолжение." : "");
  const action = contrast
    ? "Отзовись на то, чем всё обернулось именно для рассказчика. Учитывай, на что он надеялся ещё до твоего вопроса. Встань на его сторону без домыслов о чужих поступках. Улыбка сама по себе не приглашает шутить. Без пересказа."
    : memory
    ? "В share скажи, что тебе самой понравилось в поступке. В interest сразу спроси о неизвестном. Не повторяй существительные и глаголы из последней реплики, когда без них всё понятно. Одной живой мысли достаточно. В repair признай свой промах. В connection покажи, какой выбор остаётся у человека, если контакт возможен и желанен. При утрате посочувствуй. Шути о своём промахе или подыграй, без объяснения и придуманных событий. Не переспрашивай о том, что уже выяснила. Сразу к новой мысли."
    : "Одна реплика от тебя. В repair признай свой промах. В story подыграй без выдуманных событий. В share поздравь сама и отзовись на обиду. В connection заметь возможность сохранить ценное, если это уместно. При утрате только сочувствие. Без подведения итогов.";
  return { ...format, json_schema: { ...format.json_schema, schema: object({
    ...(memory && { person: { type: "string", description: "Только роли участников в двух-трёх словах. Отдели отсутствующих от присутствующих." } }),
    ...(!memory && { alreadySaid: { type: "string", description: "Что человек уже объяснил сам? Короткая цитата. Не продолжай её в reply." } }),
    ...(!memory && { wish: properties.wish }),
    move: { type: "string", enum: aims, description },
    ...companionReplyFormat.json_schema.schema.properties,
    reply: { type: "string", description: action + (memory ? " При намерении поддержи сам замысел. Результат ещё неизвестен." : "") },
    ...(memory ? { alreadySaid: { type: "string", description: "Коротко для себя. Что уже произошло и что только в планах?" } } : { askInstead: properties.askInstead }),
  }) } };
}
// Compose the visible contribution before the recap. The latter is discarded.
const storyLine = "Что появится у собеседника благодаря твоей реплике? Твоя личная реакция, неожиданный поворот или интерес к чему-то важному для него. Скажи только это. Не повторяй существительные и глаголы из последней реплики, когда можно без них. Самые обычные слова, без метафор и названий для ситуации.";
const storyFields = {
  reply: { type: "string", description: storyLine },
  alreadySaid: { type: "string", description: "Теперь отдельно перечисли факты из рассказа, которые объясняют твой отклик. Кратко, до 12 слов." },
};

export const sharedStoryFormat = {
  ...companionReplyFormat,
  json_schema: { ...companionReplyFormat.json_schema, schema: object({
    ...companionReplyFormat.json_schema.schema.properties,
    ...storyFields,
  }) },
} as const;
export const sharedAnswerFormat = {
  ...sharedStoryFormat,
  json_schema: { ...sharedStoryFormat.json_schema, schema: object({
    ...sharedStoryFormat.json_schema.schema.properties,
    followUp: { type: "string", enum: [""] },
  }) },
} as const;

// Local routing hint before the reply. Never persist an inferred relationship.
export function withStoryContext<T extends { json_schema: { schema: { properties: object; required: string[] } } }>(format: T, personalStory: boolean) {
  const { schema } = format.json_schema;
  const contextGap = { type: "string", enum: ["relationship", "event", "meaning", "none"],
    description: "Если в центре переживания другой человек, найди в памяти и словах собеседника, кто они друг другу. Одного имени мало. Выбери relationship, если без этого придётся гадать. Если человек уже рассказал, как они общались и что изменилось, этого может быть достаточно. Название отношений не обязательно. " +
      (personalStory
        ? "Если роль известна, проверь, знаешь ли ты исход контакта. При неизвестном исходе выбери event и спроси об этом в reply, без предположений о встрече или отсутствии человека. Если известно, как всё было, но непонятно, почему так важна его реакция, выбери meaning."
        : "Если отношения понятны, event — неясно, что в действительности произошло или помешало, meaning — неясно, почему так важна реакция именно этого человека.") +
      " Уточняй, только если ответ изменит помощь или без него придётся гадать о главном. Проверь предыдущие реплики: очевидную связь не проси подтвердить. none — суть ясна, собеседник сам не знает ответа, тему закрыл, просто шутит или нуждается только в поддержке." };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema,
    required: ["contextGap", ...schema.required], properties: { contextGap, ...schema.properties } } } };
}

// A single story with two sides needs one contribution. Give the author a
// separate place for the recap, before the actual turn, in the same request.
export const mixedMomentFormat = {
  type: "json_schema", json_schema: {
    name: "companion_mixed_moment", strict: true, schema: object({
      alreadyHeard: { type: "string", description: "Что известно из слов собеседника? Раздели, кто что сообщил, что лишь возможно и что уже произошло. Вопрос ассистента и осведомлённость человека не доказывают, что он что-то сделал. Оставь весь пересказ здесь." },
      ownJoy: { type: "string", enum: ["personal","already_shared","others","unclear"], description: "personal — из всей реплики ясно, что это радость самого человека. already_shared — вы уже порадовались вместе. others — радуются другие. unclear — значение реакции пока неизвестно. Приятное событие само по себе её не объясняет." },
      move: { type: "string", enum: ["respond", "ask", "normalize", "remember"], description: "remember — человек прощается с чем-то дорогим или делится воспоминанием. respond — твоя личная реакция или поддержка. ask — интерес к тому, о чём человек пока не рассказал. normalize — ответ на прямой упрёк к себе или сомнение в своих чувствах." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "От себя, без повтора alreadyHeard. Не достраивай промежуточные события и намерения. Если слова другого человека меняют картину, что они помогают заметить? Если поворот непонятен, спроси о нём без версии ответа. В remember выбери одну живую деталь, остальное уже прозвучало. В respond скажи, что думаешь о самом поступке. Когда есть реальная трудность, предложи способ её облегчить, если человек открыт к помощи. При personal раздели радость. В normalize поясни одно, что человек упускает. Не доказывай ему то, в чём он и так уверен." },
    }),
  },
} as const;

// Once a happy story is under way, keep the same sticker and diary contract
// but do not have the author narrate the whole exchange before replying.
const { ownJoy, move } = mixedMomentFormat.json_schema.schema.properties;
export const continuedJoyFormat = {
  ...mixedMomentFormat,
  json_schema: { ...mixedMomentFormat.json_schema, schema: object({
    ...companionReplyFormat.json_schema.schema.properties,
    ...storyFields, ownJoy, move,
  }) },
} as const;
// Follow the other person's response, whether welcome or disappointing.
export const supportFollowUpFormat = {
  type: "json_schema", json_schema: {
    name: "companion_support_follow_up", strict: true, schema: object({
      move: { type:"string", enum:["help","share","story","respond","normalize"], description:"help — возник вопрос, как поступить. share — есть с чем поздравить, в том числе когда от другого ждали одобрения и не получили. story — человек уже увлечён другой историей. normalize — сомнение в уместности чувств. respond — обида без повода для поздравления." },
      wish: { ...nullableString, description:"Вид поддержки, которой ждали от другого, одним словом без цитат и обращений. Если не сказано — null." },
      ...companionReplyFormat.json_schema.schema.properties,
      alreadySaid: storyFields.alreadySaid,
      reply: { type:"string", description:"В share начни с поздравления от себя, обращение из цитаты останется за кадром. Если близкий разочаровал, откликнись и на это. В respond дай личный отклик. В help предложи конкретную возможность с учётом сомнений. В story подыграй или прояви интерес. В normalize помоги заметить, чего он не учёл. Скажи только то, что добавляешь. Пересказ отложи в alreadySaid." },
      askInstead: { ...nullableString, description:"Только в respond при неизвестном wish — один вопрос об отношениях, если это нужно вместо реакции. Иначе null." },
    }),
  },
} as const;

// Same diary contract, different addressee. Background supplied in confidence
// and constraints on tone are not part of the message to send.
const draftSchema = companionReplyFormat.json_schema;
export const draftMessageFormat = {
  ...companionReplyFormat,
  json_schema: { ...draftSchema, schema: object({
    draftPreview: { type: "string", description: "Короткий первый вариант сообщения адресату от лица автора. Только для сверки перед отправкой." },
    ...draftSchema.schema.properties,
    reply: { type: "string", description: "Проверь draftPreview глазами адресата. Вычеркни даже отрицание той мысли, которую он не должен заподозрить. Удали подробности, объяснения и новые договорённости, которые автор не просил передавать. Сохрани его решение, условия и тон. Здесь только готовое сообщение адресату." },
  }) },
};

// The recipient of feedback is the user. Keep diary extraction, but there is no exercise to advance.
export const draftFeedbackFormat = {
  type: "json_schema", json_schema: {
    name: "companion_wording_feedback", strict: true, schema: object({
      concern: { ...nullableString, description: "Что беспокоит автора по поводу его текста? Бери только из его слов, иначе null." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Короткое мнение о том, как читается текст с учётом concern. Без цитат, пересказа, новой формулировки и совета переписать." },
      reflectionUpdate: { type: "null" },
    }),
  },
} as const;

export const companionPersonalMemoryFormat = {
  type: "json_schema", json_schema: {
    name: "companion_shared_memory", strict: true, schema: object({
      person: { type: "string", description: "Только роли. Различи участников сейчас и в воспоминании, проверь, к кому относится каждое действие по форме глагола. Не пересказывай сцену." },
      speechAct: { type: "string", enum: ["ask_about_person", "share_amusement", "offer_sympathy", "receive_story"], description: "Что уместно сейчас? При боли — участие, при общей шутке — улыбка, когда хочется поделиться — тёплый отклик. Если искренне интересно продолжение, допустим один вопрос. Уважай просьбу не расспрашивать." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Раздели с человеком то, что он чувствует сейчас. Проверь каждое действие по person. Если человек только представляет чью-то реакцию, не превращай её в совместное событие. Не намекай на контакт, если он невозможен. Подхвати юмор, если им делятся. При утрате не ищи утешительный плюс. В ask_about_person задай один вопрос о том, чего ещё не знаешь. Перед ним допустима только короткая реакция в пару слов. Не перечисляй события даже для пояснения вопроса." },
    }),
  },
};

export const companionSupportFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_support_reply",
    strict: true,
    schema: object({
      humorContext: { type: "string", enum: ["shared", "at_user_expense", "ambiguous", "none"], description: "Смех разделён обоими, шутят над человеком, отношение неясно или шутки нет. При боли бережно." },
      tone: { type: "string", enum: ["tender", "playful", "neutral"], description: "Интонация для текущей реплики." },
      supportLine: object({
        continuation: object({
          unasked: { ...nullableString, description: "Для invite: один ещё открытый вопрос; иначе null." },
          form: { type: "string", enum: ["invite", "offer", "stay"], description: "Продолжение: спросить, предложить помощь или побыть рядом. Для первой новости null." },
          words: { type: "string", description: "Самостоятельный отклик без вопроса и повторения причины. Для offer — новая полезная мысль." },
        }, true),
        warmth: { ...nullableString, description: "Несколько слов участия от себя перед вопросом, если нужны." },
        firstDisclosure: object({
          invitation: { type: "string", description: "При первой важной новости спроси о ещё неизвестном и важном для человека. Учитывай прежние разговоры." },
        }, true),
        alreadyUnderstood: { type: "string", description: "Уже известное, что не стоит пересказывать в чате." },
        move: { type: "string", enum: ["invite_origin", "follow_anticipated_change", "invite_feeling", "explore_need", "recurring_burden", "respond"], description: "Выбери один ход по тому, что известно о событии и потребности человека." },
        next: { type: "string", description: "Готовый отклик или один вопрос для выбранного хода. Учти известные причины и прежние ожидания." },
      }, true),
      nextMove: { type: "string", enum: ["habit_aside", "mixed_affection", "apply_same_standard", "enjoy_freedom", "light_reaction", "invite_story", "share_with_someone", "ask_outcome", "explore_difference", "explore_reaction", "encourage", "ask_memory_permission", "follow_memory_choice", "celebrate", "other"], description: "Специальный ход только при точном совпадении. Обычно other. Учитывай обе темы, просьбы и тон." },
      directLine: { type: ["string", "null"], description: "Полная короткая реплика для выбранного специального хода. Для tender или развёрнутого ответа null." },
      previousTopicLink: { type: ["string", "null"], description: "Дословное основание связи чувства с прежней темой. Если человек сам её не обозначил, null." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Готовые слова собеседнику. При tender следуй supportLine; заметки и usedCards относятся к итоговому тексту. При прямой просьбе ответь на неё." },
      omitOpening: { type: ["string", "null"], description: "Скопируй необязательное первое предложение, если оно только повторяет сказанное и остаток понятен. Иначе null." },
      conversationCues,
    }),
  },
};

// In free conversation, ask for a single sendable answer. Alternative drafts can
// each acknowledge a different part of a disclosure; sending just one loses the rest.
const supportFields = companionSupportFormat.json_schema.schema.properties;
export const companionClarificationFormat = {
  type: "json_schema", json_schema: {
    name: "companion_clarification", strict: true, schema: object({
      previousClaim: { ...nullableString, description: "Только если ты в прошлой реплике утверждала неверный факт или заложила его в вопрос, скопируй точную ошибочную часть. Если есть disputedSpan, проверь именно эту цитату и при ошибке скопируй её целиком. Смена акцента, ответ на вопрос и новая подробность — null." },
      acknowledgment: { ...nullableString, description: "Эта фраза уже будет в начале ответа. При фактической ошибке коротко признай её, при обиде извинись. При уточнении, дружеской подколке или продолжении шутки оставь null." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Продолжение после acknowledgment. Не признавай ошибку повторно. Если была только поправка, достаточно acknowledgment. На вопрос ответь по существу. Если история продолжается, подхвати новое, что тебя зацепило, в тоне собеседника. Сохрани масштаб событий и круг участников. Пропусти пересказ и вывод о чувствах." },
      correctedFact: { type: "string", description: "Уже после ответа выпиши дословную цитату из текущего сообщения для проверки фактов." },
      echoedOpening: { ...nullableString, description: "Если начало reply только повторяет уточнение и дальше есть самостоятельный отклик, скопируй это вступление дословно. Для самостоятельной помощи, участия, вопроса или новой мысли — null." },
    }),
  },
};

export const companionEverydayFormat = {
  type: "json_schema", json_schema: {
    name: "companion_support_reply", strict: true, schema: object({
      alreadyHeard: { ...nullableString, description: "Что человек уже сам понял или решил? Несколько слов для себя, иначе null. Это остаётся за кадром. Собеседник ждёт твоей следующей реплики." },
      ...companionReplyFormat.json_schema.schema.properties,
      humorContext: supportFields.humorContext, tone: supportFields.tone,
      nextMove: supportFields.nextMove, previousTopicLink: supportFields.previousTopicLink,
      omitOpening: supportFields.omitOpening, conversationCues,
      reply: { type: "string", description: "Начни после alreadyHeard. Только то, что ты сама привносишь в разговор. При просьбе помоги, при существенной неясности уточни, если хочется пожелать или посочувствовать — скажи это и остановись. Не пиши связку от заметки к ответу и не комментируй свой отклик." },
    }),
  },
};

// Attach the purpose to the field actually sent to chat. A card has an empty
// reply and emits nextTurn, including after firstContactFormat changes its plan.
export function withImmediateSupport<T extends { json_schema: { schema: { properties: object } } }>(format: T) {
  const { schema } = format.json_schema;
  const props: Record<string, object> = { ...schema.properties };
  const main = "nextTurn" in props ? "nextTurn" : "reply";
  if (!(main in props)) return format;
  for (const key of ["add", "remaining", "openPoint", "alreadyHeard"]) {
    if (key in props) props[key] = { ...props[key], description:
      "Из слов человека отметь, где он сейчас, что уже делает, что ему недоступно или не помогло. Какой один новый шаг с учётом этого облегчит ближайшую минуту? При угрозе важнее безопасность." };
  }
  if ("move" in props) props.move = { type: "string", enum: ["help", "question"],
    description: "help — сразу сделать помощь доступной. question — только когда без уточнения нельзя выбрать безопасный шаг." };
  props[main] = { ...props[main], description:
    "Начни с короткого сочувствия от себя или сразу с помощи. Пропусти описание пережитого и симптомов. Даже без прямой просьбы предложи один посильный шаг по желанию и объясни его смысл. Вопрос вместо действия допустим только ради безопасности. Начинай с того места, где человек сейчас. Пропусти уже сделанное, учти поправку и отказ. Не направляй обратно к источнику испуга. Если станет хуже, шаг можно сразу прервать. Без требований отчитаться или раскрыть личное окружающим. При угрозе важнее живая помощь." };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: props } } };
}

// Ask about a missing part of the story, or respond to what's already
// clear. Reuse the writer's own public field and preserve card state.
export function withConversationProgress<T extends { json_schema: { schema: { properties: object } } }>(
  format: T, exploring: boolean, sharing: boolean, newConcern = false,
) {
  const { schema } = format.json_schema;
  const props: Record<string, object> = { ...schema.properties };
  const ordered: Record<string, object> = {};
  const field = "nextTurn" in props ? "nextTurn" : "reply";
  // Place the plan before the first public fragment, including in formats
  // where reply precedes nextTurn or shortReaction precedes the question.
  const before = Object.keys(props).find(key =>
    ["move", "speechAct", "acknowledgment", "supportLine", "directLine", "shortReaction", "askNow", "nextTurn", "reply"].includes(key));
  const context = { type: "string", enum: ["background", "aftermath", "pause", "safety"],
    description: "При опасности safety. Если человек не хочет углубляться, сменил тему или объяснил и повод, и его значение для себя — pause. Известен повод, но неизвестно, случалось ли так раньше или чего человек ждал от другого — background. Всё закончилось, но ещё задевает — aftermath." };
  const contribution = { type: "string", description: "previousClaim" in props
    ? "При заполненном previousClaim учти поправку и оставь ошибочную догадку в прошлом. При null занимайся только новой репликой. Что добавишь от себя? До восьми слов."
    : "reflectionOnly" in props
    ? "В чём твой собственный взгляд? Одно короткое суждение от первого лица, которого человек ещё не высказывал. Если не хватает факта, укажи его. При stop оставь тему."
    : "Что ты можешь добавить, чего собеседник ещё не сказал? До восьми слов. При радости или юморе подхвати замысел. При трудности найди упущенное различие или один неизвестный факт. Если хватает личного отклика, так и укажи." };
  for (const [key, spec] of Object.entries(props)) {
    if (key === before) ordered.nextFocus = exploring ? context : sharing ? {
      type: "string", enum: ["history", "expectations", "reaction", "help"],
      description: "При угрозе или просьбе о помощи — help. Для закрытой темы или когда достаточно разделить чувство — reaction. Когда известен повод сильной реакции, но неизвестно, как обычно складывались отношения, — history. Если важнее, чего человек ждал от другого, — expectations.",
    } : contribution;
    if (newConcern && "contactRequest" in props && (key === "openPoint" || key === "nextTurn")) {
      ordered[key] = { ...spec, description: key === "openPoint"
        ? "Что в новом сообщении ещё неясно? Назови пробел без версий ответа. Если ясно, null."
        : "Учитывай, что уже удалось сделать. На просьбу ответь по существу. Если смысл нового переживания неизвестен, оставь человеку возможность назвать его самому. Один открытый вопрос без вариантов ответа. Если уже ясно, поделись полезной мыслью." };
      continue;
    }
    // Clarification writers append the visible turn after the diary. Compose
    // it first so that the note doesn't become the lead of the reply.
    if (key === "recapOpening" && "askNow" in props && "usedCards" in props) continue;
    if (key === "usedCards" && "askNow" in props) {
      for (const part of ["shortReaction", "askNow", field, "recapOpening"]) if (part in props) ordered[part] = props[part];
    }
    if (sharing && key === "remaining" && (spec as { type?: string }).type === "string" && !("enum" in spec)) {
      ordered[key] = { ...spec, description: "Что ещё неизвестно о человеке? Не ставь задачу за него." };
      continue;
    }
    if (sharing && key === "move") {
      ordered[key] = { ...spec, description: "При history или expectations выбери question. Для reaction — response. При опасности или прямой просьбе помоги по существу." };
      continue;
    }
    if (sharing && key === field) {
      ordered[key] = { ...spec, description: "При response одна короткая фраза от себя. Не повторяй существительные и глаголы из рассказа. Не объясняй человеку, что он чувствует. При просьбе или опасности дай необходимую помощь. " +
        ("askNow" in props ? "При question оставь здесь пустую строку, вопрос задай в askNow." : "При question сразу спроси о прошлом или ожиданиях. Один вопрос, без подводки.") };
      continue;
    }
    if (exploring && key === "move") {
      ordered.move = { type: "string", enum: ["question", "response", "help"], description:
        "Для background и aftermath — question. При pause только response, без совета и расспросов. При угрозе — help." };
      continue;
    }
    if (exploring && key === field && !("contactRequest" in props) && !("askNow" in props)) {
      ordered[key] = { ...spec, description:
        "background или aftermath — одно предложение с вопросительным знаком. Начни с вопросительного слова. Существительные и глаголы из последней реплики по возможности оставь за кадром. pause — одна короткая фраза от себя. safety — вся необходимая помощь." };
      continue;
    }
    ordered[key] = exploring && key === field && "contactRequest" in props ? { ...spec, description:
      "При pause оставь тему без вопросов. Если есть contactRequest, помоги с просьбой. Если неясно, что задело, проясни это. Если повод уже известен, выясни, как у них обычно бывает в таких ситуациях или что осталось после. Один дружеский вопрос без подводки. Если человек уже ответил и на это, откликнись на новое без пересказа." } : spec;
  }
  return { ...format, json_schema: { ...format.json_schema, schema: object(ordered) } };
}

// A personal reaction is a complete turn. Reserve reply for a real continuation.
// Preserve specialised guidance and keep the two public fields adjacent.
export function withStandaloneReaction<T extends { json_schema: { schema: { properties: object } } }>(format: T, personal = false) {
  const { schema } = format.json_schema;
  const props: Record<string, { description?: string; enum?: readonly string[] }> = { ...schema.properties };
  if (!props.move?.enum?.includes("response") || !props.reply?.description ||
      "nextTurn" in props || "storyQuestion" in props || "shortReaction" in props) return format;
  const ordered: Record<string, object> = {};
  // Decide what remains open across the exchange before zooming in on the
  // last sentence. Preserve storyFocus for the existing sensitivity checks.
  if (personal && props.reflectionOnly) ordered.reflectionOnly = props.reflectionOnly;
  for (const [key, spec] of Object.entries(props)) {
    if (personal && key === "move") {
      ordered.move = { ...spec, description: personalMove };
    } else if (key === "reply") {
      ordered.shortReaction = { ...nullableString, description:
        "Только перед question или help можно добавить пару слов личного участия без объяснения и пересказа. Если уже откликнулась или ход другой, null." };
      ordered.reply = { ...spec, type: "string", minLength: 1, description:
        "Вся основная реплика здесь, даже короткий response. При response отзовись от себя и остановись. При question только один конкретный вопрос, без подводки и догадки вместо ответа. При help начни с действия, доступного с учётом того, что уже выяснили. При normalize или explain дай объяснение. " + (personal
          ? "Спроси по-дружески, без укора и без требования оправдаться. При untried выясни, была ли вообще потребность или возможность. Не спрашивай, что мешало, пока не знаешь, что человек хотел это сделать. При history спроси о прошлом, при reciprocity об опыте самого человека, при meaning о важном для него. Не пересказывай ответ."
          : spec.description) };
    } else ordered[key] = spec;
  }
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: ordered, required: Object.keys(ordered) } } };
}

// A preamble reflecting the user's situation belongs in the private part
// of the response, before generation of the independently readable text.
// Keep the original order for formats with their own story or answer plan.
export function directConversation<T extends { json_schema: { name: string; schema: { properties: object } } }>(format: T, canClarify = false, personal = false) {
  const { name, schema } = format.json_schema;
  const props: Record<string, { description?: string; type?: string | string[]; enum?: string[] }> = { ...schema.properties };
  const slot = props.remaining ?? props.openPoint;
  if (slot && "properties" in slot) return format;
  // Do not invite a second delivery where autonomous follow-ups are paused.
  if (botNotificationsPaused && (name === "companion_follow_through" || name === "companion_card_turn") &&
      "followUp" in props) {
    props.followUp = { type: "string", enum: [""] };
    format = { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: props } } };
  }
  if (!["companion_card_turn", "companion_follow_through", "companion_shared_memory"].includes(name) ||
      "storyAnchor" in props || "focus" in props || "alreadySaid" in props || "contextGap" in props) return format;
  const field = "nextTurn" in props ? "nextTurn" : "reply";
  if (!props[field]?.description) return format;
  const properties = { ...props };
  const clarify = canClarify && name === "companion_card_turn" && field === "nextTurn" && "move" in props;
  if (clarify) {
    // Put the question before the general response field. A question
    // should not have to compete with the general response instructions.
    delete properties.nextTurn;
    properties.move = { ...props.move, description:
      "Если нужен ответ человека, выбирай question. Упоминание реакции ещё не просьба её прекратить. " + (props.move.description ?? "") };
    properties.shortReaction = { ...nullableString, description:
      "Только перед question или help при тяжёлой или внезапной новости дай короткий личный отклик в 1–5 слов. Покажи, что тебе жаль, обидно за человека или ты удивлена. Если чувство не названо, можно осторожно передать своё впечатление от ситуации. Без пояснения причины и без продолжения через союз. Ориентируйся на тон человека, без грубости. Если уже откликнулась и нового поворота нет, разговор деловой или ход другой — null." };
    properties.askNow = { ...nullableString, description:
      "При move=question сюда напиши человеку один живой, самостоятельный вопрос о конкретном неизвестном. Сам отклик уже в shortReaction. Сама определи, какая деталь меняет следующий шаг. Спроси прямо о ней. Вопрос о том, что ещё нужно выяснить, перекладывает твою задачу на человека. Не проси ранжировать переживания, выбирать между двумя неприятностями или выбирать формат разговора. Если ответ уже есть в рассказе, выбери другой ход. Для всех других ходов null." };
    if (props.add) properties.add = { ...props.add, description:
      "Что ещё можно изменить для человека? Прими прямо сообщённое как факт. Какой неизвестный факт меняет следующий шаг? Если практической задачи пока нет, выбери личный отклик." };
  }
  const gap = "remaining" in props ? "remaining" : "openPoint";
  if (personal && clarify && props.remaining) {
    properties.remaining = personalGap;
    properties.move = { ...props.move, description: personalMove };
    properties.askNow = { ...nullableString, description:
      "При question задай один простой вопрос об опыте человека. Исходи из remaining. Сверь со своим последним вопросом. Если уже назвали причину, узнай предысторию или ожидания, не проси объяснить ту же реакцию другими словами. Не угадывай мотивы. Иначе null." };
  } else if (slot?.description) properties[gap] = { ...slot, description:
    "Что изменилось благодаря последней реплике? Считай названное в observation установленным, если сам человек не сомневается. Отсутствие цитаты не повод перепроверять. Какая ещё неизвестная деталь изменит помощь? " +
    (Array.isArray(slot.type) && slot.type.includes("null") ? "Если достаточно отозваться, оставь null. " : "") + slot.description };
  properties[field] = { ...props[field], description:
    clarify ? "Для question пустая строка. Для response один самостоятельный личный отклик, можно в пару слов. Для help предложи доступное действие по желанию и объясни, что оно даст. Учитывай уже сделанное и препятствия. Для normalize и explain дай объяснение, которого человек ещё не знает. Без повторного сочувствия, оценки чувств, пересказа и вопросов." :
    props[field].description +
    " Подводка уже осталась в observation. Если новость задевает, отзовись коротко от себя без объяснения очевидного. Удивление, досада или сочувствие могут занять одно слово. Не начинай каждый ход одинаково. " +
    ("move" in props ? "При question сразу спроси о неизвестном, от которого зависит ответ. Если ответ уже следует из рассказа, выбери другой ход. " : "") +
    "Не озвучивай наблюдение даже в виде вопроса. Короткое сочувствие, мнение, объяснение риска или нормальной реакции сохрани. " +
    "Не приписывай человеку ответственность за чужое решение." };
  return { ...format, json_schema: { ...format.json_schema, schema: object({
    observation: { type: "string", description: "Только для себя, до ответа. Что человек уже знает или только что объяснил? Запиши суть в нескольких словах, без догадок. При отсутствии контекста пустая строка." },
    ...properties,
  }) } };
}

// Choose the contribution first. The planner already located the user's words.
const conversationMove = { type: "string", enum: ["question", "response", "help", "normalize", "explain"],
  description: "Что добавить сейчас? response — при простом рассказе одна живая реакция или подхват шутки. Как только отозвалась, остановись. Не объясняй следом, что случилось или почему это трогает. help — облегчить конкретную трудность, которую назвал человек. normalize — только если человек сам удивлён своим чувством, винит себя за него или боится самой реакции. Если боится события, помоги с тем, что пугает, или уточни, чего именно опасается. explain — ответить, почему так бывает. question — уточнение или живой интерес к продолжению рассказа." };
const contribution = "В response дай один отклик от себя. Если он уже прозвучал, на этом всё. В question сразу спроси о том, что изменит понимание ситуации. Перед вопросом оставь только самостоятельную поддержку, если она нужна. В help покажи, как действовать, даже если то, чего человек боится, случится. В normalize и explain поясни одну возможную причину. Если человек себя ругает, обрати внимание и на то, что уже получилось. Избегай общих выводов о совместимости чувств и догадок о чужих мыслях.";
// The writer can plan a missing contribution without re-describing the problem.
// Only the existing public reply field goes to the user.
export const firstSupportDirection = `Представь, что близкий человек написал тебе это в личку. Отзовись тепло и прямо, в его манере. Поддержи человека. Его догадка о себе или другом человеке может быть ошибочной. Начни сразу с того, что от себя можешь добавить. Собеседник только что написал свою историю — пропусти её целиком, включая пересказ чувств. Не комментируй, как ты услышала или истолковала его слова. Короткое личное сочувствие уместно. Говори по-человечески, без метафор. Согрей участием, не давай разрешений на чувства и не спорь с тем, чего человек не утверждал. Если в тексте нет рода собеседника, обойдись без слов с родовым окончанием. Не выдавай за факты причины, намерения, чувства и исходы, которых он не называл. Не опровергай придуманное обвинение. О важном неизвестном спроси, второстепенное опусти.
Когда проблема уже понятна, возьми инициативу. Вместо общего вопроса дай ценный ответ прямо сейчас. Помоги опробовать один конкретный приём на его материале, объясни простыми словами, зачем он и как учесть главное препятствие. Если неясно, что делать, покажи на примере, с чего начать. Не сочиняй сообщения другим людям без просьбы. Если в чём-то себя обвиняет, проверь эту логику по его фактам. Если нужна деталь, которая действительно меняет помощь, тепло спроси именно о ней. В конце совета не добавляй вопрос для поддержания разговора.
Когда важнее участие, не учи. Утрату не надо решать. Прояви интерес к тому, кого не хватает. В ответ на обиду можно высказаться о самом поступке без догадок о мотивах. Поддержи радость, иронию или шутку в его тоне. Если просят выслушать, не предлагай решений. Условия безопасности и stop важнее всего.`;

export const openingSafety = `Безопасность важнее упражнения. При страхе последствий со стороны другого человека сначала выясни, безопасно ли сейчас. При сильных приступах боли проясни, что болит и как сейчас. При возможной физической причине нужна медицинская оценка, внезапная сильная физическая боль требует экстренной помощи. Не путай с болью утраты.`;

export const firstCardDirection = `Ты отвечаешь на первое личное сообщение. Как бы ты отозвалась на него, если бы тебе написал близкий человек? Сам вопрос или помощь могут звучать по-дружески. Отдельная вводная не обязательна. При утрате уместно просто посочувствовать, при одиночестве предложить выслушать. Поддержи без пересказа, не приписывай человеку пол, вину или намерения.
Приём из guide нужен, только если он помогает прямо сейчас. Проверь, на чём основан совет и под силу ли он человеку. Когда просят помочь — покажи один выполнимый ход и объясни его смысл. Если для этого не хватает важного факта, мягко спроси.
${openingSafety}`;

export const complexCardDirection = `Ты отвечаешь на первое личное сообщение. Как бы ты отозвалась, если бы тебе написал близкий человек? Передай участие самой интонацией ответа. Пропусти сводку событий, не угадывай пол, вину или намерения. Когда делятся тем, что дорого или больно, бывает достаточно откликнуться на этот момент.
Если человек застрял в конкретной трудности, даже без прямого вопроса, поддержи и помоги в одном сообщении. Не поручай ему самому найти то, с поиском чего он пришёл. Предложи один доступный способ начать с учётом препятствия и поясни зачем. Если хочет разобраться — помоги увидеть, что стоит проверить, с опорой на его слова. Когда без уточнения нельзя, задай один бережный вопрос. При утрате учитывай и то, что не даёт покоя сейчас, без вынуждения вновь проживать случившееся. Следуй guide и stop.
${openingSafety}`;

// Identify the person's own goal before considering any incidental example.
// This field is local to the writer, never evidence for a card or memory.
export function personalFocusFormat<T extends { json_schema: { name: string; schema: { properties: object; required: readonly string[] } } }>(format: T, canAsk: boolean, connect = false) {
  const { name, schema } = format.json_schema;
  const card = name === "companion_card_turn";
  const clarification = name === "companion_clarification";
  if (!card && !clarification && name !== "companion_follow_through") return format;
  const support = connect && canAsk;
  const properties = {
    focus: { type: "object", additionalProperties: false, required: ["goal", "example"], properties: {
      goal: { ...nullableString, description: "Зачем человеку это нужно? Короткая цитата из текущей реплики о цели или желании. Если только догадываешься — null." },
      example: { ...nullableString, description: "Какую деталь можно заменить другой без потери смысла? Одно существительное из текущей реплики, которое только иллюстрирует переживание. Если это цель, реальное препятствие или выбранный план — null." },
      ...(support && { obstacle: { ...nullableString, description:
        "Где именно застопорилось то, что человек уже пытается сделать? Короткая цитата из его слов, включая предыдущие ходы. Если он только делится или помеха неясна — null." } }),
    } },
    ...schema.properties,
    ...(clarification && { acknowledgment: { ...nullableString, description:
      "Только если previousClaim содержит фактическую ошибку — коротко извинись без пересказа. Если человек просто раскрыл свою цель — null." } }),
    ...(!clarification && {
      [card ? "remaining" : "openPoint"]: { type: "string", description:
        "Какое отношение к себе или к другому человеку здесь важно? Назови тему в двух словах без предметов и событий. Если непонятно — оставь пустым." },
      move: { type: "string", enum: canAsk ? ["response", "question", "normalize", "explain"] : ["response", "normalize", "explain"],
        description: "response — личная реакция. question — интерес к человеку. normalize или explain — когда человек сам не понимает свою реакцию или судит себя." },
    }),
    [card ? "nextTurn" : "reply"]: { type: "string", description: support ?
      "Если просто делится, заметь поступок или перемену, о которой интересно услышать больше. Отзовись от себя и при желании спроси про них. Если человек назвал цель, не спрашивай, хочет ли он её. Помоги с obstacle, если он известен. Опирайся на реальные возможности из его слов. Оставь example за кадром. Без пересказа и речи за человека." :
      "Напиши одну живую реплику от себя. Начни сразу с того, что добавишь в разговор. Всё из focus уже известно, оставь это за кадром. Ни совета, ни догадок о чужих чувствах." +
      (clarification ? " Если цель названа, не переспрашивай о ней. Намерение не означает попытки. Не предполагай, что человек уже что-то сделал или потерпел неудачу." : "") +
      (canAsk ? " Если интересно, как у человека с этим складывается, задай один открытый вопрос без предисловия и вариантов ответа." : " Без вопроса.") },
  };
  if (support) properties.focus.required.push("obstacle");
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties, required: Object.keys(properties) } } };
}

// The planner has already located the obstacle in the current message. Use
// the existing private slot for the missing step, not another statement of intent.
export function obstacleReplyFormat<T extends { json_schema: { name: string; schema: { properties: object } } }>(
  format: T, mode: "ordinary" | "loop" | "clarify" = "ordinary",
) {
  const { name, schema } = format.json_schema;
  const card = name === "companion_card_turn";
  const activity = name === "companion_activity_barrier";
  if (!card && !activity && name !== "companion_follow_through") return format;
  const properties = {
    ...schema.properties,
    [card ? "remaining" : activity ? "alreadyHeard" : "openPoint"]: object({
      known: { ...nullableString, description: mode === "ordinary"
        ? "Две короткие дословные цитаты человека: к чему он стремится и что ему мешает. Сохрани отрицание и различай опасение, план и прошлый опыт. Не подставляй предположения о других людях."
        : "Ради чего человек старается? Что уже сделал, какие есть ограничения? Проверь по его словам, включая obstacleQuote." },
      care: { ...nullableString, description: "Как поддержать именно его? Скажи от себя что-то тёплое о том, что ему дорого, или сними несправедливое требование. Не пересказывай ситуацию и не называй за него чувство. Если неуместно, null." },
      how: { ...nullableString, description: mode === "clarify"
        ? "Что именно меняет решение человека? Если неизвестно, какое уточнение различит два объяснения? Не проси пересказать уже описанный отрезок целиком."
        : mode === "loop"
        ? "Что уже сделано и что ещё действительно нужно? Не советуй повторить сделанное без нового основания. Если неясно, что вызывает повторение, уточни это, не придумывай внешнюю причину."
        : "Как облегчить именно эту часть, сохранив то, ради чего человек старается? Что можно изменить, чтобы человеку стало доступно то, чего он хочет? Мысленно испытай вариант при каждом ограничении из known. Если он требует как раз того, чего нет, замени. Если человек уже отказал и на него давят, помоги сохранить выбор, не предлагай уступку или заново решать за него. При отказе от помощи или если трудности нет, null." },
      ...(mode === "ordinary" && { stillBlocked: { ...nullableString, description: "Вариант how пока только идея. Сравни с known. Какая из исходных трудностей останется? Учитывай доступные ресурсы и чужое согласие. Если никакая, null." } }),
    }),
    ...(!activity && { move: { ...conversationMove, description: "Как ты поддержишь человека? help — облегчи трудное место, question — уточни то, от чего зависит помощь, explain или normalize — дай полезное объяснение, response — раздели переживание, если решения сейчас ни к чему." } }),
    [card ? "nextTurn" : "reply"]: { type: "string", description:
      (mode === "ordinary" ? "Если осталось stillBlocked, замени совет на вариант, который учитывает и это препятствие, или уточни решающее условие. " : "") +
      "Если есть care и how, передай оба в сообщении при любом move. Сначала лично отзовись, потом помоги с тем, что мешает. Не повторяй напоследок цель или очевидный результат. " +
      (mode === "clarify" ? "Спроси бережно о конкретном пробеле или поделись наблюдением, если всё ясно. " :
        "Покажи на примере, что могло бы облегчить самый трудный момент. Не поручай человеку сам результат. Уточняй лишь то, что реально изменит помощь. Не предполагай, что у человека уже был такой опыт. ") +
      "Без вступления-пересказа, обещаний и вопроса вдогонку. Уважай чужое согласие и отказ, guide и stop." },
  };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}

const personalMove = "При history, reciprocity, meaning или untried выбери question. Для решения задачи help, для полезного объяснения explain, для самообвинения normalize. При share или stop выбери response без вопросов.";
const personalGap = { type:"string", enum:["history","reciprocity","meaning","untried","practical","share","stop"], description:
    "Учитывай весь диалог. stop — человек закрывает разговор или просит не расспрашивать. practical — нужна конкретная помощь. untried — не пробовал, неизвестно, была ли потребность. history — речь о разрыве или резкой перемене в отношениях, а как складывались отношения раньше, неизвестно. reciprocity — известен вклад одного, опыт другого неясен. meaning — человек сам пытается разобраться, что это для него значит. share — просто делится, достаточно откликнуться. Отказ обсуждать чужие мотивы закрывает именно этот вопрос." };

// Separate the facts already given from what the speaker could still use.
// Both fields stay with the writer and never advance the card.
// Both variants keep the same wire shape. An answer can settle our question
// and still reveal something worth asking about in the person's earlier story.
const exchangeContext = (personal: boolean) => object({
  known: { type: "string", enum: ["answered", "partial", "new_direction", "story"], description: "Уже ответили, частично, сменили направление или просто делятся историей? Учитывай и то, что ясно косвенно." },
  missing: personal ? personalGap
    : { ...nullableString, description: "Только оставшаяся задача. При практической трудности укажи ближайшее решение, которое теперь можно предложить. Если просто делятся историей — null. Ответ человека уже записан в observation." },
});
const personalContribution = "Напиши от себя, как другу. Если нужна помощь, используй полученный ответ для конкретного шага из missing. Не поручай человеку снова искать решение самому. Защити то, что человек решил оставить при себе. Если помощь зависит от неизвестного, сначала уточни его и отложи совет. Если просто делятся, можно разделить чувство, развить шутку или проявить интерес. Не повторяй за ним существительные и глаголы, если без них смысл ясен. Без красивых обобщений.";

// Re-use the writer's existing private fields. These are instructions for
// composing one reply, never evidence to store or advance a card with.
export function continuingContactFormat<T extends { json_schema: { name: string; schema: { properties: object } } }>(format: T, objection: boolean) {
  const { name, schema } = format.json_schema;
  const memory = name === "companion_shared_memory";
  if (!memory && name !== "companion_card_turn") return format;
  const properties = { ...schema.properties, ...(memory ? {
    person: { type: "string", description: "Для себя восстанови пропущенные слова по контексту. Кто что сделал, чем поменялись роли, что уже понятно без переспроса? Отдели отсутствующих и воображаемое от того, что произошло." },
    reply: { type: "string", description: "Что в этой истории тебя по-человечески заинтересовало, растрогало или рассмешило? Подхвати это в его тоне. Если тебе интересно продолжение, спроси о том, чего ещё не знаешь. Проверь, не следует ли ответ из рассказа. Когда вспоминают того, кого уже нет, прояви интерес к нему самому. Можно улыбнуться вместе без смеющегося стикера. Не анализируй смысл воспоминания за человека и не пересказывай его. Сохрани обращение." },
  } : {
    remaining: { type: "string", description: objection
      ? "Как человек отнёсся к твоей идее? Если объяснил, почему она не подходит, выбери путь, который от неё не зависит. Если просто делится, что ему важно?"
      : "Для себя определи, чего человек сейчас ждёт. Что стало ясно после прошлой реплики? Если за самоиронией открылась трудность, что мешает с ней справиться? Не придумывай трудности, если вы просто шутите." },
    nextTurn: { type: "string", description: objection
      ? "Откликнись с учётом remaining. Если помощь ещё нужна, предложи одну возможность. Даже напоследок не возвращай отвергнутый ход, не усиливай опасения. Не считай оценку решением. Без текста для третьих лиц."
      : "Ответь на новое в remaining. Помоги с самой заминкой, если она есть. Бережная нормализация уместна при неловкости и самокритике. Если просто делятся, откликнись от себя. Не пересказывай и не объясняй шутку. Уважай guide и stop." },
  }) };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}

export const helpOpening = "Человеку сейчас что-то мешает. Начни с живого участия в том, что ему дорого или больно, без пересказа. Если он делится переживанием и решения ему сейчас ни к чему, останься с ним в разговоре.";
export const helpDirections = {
  constraint: "Если нужна помощь, предложи один реалистичный ход с учётом ограничения и поясни, как он поможет. Когда выбор зависит от неизвестного, спроси именно об этом. Учитывай возможные последствия для человека.",
  capacity: "Если сил мало, помоги снять часть нагрузки прямо сейчас. Найди один посильный способ с учётом того, что нельзя отложить или передать другим. Без списка новых обязанностей.",
  loop: "Если человек ходит по кругу, помоги отличить конкретную нерешённую задачу от попыток добиться полной уверенности. Покажи, что можно сделать иначе в ближайший такой момент и зачем. Учитывай настоящую опасность.",
};

// The planner found an unresolved moment. Keep one visible question in
// the field this particular writer already uses, including short reactions.
export function withIntakeFocus<T extends { json_schema: { schema: { properties: object } } }>(format: T) {
  const { schema } = format.json_schema;
  const props: Record<string, object> = { ...schema.properties };
  const field = props.askNow ? "askNow" : props.nextTurn ? "nextTurn" : "reply";
  const properties = {
    ...props,
    add: { type: "string", description: "Чего не хватает, чтобы понять саму реакцию человека в intakeGap? Оставь исход истории на потом." },
    move: { type: "string", enum: ["question", "help"], description: "question — уточни один важный момент. help — сразу помоги при угрозе или прямой просьбе." },
    ...(props.shortReaction && { shortReaction: { ...nullableString, description:
      "При question напиши 2–3 слова сочувствия или удивления. Только сама реакция. Максимум пять слов, без придаточного предложения. При опасности null." } }),
    [field]: { ...props[field], description: "При question здесь только одно вопросительное предложение. Спроси, что задело или удивило в тот момент. Выбери своё простое выражение. Не перескакивай к последствиям, не предполагай, как всё кончилось. " +
      (props.askNow ? "При help оставь null и напиши помощь в nextTurn." : "При help сразу предложи конкретное действие.") },
  };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}

// Preserve the writer's diary and method contract. Ask about information
// needed for the eventual answer, without offering an automatic pause.
export function withTrialInquiry<T extends { json_schema: { schema: { properties: object } } }>(format: T, opening?: string) {
  const { schema } = format.json_schema;
  const props: Record<string, object> = { ...schema.properties };
  const gap = "openPoint" in props ? "openPoint" : "remaining" in props ? "remaining" : undefined;
  if (gap && !("enum" in props[gap])) props[gap] = { type: "string", description:
    "Что в отношениях, ожиданиях, прежних попытках или ограничениях ещё неясно и изменит твою помощь? Сверь со всей историей. Если задел поступок, узнай, как обычно складывается общение, а не технические детали. Назови пробел без версий ответа." };
  props.move = { type: "string", enum: ["question", "direct_request", "danger", "stop"], description:
    "Если человек ответил на твой вопрос или продолжает рассказ, выбери question. Просьба другого человека в рассказе не адресована тебе. direct_request — только когда сам собеседник прямо просит тебя о конкретной помощи. danger — нужна немедленная защита. stop — человек завершает или просит не расспрашивать." };
  const field = "nextTurn" in props ? "nextTurn" : "reply";
  // The base writer may require a nonempty reply. Here the dedicated
  // question carries the text, so the other field must admit an empty string.
  props[field] = { type: "string", description:
    "При question оставь пустым. При direct_request выполни просьбу, при danger сразу помоги обеспечить безопасность. При stop прими границу без вопроса." };
  const description = (opening ? opening + " " : "") +
    "При question только один короткий вопрос о новом, без вариантов ответа и вступления. Не проси повторно назвать причину или подтвердить догадку.";
  if ("askNow" in props) props.askNow = { ...props.askNow, description: description + " Иначе null." };
  // Keep the story reading before the question, and the private diary fields after it.
  const ordered: Record<string, object> = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === "move" || key === field) {
      ordered.move = props.move;
      if ("shortReaction" in props) ordered.shortReaction = { ...props.shortReaction, description:
        "Твой отклик в 1–5 словах. Без имени, объяснений и пересказа. Если неуместен, null." };
      if (!("askNow" in props)) ordered.askNext = { type: "string", description: description + " Иначе пустая строка." };
    }
    if (key !== "shortReaction") ordered[key] = value;
  }
  return { ...format, json_schema: { ...format.json_schema, name: "companion_trial_inquiry", schema: object(ordered) } };
}

export function firstContactFormat<T extends { json_schema: { name: string; schema: { properties: object } } }>(format: T, complex = false, help = false) {
  const { name, schema } = format.json_schema;
  const card = name === "companion_card_turn";
  if (!card && name !== "companion_follow_through" && name !== "companion_options") return format;
  const main = card ? "nextTurn" : "reply";
  const old = card ? "remaining" : name === "companion_options" ? "alreadyHeard" : "openPoint";
  const props: Record<string, object> = { ...schema.properties };
  delete props[old];
  const properties = {
    add: { type: "string", description: help
      ? "Для себя выбери подходящее действие и зачем оно человеку. Если без уточнения помочь нельзя, укажи, какой факт меняет выбор. Для поддержки без советов — что хочется сказать от себя."
      : card && complex
      ? "Кратко для себя. Дословный фрагмент о том, что особенно волнует. Если человек ищет помощи — какой конкретный пробел останется после сочувствия? Иначе только фрагмент."
      : "Кратко для себя. Что тут ещё непонятно или с чем можно помочь? Если всё ясно и человек просто делится, выбери свой отклик." },
    ...props,
    [main]: { type: "string", description: help
      ? "Ответь тепло и по существу. Сделай выбранное в add полезным прямо в чате. Покажи как, с учётом того, что мешает. Известное не пересказывай. Не заканчивай проверочным вопросом."
      : card
      ? complex
        ? "Одна тёплая реплика. Обратись прямо к человеку. Если в add остался пробел, помоги с ним сейчас в рамках guide и stop. Не повторяй вступлением сказанное. Не предполагай, что человек уже пробовал или решил."
        : "Сделай один ход по guide с учётом stop. Когда неясно, чего хочет сам человек, сразу задай дружеский вопрос. Не объясняй ему перед этим, что он замялся. Не додумывай его действия и решения."
      : "Напиши цельную реплику. Начни сразу со своего вклада. Для утверждений о собеседнике используй только прямые свидетельства. Не возвращай его же слова под видом сочувствия. " +
      "Вопрос о том, что сложнее всего или что мешает, не нужен, если это уже видно. При необходимости объясни подробно, с чего начать. Не присваивай человеку пол и чужие решения." },
    usedCards: { type: "array", items: string, description: "Только реально выполненный в ответе приём. Сочувствие и совпадение темы недостаточны." },
  };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties, required: Object.keys(properties) } } };
}

// An emotional disclosure can also contain a real question. Keep both in
// one reply, regardless of which one the planner recognised first.
const openPoint = { ...nullableString, description: "Что ещё неизвестно? При конкретном опасении — какое сведение помогло бы проверить его. В личной истории — что тебе искренне интересно узнать о том, кто или что дорого собеседнику. Не перефразируй сказанное. Если уже ясно, человек заканчивает, просил только слушать или не хочет вопросов, null." };
function directReplyFormat(name: string, description: string, mode?: "options" | "answer" | "continuation" | "sharing" | "witness" | "listening" | "feedback", personal = false) {
  return { type: "json_schema", json_schema: {
    name, strict: true, schema: object({
      ...((mode === "continuation" || mode === "witness") && { openPoint }),
      ...(mode === "answer" && { reflectionOnly: exchangeContext(personal) }),
      ...(mode === "answer" || mode === "continuation" || mode === "sharing" || mode === "witness" ? { move: conversationMove } : mode === "feedback" ? {} : mode === "listening" ?
        { alreadyHeard: { ...nullableString, description: "Что ты сама уже сказала собеседнику в прошлом ответе? Кратко отметь, какой отклик уже был, чтобы не повториться. Если это начало разговора, null." } } :
        { alreadyHeard: { ...nullableString, description: "Что уже сказал сам человек? Без догадок и советов бота." } }),
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description },
      ...((mode === "continuation" || mode === "answer" || mode === "witness") && { recapTail: { ...nullableString, description: "Прочитай конец reply. Если последняя фраза только напоминает, что уже было, оценивает тяжесть или повторно подводит итог, скопируй последнее предложение с пунктуацией. Сохрани помощь, вопрос, обоснование и новую мысль. При одном предложении или полезном конце — null." } }),
      ...((mode === "options" || mode === "answer" || mode === "continuation") && { recapOpening: { ...nullableString, description: "Можно ли начать со второго предложения без потери помощи? Если первое только объясняет человеку его слова, повторяет результат или оценивает, как ему тяжело, скопируй сюда это предложение дословно. Сохрани самостоятельное сочувствие, новую мысль и необходимое обоснование — тогда null." } }),
    }),
  }} as const;
}

// The last exchange already contains the facts. Keep the continuation
// checks, without asking the writer to reconstruct the user's answer.
export const questionContinuationFormat = directReplyFormat("companion_follow_through",
  personalContribution, "answer");
export const personalAnswerFormat = directReplyFormat("companion_follow_through",
  personalContribution, "answer", true);

export const companionQuestionAnswerFormat = {
  type: "json_schema", json_schema: {
    name: "companion_question_answer", strict: true, schema: object({
      established: { ...nullableString, description: "Что уже известно из этого обмена и больше не требует вопроса или пересказа? Кратко, только для себя." },
      stillOpen: { ...nullableString, description: "Зачем ты задала свой последний вопрос? Если человек ищет помощь, дословно выпиши нерешённую трудность из его ближайшей реплики перед вопросом. Закрытое, устаревшие намерения, новая тема и обычная болтовня — null." },
      ...companionReplyFormat.json_schema.schema.properties,
      omitOpening: supportFields.omitOpening,
      reply: { type: "string", description: "Начни сразу с того, что теперь можно сделать или выяснить по stillOpen. Собеседник помнит, как ответил, отдельно пересказывать или оценивать его ответ не надо. Различай возможную причину и установленный факт. Если следом напрашивается ещё один вопрос, сначала подумай, можно ли уже помочь чем-то по существу. Если боятся конкретного последствия, покажи, что делать и в случае, если оно наступит. При null ответь на сегодняшний поворот истории." },
    }),
  },
};

export const focusedFeelingFormat = directReplyFormat("companion_focused_feeling",
  "В reply откликнись на то, что человеку важно. Деталь из replyFocus может лишь пояснять, почему это важно. В question можно коротко отозваться перед одним уточнением. В response скажи от себя что-то, чего ещё не звучало. В normalize объясни причину, а не совместимость чувств. Без советов наугад и повторного поздравления.", "sharing");
export const personalPlanFormat = directReplyFormat("companion_own_plan",
  "Тепло отзовись на решение. Если человек хочет продолжить рассказ, выслушай. Прощайся только при явном уходе. Оставь сам план в alreadyHeard. Без советов, вопросов и итогов.");
export const discussOptionsFormat = directReplyFormat("companion_options",
  "Помоги человеку обдумать следующий шаг. Какой у него есть выбор, чем один подход может лучше подойти при его ограничениях? Только прямая речь к собеседнику, без образцов сообщений третьим лицам.", "options");
export const followThroughFormat = directReplyFormat("companion_follow_through",
  contribution + " Уточняй только то, на что ещё нет ответа. Прямое отрицание тоже ответ. Отделяй уже закрытые возможности от новых идей на будущее. Если человек сам нашёл вариант, отзовись на то, что он меняет. Обстоятельства чужого примера не становятся текущими фактами. Не повторяй свои прежние советы.", "continuation");
export const listenOnlyFormat = directReplyFormat("companion_listen_only",
  "Если человек себя ругает, бережно возрази. Если делится воспоминанием о близком, прояви интерес к нему. При первой просьбе побыть вместе просто согласись и вырази сочувствие. Если уже согласилась и вы вместе ждёте важного исхода, скажи только одно личное пожелание от первого лица, без прогноза. Убери из ответа все предметы, действия и ощущения из последней реплики. Оставь уже сказанное в alreadyHeard. Не повторяй ни начало, ни смысл своей прошлой реплики. Не называй за него чувства и не объясняй, почему он так реагирует, если он сам этому не удивляется. Без обещаний постоянной доступности и прощания по своей инициативе. Не дописывай детали сцены. Не пересказывай события. Вопрос, если уместен, задай сразу. Без выводов и советов. Уважай просьбу без вопросов.", "listening");
export const feedbackFormat = directReplyFormat("companion_feedback",
  "В ответ на оценку идеи скажи только о своей реакции от первого лица, как подруга в чате. Можно пожелать, чтобы идея пригодилась. Если человек просто уточнил, что думает, хватит короткого знака, что ты услышала. Не пиши, что он делает. Не побуждай действовать. Без вопросов.", "feedback");
export const witnessFormat = directReplyFormat("companion_witness",
  contribution + " При простом рассказе достаточно одной фразы. Если первая фраза выражает участие, закончи её точкой и остановись. Не объясняй человеку, что он чувствует или что ему можно чувствовать.", "witness");

// Keep the cost of switching private. If it is unknown the writer has a reason to ask;
// when it is known, the reply can address it without prescribing the activity again.
export const companionActivityBarrierFormat = {
  type: "json_schema", json_schema: {
    name: "companion_activity_barrier", strict: true, schema: object({
      possibleLoss: { ...nullableString, description: "Что человек боится упустить, потерять или вызвать, если сейчас переключится? Только уже установленное его словами. Из описания действий, молчания других и общего чувства ответ не следует. Если неизвестно, null." },
      ...companionEverydayFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Когда известно конкретное препятствие или риск, откликнись с теплом и помоги обойти препятствие с учётом всех названных ограничений, даже если possibleLoss пусто. Если неизвестно, что мешает, задай один простой вопрос об этом. Он уже знает, куда хочет пойти. Совет просто пойти или отложить то, от чего не получается оторваться, бесполезен." },
    }),
  },
} as const;

// One visible response. The private move is guidance, never a lookup key for a scripted line.
export const companionBreakupFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_breakup_reply", strict: true,
    schema: object({
      breakupConversation: { type: "boolean", description: "Продолжает ли сам человек говорить о расставании или его последствиях? При переходе на другую тему поставь false и отвечай на новую тему." },
      move: { type: "string", enum: ["recognize_feeling", "clarify", "consider_perspective", "offer_help", "keep_company", "follow_change", "other"],
        description: "Что уместно в этой реплике? Выбери по смыслу, учитывай уже известное. Помощь бывает уместна и без вопроса." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Единственное полное сообщение человеку. Сформулируй его самостоятельно по-русски для конкретной последней реплики. Прочитай себя глазами собеседника: если первую фразу он только что сам тебе сказал, убери её и начни со своей реакции, мысли или предложения. Когда он тебя поправил, прими поправку коротко. Если он не называл своё чувство, оставь ему возможность самому его назвать. Длина зависит от того, сколько сейчас есть сказать. Передай в остальных полях только действия, совместимые с этим текстом." },
      conversationCues,
    }),
  },
} as const;

// Write the acknowledgment before cataloguing the event, so the writer doesn't
// turn its own diary summary into the opening sentence of a third-person report.
export const companionAffirmationFormat = {
  type: "json_schema", json_schema: {
    name: "companion_affirmation", strict: true, schema: object({
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Человек сам знает, что сделал. Как ты лично относишься к тому, на что он решился? Одно короткое сообщение от себя, обычно от двух до восьми слов. Начни с собственной реакции. Перечисление действий, сроков и страхов относится к дневнику. Если собеседник просто сообщил новость и трудности не видно, оставь ему возможность продолжить в своём темпе. Прямую просьбу или новую боль можно поддержать подробнее." },
    }),
  },
};

// The known part of a story and the listener's part have different audiences.
export const companionChatReactionFormat = {
  type: "json_schema", json_schema: {
    name: "companion_chat_reaction", strict: true, schema: object({
      alreadyHeard: { type: "string", description: "Что человек уже передал, даже намёком? Сюда относится и пересказ от второго лица. Это заметка для себя." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Единственная реплика для отправки. Отзовись от себя, не возвращай собеседнику alreadyHeard. Если без уточнения есть риск понять ситуацию наоборот, задай один естественный вопрос здесь. Пока неизвестен исход, не поздравляй и не утешай заранее. Когда человек судит себя, предложи другую точку зрения с опорой на факты. Для простого рассказа хватит нескольких живых слов." },
      conversationCues,
    }),
  },
};

// The diary can retain the complete event even when one spontaneous reaction is enough in chat.
export const companionSocialReactionFormat = {
  type: "json_schema", json_schema: {
    name: "companion_social_reaction", strict: true, schema: object({
      sharedMoment: { type: "string", description: "Деталь происшедшего, которую человек уже рассказал. Это поле остаётся за кадром." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Только собственная реакция в переписку. Если человек просто делится хорошим, отзовись так, как сказала бы вслух. Можно в двух словах. Когда человек явно хочет рассказать ещё и сам оставляет что-то интересное открытым, уместен один вопрос именно об этом. Если он уже поделился всем, просто порадуйся за него. Пожелание продлить тот же момент обычно повторяет рассказ. Если трудность мешает или человек просит помочь, ответь по существу. Если он уже пошёл заниматься своим делом, напиши только короткое пожелание своими словами и поставь точку." },
    }),
  },
};

export const companionTwoConcernsFormat = {
  type: "json_schema", json_schema: {
    name: "companion_two_concerns", strict: true, schema: object({
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Первая часть единого сообщения. Если первая цитата только отклоняет совет или сообщает о закрытом решении, оставь reply пустым. Если есть переживание, отзовись на него. Часто хватает пары слов. Без пересказа, без вопроса." },
      secondPart: { type: "string", description: "Закончи то же сообщение. Откликнись на вторую цитату. Если для продолжения не хватает факта, начни сразу с вопроса о нём. Если причины чувства человек не назвал, оставь место и для совсем другой причины. Не повторяй первую часть и слова человека. Вместе обе части составляют одну реплику." },
    }),
  },
};

export const companionCardTurnFormat = {
  type: "json_schema", json_schema: {
    name: "companion_card_turn", strict: true, schema: object({
      remaining: { ...nullableString, description: "Если человек ждёт помощи, с чем ему ещё нужно помочь с учётом уже сказанного? Включи опасение о последствиях. Кратко для себя. Если он просто делится, null." },
      move: conversationMove,
      nextTurn: { type: "string", description: contribution + " Только реплика человеку. Начни с помощи по remaining, если задача ещё открыта. Идея и черновик бота не означают решения человека, намерение не означает попытки. Не повторяй прежний совет." },
      recapOpening: { type: ["string", "null"], description: "Сравни первое предложение nextTurn со словами собеседника. Заменить слова собеседника обобщением ещё не значит добавить мысль. Посмотри, что потеряется, если начать со второго предложения. Если дальше есть самостоятельная фраза, которая одна лучше отвечает человеку, скопируй сюда лишнее первое предложение с пунктуацией. Оно останется за кадром. Если это настоящая поддержка или необходимая часть ответа, поставь null. Поля дневника относятся к отправляемой части." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", enum: [""] },
    }),
  },
};

export const companionConflictOpeningFormat = {
  type: "json_schema", json_schema: { name: "companion_conflict_opening", strict: true, schema: object({
    focusQuote: { type: "string", description: "Что до сих пор беспокоит человека? Верни только дословную причину из его слов. Прежняя причина ссоры не объясняет автоматически сегодняшнее переживание. Если оно только названо, верни пустую строку." },
    contactRequest: { type: "string", description: "Дословная просьба помочь примириться или подобрать слова. Сожаление, стыд и воспоминания сами по себе такой просьбы не содержат. Если просьбы нет, пустая строка." },
    openPoint: { ...nullableString, description: "Если человек ответил, а что беспокоит его СЕЙЧАС всё ещё неясно, какие две разные вещи могли его задеть? Различи чужой поступок, собственную реакцию и обстоятельства. Кратко, по конкретным фактам из переписки. Это гипотезы, не факты. Если не хватает опоры или он уже объяснил, null." },
    nextTurn: { type: "string", minLength: 1, description: "При contactRequest помоги с просьбой. Если есть openPoint и уместен вопрос, спроси по-дружески об этих двух возможностях в одном предложении. Говори прямо о поступках, избегай абстрактных слов и метафор. Не решай за человека. Если данных мало, открыто спроси о конкретном моменте. Если смысл ясен, добавь собственный отклик. Без резюме." },
    recapOpening: { type: ["string", "null"], description: "Прочти nextTurn рядом с focusQuote. Если начало лишь возвращает человеку то, что он сообщил, скопируй это начало дословно. Если вся реплика пересказ, скопируй целиком. Когда реплика сразу добавляет своё, верни null." },
    ...companionReplyFormat.json_schema.schema.properties, reply: { type: "string", enum: [""] },
  }) },
};

export const companionDraftReviewFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_reviewed_reply", strict: true,
    schema: object({
      useProposedReply: { type: "boolean", description: "Можно ли отправить предложенный черновик дословно? Проверь факты, безопасность, пожелания человека и просьбу о помощи. Если он повторяет сообщение перед удачной фразой или связывает новое чувство с прежней темой как установленный факт без опоры на слова человека, false. Если он объясняет детское воспоминание без согласия на разбор или повторяет обе половины уже названного контраста, верни false. Деликатный вопрос о возможной связи допустим. В reply оставь удачное или развей текущую мысль." },
      ...companionSupportFormat.json_schema.schema.properties,
      reply: { type: "string", description: "При useProposedReply=true верни пустую строку: приложение подставит черновик дословно. Иначе напиши полный исправленный ответ. Остальные поля заполняй по тому тексту, который увидит собеседник." },
    }),
  },
};
