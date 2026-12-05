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
      reply: { type: "string", description: "Готовая реплика для чата по-русски. Когда делятся личным, покажи, чем для человека важна эта конкретная мелочь или что ему хотелось услышать. При просьбе о помощи помоги по существу. Первая фраза — отклик, а пересказ можно пропустить. Подробности для дневника вынеси в notes." },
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
          meaning: { type: "string", description: "Что впервые стало фактом сегодня? Заполняй объект только если человек впервые приносит в беседу важную перемену. Шутка или чувство, упомянутое следом, не отменяет новости. Для продолжения уже известной истории, конкретного запроса или просьбы просто выслушать весь объект null." },
          invitation: { type: "string", description: "Один разговорный вопрос, прямо приглашающий рассказать о перемене. Если её не обсуждали: о том, как до неё дошло. Если человек уже говорил, к чему всё идёт и чего боится: спроси про тот конкретный момент из priorUserWords, которого он боялся или ждал. Не уводи сразу к предполагаемому смыслу детали в конце сообщения." },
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

// Decide on the actual visible text before extracting notes or quoting a reply for recall.
export const companionBreakupFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_breakup_reply", strict: true,
    schema: object({
      relationshipTurn: object({
        meaningEvidence: { ...nullableString, description: "Дословная цитата из слов собеседника: что ИЗМЕНИЛОСЬ БЫ ДЛЯ НЕГО, если бы желание сбылось, или как он уже решил провести день. Хотеть, чтобы бывший скучал, пожалел или заметил, в том числе «побыть той, по кому скучают», — это само желание. Если знаем только его, здесь null." },
        effectQuestion: { ...nullableString, description: "Если желанный отклик назван, а meaningEvidence пусто, задай один простой вопрос. Пример: «А если бы ты точно знала, что он скучает, что бы для тебя изменилось?» Подставь реальный отклик и нужное обращение. Вопрос о том, чего ещё он хочет увидеть или что хочет унести из встречи, не подходит. В остальных случаях null." },
        stage: { type: "string", enum: ["admission", "wish_unknown", "wish_known", "meaning_known", "other"], description: "admission — впервые стыдно признаться именно в безобидном чувстве или желании. Если стыд относится к поступку, затронувшему другого человека, или это неясно, other. Если стыд уже принят, выбери следующий подходящий ход. wish_unknown — что собеседник ждёт от встречи, пока неизвестно. wish_known — своими словами уже назвал желанный отклик, а что тот изменил бы ещё открыто. meaning_known — назвал и отклик, и зачем он нужен. Если хочет сменить тему, просит конкретную помощь, просто выговориться или не хочет вопросов — other." },
        words: { ...nullableString, description: "Готовая реплика для выбранного шага. При admission хватит «Ничего стыдного тут не вижу». При wish_unknown спроси, что хотелось бы сказать или услышать при воображаемой встрече. При wish_known один вопрос о том, что изменилось бы лично для собеседника, если бы он получил именно этот отклик. Начни с самого вопроса. При meaning_known подхвати его сегодняшнее желание или просто побудь рядом. Учитывай род и обращение. При other верни null и используй обычный ответ." },
      }),
      ...companionSupportFormat.json_schema.schema.properties,
    }),
  },
} as const;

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
