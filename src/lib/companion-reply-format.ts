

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

// A single story with two sides needs one contribution. Give the author a
// separate place for the recap, before the actual turn, in the same request.
export const mixedMomentFormat = {
  type: "json_schema", json_schema: {
    name: "companion_mixed_moment", strict: true, schema: object({
      alreadyHeard: { type: "string", description: "Кто что сделал и как отреагировал? Различай действующих лиц. Пересказ целиком остаётся здесь." },
      ownJoy: { type: "string", enum: ["personal","already_shared","others","unclear"], description: "personal — из всей реплики ясно, что это радость самого человека. already_shared — вы уже порадовались вместе. others — радуются другие. unclear — значение реакции пока неизвестно. Приятное событие само по себе её не объясняет." },
      move: { type: "string", enum: ["respond", "ask", "normalize", "remember"], description: "remember — человек прощается с чем-то дорогим или делится воспоминанием. respond — твоя личная реакция или поддержка. ask — интерес к тому, о чём человек пока не рассказал. normalize — ответ на прямой упрёк к себе или сомнение в своих чувствах." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "От себя, без повтора alreadyHeard. Если поворот непонятен, спроси о нём без версии ответа. В remember выбери одну живую деталь, остальное уже прозвучало. В respond откликнись как подруга, при personal раздели радость. В normalize поясни одно, что человек упускает. Не доказывай ему то, в чём он и так уверен." },
    }),
  },
} as const;

// Follow the other person's response, whether welcome or disappointing.
export const supportFollowUpFormat = {
  type: "json_schema", json_schema: {
    name: "companion_support_follow_up", strict: true, schema: object({
      person: { type:"string", description:"О чьём отклике говорит собеседник? Не приписывай этому человеку намерений." },
      alreadySaid: { ...nullableString, description:"Кратко собери сюда весь пересказ ситуации и всё, что ты уже говорила человеку." },
      wish: { ...nullableString, description:"Какая реакция была важна собеседнику? Дословная цитата из его слов, включая то, чего ему не хватило. Если неизвестно, null." },
      move: { type:"string", enum:["respond","normalize"], description:"Личный отклик или пояснение при явном сомнении в своей реакции." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type:"string", description:"Начни прямо с собственного отношения к поступку. В respond одна живая фраза. Опусти вступление о том, как собеседник себя чувствует и чего он хотел. Если это уже обсуждали, лучше спросить о том, что теперь ему хочется с этим делать. В normalize объясни, что он мог упустить, если действительно себя винит." },
      askInstead: { ...nullableString, description:"Если wish неизвестно и человеку есть о чём рассказать, один естественный вопрос о том, что между ними осталось непонятным. Иначе null." },
    }),
  },
} as const;

// Keep the full journal contract for support turns that may contain new information.
// Identify the person in the account before composing a response about a keepsake.
export const companionPersonalMemoryFormat = {
  type: "json_schema", json_schema: {
    name: "companion_shared_memory", strict: true, schema: object({
      person: { type: "string", description: "Имя или обозначение близкого из переписки." },
      speechAct: { type: "string", enum: ["ask_about_person", "share_amusement", "offer_sympathy", "receive_story"], description: "Что уместно сейчас? При боли — участие, при общей шутке — улыбка, когда хочется поделиться — тёплый отклик. Если искренне интересно продолжение, допустим один вопрос. Уважай просьбу не расспрашивать." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Отзовись по-человечески. Для ask_about_person убедись, что в истории ещё нет ответа. Прояви интерес к продолжению или исключению, не проси назвать уже описанную привычку. Без предположений о том, что люди делали или чувствовали. Если это смешно, подхвати шутку или улыбнись. Не пересказывай её другими словами. Не пересказывай сцену, не подводи итог о её смысле." },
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
      correctedFact: { type: "string", description: "Дословная цитата из текущих слов человека с новым фактом, для внутреннего контекста." },
      previousClaim: { ...nullableString, description: "Дословная цитата из предыдущей реплики бота, где он приписал человеку оспоренный факт, в том числе в предпосылке вопроса. Вопрос, выясняющий, верна ли версия, сам этого не утверждает. Для обычного уточнения — null." },
      acknowledgment: { ...nullableString, description: "Только при подтверждённом промахе. Признай его в одной короткой разговорной фразе. Мелкую путаницу можно признать с улыбкой. При обиде извинись прямо. Без перечисления перепутанных фактов. Иначе null." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Ответ на то, что сейчас важно человеку. Если он только поправил тебя и acknowledgment уже всё говорит, оставь reply пустым. Если есть просьба, вопрос или переживание, обязательно откликнись на него. Извинение остаётся в acknowledgment." },
      echoedOpening: { ...nullableString, description: "Прочти первое предложение reply. Если оно лишь повторяет correctedFact или объясняет человеку его собственные слова и дальше есть самостоятельный отклик, скопируй это предложение дословно. Для самостоятельной помощи, участия, вопроса или новой мысли — null." },
    }),
  },
};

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
  description: "Что добавить сейчас? response — разделить чувство или подхватить шутку. help — помочь по существу. normalize — только если человек сам удивлён своим чувством, винит себя за него или боится самой реакции. Если боится события, помоги с тем, что пугает, или уточни, чего именно опасается. explain — ответить, почему так бывает. question — уточнение при существенной неясности." };
const contribution = "В response и question сразу твоя реакция или точный вопрос. Оставь за кадром известные факты и чувства. В help покажи, как действовать, даже если то, чего человек боится, случится. В normalize и explain на конкретных деталях покажи, почему так бывает. Не ограничивайся утверждением, что два чувства совместимы. По проявлениям эмоции не решай, что именно человек чувствовал.";
function directReplyFormat(name: string, description: string, mode?: "options" | "continuation" | "sharing" | "listening") {
  return { type: "json_schema", json_schema: {
    name, strict: true, schema: object({
      ...(mode === "continuation" || mode === "sharing" ? { move: conversationMove } : mode === "listening" ? {} :
        { alreadyHeard: { ...nullableString, description: "Что уже сказал сам человек? Без догадок и советов бота." } }),
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description },
      ...(mode === "continuation" && { recapTail: { ...nullableString, description: "Прочитай конец reply. Если последняя фраза только напоминает, что уже было, оценивает тяжесть или повторно подводит итог, скопируй последнее предложение с пунктуацией. Сохрани помощь, вопрос, обоснование и новую мысль. При одном предложении или полезном конце — null." } }),
      ...((mode === "options" || mode === "continuation") && { recapOpening: { ...nullableString, description: "Можно ли начать со второго предложения без потери помощи? Если первое только объясняет человеку его слова, повторяет результат или оценивает, как ему тяжело, скопируй сюда это предложение дословно. Сохрани самостоятельное сочувствие, новую мысль и необходимое обоснование — тогда null." } }),
    }),
  }} as const;
}

export const focusedFeelingFormat = directReplyFormat("companion_focused_feeling",
  "В reply продолжи разговор с replyFocus. В question нужен только вопрос. В response скажи от себя что-то, чего ещё не звучало. В normalize объясни причину, а не совместимость чувств. Без советов наугад и повторного поздравления.", "sharing");;
export const personalPlanFormat = directReplyFormat("companion_own_plan",
  "Одно короткое пожелание от себя. Оставь сам план в alreadyHeard. Без вводного подтверждения, похвалы за выбор, советов, вопросов и итогов.");
export const discussOptionsFormat = directReplyFormat("companion_options",
  "Помоги человеку обдумать следующий шаг. Какой у него есть выбор, чем один подход может лучше подойти при его ограничениях? Только прямая речь к собеседнику, без образцов сообщений третьим лицам.", "options");
export const followThroughFormat = directReplyFormat("companion_follow_through",
  contribution + " Уточняй только нынешнюю ситуацию. Обстоятельства чужого примера не становятся текущими фактами. Не повторяй свои прежние советы.", "continuation");
export const listenOnlyFormat = directReplyFormat("companion_listen_only",
  "Если человек себя ругает, бережно возрази. Если делится воспоминанием о близком, прояви интерес к нему. Не дописывай детали сцены. Не повторяй предметы и действия из рассказа. Вопрос, если уместен, задай сразу. Без выводов и советов. Уважай просьбу без вопросов.", "listening");
export const feedbackFormat = directReplyFormat("companion_feedback",
  "В ответ на оценку идеи скажи только о своей реакции от первого лица, как подруга в чате. Можно пожелать, чтобы идея пригодилась. Если человек просто уточнил, что думает, хватит короткого знака, что ты услышала. Не пиши, что он делает. Не побуждай действовать. Без вопросов.", "listening");
export const witnessFormat = directReplyFormat("companion_witness",
  contribution + " При простом рассказе не повторяй существительные и глаголы из сообщения. Одной-двух коротких фраз достаточно. Не объясняй человеку, что он чувствует или что ему можно чувствовать.", "sharing");

// Keep the cost of switching private. If it is unknown the writer has a reason to ask;
// when it is known, the reply can address it without prescribing the activity again.
export const companionActivityBarrierFormat = {
  type: "json_schema", json_schema: {
    name: "companion_activity_barrier", strict: true, schema: object({
      possibleLoss: { ...nullableString, description: "Что человек боится упустить, потерять или вызвать, если сейчас переключится? Только уже установленное его словами. Из описания действий, молчания других и общего чувства ответ не следует. Если неизвестно, null." },
      ...companionEverydayFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Если possibleLoss пусто, задай один простой вопрос о том, чего человек ждёт или опасается. Если уже известно, помоги с этим конкретным риском или ответь на его просьбу. Он уже знает, куда хочет пойти. Совет просто пойти или отложить то, от чего не получается оторваться, бесполезен." },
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
      listenerWords: { type: "string", description: "Твоя собственная реакция в переписку. Одно самостоятельное утверждение, пожелание или восклицание без вопроса. Факты из alreadyHeard собеседник помнит. Если человек сам себя судит или думает, что кому-то мешает, дай ему одну другую точку зрения, которую можно проверить по известным обстоятельствам. Чем он вправе распорядиться? Какой выбор у него уже есть? Это вопросы для автора, не для собеседника. Если в знакомой ему ситуации правда есть ограничение, не отмахивайся от него. Когда повода для совета нет, дай услышать твоё отношение к тому, чем он делится. Не подшучивай над заминкой, пока сам человек не показал, что ему смешно. Если просто следишь за историей, нескольких слов достаточно." },
      clarification: object({
        quote: { type: "string", description: "Дословные слова из текущего сообщения, которые важно уточнить, чтобы помочь. Любопытства или короткого сообщения недостаточно. Если от ответа ничего не зависит, весь объект null." },
        consequence: { type: "string", description: "Почему разные прочтения изменят твою помощь именно сейчас? Если человек рассказал, чего ждал или боялся, а исход ещё неизвестен, важно услышать, как вышло на деле, прежде чем поздравлять или утешать." },
        question: { type: "string", description: "Один разговорный вопрос для этого уточнения." },
      }, true),
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Только то, что ты сама хочешь привнести, прочитав alreadyHeard. Напиши короткую самостоятельную реплику. Усилие можно оценить тепло и прямо, не перечисляя, что человек сделал до и после. Если тебя чем-то тронул рассказ, вырази это. Если рассказ только начался, дай почувствовать интерес, оставь автору возможность самому выбрать следующую деталь. Напиши здесь свою реакцию, которую можно отправить отдельно без вопроса. Если нужно уточнение, оно идёт отдельно в clarification.question. Поля дневника относятся к текущему сообщению. Чужой пример и пример из карточки остаются за кадром." },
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
    focusQuestion: { type: "string", description: "При пустом focusQuote напиши всё сообщение Луны сюда. Отзовись по-человечески и задай один открытый вопрос о том, что до сих пор цепляет самого рассказчика в этом эпизоде. Успели ли они поговорить, обиделся ли другой и собирается ли рассказчик извиняться — вопросы следующего этапа. Если focusQuote заполнен, оставь пустым." },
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
