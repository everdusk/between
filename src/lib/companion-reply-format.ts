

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
      reply: { type: "string", description: "Пара тёплых слов вслед, одним коротким восклицанием или пожеланием. Если собеседнику всё-таки нужна помощь или он только пытается переключиться, верни пустую строку: разговор продолжится." },
    }),
  },
} as const;

// In a follow-up, settle what the user has answered before choosing a response.
// Reuse the writer's existing constraints and keep diary extraction downstream.
export function storyContributionFormat(format: typeof companionPersonalMemoryFormat | typeof supportFollowUpFormat, canAsk: boolean) {
  const { properties } = format.json_schema.schema;
  const memory = format === companionPersonalMemoryFormat;
  const aims = ["story", "share", "respond", "connection", "repair", "help", "normalize"];
  if (canAsk) aims.push("interest");
  const description = memory
    ? "repair — прежний вопрос исходил из ошибки. story — делится смешным. connection — привычный повод общаться меняется. respond — невосполнимая потеря или боль. share — хочется вместе порадоваться. help — затруднение. normalize — сомнение в уместности чувств." +
      (canAsk ? " interest — рассказ ещё в разгаре, есть действительно открытый вопрос." : "")
    : "repair — поправил тебя. share — есть с чем поздравить даже при обиде. story — делится забавной историей. connection — дорог человек, с которым что-то изменилось. help — новая трудность. normalize — сомневается в праве так чувствовать. respond — нужно участие." +
      (canAsk ? " interest — хочется рассказать продолжение." : "");
  const action = memory
    ? "В repair признай свой промах. В connection покажи, какой выбор остаётся у человека, если контакт возможен и желанен. При утрате посочувствуй. Шути о своём промахе или подыграй, без объяснения и придуманных событий. Не переспрашивай о том, что уже выяснила. Сразу к новой мысли."
    : "Одна реплика от тебя. В repair признай свой промах. В story подыграй без выдуманных событий. В share поздравь сама и отзовись на обиду. В connection заметь возможность сохранить ценное, если это уместно. При утрате только сочувствие. Без подведения итогов.";
  return { ...format, json_schema: { ...format.json_schema, schema: object({
    ...(memory && { person: { type: "string", description: "Две короткие дословные цитаты человека: о чём шла речь с самого начала и о ком речь сейчас. Отметь, чья реакция только предполагается. Не добавляй биографических фактов." } }),
    alreadySaid: { type: "string", description: "Что человек уже объяснил сам? Короткая цитата. Не продолжай её в reply." },
    ...(!memory && { wish: properties.wish }),
    move: { type: "string", enum: aims, description },
    ...companionReplyFormat.json_schema.schema.properties,
    reply: { type: "string", description: action },
    ...(!memory && { askInstead: properties.askInstead }),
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

// A single story with two sides needs one contribution. Give the author a
// separate place for the recap, before the actual turn, in the same request.
export const mixedMomentFormat = {
  type: "json_schema", json_schema: {
    name: "companion_mixed_moment", strict: true, schema: object({
      alreadyHeard: { type: "string", description: "Что известно из слов собеседника? Раздели, кто что сообщил, что лишь возможно и что уже произошло. Вопрос ассистента и осведомлённость человека не доказывают, что он что-то сделал. Оставь весь пересказ здесь." },
      ownJoy: { type: "string", enum: ["personal","already_shared","others","unclear"], description: "personal — из всей реплики ясно, что это радость самого человека. already_shared — вы уже порадовались вместе. others — радуются другие. unclear — значение реакции пока неизвестно. Приятное событие само по себе её не объясняет." },
      move: { type: "string", enum: ["respond", "ask", "normalize", "remember"], description: "remember — человек прощается с чем-то дорогим или делится воспоминанием. respond — твоя личная реакция или поддержка. ask — интерес к тому, о чём человек пока не рассказал. normalize — ответ на прямой упрёк к себе или сомнение в своих чувствах." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "От себя, без повтора alreadyHeard. Не достраивай промежуточные события и намерения. Если слова другого человека меняют картину, что они помогают заметить? Если поворот непонятен, спроси о нём без версии ответа. В remember выбери одну живую деталь, остальное уже прозвучало. В respond откликнись как подруга, при personal раздели радость. В normalize поясни одно, что человек упускает. Не доказывай ему то, в чём он и так уверен." },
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

// Keep the full journal contract for support turns that may contain new information.
// Identify the person in the account before composing a response about a keepsake.
// The recipient here is the user. Keep diary extraction, but there is no exercise to advance.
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
      person: { type: "string", description: "Для себя по словам человека: кто участвует в нынешнем событии, а кто только в воспоминании или воображаемом разговоре? Отметь, чья реакция лишь предполагается." },
      speechAct: { type: "string", enum: ["ask_about_person", "share_amusement", "offer_sympathy", "receive_story"], description: "Что уместно сейчас? При боли — участие, при общей шутке — улыбка, когда хочется поделиться — тёплый отклик. Если искренне интересно продолжение, допустим один вопрос. Уважай просьбу не расспрашивать." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Раздели с человеком то, что он чувствует сейчас. Проверь каждое действие по person. Если человек только представляет чью-то реакцию, не превращай её в совместное событие. Не намекай на контакт, если он невозможен. Подхвати юмор, если им делятся. При утрате не ищи утешительный плюс. В ask_about_person спроси о том, чего ещё не знаешь. Без толкования и пересказа." },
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
      acknowledgment: { ...nullableString, description: "При фактической ошибке коротко признай её без пересказа, при обиде извинись. Если человек просто прояснил, в чём дело, оставь null." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Твоя следующая реплика. Обращайся прямо к собеседнику. Если была только поправка, достаточно acknowledgment. На вопрос ответь по существу. Если прозвучала обида, отзовись на то, как с человеком обошлись. Пропусти пересказ и вывод о чувствах." },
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

// Choose the contribution first. The planner already located the user's words.
const conversationMove = { type: "string", enum: ["question", "response", "help", "normalize", "explain"],
  description: "Что добавить сейчас? response — разделить чувство или подхватить шутку. help — помочь по существу. normalize — только если человек сам удивлён своим чувством, винит себя за него или боится самой реакции. Если боится события, помоги с тем, что пугает, или уточни, чего именно опасается. explain — ответить, почему так бывает. question — уточнение или живой интерес к продолжению рассказа." };
const contribution = "В response дай свой отклик на новое, без повторения названных действий и своих прошлых слов. В question спроси о конкретном пробеле. В help покажи, как действовать, даже если то, чего человек боится, случится. В normalize и explain начни с одной возможной причины и покажи, как это работает. Деталь из разговора нужна только для прояснения связи. Если человек себя ругает, проверь, справедлив ли его критерий. Избегай общих выводов о совместимости чувств и догадок о чужих мыслях.";
// The writer can plan a missing contribution without re-describing the problem.
// Only the existing public reply field goes to the user.
export const firstSupportDirection = `Представь, что близкий человек написал тебе это в личку. Отзовись тепло и прямо, в его манере. Поддержи человека. Его догадка о себе или другом человеке может быть ошибочной. Начни сразу с того, что от себя можешь добавить. Собеседник только что написал свою историю — пропусти её целиком, включая пересказ чувств. Не начинай с «я слышу», «понимаю, как», «мне жаль, что», «похоже», «тяжело, когда». Нельзя заменять ответ общими словами про то, как трудно. Говори по-человечески, без метафор. Согрей участием, не давай разрешений на чувства и не спорь с тем, чего человек не утверждал. Если в тексте нет рода собеседника, обойдись без слов с родовым окончанием. Не выдавай за факты причины, намерения, чувства и исходы, которых он не называл. Не опровергай придуманное обвинение. О важном неизвестном спроси, второстепенное опусти.
Когда проблема уже понятна, возьми инициативу. Вместо общего вопроса дай ценный ответ прямо сейчас. Помоги опробовать один конкретный приём на его материале, объясни простыми словами, зачем он и как учесть главное препятствие. Если неясно, что делать, покажи на примере, с чего начать. Не сочиняй сообщения другим людям без просьбы. Если в чём-то себя обвиняет, проверь эту логику по его фактам. Если нужна деталь, которая действительно меняет помощь, тепло спроси именно о ней. В конце совета не добавляй вопрос для поддержания разговора.
Когда важнее участие, не учи. Утрату не надо решать. Прояви интерес к тому, кого не хватает. В ответ на обиду можно высказаться о самом поступке без догадок о мотивах. Поддержи радость, иронию или шутку в его тоне. Если просят выслушать, не предлагай решений. Условия безопасности и stop важнее всего.`;

export const openingSafety = `Безопасность важнее упражнения. При страхе последствий со стороны другого человека сначала выясни, безопасно ли сейчас. При сильных приступах боли проясни, что болит и как сейчас. При возможной физической причине нужна медицинская оценка, внезапная сильная физическая боль требует экстренной помощи. Не путай с болью утраты.`;

export const firstCardDirection = `Ты отвечаешь на первое личное сообщение. Как бы ты отозвалась на него, если бы тебе написал близкий человек? Сначала вырази участие живыми словами. При утрате уместно просто посочувствовать, при одиночестве предложить выслушать. Поддержи без пересказа, не приписывай человеку пол, вину или намерения.
Приём из guide нужен, только если он помогает прямо сейчас. Проверь, на чём основан совет и под силу ли он человеку. Когда просят помочь — покажи один выполнимый ход и объясни его смысл. Если для этого не хватает важного факта, мягко спроси.
${openingSafety}`;

export const complexCardDirection = `Ты отвечаешь на первое личное сообщение. Как бы ты отозвалась, если бы тебе написал близкий человек? Сначала вырази живое участие от себя. Тепло важнее формального вступления. Пропусти сводку событий, не угадывай пол, вину или намерения. Когда делятся тем, что дорого или больно, бывает достаточно откликнуться на этот момент.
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

// Separate the facts already given from what the speaker could still use.
// Both fields stay with the writer and never advance the card.
const exchangeContext = object({
  known: { type: "string", enum: ["answered", "partial", "new_direction", "story"], description: "Уже ответили, частично, сменили направление или просто делятся историей? Учитывай и то, что ясно косвенно." },
  missing: { ...nullableString, description: "Что человек хотел до твоего вопроса? С учётом ответа выбери один новый вклад, который ему сейчас пригодится. Не предлагай то, от чего человек сам отказался или что нарушит его границы. В обычной беседе это может быть живой интерес или шутка." },
});
const personalContribution = "Напиши от себя, как другу. Сначала собственный отклик на то, что дорого или больно, без пересказа. Если ещё нужна помощь, сделай конкретный шаг из missing. Защити то, что человек решил оставить при себе. Если помощь зависит от неизвестного, сначала уточни его и отложи совет. Если просто делятся, развей шутку или прояви интерес к тому, чем живёт человек. Не повторяй за ним существительные и глаголы, если без них смысл ясен. Без красивых обобщений.";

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
      : "Для себя, до 12 слов. Сначала опора — крошечный дословный фрагмент от человека. Затем твой вклад — чем поддержать сверх известного без догадок о человеке. Не цитируй опору в ответе." },
    ...props,
    [main]: { type: "string", description: help
      ? "Ответь тепло и по существу. Сделай выбранное в add полезным прямо в чате. Покажи как, с учётом того, что мешает. Известное не пересказывай. Не заканчивай проверочным вопросом."
      : card
      ? complex
        ? "Одна тёплая реплика. Обратись прямо к человеку. Если в add остался пробел, помоги с ним сейчас в рамках guide и stop. Не повторяй вступлением сказанное. Не предполагай, что человек уже пробовал или решил."
        : "Один цельный ответ для чата. Тепло отзовись и помоги по существу в рамках guide и stop. Никаких предположений о том, что человек уже пробовал или решил."
      : "Напиши цельную реплику. Начни сразу со своего вклада. Для утверждений о собеседнике используй только прямые свидетельства. Не возвращай его же слова под видом сочувствия. " +
      "Вопрос о том, что сложнее всего или что мешает, не нужен, если это уже видно. При необходимости объясни подробно, с чего начать. Не присваивай человеку пол и чужие решения." },
    usedCards: { type: "array", items: string, description: "Только реально выполненный в ответе приём. Сочувствие и совпадение темы недостаточны." },
  };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties, required: Object.keys(properties) } } };
}

// An emotional disclosure can also contain a real question. Keep both in
// one reply, regardless of which one the planner recognised first.
const openPoint = { ...nullableString, description: "Что ещё неизвестно? При конкретном опасении — какое сведение помогло бы проверить его. В личной истории — что тебе искренне интересно узнать о том, кто или что дорого собеседнику. Не перефразируй сказанное. Если уже ясно, человек заканчивает, просил только слушать или не хочет вопросов, null." };
function directReplyFormat(name: string, description: string, mode?: "options" | "answer" | "continuation" | "sharing" | "witness" | "listening") {
  return { type: "json_schema", json_schema: {
    name, strict: true, schema: object({
      ...((mode === "continuation" || mode === "witness") && { openPoint }),
      ...(mode === "answer" && { reflectionOnly: exchangeContext }),
      ...(mode === "answer" || mode === "continuation" || mode === "sharing" || mode === "witness" ? { move: conversationMove } : mode === "listening" ? {} :
        { alreadyHeard: { ...nullableString, description: "Что уже сказал сам человек? Без догадок и советов бота." } }),
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description },
      ...((mode === "continuation" || mode === "answer") && { recapTail: { ...nullableString, description: "Прочитай конец reply. Если последняя фраза только напоминает, что уже было, оценивает тяжесть или повторно подводит итог, скопируй последнее предложение с пунктуацией. Сохрани помощь, вопрос, обоснование и новую мысль. При одном предложении или полезном конце — null." } }),
      ...((mode === "options" || mode === "answer" || mode === "continuation") && { recapOpening: { ...nullableString, description: "Можно ли начать со второго предложения без потери помощи? Если первое только объясняет человеку его слова, повторяет результат или оценивает, как ему тяжело, скопируй сюда это предложение дословно. Сохрани самостоятельное сочувствие, новую мысль и необходимое обоснование — тогда null." } }),
    }),
  }} as const;
}

// The last exchange already contains the facts. Keep the continuation
// checks, without asking the writer to reconstruct the user's answer.
export const questionContinuationFormat = directReplyFormat("companion_follow_through",
  personalContribution, "answer");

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
  "В reply продолжи разговор с replyFocus. В question нужен только вопрос. В response скажи от себя что-то, чего ещё не звучало. В normalize объясни причину, а не совместимость чувств. Без советов наугад и повторного поздравления.", "sharing");;
export const personalPlanFormat = directReplyFormat("companion_own_plan",
  "Одно короткое пожелание от себя. Оставь сам план в alreadyHeard. Без вводного подтверждения, похвалы за выбор, советов, вопросов и итогов.");
export const discussOptionsFormat = directReplyFormat("companion_options",
  "Помоги человеку обдумать следующий шаг. Какой у него есть выбор, чем один подход может лучше подойти при его ограничениях? Только прямая речь к собеседнику, без образцов сообщений третьим лицам.", "options");
export const followThroughFormat = directReplyFormat("companion_follow_through",
  contribution + " Уточняй только то, на что ещё нет ответа. Прямое отрицание тоже ответ. Отделяй уже закрытые возможности от новых идей на будущее. Если человек сам нашёл вариант, отзовись на то, что он меняет. Обстоятельства чужого примера не становятся текущими фактами. Не повторяй свои прежние советы.", "continuation");
export const listenOnlyFormat = directReplyFormat("companion_listen_only",
  "Если человек себя ругает, бережно возрази. Если делится воспоминанием о близком, прояви интерес к нему. Не дописывай детали сцены. Не повторяй предметы и действия из рассказа. Вопрос, если уместен, задай сразу. Без выводов и советов. Уважай просьбу без вопросов.", "listening");
export const feedbackFormat = directReplyFormat("companion_feedback",
  "В ответ на оценку идеи скажи только о своей реакции от первого лица, как подруга в чате. Можно пожелать, чтобы идея пригодилась. Если человек просто уточнил, что думает, хватит короткого знака, что ты услышала. Не пиши, что он делает. Не побуждай действовать. Без вопросов.", "listening");
export const witnessFormat = directReplyFormat("companion_witness",
  contribution + " При простом рассказе не перечисляй факты. Иногда достаточно одного родного человеку слова. Одной-двух коротких фраз достаточно. Не объясняй человеку, что он чувствует или что ему можно чувствовать.", "witness");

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
    focusQuote: { type: "string", description: "Дословные слова человека, где он уже назвал, что именно его задело, или попросил конкретной помощи. Само событие, просто неловкость или сожаление этого не объясняют. Если неизвестно, пустая строка." },
    contactRequest: { type: "string", description: "Дословная просьба помочь примириться или подобрать слова. Сожаление, стыд и воспоминания сами по себе такой просьбы не содержат. Если просьбы нет, пустая строка." },
    focusQuestion: { type: "string", description: "При пустом focusQuote напиши всё сообщение Луны сюда. Один простой вопрос, связанный с его конкретной ситуацией. Если он колеблется перед действием, заинтересуйся тем, что его останавливает. Если уже ответил, уточняй только оставшийся пробел. Опусти вступление о состоянии человека. Успели ли они поговорить, обиделся ли другой и собирается ли рассказчик извиняться — вопросы следующего этапа. Если focusQuote заполнен, оставь пустым." },
    contactReply: { type: "string", description: "Лишь при подтверждённой просьбе о восстановлении контакта дай запрошенную помощь. Иначе пусто." },
    meaningQuestion: { type: "string", description: "Если в focusQuote назван чужой поступок, а что именно человек в нём увидел или чего испугался, ещё открыто: напиши сюда один короткий живой вопрос об этом. Спроси о его опыте, без догадки о другом человеке, без вступления. Если смысл уже назван, нужен просто отклик, разговор окончен или такой вопрос уже задавался, пустая строка." },
    nextTurn: { type: "string", description: "Считай focusQuote уже полученным ответом. Если назван поступок, а что в нём было так больно, ещё не ясно, можно спросить об этом конкретно. Если смысл уже ясен, добавь собственный бережный отклик или уместную перспективу. Выбери что-то одно. Не объясняй, что человека задело, и не повторяй свой прошлый вопрос. Без поручений и готовой речи для третьих лиц. При пустом focusQuote оставь поле пустым." },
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
