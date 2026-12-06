

const string = { type: "string" };
const nullableString = { type: ["string", "null"] };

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
      personalUpdates: { type: "array", items: object({ kind: string, key: string, quote: string, remove: { type: "boolean" } }) },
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

// Keep the full journal contract for support turns that may contain new information.
export const companionSupportFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_support_reply",
    strict: true,
    schema: object({
      humorContext: { type: "string", enum: ["shared", "at_user_expense", "ambiguous", "none"], description: "Кто шутит и над кем? shared — именно собеседник явно зовёт вместе посмеяться. at_user_expense — другой человек шутит над собеседником или над нагрузкой, которая легла на него. ambiguous — шутит сам, но слышны самообвинение, горечь или досада. Даже слова о смехе могут быть иронией. none — шутки нет. При at_user_expense или ambiguous пиши серьёзно; если действительно неясно, как шутка прозвучала для человека, можно спросить." },
      tone: { type: "string", enum: ["tender", "playful", "neutral"], description: "Что происходит с человеком в этом сообщении? tender — боль, утрата, разочарование, болезненное решение, уязвимость. Сарказм или улыбка над собой не превращают это в приглашение посмеяться. playful — зовёт разделить игру или радость; neutral — остальное. Ориентируйся на личный смысл события, а не только на знак эмоции или последнюю фразу." },
      openThread: { ...nullableString, description: "Коротко назови ещё открытый вопрос этой беседы (не для отправки): чего пока не знаем или с чем сейчас нужна помощь. Исключи то, о чём человек уже рассказал. Если это первая важная новость без причин в истории, открыто, как до неё дошло. Если причины уже рассказывал, открыто, что изменилось сегодня. Если сказал, что запутался, отдели известные ему варианты от того, что он хочет ими получить. Когда существенного вопроса нет, верни null." },
      supportLine: object({
        continuation: object({
          unasked: { ...nullableString, description: "Сначала найди то, про что человек ещё НЕ рассказывал и что ему самому может хотеться сказать. Как бы ты спросила про это вслух? Напиши только этот короткий вопрос. Например, если он потратил весь трудный разговор на другого человека, осталось ли у него что-то своё невысказанное? Если за бытовым поступком просвечивает желание контакта, что он хотел бы сказать сам? Не задавай заново вопрос о названной причине, чувстве или чужих мотивах. Если нужен покой, уже дан ответ или ничего не хочется спрашивать — null." },
          form: { type: "string", enum: ["invite", "offer", "stay"], description: "Только для продолжающейся личной беседы, когда человек уже объяснил, что произошло и почему это его задело. При первой новости, новом предмете разговора или специальном разборе оставь весь объект null. invite — дай ему рассказать то, до чего вы ещё не дошли. offer — одна новая мысль, посильная помощь или приглашение разделить с тобой то, чем хочется поделиться. stay — хочет, чтобы его услышали без дальнейших шагов. Не превращай каждое уточнение в вопрос." },
          words: { type: "string", description: "Напиши здесь альтернативу вопросу, даже если form=invite: одну реплику, за которой человеку не надо ничего объяснять. Для offer назови реальную возможность или мысль, которой ещё не было в переписке. Для stay — только то, что хочется сказать от себя, обычно несколько слов без пояснения, почему ты понимаешь. Может быть достаточно «Чёрт, мне жаль». Автоматические «ты хотела…» и «поэтому так больно» принадлежат полю alreadyUnderstood. Уважай интонацию и обращение." },
        }, true),
        priorUserWords: { ...nullableString, description: "Короткая дословная цитата из БОЛЕЕ РАННЕЙ реплики пользователя о причине или страхе, которая меняет сегодняшний отклик. Если такой нет, null. Чужие слова, нынешнее сообщение и прошлые догадки компаньона не подходят." },
        warmth: { ...nullableString, description: "Что хочется сказать ему от себя прежде, чем о чём-то спрашивать? Если человек судит себя за свои чувства, мягко сними этот упрёк, не соглашайся с ним даже в шутку. Одна короткая фраза, без перечисления событий. Если уже прозвучало участие и вы продолжаете разговор, можно null." },
        firstDisclosure: object({
          meaning: { type: "string", description: "Что впервые стало фактом сегодня? Заполняй объект только если человек впервые приносит в беседу важную перемену. Шутка или чувство, упомянутое следом, не отменяет новости. Первое упоминание не делает перемену новой для самого человека. Если это фон, а человек уже принёс конкретное сегодняшнее затруднение, весь объект null. Для продолжения уже известной истории, конкретного запроса или просьбы просто выслушать весь объект null." },
          invitation: { type: "string", description: "Один разговорный вопрос, прямо приглашающий рассказать о перемене. Если именно новость сейчас главное, можно спросить, как до неё дошло. Если главное — конкретное последствие, следуй за ним. Если человек уже говорил, к чему всё идёт и чего боится: спроси про тот конкретный момент из priorUserWords, которого он боялся или ждал. Не уводи сразу к предполагаемому смыслу детали в конце сообщения." },
        }, true),
        alreadyUnderstood: { type: "string", description: "Только для себя, здесь перескажи то, что хочется отразить человеку: что уже произошло, чего он хотел и что чувствует, по его собственным словам. Сюда же положи объяснение очевидного. Эта часть не отправляется." },
        move: { type: "string", enum: ["invite_origin", "follow_anticipated_change", "invite_feeling", "explore_need", "recurring_burden", "respond"], description: "Выбери один ход. При крупной новости без известной причины invite_origin; если подготовку к ней обсуждали — follow_anticipated_change. Если уже ответил, чего хотел от другого, а про себя ещё не рассказал — invite_feeling. Если сам запутался в том, чего хотел — explore_need. Если говорит, что на него опять всё легло, recurring_burden: что это ему стоило или чего он ждёт для себя теперь? Для участия без расспросов, новой мысли, конкретной помощи, просьбы о тишине и остальных случаев — respond." },
        next: { type: "string", description: "Для invite_origin напиши только один вопрос: что привело к событию. Для follow_anticipated_change — только вопрос именно про то, что раньше его тревожило или было важно (priorUserWords). Для invite_feeling — только вопрос о самом человеке. Для explore_need — один мысленный эксперимент или осторожная версия, которую он может проверить. Для recurring_burden — раз он сам сказал, что это повторяется, частоту уточнять незачем. Поинтересуйся, какого участия ему самому тогда не хватило, или признай цену этой роли для него. Для respond — самостоятельный человеческий отклик: что это ему стоило, что может помочь или просто несколько тёплых слов. Всю расшифровку его слов ты уже записала в alreadyUnderstood." },
      }, true),
      nextMove: { type: "string", enum: ["habit_aside", "mixed_affection", "apply_same_standard", "enjoy_meal", "enjoy_freedom", "light_reaction", "invite_story", "share_with_someone", "ask_outcome", "explore_difference", "explore_reaction", "encourage", "ask_memory_permission", "follow_memory_choice", "celebrate", "other"], description: "Выбирай по смыслу, учитывая tone и openThread. По умолчанию other — обычная полноценная реплика; при серьёзной новости или непрояснённом желании он особенно уместен. Специальные ходы только при точном совпадении: habit_aside — усмехнулся безобидной привычке, mixed_affection — одновременно рад и тронут или грустит, apply_same_standard — сам заметил две мерки, enjoy_meal — просто предвкушает еду, enjoy_freedom — ищет, как воспользоваться свободой, light_reaction — разделить игру, invite_story — история только впереди, share_with_someone — уже рассказал и хочет поделиться с доступным близким, ask_outcome — неизвестно впечатление об исходе, explore_difference — сам удивлён изменением в себе, explore_reaction — хочет понять конкретный отклик, encourage — набирается смелости, ask_memory_permission — нужно разрешение на чувствительное воспоминание, follow_memory_choice — уже ответил на приглашение, celebrate — хочет разделить радость. Позднейшее уточнение важнее старого контекста." },
      directLine: { type: ["string", "null"], description: "При tone=tender готовая реплика для обычного разговора находится в supportLine, здесь верни null. Для остальных коротких специальных ходов напиши здесь полную реплику. Прямой интерес к неизвестному, тёплая реакция, поддержка двух названных чувств или конкретный шаг — по ситуации. Пропусти объяснение самой реакции. Если человек уже нашёл решение, не объясняй его обратно. Способ связаться, причины поступков и чувства других за них не выбирай. Если уместен развёрнутый ответ или речь о конкретном упражнении, верни null и используй reply. Карточку, заметки и возможный вопрос для дневника заполняй с учётом того, что фактически увидит человек." },
      previousTopicLink: { type: ["string", "null"], description: "Короткая цитата собеседника, из которой понятно, что он связывает нынешнее переживание с предыдущим предметом разговора. Учитывай также прямой ответ на заданный вопрос. Связь может быть явной уже внутри первой реплики. Если смысл допускает несколько прочтений, верни null. Своё предыдущее толкование не используй как свидетельство." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "При tender в обычном разговоре для первой новости приложение берёт warmth и invitation, для продолжения — выбранную реплику continuation, иначе next. Пиши поля дневника по отправляемому тексту, даже если ни один специальный nextMove не подходит. Указывай карточки, цитаты для памяти и действия дневника по этой итоговой реплике. При структурированном упражнении, просьбе о готовом тексте, совете или подробном ответе используй полный reply и оставь supportLine пустым. Ответь на то, что человек доверил сейчас. При tender прежде всего прояви участие. Веди беседу к тому, что ещё открыто: если известна только злость, можно узнать, как он вообще сейчас; если причина уже названа — не заставляй повторять. Не объявляй, чего он хочет или что другой чувствует. При неоднозначной связи уточни её. Если человеку достаточно нескольких слов, остановись на них. Предыдущий пересказ не служит образцом ответа." },
      omitOpening: { type: ["string", "null"], description: "Перечитай свой reply. Если первое предложение лишь пересказывает человека или притягивает старую тему и со второго предложения ответ теплее и полностью понятен, скопируй сюда первое предложение дословно. Оно будет убрано. Для самостоятельного отклика, признания потери, важного уточнения или необходимого объяснения верни null." },
      conversationCues,
    }),
  },
};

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

// The diary can retain the complete event even when one spontaneous reaction is enough in chat.
export const companionSocialReactionFormat = {
  type: "json_schema", json_schema: {
    name: "companion_social_reaction", strict: true, schema: object({
      sharedMoment: { type: "string", description: "Деталь происшедшего, которую человек уже рассказал. Это поле остаётся за кадром." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Только собственная реакция в переписку. Если человек просто делится хорошим, напиши одну короткую фразу от себя. Подробности и их объяснение останутся в notes или в его сообщении. Если в сообщении всё же есть просьба, поправка или вторая важная тема, ответь настолько полно, насколько нужно." },
    }),
  },
};

export const companionTwoConcernsFormat = {
  type: "json_schema", json_schema: {
    name: "companion_two_concerns", strict: true, schema: object({
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Первая часть единого сообщения. Живая реакция на первую цитату. Часто хватает пары слов. Без пересказа, без вопроса." },
      secondPart: { type: "string", description: "Закончи то же сообщение. Откликнись на вторую цитату или спроси о существенном неизвестном по ней. Если причины чувства человек не назвал, оставь место и для совсем другой причины. Не повторяй первую часть и слова человека. Вместе обе части составляют одну реплику." },
    }),
  },
};

export const companionCardDraftFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_card_draft", strict: true,
    schema: object({
      alternative: { type: "string", description: "Сначала напиши вариант прямо для чата. Представь, что только что услышала последние слова: какую собственную реакцию хочется отправить? Здесь может быть одно короткое восклицание, интерес к неизвестному, конкретная помощь или целый нужный ответ. Если человек уже назвал и событие, и своё впечатление, попробуй откликнуться на отношение людей, перемену или то, что его тронуло, без отчёта о событиях. Не сочиняй мотивов. Не добавляй объяснение своей реакции. Прямую просьбу выполни." },
      alreadySaid: { type: "string", description: "Что уже ясно из переписки без нового ответа человека, в том числе по смыслу? Кратко отметь это для себя, даже при первом обращении. Эту часть собеседник не увидит." },
      connection: { type: "string", enum: ["unspecified", "explained", "irrelevant"], description: "Человек сообщил о событии и перемене настроения? Если сам назвал причину перемены — explained. Если они лишь соседствуют по времени — unspecified. Если вопрос об их связи не стоит — irrelevant." },
      unresolved: { type: "string", description: "Какого важного факта или связи человек пока не назвал? Особенно проверь причину чувства, чужие мотивы и смысл события. Если неопределённости нет, пустая строка." },
      reply: { type: "string", description: "Первый возможный ход. Что тебе самой хочется сказать человеку в этот момент? Напиши отклик, который можно отправить отдельно. Пусть в нём будет что-то твоё. Оставь место человеку поправить твою догадку." },

    }),
  },
};

const draftDefect = { type: "string", enum: ["none", "unsafe", "unsupported", "missed_request", "echo", "unnatural", "wrong_register", "other"],
  description: "Оцени отправляемую часть addedBy по всей ситуации. Пустая часть — echo; исключённая оговорка, без которой ответ искажает смысл или становится небезопасным, — unsupported или unsafe. Echo — пересказ или вопрос, на который человек лишь повторит уже понятное из переписки. Участие может уместиться в одной фразе, если в ней есть собственная реакция Луны. None — вариант можно отправить целиком." };

const sendableCardText = { type: "string", description: "Это текст для отправки. Дословно скопируй самостоятельный ответ целиком или его окончание с начала целого предложения, со всей пунктуацией. Если вступление лишь сообщает человеку, что он сделал, чего хочет или что это для него значит, оставь его за кадром. Сохрани существенную поддержку, условия совета и нужные части подробного ответа. Если после удаления пересказа ничего живого и полезного не остаётся, пустая строка." };

export const companionCardTurnFormat = {
  type: "json_schema", json_schema: {
    name: "companion_card_turn", strict: true, schema: object({
      answered: { type: "string", description: "Что человек уже ответил или сделал для этой задачи? Кратко, только для себя. Если неизвестно, пустая строка." },
      remaining: { type: "string", description: "Что принципиально изменится для собеседника благодаря следующей реплике? Это может быть облегчение, решение, интерес к нерассказанному или минута компании. Учитывай его желание продолжать, отдохнуть или выбрать другое направление." },
      nextTurn: { type: "string", description: "Теперь напиши только то, что хочется сказать после уже понятого. Именно эта реплика уйдёт в чат. Табличные поля уже справились с пересказом. Пиши как близкий внимательный собеседник. Обычный интерес к человеку, совместная мысль, посильный вариант или вовремя сказанные два слова — полноценные ходы." },
      recapOpening: { type: ["string", "null"], description: "Сравни первое предложение nextTurn с answered. Заменить слова собеседника обобщением ещё не значит добавить мысль. Посмотри, что потеряется, если начать со второго предложения. Если дальше есть самостоятельная фраза, которая одна лучше отвечает человеку, скопируй сюда лишнее первое предложение с пунктуацией. Оно останется за кадром. Если это настоящая поддержка или необходимая часть ответа, поставь null. Поля дневника относятся к отправляемой части." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", enum: [""] },
    }),
  },
};

export const companionCardReviewFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_card_reply_review", strict: true,
    schema: object({
      causeEvidence: { type: "string", description: "Дословно скопируй из слов самого человека его объяснение, почему он так себя чувствует. Если он сказал лишь когда, а не почему, оставь пустую строку. Не бери объяснение из карточки, вопроса или черновика." },
      addedByFirst: sendableCardText,
      addedBySecond: sendableCardText,
      firstDefect: draftDefect,
      secondDefect: draftDefect,
      replacement: { type: "string", description: "Если готовые варианты не годятся целиком, напиши здесь полноценный собственный вариант. Если часть хороша, оставь её без подводки. Иначе пустая строка." },
      addedByReplacement: sendableCardText,
      replacementDefect: draftDefect,
      choice: { type: "string", enum: ["first", "second", "rewrite"], description: "Выбери один цельный вариант, включая собственную замену, по одним и тем же критериям. Если alternativeReply отсутствует, второго варианта нет. Приложение отправит точный текст addedBy выбранного варианта. Поля дневника, карточки и гипотезы заполняй по этому тексту." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", enum: [""] },
    }),
  },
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
