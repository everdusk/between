const string = { type: "string" };
const nullableString = { type: ["string", "null"] };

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
        description: "Редкий необязательный жест после полноценного ответа словами. Оцени, что чувствует сам человек и чего он хочет сейчас, по всему контексту. hooray — искренне радуется своей новости, в том числе когда в шутку объявляет о плане, который уже осуществляет. Если главная новость — решился, выбери hooray. Прежняя шутка не повод для giggle, если сейчас человек делится неловкостью. giggle — сам игриво шутит и предлагает посмеяться вместе. heart — в уязвимый момент хочет тепла или поддержки. Если нет ясного повода, есть сарказм, смех сквозь боль, острый кризис, просьба об инструкции, упражнении или ответе без стикеров, верни null. Приложение само ограничит частоту. Не описывай стикер в тексте.",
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
      nextMove: { type: "string", enum: ["enjoy_meal", "enjoy_freedom", "light_reaction", "invite_story", "share_with_someone", "ask_outcome", "explore_difference", "explore_reaction", "encourage", "ask_memory_permission", "follow_memory_choice", "celebrate", "other"], description: "Выбери ход по тому, что нового в последней реплике. enjoy_meal — человек просто предвкушает еду, которую вот-вот приготовит или съест в своё удовольствие. Этого повода достаточно для короткого пожелания; прежняя грусть не обязывает добавлять психологическое объяснение. Если в текущих словах есть тревога, вина из-за еды, вопрос или просьба о помощи, выбери другой ход. enjoy_freedom — радуется возможности решать по-своему и ещё не выбрал, как ею воспользоваться: подбрось один маленький приятный вариант. light_reaction — первая шутка или маленькое удовольствие, которое уже случилось. После нескольких бытовых деталей об одной долгожданной перемене выбери ask_outcome, если чувства о ней ещё не обсуждали; не шути второй раз подряд. Если человек подтвердил радость и только привыкает к свободе выбора, выбирай enjoy_freedom раньше celebrate. ask_outcome — событие уже произошло, но ещё неясно, каково это для человека. Если после долгожданной перемены он делится бытовыми наблюдениями, спроси про саму перемену. explore_difference — сам удивлён изменению в своих чувствах или возможностях; бытовая привычка по инерции сюда не относится. explore_reaction — в знакомой ситуации его вдруг что-то задело. invite_story — хочет поделиться, но пока не рассказал, что случилось. share_with_someone — историю УЖЕ рассказал, и хотел бы ею поделиться с конкретным близким, с которым теперь не видится как раньше. Если человек сам подумал написать, подхвати готовую идею одной фразой, например началом сообщения. Не пересказывай его озарение. Пропусти при отказе писать, договорённости о паузе, утрате, небезопасном контакте, просьбе просто послушать или если ты уже предложила написать. encourage — набирается смелости; celebrate — радуется новости. ask_memory_permission — неожиданно всплыло чувствительное воспоминание о детстве, разрешения разбирать его ещё нет. follow_memory_choice — уже согласился, отказался или сам попросил поговорить о прошлом. При обычной ностальгии, опасности или явном запросе без вопросов — other." },
      directLine: { type: ["string", "null"], description: "Для enjoy_freedom предложи свежую возможность, о которой ещё не говорили. Например, если речь о жизни одной, можно долго нежиться в ванне или оставить чашку в раковине до завтра. Не возвращай его к знакомому предмету быта. Короткий самостоятельный ответ для enjoy_freedom, light_reaction, invite_story, share_with_someone, ask_outcome, explore_difference, explore_reaction, encourage или celebrate. Для light_reaction напиши только шутку или пожелание, обычно 3–9 слов. Например, на пропажу при переезде «Надеюсь, чайник не укатил вместе с коробками 😄», на поздний ужин «Приятного аппетита!». Ни вводной фразы, ни вопроса следом. Для invite_story достаточно «Рассказывай, что там случилось?». Если история ещё впереди — просто пригласи рассказать её тебе. Если уже прозвучала и хочется разделить её с близким, предложи это мимоходом. При домысле о том, что сообщение помешает, оставь решение, когда читать и отвечать, адресату. Если человек уже сам предложил написать, подхвати идею без пересказа того, как он к ней пришёл. На долгожданную перемену можно спросить, есть ли пока радость, и принять любой ответ. Если радость есть — подхвати, что теперь можно себе позволить. Если грустно — останься с этим. Не расшифровывай бытовую деталь как психологический символ. При неловкости можно спросить, что задело, без смешка; при явном неожиданном отличии спроси, что изменилось. На смелое желание достаточно восклицания; на радостный план — пожелания удачи. Верни null для других ходов, при просьбе о развёрнутом ответе или если здесь требуется практическая помощь." },
      previousTopicLink: { type: ["string", "null"], description: "Короткая цитата собеседника, из которой понятно, что он связывает нынешнее переживание с предыдущим предметом разговора. Учитывай также прямой ответ на заданный вопрос. Связь может быть явной уже внутри первой реплики. Если смысл допускает несколько прочтений, верни null. Своё предыдущее толкование не используй как свидетельство." },
      ...companionReplyFormat.json_schema.schema.properties,
      reply: { type: "string", description: "Сразу сделай выбранный ход. Для explore_difference сразу спроси о разнице. Для ask_outcome спроси о впечатлении. Для celebrate порадуйся или пожелай удачи. Начни с того места, где появляются твои собственные слова. Вводное предложение про то, что человек уже знает, оставь за кадром. Видео в чате ты не видишь; отвечай только на его описание. В лёгкой беседе подхвати одну деталь, как если бы друг прислал фото: любопытство, игра или маленькое пожелание уместны. При признании в тревоге можно мягко спросить о начале или о том, что сейчас происходит, дать место неопределённости. Если previousTopicLink пуст и непонятно, связано ли чувство с только что упомянутой вещью, начни сразу с короткого вопроса об одной детали, спроси нейтрально «Это как-то с … связано или повод другой?», подставив одну деталь обычным разговорным словом. Приглашение рассказать может добавить тепла. Пропусти вступление с пересказом. Соблюдай просьбы обойтись без вопросов. Если связь ясна, используй её для следующего шага. Не повторяй одно чувство в сочувствии и сразу же в вопросе." },
      omitOpening: { type: ["string", "null"], description: "Перечитай свой reply. Если первое предложение лишь пересказывает человека или притягивает старую тему и со второго предложения ответ теплее и полностью понятен, скопируй сюда первое предложение дословно. Оно будет убрано. Для самостоятельного отклика, признания потери, важного уточнения или необходимого объяснения верни null." },
      conversationCues,
    }),
  },
};

// Decide on the actual visible text before extracting notes or quoting a reply for recall.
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
