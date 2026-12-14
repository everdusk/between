import { planAuthorTurn, type AuthorTurn } from "./companion-author";
import { asksToBeHeard } from "./companion-reply";
import type { CardWorkPlan, SharedMoment } from "./companion-card-work";

export const conversationNeeds = ["write", "witness", "connect", "explore", "steady", "explain", "act", "distract", "chat"] as const;
export type ConversationNeed = typeof conversationNeeds[number];

export type ConversationTurn = AuthorTurn & {
  need?: ConversationNeed;
  moment?: SharedMoment;
  selfDirected?: true;
  supportStage?: "meet" | "understand" | "offer" | "review";
  direction?: string;
};

// A goal is a suggestion for this reply. Only an explicit preference changes the episode.
const directions = {
  connect: "Раздели то, с чем к тебе пришли. Скажи, что тебя тронуло, обрадовало или возмутило, без пересказа, разбора и дежурного вопроса.",
  explore: "Если человек растерян, отзовись с теплом. Помоги понять, от чего зависит выбор, без давления в любую сторону. Спроси об одном существенном неизвестном или предложи способ учесть то, что человеку дорого. Если прозвучал вывод о себе, проверь, насколько он следует из фактов. Не переспрашивай про известную цель.",
  steady: "Сначала помоги пережить ближайшую минуту. Предложи один посильный шаг и коротко объясни его смысл. Учитывай, что уже не подошло.",
  explain: "Начни с понятного механизма, который отвечает на вопрос. Если одна версия уже звучала, поясни, как это работает, без повторного утешения. Возможную причину обозначь один раз. Не добавляй человеку новых поводов себя обвинять.",
  act: "Предложи один выполнимый вариант с учётом ограничений. Объясни, чем он полезен. Оставь выбор человеку. Если прошлый способ не подошёл, измени подход. Спроси лишь о том, что изменит помощь.",
  distract: "Переключись вместе с человеком. Начни что-то интересное прямо здесь, без разбора прежней темы.",
  chat: "Подхвати живую сторону истории. Обычная беседа не требует психологического вывода.",
};

export function planConversationTurn(input: Parameters<typeof planAuthorTurn>[0] & {
  previousReply?: string;
  previousStage?: ConversationTurn["supportStage"];
  plan?: Partial<Pick<CardWorkPlan, "cues" | "currentConcerns" | "proposal" | "experience" | "need" | "sharedMoment" | "replyFocus" | "answeredGoal" | "departureQuote" | "activityBarrierQuote">>;
}): ConversationTurn {
  const { plan, intent, text } = input;
  // A new disclosure after a suggestion deserves attention before any more advice.
  const followUp = plan?.need === "witness" && input.previousStage === "offer" && !input.newEpisode && !plan.sharedMoment;
  // A proposed writing task needs a request for wording. When the planner
  // identifies a help question instead, keep the user as the addressee.
  const need = followUp ? "connect" : plan?.need === "write" && intent === "help" ? "explore" : plan?.need;
  const justListen = asksToBeHeard(text) || /(?:без вопросов|не расспрашивай|не задавай вопросов)/iu.test(text);
  const boundary = justListen || intent === "private_detail" || intent === "stop_exploring" || intent === "listen";
  const request = text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, "");
  const indirect = /(?:^|[\s,])как (?:мне |лучше |мягко |вежливо |ей |ему |им )*(?:спросить у|попросить у|сказать (?:ему|ей|им)|сформулировать|ответить (?:ему|ей|им))/iu.test(request);
  const write = !boundary && !input.exercise && !input.stopping &&
    (need === "write" || ((!intent || intent === "help") && indirect));
  // A direct request for an explanation is local, like a request to draft.
  // An inferred need alone cannot cancel the user's listening preference.
  const asksWhy = input.style === "no_advice" && !intent && !boundary && need === "explain" &&
    /(?:^|[.!?…]\s*)(?:(?:а|ну|теперь|тогда|пожалуйста)[,\s]+)*(?:объясни(?:те|шь)?|поясни(?:те|шь)?|почему|отчего|как так|хочу понять)(?!\p{L})/iu.test(request.trim());
  const localIntent = write ? "draft" : asksWhy ? "help" : justListen && intent === "clarification" ? "listen" : intent;
  const turn = planAuthorTurn({ ...input, intent: localIntent });
  if (turn.step) return { ...turn, need: turn.step === "draft" ? "write" : turn.step === "listen" ? "witness" : "explore" };
  if (input.exercise || input.stopping || plan?.departureQuote || plan?.activityBarrierQuote ||
      intent === "clarification" || intent === "resolved") return turn;
  if (need === "steady" && !plan?.cues?.some(c => c.card === "act-anchor")) {
    return { ...turn, need, direction: "Начни с участия. Если человек прямо сообщает, что сейчас не справляется с сильной эмоцией, помоги с ближайшей минутой. Одного тревожного ожидания недостаточно для дыхания или заземления. В таком случае останься с его конкретной заботой без телесных упражнений." };
  }
  // A fresh disclosure after declining help isn't another round of negotiation.
  // An offer in the previous turn must not promote it to a new advice request.
  if (plan?.proposal?.state === "declined" && intent !== "help" && (need === "connect" || need === "witness") &&
      !plan.currentConcerns && !plan.experience && !input.newEpisode &&
      (plan.replyFocus || (!plan.answeredGoal && !plan.sharedMoment))) {
    return { ...turn, need: "witness" };
  }
  if (plan?.replyFocus) return need === "witness" && intent !== "help" ? { ...turn, need } : turn;
  // A self-directed decision is not a request for instructions or a draft.
  if (!input.newEpisode && input.previousReply && !plan?.currentConcerns && !plan?.experience && intent !== "help" &&
      (!need || ["connect", "witness", "act"].includes(need)) && !/[?？]|(?:помоги|подскажи|посоветуй|напиши|страшно|тревож|боюсь|не знаю|сомневаюсь|однако| но |вдруг|если|может быть)/iu.test(request) &&
      /^(?:ну[, ]+|тогда |вс[её][, ]+)?(?:я )?решил[аи]? (?:\p{L}+ ){0,3}\p{L}+(?:ть|ться|ти|чь)(?!\p{L})/iu.test(request.trim())) {
    return { ...turn, need: "connect", supportStage: "review", selfDirected: true, direction:
      "Человек сам выбрал, как поступить. Отзовись одной тёплой фразой. Оставь ему инициативу. Дело может ещё быть впереди. Без вопросов, инструкций и черновиков." };
  }
  if (plan?.experience && !plan.sharedMoment && (!need || ["connect", "witness", "explore"].includes(need))) {
    return { ...turn, need: "explore", supportStage: "review", direction:
      "Человек уже испробовал способ и сообщил, что вышло. Если стало хуже, выясни одно: что именно оказалось тяжёлым? Не перечисляй варианты за него. Если причина уже ясна, помоги учесть её. Не назначай повтор прошлой попытки." };
  }
  if (plan?.proposal?.state === "open" && !input.newEpisode && !plan.sharedMoment &&
      (need === "connect" || need === "witness" || ((!need || need === "act") && !request.includes("?"))) && intent !== "help") {
    return { ...turn, need: "connect", supportStage: "understand", direction:
      "Если это только оценка идеи, коротко отзовись и остановись. Не повторяй совет и не переходи к его выполнению. Иначе откликнись на новую трудность. Если тревожит само действие, задай один простой вопрос о главном опасении. Если человек уже объяснил, не переспрашивай. Помоги увидеть, что он вправе решать сам. Без новых инструкций." };
  }
  const working = plan?.cues?.some(c => c.action !== "use");
  if (need === "witness" && !working && intent !== "help" && !plan?.answeredGoal && !plan?.sharedMoment) {
    // An inferred wish for empathy applies to one turn. Explicit boundaries
    // have already returned above and never enter ordinary follow-up.
    if (!input.previousReply || input.newEpisode || turn.noQuestions) return { ...turn, step: "listen", need };
    const answered = input.previousReply.trimEnd().endsWith("?");
    return { ...turn, need: "connect", supportStage: "understand", direction: answered
      ? "Начни со своей реакции на ответ. Если человек переживает за кого-то, удели внимание именно этому. Не объясняй, почему он переживает, и не оправдывай его, если он себя не обвинял. Без нового расспроса."
      : "Откликнись на то, что дорого человеку. Можно заинтересоваться его воспоминанием, не предполагая, что именно люди делали, говорили или чувствовали. Когда тепла достаточно, остановись." };
  }
  const moment = intent !== "help" && (!need || need === "connect" || need === "chat" || need === "witness") ? plan?.sharedMoment : undefined;
  if (moment) return { ...turn, need: "connect", moment };
  if (need === "connect" && !input.newEpisode && input.previousReply) {
    if (followUp) return { ...turn, need, supportStage: "review", direction:
      "Оставь прежний совет в покое. У человека появилось ещё одно переживание. Прояви интерес к тому, что он хотел бы сделать или высказать. Один открытый вопрос по ситуации допустим, если этого ещё не знаешь. Без пересказа, нового совета и догадок." };
    // When the person has already had an acknowledgment, don't prescribe the same response again.
    if (input.previousStage === "understand" || input.previousStage === "offer") {
      const review = input.previousStage === "offer";
      return { ...turn, need, supportStage: review ? "review" : "offer", direction: review
        ? "Человек добавил новое после твоей поддержки. Не повторяй прошлый совет и не считай, что им воспользовались. Откликнись на то, что изменилось. Если способ не подошёл, учти причину. Если важнее невысказанное желание, помоги его назвать."
        : "Поддержка уже прозвучала. Сейчас полезно помочь именно с ближайшей трудностью. Если она ясна, предложи одну конкретную возможность и поясни, чем она поможет. Если непонятно, чего человек хочет, прояви интерес к этому. Не повторяй утешение." };
    }
    const answered = input.previousReply.trimEnd().endsWith("?");
    const direction = answered
      ? "Собеседник ответил на твоё уточнение. Если назвал, что именно задело, отреагируй своей позицией: на какое отношение он мог разумно рассчитывать? Если уместно, помоги выбрать, как теперь поступить. Не объясняй его реакцию за него."
      : "Первый отклик уже был. Что сейчас стало труднее или изменилось? Добавь что-то полезное: помоги отделить свою ответственность от чужой или предложи один способ справиться с предстоящим моментом. Не выбирай совет, когда человек просто делится воспоминанием или новостью.";
    return { ...turn, need, direction, supportStage: "understand" };
  }
  if (need === "connect" && plan?.cues?.some(c => c.guide && ["start", "use", "step"].includes(c.action))) {
    return { ...turn, need, direction: "Начни с участия. Выбери уместный отклик из guide. Если человек осуждает себя, помоги заметить, чего он сейчас не учитывает. Не дублируй историю.", supportStage: "meet" };
  }
  if (need === "act") return { ...turn, need, direction: directions.act, supportStage: "offer" };
  if (need === "connect") return { ...turn, need, direction: directions.connect, supportStage: "meet" };
  return need && need !== "write" && need !== "witness" ? { ...turn, need, direction: directions[need] } : turn;
}
