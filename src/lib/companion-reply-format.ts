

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
    ? "В share скажи, что тебе самой понравилось в поступке. В interest сразу спроси о неизвестном. Не повторяй существительные и глаголы из последней реплики, когда без них всё понятно. Одной живой мысли достаточно. В repair признай свой промах. В connection покажи, какой выбор остаётся у человека, если контакт возможен и желанен. При боли посочувствуй. Шути о своём промахе или подыграй, без объяснения и придуманных событий. Не переспрашивай о том, что уже выяснила. Сразу к новой мысли."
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
export function withStoryContext<T extends { json_schema: { schema: { properties: object; required: string[] } } }>(format: T, personalStory: boolean | "sharedLoss") {
  const { schema } = format.json_schema;
  const memory = personalStory === "sharedLoss";
  const contextGap = { type: "string", enum: ["relationship", "event", "meaning", "none"],
    description: memory
      ? "relationship — неизвестно, кто это. event — неясно, что произошло. meaning — важен смысл для человека. none — обстоятельства ясны. При none по-прежнему можно проявить интерес."
      : "Если в центре переживания другой человек, найди в памяти и словах собеседника, кто они друг другу. Одного имени мало. Выбери relationship, если без этого придётся гадать. Если человек уже рассказал, как они общались и что изменилось, этого может быть достаточно. Название отношений не обязательно. " +
      (personalStory
        ? "Если роль известна, проверь, знаешь ли ты исход контакта. При неизвестном исходе выбери event и спроси об этом в reply, без предположений о встрече или отсутствии человека. Если известно, как всё было, но непонятно, почему так важна его реакция, выбери meaning."
        : "Если отношения понятны, event — неясно, что в действительности произошло или помешало, meaning — неясно, почему так важна реакция именно этого человека.") +
      " Уточняй, только если ответ изменит помощь или без него придётся гадать о главном. Проверь предыдущие реплики: очевидную связь не проси подтвердить. none — суть ясна, собеседник сам не знает ответа, тему закрыл, просто шутит или нуждается только в поддержке." };
  // Resolve the part the speaker already supplied before choosing a move.
  // On the follow-up memory writer this slot normally follows the reply.
  const fields = schema.properties;
  const recall = memory && "alreadySaid" in fields && "person" in fields;
  const properties = { contextGap, ...(recall ? { alreadySaid: fields.alreadySaid } as object : {}), ...fields };
  if (memory) {
    const describe = (key: string, description: string) => {
      const field = Reflect.get(properties, key);
      if (field?.type === "string") Reflect.set(properties, key, { ...field, description });
    };
    if ("speechAct" in properties) {
      describe("speechAct", "Интерес к воспоминанию тоже поддерживает. ask_about_person — хочется услышать продолжение, receive_story — отзовись на поступок или слова, offer_sympathy — сейчас тяжело говорить. Не повторяй соболезнования.");
    } else if ("openPoint" in properties) {
      describe("openPoint", "В ответ на новую деталь из currentFocus отдели то, что человек представил, от того, как бывало на самом деле. Какой факт из его опыта ты пока не знаешь? При ясном ответе оставь пустым.");
      describe("move", "question — возникло предположение о чужой реакции и можно спросить, как обычно было. response — делится уже понятным или ему трудно говорить. normalize или explain — сам просит разобраться в реакции.");
      describe("reply", "При question сразу спроси о прошлом опыте своими словами, без толкований. При response скажи несколько простых слов от себя. Не описывай его мысли и свои намерения. Не повторяй соболезнования.");
    } else if ("person" in properties) {
      describe("alreadySaid", "Что уже произошло и что только в планах? Какое желание или боль человек уже назвал? Оставь их здесь.");
      describe("move", "share — поделился словами или поступком, на которые хочется откликнуться. interest — хочется услышать историю дальше. respond — просит участия или ему трудно говорить. repair — поправил тебя. help — просит помочь. normalize — сомневается в своей реакции.");
      describe("reply", "В share скажи, что тебе самой понравилось в поступке. В interest спроси о новой детали. В respond отзовись на сегодняшнюю тоску от себя, без пересказа желания и повторных соболезнований. Поддержи сам замысел, его результат ещё неизвестен. Не говори за близкого.");
    }
  }
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema,
    required: recall ? Object.keys(properties) : ["contextGap", ...schema.required], properties } } };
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
    draftPreview: object({
      facts: { type: "string", description: "В порядке событий, что адресат уже знает или видел? Только его часть истории. Не бери факты из своих прошлых шуток и черновиков." },
      purpose: { type: "string", description: "Что человек хочет ему передать, а что рассказал только тебе? Для шутки от лица автора продолжи игру, не объясняя её и не подставляя других. Без искусственных названий и должностей." },
    }),
    ...draftSchema.schema.properties,
    reply: { type: "string", description: "Напиши от лица человека. Учти draftPreview, не переноси в текст обсуждение задачи. Никаких новых событий или оценок за автора. Если просят подыграть, продолжи игру в том же стиле. Убери подробности разговора с тобой, которые не просили передать. Сохрани значимые сроки. Неизвестную причину оставь неизвестной. Вычеркни даже отрицание той мысли, которую он не должен заподозрить. Удали подробности, объяснения и новые договорённости, которые автор не просил передавать. Сохрани его решение, условия и тон. Здесь только готовое сообщение адресату." },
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
      reply: { type: "string", description: "Продолжение после acknowledgment. Не признавай ошибку повторно. Если была только поправка, достаточно acknowledgment. На вопрос ответь по существу. Если человек искал ответ, что меняет уточнение для его исходного вопроса? Если просто делится, подхвати новое в его тоне. Сохрани масштаб событий и круг участников. Пропусти пересказ и вывод о чувствах." },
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
export function withConversationProgress<T extends { json_schema: { name?: string; schema: { properties: object } } }>(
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
    description: "При опасности safety. Для вопроса нужен пробел, который меняет понимание. background — не хватает предыстории, aftermath — неясно, что осталось после. Когда достаточно для отклика, при смене темы или отказе — pause." };
  const contribution = { type: "string", description: "previousClaim" in props
    ? "Как теперь связаны новая подробность и начало разговора? Что тебя зацепило? При null не возвращайся к прошлой ошибке. Не называй уже известное чувство. До восьми слов."
    : "reflectionOnly" in props
    ? "В чём твой собственный взгляд? Одно короткое суждение от первого лица, которого человек ещё не высказывал. Если не хватает факта, укажи его. При stop оставь тему."
    : "stillOpen" in props
    ? "Выбери вклад. Если человек затрудняется с ответом, какое наблюдение поможет ему разобраться? Когда известно достаточно, чем ему поможет этот факт? Для обычной беседы подхвати настроение."
    : format.json_schema.name === "companion_reply"
    ? "На какой вопрос человека по сути ещё никто не ответил? Что меняет твоя мысль для него? Не придумывай противоречие для объяснения. Если просто делится, что тебя зацепило?"
    : "Одна новая мысль. Если вместе с шуткой появилось опасение, что важно сохранить? Как это сделать, не вызывая именно того, чего человек хочет избежать? Если просто делится, подхвати настроение. Когда данных мало, какой факт поможет разобраться?" };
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
        "background или aftermath — спроси о недостающей детали. pause — дай свой взгляд с опорой на ответ человека или отзовись на то, чем он поделился. Не приписывай причин. safety — вся необходимая помощь." };
      continue;
    }
    ordered[key] = exploring && key === field && "contactRequest" in props ? { ...spec, description:
      "При pause оставь тему без вопросов. Если есть contactRequest, помоги с просьбой. Если неясно, что задело, проясни это. Если повод уже известен, выясни, как у них обычно бывает в таких ситуациях или что осталось после. Один дружеский вопрос без подводки. Если человек уже ответил и на это, откликнись на новое без пересказа." } : spec;
  }
  return { ...format, json_schema: { ...format.json_schema, schema: object(ordered) } };
}

// A personal reaction is a complete turn. Reserve reply for a real continuation.
// Preserve specialised guidance and keep the two public fields adjacent.
export function withStandaloneReaction<T extends { json_schema: { schema: { properties: object } } }>(format: T, personal = false, fearFocus = false) {
  const { schema } = format.json_schema;
  const props: Record<string, { description?: string; enum?: readonly string[] }> = { ...schema.properties };
  if (!props.move?.enum?.includes("response") || !props.reply?.description ||
      "nextTurn" in props || "storyQuestion" in props || "shortReaction" in props) return format;
  const ordered: Record<string, object> = {};
  const canHelp = props.move.enum.includes("help");
  // Decide what remains open across the exchange before zooming in on the
  // last sentence. Preserve storyFocus for the existing sensitivity checks.
  if (personal && props.reflectionOnly) ordered.reflectionOnly = props.reflectionOnly;
  for (const [key, spec] of Object.entries(props)) {
    if (personal && key === "move") {
      ordered.move = { ...spec, description: personalMove };
    } else if (key === "reply") {
      ordered.shortReaction = { ...nullableString, description: !canHelp
        ? "Только перед question можно добавить пару слов участия, иначе null."
        : "При трудном признании перед question или help вырази участие в 1–5 словах. Заверши фразу до запятой, без «что» и объяснений. При повторе или другом ходе null." };
      ordered.reply = { ...spec, type: "string", minLength: 1, description:
        "Вся основная реплика здесь. При response отзовись от себя. При question один конкретный вопрос. Перед ним уместна новая мысль, которая поможет человеку понять себя. Без пересказа. " +
        (fearFocus || !canHelp ? "" : "При help начни с действия, доступного с учётом того, что уже выяснили. ") +
        "При normalize или explain дай объяснение. " + (personal
          ? "Спроси по-дружески, без укора и без требования оправдаться. При untried выясни, была ли вообще потребность или возможность. Не спрашивай, что мешало, пока не знаешь, что человек хотел это сделать. При history спроси о прошлом, при reciprocity об опыте самого человека, при meaning о важном для него. Не пересказывай ответ."
          : fearFocus
          ? "Если тревожит, как тебя оценят, помоги проверить, следует ли такой вывод из случившегося. Что позволяет по-другому взглянуть на это именно в этой истории? Если трудность практическая, предложи одно посильное действие. Без пересказа, прогноза за других и повторных советов. Не считай, что человек уже принял твой вариант."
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
      "Только перед question или help при тяжёлой или внезапной новости вырази своё сочувствие или удивление. Одна самостоятельная фраза до пяти слов. Поставь точку до пояснения причины. Без придаточных, пересказа, грубости. Если уже откликнулась и нового поворота нет, разговор деловой или ход другой — null." };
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
    observation: { type: "string", description: "Для себя кратко сохрани новую деталь и точные слова о частоте и сроках, когда они есть. Отличай повтор от одного случая, опасение от факта. Без догадок." },
    // Decide what to say before recording which method was actually used.
    ...(clarify && { ...(properties.add && { add: properties.add }), ...(properties[gap] && { [gap]: properties[gap] }),
      move: properties.move, shortReaction: properties.shortReaction,
      askNow: properties.askNow, nextTurn: properties.nextTurn }),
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
export function personalFocusFormat<T extends { json_schema: { name: string; schema: { properties: object; required: readonly string[] } } }>(format: T, canAsk: boolean, connect: boolean | "reconsider" = false) {
  const { name, schema } = format.json_schema;
  const card = name === "companion_card_turn";
  const clarification = name === "companion_clarification";
  if (!card && !clarification && name !== "companion_follow_through") return format;
  const support = connect && canAsk;
  const properties = {
    focus: { type: "object", additionalProperties: false, required: ["goal", "example"], properties: {
      goal: { ...nullableString, description: "Зачем человеку это нужно? Короткая цитата из текущей реплики о цели или желании. Если только догадываешься — null." },
      example: { ...nullableString, description: "Одно существительное из текущей реплики, заменимое без потери смысла. Если с этим связаны причина переживания, последствия, цель, препятствие или выбранный план — null." },
      ...(support && { obstacle: { ...nullableString, description:
        "Где именно застопорилось то, что человек уже пытается сделать? Короткая цитата из его слов, включая предыдущие ходы. Если он только делится или помеха неясна — null." } }),
    } },
    ...schema.properties,
    ...(clarification && { acknowledgment: { ...nullableString, description:
      "Только если previousClaim содержит фактическую ошибку — коротко извинись без пересказа. Если человек просто раскрыл свою цель — null." } }),
    ...(!clarification && {
      [card ? "remaining" : "openPoint"]: { type: "string", description: connect === "reconsider" ?
        "Какой важный для собеседника факт ещё неизвестен после этого ответа? Если уже ясно, оставь пустым." :
        "Какой конкретный момент в начале разговора теперь виден иначе? Что ещё задевает человека или вызывает у него вопрос? Если такого нет, оставь пустым." },
      move: { type: "string", enum: canAsk ? ["response", "question", "normalize", "explain"] : ["response", "normalize", "explain"],
        description: "response — личная реакция. question — интерес к человеку. normalize или explain — когда человек сам не понимает свою реакцию или судит себя." },
    }),
    [card ? "nextTurn" : "reply"]: { type: "string", description: connect === "reconsider" ?
      "Ответь как в обычной переписке. Без пересказа, нового совета и выдуманных подробностей." +
      (canAsk ? "" : " Без вопроса.") : support ?
      (clarification
        ? "Когда просто делится, вернись к тому, что тронуло человека в начале. Если он сам сопоставил поступки, что теперь понятнее в его реакции? Поделись одной бережной мыслью или спроси о важном неизвестном. При конкретной цели помоги с obstacle. Уточни, подходит ли спорное условие, только если ещё не знаешь. Если не подходит, предложи другой путь. Без пересказа и речи за человека."
        : "Если просто делится, заметь поступок или перемену, о которой интересно услышать больше. Отзовись от себя и при желании спроси про них. Если человек назвал цель, не спрашивай, хочет ли он её. Помоги с obstacle, если он известен. Опирайся на реальные возможности из его слов. Оставь example за кадром. Без пересказа и речи за человека.") :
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
        ? "Цель человека его словами из current или recent. Отличай желаемый результат от предложенного способа."
        : "Ради чего человек старается? Что уже сделал, какие есть ограничения? Проверь по его словам, включая obstacleQuote." },
      ...(mode === "ordinary" && { obstacle: { ...nullableString, description: "Что мешает или чем нельзя рисковать? Проверь и предыдущие реплики. Цитата человека, сохрани отрицание. Если не сказано, null." } }),
      care: { ...nullableString, description: "Какая поддержка отвечает его словам? Не приписывай человеку убеждение ради утешения. Если пока непонятно, откуда переживание, хватит короткого участия или null." },
      ...(mode === "ordinary" && { stillBlocked: { ...nullableString, description: "Если буквально последовать совету, где человек застрянет снова? Учти предыдущий опыт, цену ошибки, ресурсы и согласие. Если способ уже известен, выясни, что мешает его применить. Если риска нет, null." } }),
      how: { ...nullableString, description: mode === "clarify"
        ? "Что именно меняет решение человека? Если неизвестно, какое уточнение различит два объяснения? Не проси пересказать уже описанный отрезок целиком."
        : mode === "loop"
        ? "Что уже сделано и что ещё действительно нужно? Не советуй повторить сделанное без нового основания. Если неясно, что вызывает повторение, уточни это, не придумывай внешнюю причину."
        : "Что изменит stillBlocked? Если уже помогавший способ теперь смущает, выясни, что случилось в прошлый раз или чего человек опасается. В этом случае how=null. Если просит помочь обратиться, береги личное и учти возможный отказ. Не обобщай один случай. Поддержи выбранный отказ. При давлении не решай за человека. Нет задачи, не хватает факта или помощь отвергли — null." },
    }),
    ...(!activity && { move: { ...conversationMove, description: "Как ты поддержишь человека? help — облегчи трудное место, question — уточни то, от чего зависит помощь, explain или normalize — дай полезное объяснение, response — раздели переживание, если решения сейчас ни к чему." } }),
    [card ? "nextTurn" : "reply"]: { type: "string", description:
      (mode === "ordinary"
        ? (activity ? "Если how уместен, покажи на примере. " :
          "При help покажи how на примере. При question уточни одно решающее условие без совета. При response достаточно участия. ") +
          "Сохрани care, если уместно. Без повтора проблемы и отброшенных советов. Не переноси в просьбу личные подробности, которые доверили тебе. "
        : "Если есть care и how, передай оба в сообщении при любом move. Сначала лично отзовись, потом помоги с тем, что мешает. Не повторяй напоследок цель или очевидный результат. " +
          (mode === "clarify" ? "Спроси бережно о конкретном пробеле или поделись наблюдением, если всё ясно. " :
            "Покажи на примере, что могло бы облегчить самый трудный момент. Не поручай человеку сам результат. Уточняй лишь то, что реально изменит помощь. Не предполагай, что у человека уже был такой опыт. ")) +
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

// The important question is written once, before the competing practical task.
// It goes through the same delivery checks as questions from trial inquiry.
export function withConcernQuestion<T extends { json_schema: { schema: { properties: object; required: readonly string[] } } }>(format: T, social = false) {
  const { schema } = format.json_schema;
  const props: Record<string, object> = {...schema.properties};
  const field = props.nextTurn ? "nextTurn" : "reply";
  const askNext = { ...nullableString, description: social
      ? "Какой опыт поможет понять сегодняшнее затруднение? Если человек уже обращался за помощью, можно спросить, как тогда отнеслись к его просьбе. Если нет, чего он опасается? Один вопрос. Если неуместно или уже ясно, null."
      : "Если в concern или replyFocus открылась важная трудность, напиши собеседнику один бережный вопрос о том, что осталось неясно. В отношениях узнай, как другой отнёсся раньше или чего человек опасается сейчас. Не путай разговор с близкими и разговор с тобой. Если уже понятно, это чужое чувство, простая новость, прямая просьба или человек не хочет вопросов, null." };
  const { minLength: _minLength, ...prefix } = props[field] as {minLength?: number; type: string};
  props[field] = {...prefix, description: (social
    ? "Вопрос из askNext добавится сам. Если он есть, здесь хватит пары слов участия или пустой строки. При null дай свою мысль или посильный выход с учётом того, что мешает. Без пересказа, объяснения неловкости и совета повторить прежнюю просьбу."
    : "Только отклик до вопроса. Вопрос из askNext будет добавлен отдельно. При желании оставь здесь пустую строку, если хватит вопроса. Без пересказа, разрешений и защиты от не названных обвинений. При askNext=null ответь по существу без вопросов.") +
    (props.add || props.openPoint || props.remaining ? " Предложи посильный how, если он поможет сейчас. Соблюдай guide и stop." : "") };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties:{askNext,...props}, required:["askNext", ...schema.required] } } };
}

// Planning fields are private. A practical step and a question about the
// change in functioning are independent, including after an earlier question.
export function withCapacityStep<T extends { json_schema: { schema: { properties: object } } }>(format: T, canAsk = true) {
  const { schema } = format.json_schema;
  const props: Record<string, { description?: string; properties?: object }> = { ...schema.properties };
  const slot = props.add ? "add" : props.stillOpen ? "stillOpen" :
    props.openPoint && !props.openPoint.properties ? "openPoint" :
    ["openPoint", "remaining", "alreadyHeard"].find(key => "stillBlocked" in (props[key]?.properties ?? {})) ??
      (props.possibleLoss && props.alreadyHeard ? "alreadyHeard" : props.contextGap && props.move ? "contextGap" : undefined);
  const main = props.nextTurn ? "nextTurn" : "reply";
  if (!slot || !props[main]?.description || props.askNow) return format;
  const plan = object({
    known: { ...nullableString, description: (slot === "add" ? "О чём спросил человек? Само дело может быть примером того, как ему плохо." :
      "Чего человек сам хотел до твоего вопроса и сейчас? Уточнение состояния само по себе цель не отменяет. Отдели его желание от чужих ожиданий и своих прошлых советов. Когда собственная цель неизвестна, how=null.") +
      " Как давно трудно, что уже пробовал и что помогало? Коротко, только из его слов." },
    stillBlocked: { ...nullableString, description: "Сверь known с концом сообщения. Если способ известен, что мешает им воспользоваться? Иначе где человек сейчас, что пока не даётся? Отличи нехватку сил до начала от усталости после." },
    // At first contact the user hasn't asked us to coach every movement.
    // Establish a useful outcome before proposing how to get there.
    ...(slot === "add" && { relief: { ...nullableString, description: canAsk
      ? "Чего человек хочет для себя, если убрать препятствие? Мысль отказаться из-за нехватки сил ещё не решение. Если непонятно, хочет ли он самого дела без тяжёлой подготовки, оставь relief и how пустыми и уточни это, если можно. Иначе назови посильный результат, не движение предмета."
      : "Какую потребность можно хотя бы частично удовлетворить уже сейчас? Укажи результат для самого человека, без описания действий. Просто сдвинуть предмет или начать делать дело не результат. Если неясно, null и how=null." } }),
    ...(slot === "contextGap" && { aim: { ...nullableString, description: "Есть ли за ближайшим делом собственное желание из known? Как приблизить его, пока сил мало, без обязательной подготовки? Предложи способ, не повторяй желание. Если неизвестно или это чужое требование, null." } }),
    how: { ...nullableString, description: slot === "contextGap"
      ? "Какая посильная часть stillBlocked даст результат уже сейчас? Упрости само трудное действие. Отдельно учти aim. Отмена действия или разговор о нём не подскажут, как его выполнить. Если своей цели нет, при отказе от помощи или риске null."
      : slot === "remaining"
      ? "Каким самым лёгким путём из текущего положения дойти до того, что хочет сам человек? Дай посильное начало и куда двигаться дальше. Проверь, что в конце он получает желаемое, даже если на этом разговор завершится. Когда он просит только первый шаг, дай один. Без цели или при отказе от помощи null."
      : "Как сделать малую часть первого действия из known, не преодолевая всю преграду? Можно остановиться без ущерба? Сохрани порядок и проверь доступность. Если цели нет, совет неуместен, это повтор известного способа или нет посильного шага — null." },
    ...(canAsk && { missing: { ...nullableString, description: (slot === "contextGap" ? "Если неясно, насколько изменились силы в обычной жизни, уточни это. " : "") +
      "Что до сих пор непонятно в том, что мешает? Если трудность повторяется или расстраивает, узнай об этом сейчас. Что изменилось перед этим, бывало ли раньше, что помогало?" +
      " Выбери один пробел по словам человека. Если уже ясно, человек против или просит только инструкцию, null." } }),
  });
  const combine = canAsk ? " Задай один вопрос по missing. При missing=null обойдись без вопроса." : " Сейчас без вопроса.";
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: {
    ...props, [slot]: plan,
    ...(props.shortReaction && { shortReaction: { ...props.shortReaction, description: "До пяти слов сочувствия без пояснений или null. Не называй за человека чувство." } }),
    ...(props.move && { move: { ...props.move, description: "Выбери основной ход. Соблюдай границы и stop." + (canAsk ? (props.askNext ? ` При help вопрос по missing помести в ${main} рядом с помощью, askNext оставь пустым.` : " При help сохрани и вопрос, если он предусмотрен.") : "") } }),
    [main]: { ...props[main], description: "Откликнись тепло, без пересказа. При стыде поддержи без домыслов и разрешений. Предложи how без команды. При null не давай совет." +
      (slot === "add" ? " Если после how человек останется с той же трудностью и без relief, опусти совет. Сохрани участие." : slot === "contextGap" ? " При how=null поддержи без совета. Иначе кратко передай how без изменений и учти способ из aim, если он есть. Не утверждай, что предложенное уже сделано." : " Чужое ожидание? Узнай, хочет ли этого сам человек, когда можно спросить. Не повторяй прошлый вопрос. Учитывай, на что ещё не хватает сил и как давно это началось.") + combine +
      " Соблюдай guide и stop." },
  } } } };
}

export const helpOpening = "Человеку сейчас что-то мешает. Начни с живого участия в том, что ему дорого или больно, без пересказа. Если он делится переживанием и решения ему сейчас ни к чему, останься с ним в разговоре.";
export const helpDirections = {
  constraint: "Если нужна помощь, предложи один реалистичный ход с учётом ограничения и поясни, как он поможет. Когда выбор зависит от неизвестного, спроси именно об этом. Учитывай возможные последствия для человека.",
  capacity: "Если человеку тяжело сделать то, чего он хочет, помоги с посильной частью уже сейчас. Дело и потеря сил могут требовать внимания одновременно. Подробности выполнения не объясняют, почему стало трудно. Не предполагай диагноз. Не повторяй отвергнутый совет и не превращай разовую заминку в обследование.",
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
    add: { type: "string", description: "Что неизвестно об обстоятельствах или ожиданиях в момент из intakeGap? Не путай реакцию с её причиной. Оставь исход на потом." },
    move: { type: "string", enum: ["question", "help"], description: "question — уточни один важный момент. help — сразу помоги при угрозе или прямой просьбе." },
    ...(props.shortReaction && { shortReaction: { ...nullableString, description:
      "При question вырази своё участие в 1–5 словах без придаточного. Не оценивай признание и не усиливай стыд. При опасности null." } }),
    [field]: { ...props[field], description: "При question задай один простой вопрос по add. Не проси объяснить чувство или повторить известное. Не перескакивай к последствиям и не додумывай исход. " +
      (props.askNow ? "При help оставь null и напиши помощь в nextTurn." : "При help сразу предложи конкретное действие.") },
  };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}

// Preserve the writer's diary and method contract. Ask about information
// needed for the eventual answer, without offering an automatic pause.
export function withTrialInquiry<T extends { json_schema: { schema: { properties: object } } }>(format: T, opening?: string, intakeReaction = false, focus?: "setback" | "explore" | "witness" | "meaning" | "disclosure", personalFollowUp = false) {
  const { schema } = format.json_schema;
  let props: Record<string, object> = { ...schema.properties };
  const gap = "openPoint" in props ? "openPoint" : "remaining" in props ? "remaining" : undefined;
  if (gap && !("enum" in props[gap])) props[gap] = { type: "string", description:
    "Что теперь известно из ответа? Если не хватает факта, укажи его без версий ответа. Если человек уже показал ограничение примером, учти его как ответ и выбери, чем помочь." };
  props.move = { type: "string", enum: ["question", "help", "direct_request", "danger", "stop"], description:
    (focus === "witness"
      ? "Человек делится переживанием. help — по-человечески поддержи в том, что задело. При самокритике покажи, чего этот эпизод не доказывает. question — только если смысл переживания пока неясен."
      : focus === "meaning"
      ? "Помоги понять себя. question — проверь догадку или выясни недостающее. help — когда уже есть ответ, который поможет без уточнений. Уважай выбор человека. Без непрошеных советов."
      : focus === "explore"
      ? "Если человек только что заметил связь и хочет понять себя, question — уточни один неизвестный ему самому момент или help — объясни, что может поддерживать эту связь. Совет или упражнение только по просьбе. Если он сам уже нашёл выход, уважай его выбор."
      : focus === "setback"
      ? "Если человек уже объяснил ошибку, а сам всё ещё переживает, question — спроси о значении ошибки для него. Если это уже понятно, help — обратись к тому, как он себя оценивает. Технический совет только по просьбе."
      : "Если ответ ограничивает варианты, выбери help и учти ограничение. question — когда данных мало или новый вопрос изменит помощь.") +
    " direct_request — просьба самого собеседника. danger — нужна защита. stop — завершает или просит не расспрашивать." };
  const field = "nextTurn" in props ? "nextTurn" : "reply";
  // The base writer may require a nonempty reply. Here the dedicated
  // question carries the text, so the other field must admit an empty string.
  props[field] = { type: "string", description:
    (focus === "meaning"
      ? "При question коротко поделись догадкой " + (gap ? "из " + gap : "с опорой на observation") + ". Что для человека изменилось, когда всё вышло иначе, чем он ждал? Без вопроса. Если известна лишь эмоция или получается пересказ, оставь пустым. "
      : personalFollowUp ? "При question до вопроса откликнись на открывшееся или покажи связь с тем, что беспокоило человека. Без повтора, вопрос отдельно. Если нечего добавить, пусто. "
      : "При question пусто. ") + "При help " + (focus === "witness"
      ? "коротко посочувствуй без пересказа. Если оспариваешь самообвинение, объясни почему, без разбора техники, инструкций и советов."
      : "используй ответ для конкретной помощи. Если тема открыта, продолжи мысль или задай новый вопрос по делу.") +
    " При direct_request выполни просьбу, при danger помоги обеспечить безопасность. При stop прими границу без вопроса." };
  if (focus === "disclosure") {
    // Replace the practical goal slot. Naming an obstacle to speaking gave
    // the writer a different task even after the planner withdrew the draft.
    if (props.focus) {
      delete props.focus;
      props = { disclosureContext: object({
        before: { ...nullableString, description: "Что беспокоило человека ещё до твоего вопроса? Только о состоянии самого человека." },
        changed: { ...nullableString, description: "Что прояснил его ответ об этой трудности? Не ищи способ сообщить это другим." },
      }), ...props };
    }
    props.move = { type: "string", enum: ["question", "help", "danger", "stop"], description:
      "Человек отвечает о себе. question — узнай о нём то, что пока неясно. help — только если есть новое понимание того, что для него означает эта трудность. Если мысль уже звучала, вернись к question. danger — нужна защита. stop — прими границу." };
    props[field] = { type: "string", description:
      "При question оставь пустым. При help покажи, какой вывод о себе или отношениях не обязательно следует из его трудности и почему. Сохрани право человека решить самому. Ранее данный совет не повторяй. При danger помоги обеспечить безопасность. При stop прими границу." };
  }
  if (intakeReaction && field === "reply" && !("askNow" in props)) props.shortReaction = nullableString;
  const description = (opening ? opening + " " : "") + (intakeReaction
    ? "При question спроси без имени об одной неизвестной детали истории, важной для человека. Если повод для огорчения ясен, не проси объяснять его."
    : focus === "meaning"
    ? "При question продолжи reply коротким открытым вопросом о самом человеке. Что в его надеждах, прежнем опыте или отношении к себе могло бы изменить твоё понимание? Не повторяй догадку вопросом, не проси выбрать версию."
    : "При question только один короткий вопрос о новом, без вариантов ответа и вступления. Не проси повторно назвать причину или подтвердить догадку.");
  if ("askNow" in props) props.askNow = { ...props.askNow, description: description + " Иначе null." };
  // Keep the story reading before the question, and the private diary fields after it.
  const ordered: Record<string, object> = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === "move" || key === field) {
      ordered.move = props.move;
      if ("shortReaction" in props) ordered.shortReaction = { ...props.shortReaction, description:
        (intakeReaction ? "Только при question, иначе null. " : "") +
        "Твой отклик в 1–5 словах. Без имени, объяснений и пересказа. Если неуместен, null." };
      // Write the thought before its follow-up so the question can build on it.
      if (focus === "meaning" || personalFollowUp) ordered[field] = props[field];
      if (!("askNow" in props)) ordered.askNext = { type: "string", description: description + " Иначе пустая строка." };
    }
    if (key !== "shortReaction") ordered[key] = value;
  }
  return { ...format, json_schema: { ...format.json_schema, name: "companion_trial_inquiry", schema: object(ordered) } };
}

// Shared private decision, independent of how each writer delivers its text.
// Keep intake gaps, the card's action and typed nextFocus values intact.
export function withConversationFocus<T extends { json_schema: { name?: string; schema: { properties: object } } }>(
  format: T, canAsk: boolean, witness = false, distinguishReaction: boolean | "contrast" = false, hypothetical = false,
): T {
  const { schema } = format.json_schema;
  const props: Record<string, { type?: unknown; enum?: unknown; description?: string }> = { ...schema.properties };
  // The chosen move can be a question, a reaction or help in every format.
  // Don't generate another account of the event or overwrite card-specific fields.
  const respondTo = {
    type: "string", enum: ["feeling", "judgment", "pattern", "relationship", "uncertainty", ...(witness ? [] : ["action"]), "share"],
    description: "feeling — переживание, в том числе стыд без вывода о себе. judgment — есть дословный упрёк себе. pattern — замечен повтор или двойной стандарт. relationship — отклик другого. uncertainty — неизвестность. share — делится или завершает." +
      (witness ? " Откликнись на переживание. Прямую просьбу или угрозу учитывай в первую очередь." : " action — нужна практическая помощь."),
  };
  if (format.json_schema.name === "companion_trial_inquiry") {
    const gap = props.openPoint ? "openPoint" : "remaining";
    if (props[gap]?.type === "string" && !props[gap].enum) props[gap] = { ...props[gap], description:
      "disclosureContext" in props ? "В чём сам человек может пока не различать две вещи? Какое желание или опасение в его отношениях с другими остаётся неизвестным? Назови пробел, который тебе хотелось бы прояснить с ним. Если всё уже ясно, назови новую мысль." :
      "Что можешь добавить к тому, что человек уже понял? Одна новая мысль с основанием или недостающий факт без версий ответа. Если достаточно участия, так и укажи. Без сводки." };
  }
  // A concrete example can be the first time someone sees their own pattern.
  // Leave the guided step and its diary contract alone. Use the existing
  // clarification slots to distinguish that moment from a practical request.
  const personalClarification = format.json_schema.name === "companion_card_turn" &&
    !witness && props.askNow && props.nextTurn && props.observation &&
    props.remaining?.type === "string" && !props.remaining.enum && !props.previousClaim &&
    (!props.nextFocus || (props.nextFocus.type === "string" && !props.nextFocus.enum));
  if (personalClarification) {
    props.remaining = { ...props.remaining, description:
      "Если человек сам заметил связь, назови её. Иначе что ещё нужно понять или объяснить? При запросе о действии учти препятствие. Если достаточно отклика, оставь пустым." };
    props.nextTurn = { ...props.nextTurn, description:
      "При question пусто. В explain объясни, как это работает. Если человек впервые заметил, что с ним происходит, покажи ценность этого открытия. Что оно меняет для него? В help предложи выполнимый шаг с учётом препятствия. Без повторов и вопросов." };
  }
  // A personal story already carries the event, the open question and a move.
  // A second free-text synopsis tends to be copied into the visible reaction.
  if (props.nextFocus?.type === "string" && !props.nextFocus.enum && !props.previousClaim) {
    if (format.json_schema.name === "companion_follow_through" && props.storyFocus &&
        props.openPoint && props.move && props.reply && !props.reflectionOnly) {
      delete props.nextFocus;
    } else {
      props.nextFocus = { ...props.nextFocus, description:
        (personalClarification
          ? "Какое понимание поможет человеку? При страхе чужой оценки проверь, за что человек на самом деле отвечает. При прямой просьбе помоги с ней."
          : "Что ещё неизвестно или какой новый смысл открылся в начале истории? Если достаточно реакции, оставь пустым.") +
        (canAsk ? "" : " Без вопроса.") };
    }
  }
  if (distinguishReaction && format.json_schema.name === "companion_trial_inquiry" && canAsk &&
      props.move && props.reply && !props.nextTurn && !props.reply.enum) {
    const mixed = !!props.ownJoy;
    // This writer already makes a public choice in move. A second choice in
    // speechAct primed it to joke before it checked what was still unknown.
    if (!mixed && props.contextGap && props.person) {
      delete props.speechAct;
      props.contextGap = { ...props.contextGap, description:
        "Как так вышло? event — звучит удивительно и пока непонятно как. Разгадка уже прозвучала? Тогда none. meaning — сам не понимает своей реакции. relationship — неясно, кто этот человек. При отказе none." };
      props.person = { ...props.person, description:
        "Кто что сделал? Вспомни, с чем человек пришёл. Что новый поступок проясняет, чего ты ещё не знаешь? Различай повод вспомнить и источник переживания. Коротко, без цитат." };
    }
    props.move = { ...props.move, description: (mixed
      ? "При unfinished интересуйся рассказом дальше, question. Если достаточно участия, help. "
      : (props.contextGap ? "При event или meaning выбери question. " : "") +
        "question — хочется узнать, как такое возможно, как кто-то отреагировал или что тронуло рассказчика. help — уже знаешь развязку или достаточно участия. ") +
      "direct_request — просьба. danger — опасность. stop — хочет закончить или без вопросов." };
    props.reply = { ...props.reply, description: "При question пусто. При help одна живая реплика. " +
      (distinguishReaction === "contrast"
        ? "Если его смущает чужое внимание, не присоединяйся к нему. Используй связь из respondTo, чтобы помочь ему разобраться в своей реакции. Прошлые возможности не доказываются сегодняшним исходом. "
        : "В anecdote что тебе говорит о человеке эта история? Заметь то, что он сделал для другого, чего сам рассказчик мог не заметить. Без общих похвал, названий, каламбуров и пересказа. ") +
      (mixed ? "Откликнись на поступок или шутку. Не разыгрывай сцену заново. Не называй чувство, о котором он умолчал. " : "При unknown и past_only никаких оценок его чувств. ") +
      "При direct_request выполни просьбу, при danger обеспечь безопасность, при stop уважай границу." };
  }
  // Trial assembly can move the narrator's own joy behind the visible
  // reply. Decide whose reaction it was before choosing how to respond.
  const ownJoy = distinguishReaction && props.ownJoy;
  if (ownJoy) {
    delete props.ownJoy;
    if (props.storyFocus && props.reply && !props.reply.enum) {
      props.reply = { ...props.reply, description: props.reply.description +
        " Если своей радостью хотелось поделиться с умершим близким, поздравь и коротко откликнись на то, как его не хватает. Опусти обстоятельства смерти, упоминания о связи и невозможности что-либо сделать." };
    }
    if (canAsk && props.storyQuestion && props.contextGap) {
      props.contextGap = { ...props.contextGap, description: props.contextGap.description +
        " При unfinished, если для продолжения важно узнать, как он это воспринял, выбери meaning и спроси в storyQuestion." };
    }
    if (props.gesture) props.gesture = { ...props.gesture, description:
      "Что хочется добавить от себя? При personal подхвати то, что его порадовало. Если продолжения пока не знаешь, curious. Для comfort важна высказанная боль." };
  }
  const entries = Object.entries(props);
  const before = entries.findIndex(([key]) =>
    ["reflectionOnly", "gesture", "observation", "add", "nextFocus", "openPoint", "remaining", "move", "speechAct", "supportLine",
      "directLine", "acknowledgment", "shortReaction", "askNow", "askNext", "nextTurn", "reply"].includes(key));
  if (before < 0) return format;
  // In a reversal, naming the feeling alone can lose the earlier obstacle.
  // Keep the same private, discarded slot for the link the reply needs.
  const link = distinguishReaction === "contrast" && format.json_schema.name === "companion_trial_inquiry" &&
    props.askNext && props.reply && !props.reply.enum;
  const roles = hypothetical && !witness && props.reflectionOnly && !link;
  entries.splice(before, 0, ["respondTo", roles ? object({
    real: {type:"string", description:"До твоего воображаемого примера кто чего хотел и что сделал? Сохрани субъекта и цель. Только факты из ранних реплик человека."},
    imagined: {...nullableString, description:"Кто оказался на чьём месте только в примере? Эти действия, мысли и чувства не относятся к реальным людям."},
    unknown: {...nullableString, description:"Чего мы ещё не знаем о причине желания самого человека в real? Если есть пробел, уточни его в question. Не предлагай действий по imagined."},
  }) : link ? {type:"string", description:
    "Какая деталь в начале рассказа только теперь стала понятной? Одной фразой свяжи прежнее поведение с новым признанием. Если связи нет, оставь пустым. Не достраивай прошлое задним числом."} : respondTo]);
  if (ownJoy) entries.splice(before, 0, ["ownJoy", { ...ownJoy, description:
    "personal — сам сказал, что обрадовался, пусть всего на миг. Дальнейший поворот не отменяет этот факт. already_shared — вы уже порадовались вместе. others — радуются другие. unclear — о радости не говорил." }]);
  if (distinguishReaction) {
    const focus = entries.findIndex(([key]) => key === "storyFocus");
    entries.splice(focus >= 0 ? Math.min(focus,before) : before, 0, ["reactionEvidence", {
      type: "string", enum: ["unknown","past_only","anecdote","game","hurt","mixed","other",...(ownJoy ? ["unfinished"] : [])],
      description: "Реакция рассказчика во всей истории. Чужой смех и скобки сами по себе ничего не доказывают. Слёзы не всегда от боли. " +
        "anecdote — сам смеётся над рассказанной историей. game — зовёт подыграть. unknown — неясно. past_only — известна только предыстория. hurt — говорит о боли. mixed — обе реакции названы. other — другая реакция." +
        (ownJoy ? " unfinished — после поворота человек не сказал, что почувствовал." : " Сама утрата не доказывает hurt."),
    }]);
  }
  const properties = Object.fromEntries(entries);
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties, required: Object.keys(properties) } } };
}

// Private evidence, never a draft. Keep the delivery contract (including
// the correction and question fields) of the selected writer.
export function withDiscoveryFocus<T extends { json_schema: { schema: { properties: object } } }>(format: T, reversal = false): T {
  const {schema} = format.json_schema;
  const props: Record<string,{description?:string;enum?:unknown}> = {...schema.properties};
  const key = "nextTurn" in props ? "nextTurn" : "reply";
  if (!props[key] || props[key].enum) return format;
  const properties = {
    ...(!reversal && { discoveryBasis: { ...nullableString, description: "Что человек сам заметил о своём поведении? В чём оно ему помогает или мешает? Без опоры на его слова — null." } }),
    ...props,
    [key]: {...props[key], description: reversal
      ? "При help начни с того, как привычное ожидание могло объяснить поступок в самом первом сообщении. Используй связь из respondTo. Закончи новой возможностью на будущее. Сегодняшний исход не доказывает, что так можно было и раньше. Не решай, что другим было по силам в прошлом. При question вопрос отдельно. Сохрани прямую помощь и границы."
      : (props[key].description ?? "") + " Откликнись на открытие человека. Что это наблюдение меняет в его ситуации? Опирайся на его слова."},
  };
  return {...format,json_schema:{...format.json_schema,schema:{...schema,properties,required:Object.keys(properties)}}};
}

export function conversationFocusGuide(canAsk: boolean, afterQuestion = false, askedTwice = false) {
  return "\nПо respondTo выбери, чем помочь. При share откликнись как в чате. При judgment проверь упрёк по фактам. При uncertainty отдели факты от догадок. " +
    (afterQuestion
      ? "Теперь видно, откуда взялась его первая реакция? Как прошлый опыт повлиял на ожидания, что он вынужден делать из-за этого? Скажи свою мысль как догадку, которую он может поправить. При смене темы или отказе оставь прежнее."
      : "Когда он открыл тебе что-то трудное, отзовись прямо на это. При перемене сил или интереса выясни, с чего она началась. Отдельный случай может быть лишь примером.") +
    (!canAsk ? " Без вопросов." : askedTwice ? " Уже дважды спрашивала. Помоги с тем, что узнала." : " Спроси о том, чего действительно не знаешь.");
}

export function withRelationshipInquiry<T extends {json_schema:{schema:{properties: object}}}>(format:T):T {
  const {schema} = format.json_schema;
  const props: Record<string,{description?: string; enum?:unknown}> = {...schema.properties};
  if (!props.askNext || !props.move || !props.reply || props.reply.enum || !props.contextGap) return format;
  props.contextGap = { ...props.contextGap, description:
    "Какая часть отношений пока неясна? Что значило для человека их общее занятие, что другой уже знает или как на деле отреагировал? Ожидание реакции не доказывает её. Выбери подходящий пробел. Если всё ясно, none." };
  props.move = { ...props.move, description:
    "Когда в askNext есть вопрос, выбери question. Иначе help. direct_request — конкретная просьба, danger — угроза, stop — граница." };
  props.reply = { ...props.reply, description:
    "При question оставь пустым. При help поделись своим взглядом на отношения, если это добавит что-то новое. Не перечисляй чувства и не предлагай объясняться заранее. Учитывай stop, danger и прямые просьбы." };
  const {contextGap,askNext,...rest} = props;
  return {...format,json_schema:{...format.json_schema,schema:object({
    contextGap,
    askNext: {...askNext, description:"Если есть о чём спросить, напиши один живой вопрос. Как раньше было между ними? Или чего опасается человек теперь? Не переноси на него задачу угадать чужие мысли. Если пробела нет, нужен только отклик, помощь или человек остановился, оставь пустым."},
    ...rest,
  })}};
}

// Use the existing fields; the client still receives one ordinary reply.
export function withAnecdoteOpening<T extends {json_schema:{schema:{properties: object}}}>(format:T, canAsk:boolean):T {
  const {schema} = format.json_schema;
  const props: Record<string,{ type?: string; description?: string; enum?: unknown }> = {...schema.properties};
  if (!props.storyFocus || !props.reply || props.reply.enum || props.askNext) return format;
  if (props.add?.type === "string" && !props.add.enum) {
    props.add = {...props.add, description:"Кто что сделал и в каком порядке? Если история оборвалась на неожиданности, чего хочется дождаться от рассказчика?"};
  }
  props.reply = {...props.reply, description:
    (canAsk ? "Если неясно, как так получилось или чем всё кончилось, спроси об этом с улыбкой. Оставь разгадку рассказчику. " : "Без вопросов. ") +
    "Когда всё ясно, отзовись одной короткой фразой. Что ты сама сказала бы в этот момент? Осторожнее с выдуманными сравнениями, должностями и прозвищами. Можно просто посмеяться вместе. Уважай move и границы, при боли или опасности сначала помоги."};
  return {...format,json_schema:{...format.json_schema,schema:{...schema,properties:props}}};
}

// Preserve the writer's existing response contract and action boundaries.
export function withFollowUpReason<T extends { json_schema: { schema: { properties: object } } }>(format: T, practical: boolean): T {
  const { schema } = format.json_schema;
  const props: Record<string, { type?: string | string[]; enum?: unknown; description?: string }> = { ...schema.properties };
  if (props.nextFocus?.type !== "string" || props.nextFocus.enum || !props.reply || props.reply.enum) return format;
  props.nextFocus = object({
    known: {...(practical ? nullableString : {type:"string"}), description:practical ? "Продолжается ли прежняя задача? Для новой или неясной задачи null. Только если человек явно продолжает её, укажи уже предложенные шаги." : "Вернись к началу разговора. Из-за чего человек переживал тогда?"},
    change: {...nullableString, description:practical ? "Какая задача у человека сейчас? В чём затруднение?" : "Что изменилось и что осталось прежним в его переживаниях?"},
    insight: {...nullableString, description:practical ? "Какой первый шаг сейчас посилен? Учти время." : "Какая привычка, страх или личное правило могут это объяснить? Как человек может это проверить? Не придумывай объяснения без опоры на факты."},
  });
  props.reply = { ...props.reply, description: practical
    ? "Сразу помоги с нынешней задачей. При known=null это самостоятельная просьба. Иначе пропусти все шаги из known. Добавь только одну новую полезную деталь. Если человек переживает из-за чужой реакции, помоги отличить формальное согласие от того, что его действительно поняли. Без черновика."
    : "Сразу ответь на вопрос. Скажи insight как догадку. Дай возможность проверить её на конкретном моменте из рассказа. Не перечисляй факты из known и change." };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: props } } };
}

export function withGoalCheck<T extends { json_schema: { schema: { properties: object } } }>(format: T): T {
  const { schema } = format.json_schema;
  const props: Record<string, object> = { ...schema.properties };
  if (!props.nextFocus || "enum" in props.nextFocus || !props.reply || "enum" in props.reply) return format;
  props.nextFocus = { ...props.nextFocus, description:
    "Какая цель самого человека подтверждена? Отличай её от занятия, которое он назвал в ответ на вопрос. Если расходятся его желание и ожидание от себя, в чём именно?" };
  props.reply = { ...props.reply, description:
    "Если человек ищет решение, дай конкретный вариант с учётом препятствия. Если мешает сама мерка, по которой он себя оценивает, покажи на его примере, как она работает, или поинтересуйся, откуда она у него. На этом остановись. Не ставь ему новую задачу под ту же мерку. Без черновика." };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: props } } };
}

// Keep the delivery contract intact. In personal exploration the useful
// next step can be an insight, even when there is no practical task.
export function withPersonalExploration<T extends { json_schema: { schema: { properties: object } } }>(format: T): T {
  const { schema } = format.json_schema;
  const props: Record<string, { enum?: readonly unknown[]; description?: string }> = { ...schema.properties };
  const moves = props.move?.enum;
  const gap = props.remaining ? "remaining" : "openPoint";
  if (!props[gap] || "properties" in props[gap] || props[gap].enum || props.nextFocus?.enum || !moves?.includes("explain") || !moves.includes("help")) return format;
  const main = props.nextTurn ? "nextTurn" : "reply";
  if (!props[main] || props[main].enum) return format;
  props[gap] = { ...props[gap], description:
    "Какая трудность осталась после того, что человек уже понял? Что до сих пор непонятно ему самому? Опирайся на его слова. Если уже полегчало, не ищи новую проблему." };
  if (props.nextFocus) props.nextFocus = { ...props.nextFocus, description:
    "Чем может оборачиваться для человека его собственное правило? Назови одну возможную связь по его примерам, не повторяй замеченную им разницу. Если не подходит, что ещё неясно?" };
  props.move = { ...props.move, description:
    "explain — показать, как это может происходить на его примере. question — вместе выяснить важное неизвестное. normalize — развеять конкретный самоупрёк. help — помочь с действием, если в нём дело. response — просто откликнуться, если большего сейчас не нужно." };
  props[main] = { ...props[main], description:
    (props.askNow ? "При question здесь пусто, вопрос в askNow. " : "При question один короткий вопрос о смысле происходящего для человека. ") +
    "Иначе ответь тепло по существу. Сразу к тому, что добавишь. Сохрани guide и stop. Не повторяй вывод человека, не выдавай разрешений. Не приписывай ему чужие решения." };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties: props } } };
}

export function withInquiryQuestion<T extends { json_schema: { schema: { properties: object } } }>(format: T, focus?: "fatigue" | "shame"): T {
  const { schema } = format.json_schema;
  const props: Record<string, object> = { ...schema.properties };
  if (!props.askNow) return format;
  const properties = { ...props, askNow: { ...props.askNow, description: focus === "fatigue"
    ? "При question задай один простой вопрос по guide. Если можно прямо сейчас облегчить дело, перед вопросом предложи посильный шаг. Не заполняй паузу советом записаться на приём. При другом ходе null."
    : focus === "shame"
    ? "При question задай один открытый вопрос по guide о том, что задело человека в тот момент. Не предполагай самоосуждение, не подсказывай обвинение. Не меняй тему на бытовые детали. Иначе null."
    : "При question спроси об одном неизвестном обстоятельстве из жизни человека. Не подсказывай ему версию его мыслей. Не проси объяснить чувство или заново назвать повод. Участие уместно, если его ещё не было. Не погружай заново в сцену. Иначе null." } };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}

export function firstContactFormat<T extends { json_schema: { name: string; schema: { properties: object } } }>(format: T, complex = false, help = false, explaining = false) {
  const { name, schema } = format.json_schema;
  const card = name === "companion_card_turn";
  if (!card && name !== "companion_follow_through" && name !== "companion_options") return format;
  const main = card ? "nextTurn" : "reply";
  const old = card ? "remaining" : name === "companion_options" ? "alreadyHeard" : "openPoint";
  const props: Record<string, object> = { ...schema.properties };
  delete props[old];
  const understand = explaining && name === "companion_follow_through" && !help;
  const properties = {
    add: { type: "string", description: understand
      ? "Какими словами человек сам объяснил, что ему мешает? Если не называл причины, чего не хватает для понимания?"
      : help
      ? "Для себя выбери подходящее действие и зачем оно человеку. Если без уточнения помочь нельзя, укажи, какой факт меняет выбор. Для поддержки без советов — что хочется сказать от себя."
      : card && complex
      ? "Кратко для себя. Дословный фрагмент о том, что особенно волнует. Если человек ищет помощи — какой конкретный пробел останется после сочувствия? Иначе только фрагмент."
      : "Кратко для себя. Что тут ещё непонятно или с чем можно помочь? Если всё ясно и человек просто делится, выбери свой отклик." },
    ...props,
    ...(understand && {
      move: { ...conversationMove, enum: ["question","response","normalize","explain"],
        description: "Нужно понять происходящее. Если нет оснований для объяснения, поддержи и уточни обстоятельства, когда вопросы уместны. Не подменяй объяснение поручением." },
    }),
    [main]: { type: "string", description: understand
      ? "Если для объяснения мало фактов, после тёплого отклика спроси об одном неизвестном из add, если вопросы разрешены. Иначе объясни возможную связь по фактам. Не приписывай чувство, мотив или причину. Оставь советы на случай прямой просьбы."
      : help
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
      stillOpen: { ...nullableString, description: "Что изменилось в понимании исходной трудности после этого ответа? Может ли совет уже быть выполнен? Сохрани цель просьбы. При смене темы, завершении или обычной болтовне null." },
      ...companionReplyFormat.json_schema.schema.properties,
      omitOpening: supportFields.omitOpening,
      reply: { type: "string", description: "Оттолкнись от stillOpen, без пересказа established. Если от одного неизвестного зависит, пригодится ли совет, сначала уточни его. Когда узнала про прошлый опыт, покажи, чем он может объяснить сегодняшнюю реакцию. На прямую просьбу дай полезный ответ сразу. При null отзовись на сегодняшний поворот истории." },
    }),
  },
};

export const focusedFeelingFormat = directReplyFormat("companion_focused_feeling",
  "В reply откликнись на важное сейчас. В question можно коротко отозваться перед одним уточнением. В response сразу скажи свою мысль, пропусти пересказ replyFocus. В normalize объясни, откуда может взяться реакция. Убери оговорку, без которой мысль та же. Без советов наугад и повторного поздравления.", "sharing");
export const personalPlanFormat = directReplyFormat("companion_own_plan",
  "Тепло отзовись на решение. Если человек хочет продолжить рассказ, выслушай. Прощайся только при явном уходе. Оставь сам план в alreadyHeard. Без советов, вопросов и итогов.");
export const discussOptionsFormat = directReplyFormat("companion_options",
  "Помоги человеку обдумать следующий шаг. Какой у него есть выбор, чем один подход может лучше подойти при его ограничениях? Только прямая речь к собеседнику, без образцов сообщений третьим лицам.", "options");
export const followThroughFormat = directReplyFormat("companion_follow_through",
  contribution + " Уточняй только то, на что ещё нет ответа. Прямое отрицание тоже ответ. Отделяй уже закрытые возможности от новых идей на будущее. Если человек сам нашёл вариант, отзовись на то, что он меняет. Обстоятельства чужого примера не становятся текущими фактами. Не повторяй свои прежние советы.", "continuation");
export const listenOnlyFormat = directReplyFormat("companion_listen_only",
  "Если человек себя ругает, бережно возрази. Когда человек сам рассказывает о близком, откликнись на то, что узнала о нём. Не перебивай рассказ расспросами о мелочах. При первой просьбе побыть вместе просто согласись и вырази сочувствие. Если уже согласилась и вы вместе ждёте важного исхода, скажи только одно личное пожелание от первого лица, без прогноза. В воспоминании можно заметить одну деталь, в которой узнаётся близкий человек или их отношения. Без пересказа. Оставь уже сказанное в alreadyHeard. Не повторяй ни начало, ни смысл своей прошлой реплики. Не называй за него чувства и не объясняй, почему он так реагирует, если он сам этому не удивляется. Без обещаний постоянной доступности и прощания по своей инициативе. Не дописывай детали сцены. Не пересказывай события. Вопрос, если уместен, задай сразу. Без выводов и советов. Уважай просьбу без вопросов.", "listening");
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
        description: "Что изменилось для человека? keep_company — раздели момент. follow_change — поинтересуйся, каково теперь делать привычные вещи по-своему. Не приписывай ему радость, горе или желание вернуться." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Единственное полное сообщение человеку. Шутливый тон можно поддержать просто и тепло, без игры слов. Опирайся на то, что человек уже сам выбрал. Если он удивляется своей реакции, помоги её понять. Не пересказывай его слова. Новая подробность ещё не поправка. Извинись только за ошибку, которую действительно допустила. Если он не называл своё чувство, оставь ему возможность самому его назвать. Длина зависит от того, сколько сейчас есть сказать. Передай в остальных полях только действия, совместимые с этим текстом." },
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

// Generate the entire visible message before switching to diary and card metadata.
const { reply: visibleReply, ...replyMetadata } = companionReplyFormat.json_schema.schema.properties;
export const companionTwoConcernsFormat = {
  type: "json_schema", json_schema: {
    name: "companion_two_concerns", strict: true, schema: object({
      reply: { ...visibleReply, description: "Откликнись на первую цитату с учётом второй. Если предлагаешь выход, проверь, посилен ли он с учётом обеих. При одном лишь отказе или закрытом решении оставь пустым. Без пересказа и вопроса." },
      secondPart: { type: "string", description: "Продолжи с того места, где закончилась reply. Что меняет вторая цитата? Добавь свой отклик или сразу спроси о важном неизвестном. Не объясняй человеку, что ему тяжело, не приписывай причину. Не повторяй уже сказанное." },
      ...replyMetadata,
    }),
  },
};

export function withPracticalConstraint<T extends { json_schema: { schema: { properties: object } } }>(format: T, exploreFatigue = false) {
  const { json_schema } = format;
  const { secondPart, ...rest } = json_schema.schema.properties as Record<string, object>;
  // Give the second disclosure its own turn in planning. Delivery order is unchanged.
  const fields = exploreFatigue && secondPart ? {
    secondPart: { ...secondPart, description: "Если во второй цитате впервые сказали о нехватке сил, задай один простой вопрос о том, что изменилось или когда сил больше. Только сам вопрос. Если уже ясно или здесь другая тема, откликнись на неё. При опасности сразу помоги." },
    ...rest,
  } : json_schema.schema.properties;
  return { ...format, json_schema: { ...json_schema, schema: object({
    practicalConstraint: { ...nullableString, description: "Что человек хочет сохранить и какая часть прошлого совета теперь не годится? Если помеха в самих условиях, подумай, где или когда цель достижима без этой помехи и лишних усилий. Если нет задачи, null." },
    ...fields,
  }) } };
}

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
