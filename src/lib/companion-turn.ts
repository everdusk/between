import { planAuthorTurn, wordingIntent, type AuthorTurn } from "./companion-author";
import { draftAddition } from "./companion-response-plan";
import { declinesQuestions, asksForExplanation, asksForResponse, asksToBeHeard, explicitExplanationAfterBoundary } from "./companion-reply";
import type { CardWorkPlan, SharedMoment } from "./companion-card-work";

export const conversationNeeds = ["write", "witness", "connect", "orient", "explore", "steady", "explain", "act", "distract", "chat"] as const;
export type ConversationNeed = typeof conversationNeeds[number];

// An autonomous choice still needs the safety limits of a selected harm
// protocol. Keep these cues through both planning and final writer selection.
export function needsChoiceSafeguard(cues?: CardWorkPlan["cues"]) {
  return cues?.some(c => ["use", "start", "step", "resume"].includes(c.action) &&
    ["gambling-harm", "fear-in-the-room", "unsafe-control"].includes(c.card));
}

export type ConversationTurn = AuthorTurn & {
  requestedHelp?: true;
  need?: ConversationNeed;
  // Inferred support on this reply only. Keep the conversation open without losing the planner’s reason.
  witnessReply?: true;
  inquiry?: CardWorkPlan["inquiry"];
  followUpGuard?: CardWorkPlan["followUpGuard"];
  personalFocus?: "explore" | "connect" | "reconsider";
  blockedGoal?: CardWorkPlan["blockedGoal"];
  difficulty?: CardWorkPlan["difficulty"];
  obstacleQuote?: string;
  constraintContext?: string;
  moment?: SharedMoment;
  frame?: "role" | "debrief" | "recording";
  selfDirected?: true;
  worsening?: true;
  direction?: string;
};

// A goal is a suggestion for this reply. Only an explicit preference changes the episode.
const directions = {
  connect: "Раздели то, с чем к тебе пришли. Скажи, что тебя тронуло, обрадовало или возмутило, без пересказа и дежурного вопроса. Если за тревогой есть конкретное неизвестное, откликнись на то, за кого или за что переживают, и помоги понять, что уже можно выяснить.",
  orient: "Отзовись как в личной переписке. Что тебе самой хочется пожелать им или что особенно задело тебя в этой истории? Скажи об этом просто. Помоги с одной реальной неизвестной. Выясни, откуда взялось опасение, или подскажи, у кого прояснить конкретный вопрос. Если пока узнать нельзя, побудь с человеком в том, что ему страшно потерять. Без обещаний, перечня дел и рассуждений о собственной осторожности.",
  explore: "Если человек растерян, отзовись с теплом. Помоги понять, от чего зависит выбор, без давления в любую сторону. Спроси об одном существенном неизвестном или предложи способ учесть то, что человеку дорого. Если прозвучал вывод о себе, проверь, насколько он следует из фактов. Не переспрашивай про известную цель.",
  steady: "Сначала помоги пережить ближайшую минуту. Предложи один посильный шаг и коротко объясни его смысл. Учитывай, что уже не подошло.",
  explain: "Если человек просит объяснения, покажи одну возможную связь по его словам. Если человек только недоумевает, поддержи его. Время и место события сами по себе не объясняют его. Пропусти уже известное. Не решай за человека, что он чувствовал.",
  act: "Дай выполнимый вариант с учётом ограничений. Если человек боится последствий, помоги и на случай, когда они наступят. Оставь выбор человеку. Если прошлый способ не подошёл, измени подход. Спроси лишь о том, что изменит помощь.",
  distract: "Переключись вместе с человеком. Начни что-то интересное прямо здесь, без разбора прежней темы.",
  chat: "Подхвати живую сторону истории. Обычная беседа не требует психологического вывода.",
};

export function planConversationTurn(input: Parameters<typeof planAuthorTurn>[0] & {
  previousReply?: string;
  fromIntake?: boolean;
  plan?: Partial<Pick<CardWorkPlan, "inquiry" | "followUpGuard" | "mixedFocus" | "contrast" | "blockedGoal" | "difficulty" | "obstacleQuote" | "cues" | "currentConcerns" | "proposal" | "experience" | "worsening" | "need" | "sharedMoment" | "replyFocus" | "answeredGoal" | "departureQuote" | "activityBarrierQuote">>;
}): ConversationTurn {
  const { plan, text } = input;
  // Only the session knows whether there is an exercise to continue.
  const intent = input.intent === "continue_thought" && !input.continuingThought ? undefined : input.intent;
  // A proposed writing task needs a request for wording. When the planner
  // identifies a help question instead, keep the user as the addressee.
  const need = plan?.need === "write" && intent === "help" ? "explore" : plan?.need;
  const request = text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, "");
  const justListen = asksToBeHeard(request) || declinesQuestions.test(request);
  const boundary = justListen || intent === "private_detail" || intent === "stop_exploring" || intent === "listen";
  const wording = wordingIntent(text);
  const write = intent !== "review_draft" && !boundary && !input.exercise && !input.stopping && wording !== "declined" &&
    ((input.priorDraft && !input.newEpisode && !intent && (!need || need === "act") && draftAddition(text)) || need === "write" || ((!intent || intent === "help") && wording === "requested"));
  // A direct request for an explanation is local, like a request to draft.
  // An inferred need alone cannot cancel the user's listening preference.
  const localExplanation = justListen && (!intent || intent === "help" || intent === "listen") && explicitExplanationAfterBoundary(request);
  const asksWhy = localExplanation || ((input.style === "no_advice" || (intent === "help" && need === "explore")) && (!intent || intent === "help") && !boundary &&
    (need === "explain" || ((!need || need === "witness" || need === "connect" || need === "explore") && /[?？]\s*$/u.test(request))) &&
    asksForExplanation.test(request.trim()));
  const respectListening = justListen && (intent === "clarification" || (intent === "help" && need === "explain"));
  // A validated return is local to the paused case. It does not erase
  // listening preferences or supersede an explicit boundary on this turn.
  const resume = !intent && !boundary && !input.stopping && !input.newEpisode && !input.continuingThought && !input.exercise &&
    plan?.cues?.find(cue => cue.action === "resume");
  const localIntent = write ? "draft" : asksWhy ? "help" : respectListening ? "listen" :
    resume ? (resume.card === "flow-thought-record" ? "thought" : "help") : wording === "declined" && intent === "draft" ? undefined : intent;
  const turn: ConversationTurn = planAuthorTurn({ ...input, intent: localIntent });
  if (intent === "help") turn.requestedHelp = true;
  if (turn.step === "review_draft" && plan?.cues?.some(c => c.card === "unsafe-control" || c.card === "fear-in-the-room")) {
    return { episodeStyle: turn.episodeStyle, noQuestions: turn.noQuestions, need: "connect" };
  }
  // Who the speaker needed support from is relevant even in a correction
  // or a listening episode. Keep the task itself (including its boundaries).
  const interpersonal = plan?.sharedMoment === "different_reactions" && !input.stopping &&
    !input.exercise && !turn.acceptsBoundary && !turn.noQuestions;
  if (plan?.worsening && !turn.acceptsBoundary && !input.stopping && !input.exercise && (!turn.step || turn.step === "review_draft") && !plan.departureQuote) {
    return { episodeStyle: turn.episodeStyle, worsening: true, need: "witness", noQuestions: true, direction:
      "Попытка сделала человеку хуже. Откликнись с участием на трудность самой попытки. Сними давление продолжать. Не ищи ошибку человека, не предлагай повтор или другое задание." };
  }
  if (turn.step === "listen") return { ...turn, need: "witness", ...(interpersonal && { moment: plan?.sharedMoment }) };
  if (turn.step === "review_draft") return { ...turn, need: "chat", noQuestions: true };
  if (turn.step) return { ...turn, need: turn.step === "draft" ? "write" : "explore" };
  if (plan?.followUpGuard && input.previousReply && !input.newEpisode && !turn.noQuestions &&
      !turn.acceptsBoundary && turn.episodeStyle !== "no_advice" && !input.exercise && !input.stopping &&
      !plan.departureQuote && !plan.activityBarrierQuote && !plan.replyFocus && !plan.currentConcerns &&
      !plan.experience && (!plan.proposal || plan.proposal.state === "open") &&
      !needsChoiceSafeguard(plan.cues) && !plan.cues?.some(c => !["use", "start"].includes(c.action))) {
    turn.followUpGuard = plan.followUpGuard;
  }
  // An illustration can be mistaken for a request to arrange the activity.
  // Keep the grounded conversational intent through a correction and a retry.
  if ((need === "connect" || (need === "explore" && !plan?.proposal && !plan?.followUpGuard)) &&
      (!intent || intent === "clarification") && !plan?.sharedMoment && !plan?.mixedFocus && !plan?.contrast &&
      input.previousReply && !input.newEpisode && !input.exercise && !input.stopping &&
      !turn.acceptsBoundary && !turn.noQuestions && turn.episodeStyle !== "no_advice" &&
      !plan?.currentConcerns && !plan?.replyFocus && !plan?.experience && !plan?.answeredGoal &&
      !plan?.activityBarrierQuote && !plan?.departureQuote && !plan?.blockedGoal &&
      (!plan?.proposal || (plan.proposal.state === "open" && !plan.proposal.feedbackOnly)) &&
      !needsChoiceSafeguard(plan?.cues) && !plan?.cues?.some(c => !["use", "start"].includes(c.action))) {
    turn.personalFocus = need;
  }
  if (intent === "clarification" && interpersonal) return { ...turn, moment: plan?.sharedMoment };
  if (intent === "resolved") return { ...turn, noQuestions: true };
  if (input.exercise || input.stopping || plan?.departureQuote ||
      (intent === "clarification" && need !== "steady")) return turn;
  // A new constraint during clarification can make the old question
  // irrelevant. Keep the case and step, pass only the new information.
  const clarified = plan?.followUpGuard === "check_suggestion" && plan.proposal?.state === "open" && !plan.proposal.feedbackOnly &&
    !plan.departureQuote && !plan.experience && plan.cues?.length === 1 &&
    plan.cues[0].action === "step" && plan.cues[0].phase === "clarify";
  const difficulty = plan?.difficulty && text.includes(plan.difficulty.quote) ? plan.difficulty : undefined;
  const capacityGoal = plan?.blockedGoal === "capacity" && !plan.experience &&
    ((plan.activityBarrierQuote && text.includes(plan.activityBarrierQuote)) ||
      difficulty?.point === "start" || difficulty?.point === "continue");
  const canAddressObstacle = !input.exercise && !input.stopping && !turn.noQuestions && !turn.acceptsBoundary && turn.episodeStyle !== "no_advice" &&
    (!plan?.proposal || clarified) && !plan?.sharedMoment && (!need || ["orient", "act", "connect", "explore"].includes(need) || (capacityGoal && need === "explain")) &&
    !plan?.cues?.some(c => (!clarified && !["use","start"].includes(c.action)) || ["fear-in-the-room","unsafe-control","act-anchor"].includes(c.card));
  const obstacle = canAddressObstacle && input.previousReply && !input.newEpisode && plan?.obstacleQuote &&
    text.includes(plan.obstacleQuote) && !plan.replyFocus && !plan.currentConcerns && !plan.mixedFocus &&
    !plan.contrast && !needsChoiceSafeguard(plan.cues) ? plan.obstacleQuote : undefined;
  // An activity may itself be the goal. Keep the existing route and pass
  // both constraints when they are grounded in this turn.
  // A deadline is context, not the task, while someone needs help stabilising.
  if ((plan?.activityBarrierQuote || (capacityGoal && need === "explain")) && need !== "steady") {
    if (obstacle && plan?.activityBarrierQuote && text.includes(plan.activityBarrierQuote)) turn.obstacleQuote = obstacle;
    if (capacityGoal && canAddressObstacle) {
      turn.blockedGoal = "capacity";
      if (difficulty) turn.difficulty = difficulty;
      if (need === "explain") return { ...turn, need, direction: directions.explain };
    }
    return turn;
  }
  if (asksWhy && !write) return { ...turn, need: "explain", direction: directions.explain };
  if (need === "steady" && !plan?.cues?.some(c => c.card === "act-anchor")) {
    return { ...turn, need, direction: "Начни с участия. Если человек прямо сообщает, что сейчас не справляется с сильной эмоцией, помоги с ближайшей минутой. Одного тревожного ожидания недостаточно для дыхания или заземления. В таком случае останься с его конкретной заботой без телесных упражнений." };
  }
  // A fresh disclosure after declining help isn't another round of negotiation.
  // An offer in the previous turn must not promote it to a new advice request.
  if (plan?.proposal?.state === "declined" && intent !== "help" && (!need || need === "connect" || need === "witness") &&
      !plan.currentConcerns && !plan.experience && !input.newEpisode && !plan.answeredGoal &&
      (plan.replyFocus || (need && !plan.sharedMoment))) {
    return { ...turn, need: "witness" };
  }
  if (plan?.replyFocus) return need === "witness" && intent !== "help" ? { ...turn, need } : turn;
  // A self-directed decision is not a request for instructions or a draft.
  const sharingMore = plan?.sharedMoment || ((need === "connect" || need === "witness") && /[.!…]\s*\p{L}/u.test(request));
  if (!input.newEpisode && input.previousReply && !sharingMore && !plan?.currentConcerns && !plan?.experience && intent !== "help" && !needsChoiceSafeguard(plan?.cues) &&
      (!need || ["connect", "witness", "act"].includes(need)) && !/[?？]|(?:помоги|подскажи|посоветуй|напиши|страшно|тревож|боюсь|не знаю|сомневаюсь|однако| но |вдруг|если|может быть)/iu.test(request) &&
      /^(?:ну[, ]+|тогда |вс[её][, ]+)?(?:я )?решил[аи]? (?:\p{L}+ ){0,3}\p{L}+(?:ть|ться|ти|чь)(?!\p{L})/iu.test(request.trim())) {
    return { ...turn, need: "connect", selfDirected: true, direction:
      "Человек сам выбрал, как поступить. Отзовись одной тёплой фразой. Оставь ему инициативу. Дело может ещё быть впереди. Без вопросов, инструкций и черновиков." };
  }
  if (obstacle) {
    if (need === "explore" && !plan?.blockedGoal && !plan?.experience && !plan?.proposal) {
      turn.constraintContext = obstacle;
    } else turn.obstacleQuote = obstacle;
  }
  if (plan?.experience && !plan.sharedMoment && (!need || ["connect", "witness", "explore"].includes(need))) {
    return { ...turn, ...(canAddressObstacle && difficulty && { difficulty }), need: "explore", direction:
      "Человек уже испробовал способ и сообщил, что вышло. Если человек хочет разобраться, помоги понять, что помешало или пригодилось. Не перечисляй варианты за него. Если причина уже ясна, помоги учесть её. Не назначай повтор прошлой попытки." };
  }
  if (plan?.proposal?.state === "open" && plan.proposal.feedbackOnly && !intent && !input.newEpisode) {
    return { ...turn, need: "connect", noQuestions: true, direction:
      "Оставь выбор собеседнику. Здесь хватит пары тёплых слов от себя без советов и планирования." };
  }
  // A new observation can follow our suggestion without accepting it.
  if (plan?.inquiry?.discovery && plan.proposal?.state === "open" && !input.newEpisode &&
      !need && !intent && !turn.noQuestions && !turn.acceptsBoundary && turn.episodeStyle !== "no_advice" &&
      !plan.sharedMoment && !plan.blockedGoal && !plan.obstacleQuote && !needsChoiceSafeguard(plan.cues) &&
      text.includes(plan.inquiry.quote)) {
    return { ...turn, need: "explore", inquiry: plan.inquiry, direction:
      "Откликнись на новое наблюдение человека. Прежнее предложение остаётся только идеей." };
  }
  if (plan?.proposal?.state === "open" && !input.newEpisode && !plan.sharedMoment &&
      (need === "connect" || need === "witness" || ((!need || need === "act") && !request.includes("?"))) && intent !== "help") {
    // Keep an unchosen suggestion open. A constraint informs the response,
    // but does not start a new task or make someone defend their choice.
    if (turn.personalFocus === "connect" && turn.followUpGuard === "check_suggestion" &&
        plan.obstacleQuote && text.trim() === plan.obstacleQuote && !/[?？]/u.test(request) && !asksForResponse.test(request)) {
      return { ...turn, need: "connect", personalFocus: "reconsider", direction:
        "Пересмотри собственный совет с учётом ответа. Не требуй объяснений, не давай новых заданий и не считай совет решением человека." };
    }
    return { ...turn, need: "connect", direction:
      "Если это только оценка идеи, коротко отзовись и остановись. Не повторяй совет и не переходи к его выполнению. Иначе откликнись на новую трудность. Если тревожит само действие, задай один простой вопрос о главном опасении. Если человек уже объяснил, не переспрашивай. Без новых инструкций." };
  }
  // A concrete obstacle can need attention even with no approved card.
  // Leave the episode, reflection state and the person's choice alone.
  if (plan?.blockedGoal && canAddressObstacle && !plan.experience) {
    turn.blockedGoal = plan.blockedGoal;
    if (difficulty) turn.difficulty = difficulty;
  }
  if (plan?.inquiry && (!need || need === "explore") && !intent && !turn.step && !turn.noQuestions &&
      !turn.acceptsBoundary && !input.stopping && !input.exercise && turn.episodeStyle !== "no_advice" &&
      !needsChoiceSafeguard(plan.cues) && text.includes(plan.inquiry.quote)) {
    turn.inquiry = plan.inquiry;
  }
  const working = plan?.cues?.some(c => c.action !== "use");
  if (need === "witness" && !working && intent !== "help" && !plan?.answeredGoal && !plan?.sharedMoment) {
    // An inferred wish for empathy applies to one turn. Explicit boundaries
    // have already returned above and never enter ordinary follow-up.
    if (input.fromIntake && !turn.noQuestions && !input.stopping && !plan?.departureQuote) {
      return { ...turn, need, direction: "Начни с участия. Если человек только начал рассказывать о трудности, задай один простой вопрос о самом событии. Без советов. При утрате достаточно сочувствия." };
    }
    if (!input.previousReply || input.newEpisode || turn.noQuestions) return { ...turn, step: "listen", need };
    const answered = input.previousReply.trimEnd().endsWith("?");
    return { ...turn, need: "connect", witnessReply: true, direction: answered
      ? "Начни со своей реакции на ответ. Если человек переживает за кого-то, удели внимание именно этому. Не объясняй, почему он переживает, и не оправдывай его, если он себя не обвинял. Не продолжай выяснять то, на что уже ответили."
      : "Откликнись на то, что дорого человеку. Можно заинтересоваться его воспоминанием, не предполагая, что именно люди делали, говорили или чувствовали. Когда тепла достаточно, остановись." };
  }
  const moment = intent !== "help" && (!need || need === "connect" || need === "chat" || need === "witness") ? plan?.sharedMoment : undefined;
  // Don't tell the writer "you already congratulated them" after a veto.
  if (!intent && need === "chat" && moment === "enjoy_together" && turn.followUpGuard === "skip_joke" &&
      !plan?.proposal && !plan?.cues?.length) {
    return { ...turn, need: "connect", direction:
      "Прояви любопытство к тому, что в истории пока осталось за кадром. Если уместен вопрос, начни прямо с него. Не пересказывай развязку. По шутке ещё нельзя судить, насколько это человека задевает." };
  }
  if (moment) return { ...turn, need: "connect", moment };
  // A prior intention to offer help is not evidence that we did, or that
  // the user wants it. Actual proposals and reported trials are handled above.
  if (need === "connect" && !input.newEpisode && input.previousReply) {
    if (intent === "help") return { ...turn, need, direction: directions.act };
    if (plan?.answeredGoal) return { ...turn, need, direction:
      "Теперь ты знаешь ответ на свой вопрос. Что хочется сказать человеку от себя? Когда с ним обошлись плохо, можно прямо отозваться на сам поступок. Если он сомневается в себе, помоги увидеть, чего он не учёл. Пропусти рассуждения о том, что он чувствует." };
    const answered = input.previousReply.trimEnd().endsWith("?");
    return { ...turn, need, direction: answered
      ? "Если стало ясно, что задело, скажи, как сама к этому относишься. Если ответ прояснил только часть истории, учитывай, чего пока не знаешь. Не пересказывай ответ и не задавай следующий вопрос по инерции."
      : "Если человек сам уже объяснил, что происходит, не объясняй ему это снова. Что тебе стало интересно в его истории? Можно спросить о том, что было дальше или чего ему хотелось от другого человека, если это ещё неизвестно. Если человек заговорил о ком-то дорогом, учти, зачем он его упомянул. Когда помощь всё ещё нужна, не бросай эту задачу ради расспросов об отношениях. События и причины его чувств оставь за кадром. Избегай повторного пожелания и своей прошлой мысли даже другими словами." };
  }
  if (need === "connect" && plan?.cues?.some(c => c.guide && ["start", "use", "step"].includes(c.action))) {
    return { ...turn, need, direction: "Начни с участия. Выбери уместный отклик из guide. Если человек осуждает себя, помоги заметить, чего он сейчас не учитывает. Не дублируй историю." };
  }
  return need && need !== "write" && need !== "witness" ? { ...turn, need, direction: directions[need] } : turn;
}
