import { bareCompanionAcknowledgment } from "./companion-prose";
import { asksForExplanation, brokenCompanionReply } from "./companion-reply";
import { companionReplyFormat, continuedJoyFormat } from "./companion-reply-format";
import { asksForChatReply, deliveredSafetyQuestion, keepSafetyInstructions } from "./companion-safety";
import type { ConversationTurn } from "./companion-turn";
import type { TrialFocus } from "./companion-trial-topics";

// Use the last disclosure to choose the contribution. The words of the
// person stay in the conversation, never in the instruction.
export function trialDirection(focus: TrialFocus["kind"], closing: boolean) {
  const task = {
    share_loss: "Если скучает, прояви интерес к тому, кого или чего ему недостаёт. Не предлагай себя взамен. При помехе откликнись на неё вместо шутки." + (closing ? "" : " Если же привычное доступно, но перестало радовать и так во многом, разберись с переменой в самочувствии. Это больше, чем рассказ о занятии. Уточни, как давно это длится или что ещё изменилось. Без диагноза."),
    missing_information: "Отличи желание узнать от надежды. Если человек просто делится надеждой, поддержи её без прогноза. Если неизвестность мучает или мешает решить, помоги отделить догадку от факта и подскажи, у кого и что можно выяснить. При отказе, запрете на контакт или риске уважай границу, не советуй обращаться.",
    feared_outcome: !closing
      ? "Учитывай, как изменился смысл ситуации за разговор. Что в нём страшно самому человеку и что из-за этого ему трудно? Помоги с этим. Не предсказывай чужую реакцию. При риске прежде всего безопасность."
      : "Дай конкретную опору на случай, которого человек боится. Покажи, что ты понимаешь, как тяжело может быть в этот момент. Не гадай за других и не комментируй свою способность предсказывать будущее. Отделяй страх возможной боли от того, что уже происходит. При признаках риска соблюдай правила безопасности.",
    chosen_goal: "Используй userGoal как ориентир. Человек уже выбрал, чего хочет для себя. Помоги вернуться к этому, не проси выбирать заново или анализировать себя. Покажи, как ослабить помеху и что приятное или полезное сделать вместо привычного действия. Говори глаголами про конкретные действия человека, не называй их терминами из карточки.",
  }[focus];
  return "\nСразу сделай свой вклад без пересказа и выводов о чувствах за человека. " + task + (closing && focus !== "share_loss"
    ? " В reply коротко поддержи. В openNeed укажи актуальную трудность, в takeaway дай саму помощь." : "");
}

// Compact writers plan before they speak. Reuse their existing field to
// plan an actual contribution instead of summarising the speaker again.
export function withTrialFocus<T extends { json_schema: { schema: { properties: object } } }>(
  format: T, kind: TrialFocus["kind"] | undefined,
) {
  if (!kind) return format;
  const { schema } = format.json_schema;
  const props = schema.properties;
  const field = "openPoint" in props ? "openPoint" : "remaining" in props ? "remaining"
    : kind === "feared_outcome" && "reflectionOnly" in props && "observation" in props ? "observation" : undefined;
  if (!field) return format;
  // In clarification-only formats the gap holds alternatives for a question.
  const moves = Reflect.get(props, "move")?.enum as string[] | undefined;
  if (kind === "feared_outcome" && !moves?.includes("help")) {
    // The personal writer has no help move. A feared reaction is evidence
    // about the speaker's concern, not a commission to prepare a message.
    if (!("focus" in props) || field !== "openPoint" || !moves?.includes("question") || !moves.includes("response")) return format;
    const slot = Reflect.get(props, field);
    if (slot?.type !== "string" || slot.enum) return format;
    const properties = { ...props, openPoint: { ...slot, description:
      "Чего человек боится за себя? Если ждёт определённой реакции другого, что о ней знает и что предполагает? Если это важно и неизвестно, выбери question. Если тревожит собственная перемена, оставайся с ней. Без советов о том, что сказать." } };
    const reply = Reflect.get(props, "reply");
    if (reply?.type === "string" && !reply.enum) {
      Reflect.set(properties, "reply", { ...reply, description:
        "При question спроси об одном неизвестном без подводки. При response покажи, что в фактах меняет пугающий прогноз и почему. Если в goal есть желание, учти его без повтора. При null не додумывай цель или препятствие. Не обещай чужой реакции и не составляй реплики. При опасности сначала защита." });
    }
    return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
  }
  const source = Reflect.get(props, field);
  if (source?.enum || !(source?.type === "string" || (Array.isArray(source?.type) && source.type.includes("string")))) return format;
  const description = {
    missing_information: "Какого факта не хватает самому человеку для решения? Если он просто надеется на возможность, ему может быть достаточно поддержки.",
    feared_outcome: "От чего человеку станет легче именно с названной им помехой? Если обычный шаг теперь даётся тяжело, укажи, что изменилось и какую связь можно проверить. Если прямо просит инструкцию, учти условия задачи.",
    share_loss: "Что именно исчезло из привычной жизни человека? Оставь факты здесь. В видимом ответе поделись своим откликом на то, чем это было дорого.",
    chosen_goal: "Что мешает вернуться к цели человека? В ответе помоги обойти помеху с учётом уже названных ограничений.",
  }[kind];
  const properties = { ...props, [field]: { ...source, description } };
  if (kind === "feared_outcome") {
    const key = "nextTurn" in props ? "nextTurn" : "reply";
    const line = Reflect.get(props, key);
    if (line?.type === "string" && !line.enum) {
      Reflect.set(properties, key, { ...line, description: (line.description ?? "") +
        (moves?.includes("explain") ? " При help или explain" : " При help") + " используй мысль из " + field + ". Свяжи её с тем, что произошло раньше. При прямой просьбе сразу помоги по делу." });
    }
  }
  // The card writer has its own output slot. A gap in our knowledge
  // isn't always a problem the speaker wants to investigate.
  if (kind === "missing_information" && "nextTurn" in props) {
    const output = Reflect.get(props, "nextTurn") as { type?: string };
    if (output?.type === "string") {
      Reflect.set(properties, "nextTurn", { ...output, description:
        "Человек сам хочет что-то выяснить или делится надеждой? Если хочет выяснить, подскажи, как это сделать с уважением к чужим границам. Если надеется на возможность, поддержи её или поинтересуйся его желанием. Не сообщай человеку вывод из remaining. Только твоя реплика." });
    }
  }
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}

// Balance before delivery, including the answer being written. Do not put
// commercial details in conversation history or treat a limit as recovery.
export const trialVoice = `
Ты говоришь с человеком лично. Что он решился тебе сказать именно сейчас, чего ждёт от тебя и что уже понял сам? Ответь на это своими словами. Если поменять человека и обстоятельства, твой отклик должен потерять смысл.
Откликайся на живой момент. Бывает, что в хорошей новости вдруг особенно не хватает близкого, а за шуткой слышен стыд. Если не уверена в смысле, оставь человеку возможность поправить тебя. Не придумывай связей между деталями. Историю оставь для дневника.
Следи за переменами тона. Улыбнись вместе, если он сам явно улыбается. Самоирония в тяжёлый момент ещё не повод смеяться. Когда стало легче, заметь, что важное осталось без отклика, в том числе радость или усилие, которое некому было разделить. Не возвращай то, что попросили оставить.
Уместно объяснить чувство, когда это отвечает на мучающий человека вопрос или снимает самообвинение. Покажи, на чём это видно именно у него. Не выдавай разрешений на чувства, не обещай результат. Пиши так, как это прозвучит в переписке, без отчёта о собеседнике.`;

export function trialPace(remaining: number | undefined, turn?: ConversationTurn, afterQuestion = false, canAsk = true, exploringReaction = false) {
  if (!remaining || remaining <= 1) return "";
  if (turn?.acceptsBoundary || turn?.worsening || turn?.step === "listen") return "\nУважай границы. Не давай заданий и советов.";
  if (turn?.need === "connect" && (turn.moment === "joy" || turn.moment === "enjoy_together")) {
    if (afterQuestion) {
      return "\nЧто ответ прояснил о прежнем переживании? Если за улыбкой выяснилось, что было тяжело, откликнись на это. Когда вместе радуетесь или шутите, подхвати развязку. Без пересказа и повторного поздравления." +
        (turn.noQuestions || !canAsk ? " Сейчас без вопросов." : " Тебе уже рассказали развязку? Тогда просто отзовись. Спроси, если самое интересное ещё впереди.");
    }
    return "\nЧеловек делится с тобой. Заметь развязку. Смешная история уже удалась рассказчику. Хватит живой реакции на поступок. Продолжай игру, когда тебя в неё зовут. Без пересказа, повторного поздравления и морали. Вопрос, предложение и намерение ещё не означают, что что-то произошло.";
  }
  if (turn?.need === "connect" || turn?.need === "chat") {
    if (afterQuestion) {
      return "\nЧто прояснилось из ответа человека, а что пока неизвестно? При неоднозначном тоне сверь последнюю фразу со всей историей. Скобка может быть иронией. Не спеши поздравлять, утешать или прощаться. Не повторяй уже сказанное." +
        (turn.noQuestions || !canAsk ? " Сейчас без вопросов." : " Если от недостающего факта зависит смысл истории или помощь, задай один следующий вопрос. Узнай, чего человеку хочется и что мешает. Не спрашивай то, на что уже ответили.");
    }
    return "\nОтветь только тем, что ты добавляешь. Начни сразу со своего вклада. Пропусти вводную о том, что случилось и что ты поняла. Если два факта упомянуты рядом, связь между ними ещё не установлена. Сохрани, кто что сделал и для кого. Отзовись на то, что человеку особенно хотелось разделить." +
      (turn.noQuestions || !canAsk ? " Без вопросов." : "");
  }
  const pace = remaining <= 3
    ? "До конца разговора мало времени. Доведи начатое до пользы уже сейчас. Покажи, что стало яснее благодаря его ответу. Если это помогает, вместе проверьте болезненный вывод на его примере. Не начинай долгий разбор."
    : remaining >= 8
    ? "Начни со своего отклика без пересказа. При самообвинении проверь, что реально произошло. Если понятна трудность, уже сейчас помоги с ней. При нехватке фактов задай один лёгкий вопрос. Не придумывай вывод ради совета. Прямую просьбу выполни сразу."
    : "Углубись на один шаг в то, за что человек сам зацепился. При сомнениях помоги заметить разницу между тем, чего ему хочется сейчас, и выводом, который он из этого делает." +
      (exploringReaction ? "" : " Можно предложить короткий мысленный эксперимент, если он хочет разобраться.");
  const followUp = exploringReaction
    ? " Учти ответ без пересказа."
    : " Прими ответ без пересказа. Не объясняй человеку, почему он так ответил.";
  return "\n" + pace + (afterQuestion ? followUp : "") +
    (turn?.noQuestions || !canAsk ? " Без вопросов." : " Учти цель, попытки, результат и ограничения. Задай один следующий вопрос, если он поможет продвинуться. Не откладывай доступную помощь.") +
    " Не упоминай лимит. При просьбе выслушать обойдись без советов.";
}

const schema = companionReplyFormat.json_schema.schema;

// This choice is local to the writer. It is not a diagnosis, a memory or a
// change of card stage. Keep it ahead of openNeed so the prior case plan
// doesn't turn a moment of relief back into a request for treatment.
const exchange = {
  received: { type: "string", enum: ["opening", "answered", "relief", "still_hurts", "worse", "changed", "other"],
    description: "Что человек сделал по отношению к предыдущему ответу? Облегчение, узнавание и согласие с новым взглядом — relief, даже если в конце человек объясняет, во что верил раньше. Настоящее сомнение или просьба помочь дальше — still_hurts." },
  gesture: { type: "string", enum: ["celebrate", "touched", "side_with", "comfort", "curious", "help", "other"],
    description: "Какого человеческого отклика от тебя ещё не было? Если за болью осталась без поздравления личная победа и человеку хочется разделить радость — celebrate. Если тронул чей-то поступок — touched. Учти текущую потребность, границы и уже сказанное." },
};
// Choose a contribution rather than narrating both sides before speaking.
const story = continuedJoyFormat.json_schema;
export const trialStoryFormat = {
  ...continuedJoyFormat,
  json_schema: { ...story, schema: { ...story.schema,
    required: ["gesture", ...story.schema.required],
    properties: { gesture: exchange.gesture, ...story.schema.properties },
  } },
};
export const trialChatFormat = {
  ...companionReplyFormat,
  json_schema: { ...companionReplyFormat.json_schema, name: "companion_trial_chat",
    schema: { ...schema, required: [...Object.keys(exchange), ...schema.required],
      properties: { ...exchange, ...schema.properties } } },
};
export const exchangeGuide = `
Пусть в reply произойдёт сам жест. При celebrate прямо поздравь человека, порадуйся от первого лица, скажи, что тебя восхитило. При touched скажи, чем тебя тронул поступок. При side_with назови, что считаешь несправедливым, без домыслов о мотивах. При comfort утешь там, где особенно одиноко или больно. Нужен голос собеседницы, без объявления намерений и расшифровки чувств человека.
При answered используй то новое, что дал ответ. При relief оставь уже понятное в покое. При still_hurts побудь с тем, что ещё болит. Прежде чем писать, убери из начала пересказ того, что вы оба уже знаете. Достаточно одной точной детали. Если хочется одновременно поздравить и посочувствовать, сделай и то и другое.
Сохрани роли людей и смысл их поступков. Не выстраивай из соседних деталей причинную связь или противоречие. Если человек просто делится, отзовись на то, чем зацепил рассказ, без описания событий от второго лица. Подхватывай юмор, если человек зовёт посмеяться. Шутка или улыбка среди боли ещё не такое приглашение.`;
export const finalAnswerFormat = {
  ...companionReplyFormat,
  json_schema: {
    name: "companion_final_answer", strict: true,
    schema: { ...schema, required: [...Object.keys(exchange), "openNeed", "unavailable", "reply", "takeaway", ...schema.required.filter(key => key !== "reply")],
      properties: {
      ...exchange,
      openNeed: { type: ["string", "null"], description: "Короткая цитата о трудности, с которой ещё нужна отдельная помощь. Улыбка или отступление сами по себе её не снимают. Желание разделить момент с близким само по себе не задача. При простой беседе, смене темы, закрытии, просьбе только выслушать, конкретном задании или если трудности нет — null." },
      unavailable: { type: ["string", "null"], description: "Только для выбора помощи. Что именно человек уже сказал, что сейчас не может сделать, отверг или попробовал без пользы? Назови недоступное действие, иначе null." },
      reply: { type: "string", description: "Дай собственную реакцию по gesture. При relief и celebrate вместе весь reply — только само поздравление и одна живая деталь о достижении, на этом остановись. Не выноси вердикт о жизненном решении человека. Начинай с того, что добавляешь. Не повторяй факты, в том числе под видом сочувствия. При openNeed=null дай здесь весь ответ." },
      takeaway: { type: ["string", "null"], description: "При openNeed дай самостоятельный ответ на самую трудную часть. Что теперь можно понять, сказать себе или сделать? Объясни, почему это поможет именно здесь. При unavailable шаг выполним без недоступного действия. Не повторяй reply. При openNeed=null верни null." },
      ...Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== "reply")),
    } },
  },
};

const finalSchema = finalAnswerFormat.json_schema.schema;
// This branch already has a verified goal and a current obstacle.
// Give the writer a way back to that activity, not another assessment.
export const goalAnswerFormat = {
  ...finalAnswerFormat,
  json_schema: { ...finalAnswerFormat.json_schema, schema: {
    ...finalSchema, properties: {
      ...finalSchema.properties,
      openNeed: { type: "string", description: "Помеха из currentFocus. Не превращай её в диагноз или название техники." },
      unavailable: { type: ["string", "null"], description: "Что нельзя предлагать? Учти отказы, необходимую связь и дела. Исключи занятие, которое снова вернёт к источнику переживаний. Если препятствий нет — null." },
      reply: { type: "string", description: "Сначала отреагируй по-дружески на самое болезненное. Что тут зря отнимает силы? Объясни коротко, какого ответа или результата так не получить. Известные события, действия и userGoal оставь за кадром. Без образных оборотов." },
      takeaway: { type: "string", description: "Предложи попробовать, без команд и назначенных сроков. Если действие может быть необходимым, предложи паузу лишь при условии, что важное уже сделано и срочного ничего нет. Сохрани доступ к нужной связи. Для отдыха или праздника предложи на выбор пару простых удовольствий вне источника переживаний. Учти unavailable. Без заданий, самоанализа и поэтических напутствий." },
    },
  } },
};
// In a comparison, the person receiving support may be someone else.
// Check perspective before choosing a tone, without preselecting a feeling.
export const contrastAnswerFormat = {
  ...finalAnswerFormat,
  json_schema: { ...finalAnswerFormat.json_schema, schema: {
    ...finalSchema,
    properties: {
      ...finalSchema.properties,
      gesture: { type: "object", additionalProperties: false, required: ["recipient", "response"],
        description: "Проверь, кому досталось хорошее, и выбери свой отклик.",
        properties: {
          response: exchange.gesture,
          recipient: { type: "string", enum: ["for_speaker", "for_another", "both", "unclear"],
            description: "Кому досталось хорошее? Если в пользу собеседника нет прямого указания, не приписывай ему чужой опыт." },
        } },
      reply: { type: "string", description: "Одна-две короткие фразы. Скажи то, что хочется услышать от близкой подруги. В первой фразе вырази своё отношение прямо, без поясняющего придаточного или двоеточия. Во второй можно посочувствовать или разделить восторг. Не повторяй предметы и действия из рассказа, даже чтобы объяснить свою реакцию. Без метафор и выводов о чувствах собеседника." },
    },
  } },
};
export const trialReviewFormat = {
  ...finalAnswerFormat,
  json_schema: {
    name: "companion_trial_review", strict: true,
    schema: {
      ...finalSchema,
      required: [...finalSchema.required, "nextStep"],
      properties: {
        ...finalSchema.properties,
        openNeed: { type: "string", description: "Скопируй последнюю цитату из openTopics. Это текущий приоритет для помощи." },
        reply: { type: "string", description: "Начни с участия. Покажи, что стало понятнее о нескольких трудностях вместе. Что особенно тяжело делать или выдерживать в таких обстоятельствах? Не перечисляй события, не придумывай общую причину." },
        takeaway: { type: "string", description: "Помоги прямо сейчас с одной главной трудностью из openNeed. Предложи одно посильное действие и объясни его смысл. Даже при перегрузке не поручай составить список по всем темам. Учитывай unavailable и неопределённость." },
        nextStep: { type: "string", description: "Что вы могли бы вместе разобрать в оставшейся трудности и как это поможет, если человек захочет продолжить? Одно условное предложение. Другая сторона ситуации, без повтора takeaway, задания, вопроса или продажи." },
      },
    },
  },
};

export function explanationOnly(turn?: ConversationTurn) {
  return turn?.episodeStyle === "no_advice" && turn.need === "explain" && !turn.step && !turn.worsening && !turn.acceptsBoundary;
}

export function finalAnswerGuide(turn: ConversationTurn | undefined, listening: boolean, specificTask: boolean, speech = "", review = false, contrast = false, focus?: TrialFocus["kind"]) {
  const finish = "До 2800 знаков. Закончи без вопросов к собеседнику, просьб отчитаться, обещаний продолжить и упоминаний оплаты. Вопросы в запрошенном тексте или для самостоятельной практики заключи в «ёлочки». При угрозе дай конкретные действия сразу, без ожидания ответа в чате. Не назначай followUp. Само окончание разговора не основание закрывать тему, отмечать улучшение или согласие.";
  if (explanationOnly(turn) && !specificTask) {
    return "\nЧеловек просил без советов. В reply объясни по-простому одну возможную причину с опорой на его обстоятельства. Без заданий, советов или проверки догадки. openNeed и takeaway оставь null. " + finish;
  }
  if (focus && !specificTask && !listening && !review && !turn?.step && !turn?.acceptsBoundary && !turn?.worsening) {
    return "\nЭто последний ответ в беседе." + trialDirection(focus, true) + " " + finish;
  }
  if (turn?.need === "connect" && !turn.step && !review && !specificTask && !listening &&
      !turn.acceptsBoundary && !turn.worsening && !asksForExplanation.test(speech)) {
    if (contrast) return `\nЭто завершающий ответ. В contrast две стороны одной истории. Учитывай, к кому как отнеслись, только если действительно сравнивают отношение. Два фрагмента могут описывать один момент. Если он поправил твою догадку, поверь ему. Если раньше ему было больно, а сейчас хорошее досталось кому-то другому, пусть в центре будет его потребность. При разном отношении поддержи того, кого обошли. Если это одно событие, отзовись на него лично. При celebrate порадуйся самому достижению. Заметь и то, чем человеку непросто делиться. Не говори от имени других. Прямо и бережно, без пересказа, вывода об отношениях или уверенности в неназванной эмоции. Одна-две фразы. Если нужен только отклик, весь он в reply. Реальную оставшуюся задачу реши отдельно в takeaway. ${finish}`;
    return `\nЭто завершающий ответ в личной переписке. Сразу сделай то, чего не хватало человеку. При relief пропусти комментарий о том, что он понял или услышал, и начни с того, что осталось без отклика. При celebrate начни прямо с поздравления в настоящем времени. Никаких намерений или условного наклонения. Если человек ответил на твой вопрос, как это меняет твою реакцию? Вырази её прямо. Оставь за кадром известные факты, даже перефразированные. Уложись в одну-две фразы, если не нужна помощь с отдельной задачей. Не говори за близкого. Не возвращайся к болезненным подробностям, уже разобранному выводу или оправданию принятого решения.
Если нужен именно отклик, весь он в reply, openNeed и takeaway оставь null. Если ещё нужна помощь с конкретной трудностью, укажи её в openNeed, дай выполнимый шаг и его смысл в takeaway с учётом того, что недоступно. ${finish}`;
  }
  const task = specificTask
    ? "Выполни сам запрос целиком в нужном формате. Не добавляй к нему разбор или послесловие."
    : turn?.acceptsBoundary
    ? "Прими границу коротко. Не возвращай закрытую тему."
    : turn?.worsening
    ? "От попытки стало хуже. Сними давление продолжать, поддержи без следующего задания и без поиска ошибки в действиях человека. Сохрани необходимые меры безопасности."
    : listening
    ? "Человек хочет выговориться. Поддержи там, где больнее всего. Скажи что-то своё с опорой на его слова, без советов, анализа и упражнений."
    : turn?.need === "steady"
    ? "Когда человеку сейчас тяжело справляться, начни с участия. Выбери одно доступное действие. Одной короткой фразой объясни, чем оно может помочь. Учитывай доступность помощи и приватность. Не предполагай, что рядом кто-то есть. Без списка, выбора из нескольких задач и домашней работы. Если станет хуже, практику можно прервать." +
      (review ? " В openTopics есть несколько трудностей. Помоги с последней. В nextStep одной фразой обозначь, что можно разобрать позже по его желанию, без новых заданий." : "")
    : review
    ? "В openTopics несколько незаконченных тем этой беседы. Вместо пересказа по порядку коротко собери картину по словам человека. Дай одну полезную вещь уже сейчас по последнему или явно приоритетному запросу. Заверши отдельным абзацем nextStep с возможной последовательностью дальнейшей работы, только если сам человек захочет продолжить. Не ставь диагноз, не связывай события без основания, не считай свои предложения его решениями."
    : turn?.step === "explore" && turn.thoughtStep
    ? "В openNeed укажи проверяемую мысль или событие. В takeaway дай текущий шаг для самостоятельной работы. Оставь вывод человеку. " + {
        episode: "Предложи выделить один случай и записать наблюдаемое отдельно от толкования.",
        thought: "Помоги поймать короткую мысль о значении случившегося. Дай начало фразы для себя.",
        evidence: "Покажи, что в известном поддерживает вывод и где вывод шире фактов. Предложи проверить одно исключение, не оспаривай реальный вред.",
        alternative: "Исключение уже названо. Помоги подобрать более точную мысль с учётом обоих фактов. Предложи пример для проверки, не приписывай его человеку.",
        check: "Предложи сравнить, насколько теперь верится в исходную мысль и что изменилось. Если результат уже известен, откликнись на него.",
      }[turn.thoughtStep]
    : turn?.need === "explain" || asksForExplanation.test(speech)
    ? "Отзовись с теплом. В reply объясни по-простому одну возможную причину и как она действует. В takeaway предложи способ самостоятельно проверить догадку. Дай открытое начало фразы для себя или один мысленный эксперимент. Поясни, чем это поможет. Оставь вывод человеку. Не вкладывай в задание предполагаемую эмоцию или ответ. Проверка целиком обходится без действия из unavailable. О чужих мотивах не гадай."
    : turn?.need === "explore" && !turn.step
    ? "В reply дай короткую личную реакцию от себя. Не описывай человека, его чувства и то, как они менялись. В takeaway помоги там, где человек застрял. Если он уже решил, чего хочет, помоги обойти конкретную помеху и вернуться к своему занятию. Если ещё выбирает, предложи мысленно убрать одно препятствие и заметить, изменится ли выбор. Поясни, что это поможет понять. Оставь интерпретацию человеку. Без расшифровки ответов, списка дел, решения за человека и текстов для других."
    : `Что всё ещё трудно именно этому человеку? Отзовись тепло и прямо. Дай то, что изменит для него ближайший момент. Учти его поправки, реальные ограничения, что уже помогло или не подошло. Твои прошлые предложения остаются предложениями.
При нерешённой трудности покажи на его ситуации, с чего начать и зачем это поможет. В unavailable зафиксируй ограничение. Даже если оно останется, человеку должно быть по силам воспользоваться помощью. Если фактов мало, предложи безопасный обратимый шаг или два варианта по условию. В сильном переживании упрости задачу до одного доступного действия и объясни его смысл.
Если подходит упражнение, дай его целиком для самостоятельного выполнения, с примером по ситуации и понятным ориентиром, когда остановиться. В начатом разборе используй уже найденное. При ухудшении останови неподходящую практику. Не утверждай, что проблема решена.
Если человек делится радостью, просто болтает, прощается или уже сам справился, достаточно живого отклика. Не навязывай план. При relief старое убеждение в прошлом времени не является openNeed. Если ничего нового не болит, поставь null. Вырази лично то, что ему хотелось с кем-то разделить. Не объясняй ему ещё раз то, с чем он уже согласился.`;
  return `\nЭто завершающий ответ. Он должен помочь, даже если человек больше ничего не напишет. Если ты увела разговор своим вопросом, вернись к оставшейся трудности из той же истории. Отличай смену темы по желанию человека. В openNeed укажи слова человека о нерешённом. При наличии openNeed напиши личный отклик в reply и саму помощь в takeaway. Это одно сообщение. При отсутствии openNeed весь ответ в reply.
Уже найденное понимание тоже может быть помощью. Если человек сам увидел главное, доверься его словам. Раздели с ним то, что осталось без отклика. Вместо задания можешь дать ему одну мысль, на которую он сможет опереться, когда сомнение вернётся. Если за практической проблемой есть страх потери, учти обе стороны. Помоги и в том случае, если самый очевидный шаг уже сделан.
${task}
В тексте для другого человека оставь только то, что собеседник хочет сообщить адресату. Не раскрывай личные переживания из этой переписки без его просьбы.
Длина по делу, для подробной помощи используй короткие абзацы. ${finish}`;
}

export function assembleFinalAnswer(data: { reply?: unknown; openNeed?: unknown; takeaway?: unknown; nextStep?: unknown } | undefined,
  { topics, current, replyOnly, requestedText }: { topics?: string[]; current?: string; replyOnly?: boolean; requestedText?: boolean } = {}) {
  const reply = typeof data?.reply === "string" ? data.reply.trim() : "";
  const help = typeof data?.takeaway === "string" ? data.takeaway.trim() : "";
  if (requestedText) return reply;
  // The server replaces a direct safety question with standalone guidance.
  // Keep independent instructions, but never append a second question or an invitation.
  if (deliveredSafetyQuestion(reply)) {
    const instructions = keepSafetyInstructions(help);
    return instructions && instructions !== reply && !finalAnswerDefect(instructions, "", false, false) && !deliveredSafetyQuestion(instructions)
      ? [reply, instructions].join("\n\n") : reply;
  }
  if (replyOnly || (!topics && !data?.openNeed)) return reply;
  const normalize = (part: string) => part.toLowerCase().replace(/ё/gu, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (data?.openNeed && (!help || bareCompanionAcknowledgment(help) || help === data.openNeed || normalize(reply) === normalize(help))) return "";
  if (topics) {
    const next = typeof data?.nextStep === "string" ? data.nextStep.trim() : "";
    const need = typeof data?.openNeed === "string" ? data.openNeed.trim() : "";
    // A longer verbatim excerpt of the same turn can include both the
    // selected difficulty and the user's request for help.
    const focus = topics.at(-1);
    const grounded = focus && (focus.includes(need) || (current?.includes(need) && need.includes(focus)));
    if (need.length < 4 || !grounded || !reply || !next ||
        !help || new Set([reply, help, next]).size !== 3) return "";
    return [reply, help, next].join("\n\n");
  }
  return help && help !== reply ? [reply, help].filter(Boolean).join("\n\n") : reply;
}

// Validate complete fields. Never splice sentences out of a practice or a draft.
export function finalAnswerDefect(reply: string, message: string, requestedText: boolean, allowBrief: boolean, exercise?: string) {
  if (!reply || reply.length > 3100 || brokenCompanionReply(reply, message) || /[{}]|^\s*["']?(?:openNeed|unavailable|takeaway|nextStep)["']?\s*:/imu.test(reply))
    return "Напиши цельную реплику до 2800 знаков, без служебных данных.";
  if (deliveredSafetyQuestion(reply)) return;
  const direct = reply.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"|https?:\/\/\S+/gu, "");
  // An unquoted self-check is self-contained only inside a guided exercise
  // with an instruction before the question and a way to use the result after it.
  const practice = typeof exercise === "string" && reply.endsWith("\n\n" + exercise) &&
    !/[?？]/u.test(reply.slice(0, -exercise.length)) ? exercise.split(/[?？]/u) : [];
  const selfCheck = practice.length === 2 &&
    /^(?:на минуту )?(?:представь(?:те)?|мысленно|спроси(?:те)? себя|ответь(?:те)? себе)(?!\p{L})/iu.test(practice[0]) &&
    !/(?<!\p{L})(?:мне|сюда|в чат|со мной|вместе обсудим|хочешь|хотите|можешь|можете|расскажи|напишешь|пришли)(?!\p{L})/iu.test(practice[0].split(/[.!…]/u).at(-1)!) &&
    /^\s+(?:сравни(?:те)?|отметь(?:те)?|запиши(?:те)?|сопоставь(?:те)?|сравнение подскажет|это поможет),?\s+\S/iu.test(practice[1]);
  const invitation = /(?:^|[.!…]\s+|\n)(?:если (?:захочешь|хочешь),? )?(?:(?:можем|давай) (?:продолжить|продолжим|обсудить|разберём)|(?:можешь|можете) (?:рассказать|написать|ответить) (?:мне|сюда)|(?:напиши|расскажи|ответь|пришли|сообщи|дай знать)(?:те)?(?:[,.!…]| (?:мне|как|что|потом|сюда|в чат)(?!\p{L})))/iu;
  if ((!requestedText && ((!selfCheck && /[?？]/u.test(direct)) || invitation.test(direct) || asksForChatReply.test(direct))) ||
      (requestedText && (/^\s*«[^»]+»\s*\S/u.test(reply) && invitation.test(direct.trim()) ||
        /(?:\n\s*\n|[»"]\s*)[^\n]*(?:хочешь,? я|ещ[её] вариант|могу (?:переписать|сократить|подправить))/iu.test(reply))))
    return "Вместо вопроса или приглашения продолжить дай помощь, применимую без ответа в чат.";
  if (!allowBrief && (bareCompanionAcknowledgment(reply) || /^(?:я рядом|я слушаю|я с тобой)[.!…\s🤍]*$/iu.test(reply)))
    return "Одного подтверждения мало. Дай конкретную опору именно в этой ситуации.";
}
