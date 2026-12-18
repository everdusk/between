import { accepts, affirmative, decline, defers, invitation, returnConsent } from "./companion-consent";
import { outcomeEvidence, outcomeReport, type Observation } from "./companion-outcome";
import { uncertainPlan } from "./companion-agency";
import { assessCompanionSafety } from "./companion-safety";
import { cardProtocols } from "./companion-card-work";
import { companionFlows } from "./companion-flow-catalog";
import { companionProductFeedback } from "./companion-reply";
import { visiblePilotTopic } from "./theme-review";
import type { ThoughtStep } from "./companion-author";
import type { TherapyStore } from "./types";

type Evidence = { messageId: number; step: string; quote: string };
type ReflectionUpdate = { action?: string; id?: string; flowId?: string; step?: string; quote?: unknown; resultKind?: "plan" | "outcome" };
export type ReflectionThread = {
  caseId?: string;
  parentCaseId?: string; // Native exercise carried out within an existing card-based discussion.
  resumeOffer?: boolean;
  reportedOutcome?: string;
  // An observed event remains available even after a later interpretation.
  observation?: { messageId: number; kind: Observation; quote: string };
  // Only verbatim participant evidence from linked thought-record turns.
  thoughtFacts?: Partial<Record<"event" | "thought" | "counterexample" | "reframe", string>>;
  // Link to the user's evidence, never a copy of the proposed intervention.
  trialMessageId?: number;
  pendingFocus?: string;
  id: string;
  flowId: string;
  topicId?: string;
  status: "offered" | "active" | "paused" | "done" | "declined";
  step?: string;
  offeredStep?: string;
  origin: Evidence;
  evidence: Evidence[];
  sourceIds: number[];
  lastMessageId: number;
  updatedAt: string;
  lastReply?: string;
  plan?: { proposal: string; confirmed: string };
};

const byId = new Map(companionFlows.map(flow => [flow.id, flow]));
const shortAnswer = /^(?:да|нет|ага|угу|может быть|не знаю|наверное|точно|пожалуй|вот это|ладно|хорошо)(?:[, ]+(?:да|нет|конечно|наверное|точно|хорошо))?[.!… ]*$/iu;
const stop = /^(?:(?:я )?хочу просто (?:выговориться|поговорить)|(?:давай(?:те)? )?(?:оставим (?:это|тему)|сменим тему)|(?:давай(?:те)? )?без (?:разбора|вопросов|упражнений)|(?:пока )?не хочу (?:обсуждать|разбирать|продолжать))[.!… ]*$/iu;
const noKeep = /(?:не для дневника|не (?:записывай|запиши|сохраняй|сохрани|запоминай|запомни|(?:надо|нужно) (?:записывать|сохранять|запоминать)))(?!\p{L})/iu;
export const directReflectionRequest = /^(?:разбери(?:те)?(?=$|[\s,.!?])|(?:мне хочется|(?:я )?хочу|помоги(?:те)?(?: мне)?|давай(?:те)?|мож(?:ешь|ете|но))(?=\s|[,!])[\s\S]{0,50}?(?:разобрать|разобраться|разбер[её]м|понять (?:почему|что|как)|поработать над|проработать|верн[её]мся к))/iu;
export const evaluationFlowId = "flow-evaluation-meaning";
// Only an invitation from the user can start one of these guided exercises.
export function requestedExercise(text: string) {
  if (!/(?:давай(?:те)?|хочу|разбери(?:те)?|проведи(?:те)?|помоги(?:те)?|дай(?:те)?|мож(?:но|ешь|ете)|хотелось бы|как (?:мне )?пережить)/iu.test(text) ||
      /(?:не хочу|не надо|хватит|обойд[её]мся без|давай без)[^.!?]{0,20}(?:упражнен|разбор|дневник|протокол)|(?:что такое|как устроен|что значит|как работает|расскажи(?:те)? (?:мне )?(?:об|про))[^.!?]{0,50}(?:дневник|запись|кпт)/iu.test(text)) return;
  if (/(?:давай(?:те)?|хочу|проведи(?:те)?|помоги(?:те)?|мож(?:но|ешь|ете))[^.!?\n]{0,42}поведенческ(?:ую|ой) активаци(?:ю|и)/iu.test(text) &&
      !/(?:не хочу|не надо|хватит|без |не будем|расскажи|объясн|что такое|как (?:устроена|работает)|узнать|почитать|(?<!\p{L})о |про )[^.!?\n]{0,40}поведенческ/iu.test(text))
    return "flow-activation";
  const guidedThought = text.split(/[.!?\n]/u).some(sentence =>
    /(?:разобр|разбер|провер)\p{L}*/iu.test(sentence) && /(?<![\p{L}\p{N}])кпт(?![\p{L}\p{N}])/iu.test(sentence) &&
    /мысл[ьиьяею]/iu.test(sentence) && !/(?:не хочу|не надо|давай без|без кпт|не по кпт|не (?:будем |надо )?(?:разбир|разобр|разбер|провер))/iu.test(sentence));
  // A personal thought can follow the request in its own sentence.
  const personalThought = /(?:разобр\p{L}*|разбер\p{L}*|провер\p{L}*) (?:это )?по кпт[.!?:,\s]+(?:(?:у меня |мне )?(?:в голове|кажется|мысль|крутится)|я )/iu.test(text) &&
    !/(?:не хочу|не надо|давай без|без кпт|не по кпт|не (?:будем |надо )?(?:разбир|разобр|разбер|провер))/iu.test(text);
  if (guidedThought || personalThought || /(?:дневник|запись|протокол|таблиц\p{L}*) (?:автоматических )?мыслей/iu.test(text))
    return "flow-thought-record";
  if (/(?:паник|трево[гж]|страшно|страха|плачу|разревел|сл[её]з)/iu.test(text) &&
      /(?:упражнени|заземл|помоги(?:те)? (?:мне )?успокоиться|как (?:мне )?пережить (?:эту|ближайшую) минуту)/iu.test(text))
    return "flow-steady-now";
}

const stopsExercise = (text: string) =>
  /(?:^|[,!.?]\s*|^ладно[, ]+)хватит (?:копаться|разбирать)(?!\p{L})/iu.test(text.trim()) ||
  /^(?:вс[её][, ]+)?(?:хватит (?:упражнений|разбора)|остановим(?:ся| разбор)|(?:давай(?:те)? )?закончим на этом|(?:давай(?:те)? |пока )?без (?:упражнений|разбора))(?=$|[,!.?…\s])/iu.test(text.trim()) ||
  /(?:от (?:любых|этих|всех) упражнений (?:мне |стало |ещ[её] |только )*хуже|просто (?:посиди(?:те)?|побудь(?:те)?) со мной[, ]+без вопросов|(?:^|[.!?]\s*)(?:я )?хочу (?:пока )?остановиться[.!… ]*$)/iu.test(text);
const roleCue = /(?:оплат\p{L}*|платн\p{L}*|(?:я|мы) платим|я плачу|заплат\p{L}*|клиент\p{L}*|за услуг[уи]|оказать услуг[уи]|по договору|формальн\p{L}*|роль|отношен\p{L}* (?:с |где))/iu;
const evaluationCue = /(?:критик\p{L}*|оцен\p{L}*|замечани\p{L}*|правк\p{L}*|стыд\p{L}*|вин[ауе]|волнова\p{L}*|тревож\p{L}*|до[ -]?работк\p{L}*|фидб[эе]к\p{L}*|спокой\p{L}*|обратн\p{L}* связ\p{L}*)/iu;
const meaningCue = /(?:име\p{L}* прав[оа]|такого права|смея\p{L}*|насмеш\p{L}*|осужд\p{L}*|крив\p{L}* работ\p{L}*|отвлек\p{L}*|боюсь показ\p{L}*|сам[аои]? выбира\p{L}*|могу попросить|мне нужн\p{L}* помощ\p{L}*)/iu;
const meaningFollowUp = /^(?:(?:да|нет|не)[, ]+)?(?:(?:но )?как|как это сделать|там глубже|расскажи подробнее)[.!?… ]*$/iu;
const seeksMeaning = /(?:в ч[её]м разница|что такого|(?:как|почему)[^.!?]{0,60}(?:перенести|воспринима\p{L}*|спокойнее)|(?:найти|поймать) (?:ту самую |эту )?мысль|(?:может[, ]+)?поможешь[?!.… ]*$)/iu;

export function evaluationReflectionRequest(text: string, previous = "") {
  const context = text + "\n" + previous.slice(0, 500);
  const contrast = /(?:^|[\s,])(?:а|но) (?:с|у|дома|на|для|при|по)\s/iu.test(context);
  const question = directReflectionRequest.test(text) || seeksMeaning.test(text) || (contrast && /почему так\s*\?/iu.test(text));
  return !stop.test(text.trim()) && !defers(text.trim()) && !noKeep.test(text) && question &&
    (roleCue.test(context) || contrast) && evaluationCue.test(context);
}
export const asksToExplore = (reply: string) => invitation.test(reply);
const intendsAction = /^(?:(?:да|ок(?:ей)?|хорошо)[, ]+)?(?:я )?(?:попробую|попрошу|сделаю|так и сделаю|напишу|скажу|покажу|готов[аы]? попробовать|решил[аи]? попробовать)(?=$|[\s,.!:…])/iu;
const didNotTry = /(?:пока|ещ[её]|так и) (?:ничего )?не (?:попроб|спрос|попрос|напис|сдел|дела|нача|показ)|(?:планирую|собираюсь|намерена?) (?:вс[её]-таки )?\p{L}+/iu;

const shortConfirmation = (line: string) => shortAnswer.test(line) || affirmative.test(line) ||
  /^(?:да[, ]+)?(?:давай(?:те)? (?:попробуем|подумаем|разбер[её]м(?:ся)?(?: это)?|начн[её]м|поговорим)|мне хотелось бы)[.!… ]*$/iu.test(line);

const reflectionRules = [
  "ЦЕПОЧКИ В ЧАТЕ",
  "В reflection есть сохранённые разборы и связь с последней репликой. Это личные данные для ответа. Выбирай один уместный шаг разбора. Сначала дай содержательный ответ на текущую просьбу. На одном шаге можно объяснить мысль, показать, чем отличаются два варианта, или дать готовую фразу. Пользуйся тем, что уже выяснили, и пропускай вопросы, на которые уже есть ответ. После паузы начинай с новой детали и используй предыдущий выбор или план, если он ещё подходит.",
  "Предложи разобрать тему глубже, если из разговора ясно, что за разовым эпизодом есть конкретная трудность, к которой человек возвращается. Дай короткий человеческий отклик и одно приглашение с вопросительным знаком. В приглашении скажи, что именно вместе посмотрим. Верни reflectionUpdate {action:\"offer\",flowId,step,quote}, где step — с какого входного шага стоит начать после согласия, quote — дословный фрагмент текущих слов человека. При прямой просьбе разобрать вопрос можно сразу начать с уместного входного шага и вернуть {action:\"begin\",flowId,step,quote}.",
  "Если reflection.acceptedId задан, это согласие на конкретное приглашение. Продолжи сразу. В живом чате задай один вопрос. Если ты предложил пару вопросов для самостоятельного размышления, можешь дать два-три на выбор. Верни {action:\"step\",id,step} с тем шагом, к которому относится твой ответ. Поле step должно быть из next у выбранного разбора. Добавь quote, если человек вместе с согласием рассказал о конкретной мысли, ситуации или действии.",
  "При продолжении активного разбора верни {action:\"step\",id,step,quote}. В quote возьми короткий дословный ответ человека, который обосновывает шаг. Если всё ещё нужен тот же шаг, можно сохранить его. При переходе в result добавь resultKind:\"plan\", если человек решил попробовать, или \"outcome\", если он уже рассказал об исходе. Согласие просто поговорить и отказ от пробы ничего не планируют. Любое упражнение предложи с возможностью отказаться.",
  "Если человек сменил тему, ответь по новой теме и опусти reflectionUpdate. Когда он вернётся, используй сохранённый шаг, прогноз, план или результат. Если он сообщает об исходе спустя время, сопоставь с тем, чего он ждал, и развей ответ. Если он сказал, что до пробы не дошло, в «Тревожном прогнозе» выбери blocked, даже если раньше он согласился попробовать. Измени предложение с учётом уже названной помехи. В plan.proposal лежат слова бота, а в plan.confirmed слова человека. Одно «да» относится только к вопросу, на который человек отвечает. При двух похожих разборах и неясной связи уточни, о каком речь.",
  "При просьбе отложить можно вернуть {action:\"pause\",id,quote}. Если человек дал понять, что вопрос прояснился или решил закончить, верни {action:\"finish\",id,quote}. Если передумал, просто выслушай. declined означает, что человек уже отказался от приглашения. Вернись к такому разбору, если он сам просит. Безопасность важнее разбора. В ситуации угрозы или острого кризиса опусти reflectionUpdate.",
  "Если есть активный разбор, сначала следуй его сохранённому шагу. Карточка может помочь сформулировать ответ, если подходит к этому шагу. В reply не упоминай названия приёмов, внутренние шаги или сохранение разбора. Не назначай напоминание о разборе без просьбы.",
].join("\n");

const guidedExercises = new Set(["flow-thought-record", "flow-steady-now"]);
const entryGuides = new Map(companionFlows.map(flow => [flow.id,
  flow.id + " " + flow.title + ". " + flow.when + " Вход " +
  (flow.entrySummary ?? flow.start.map(key => key + " " + flow.steps[key].guide).join(" ")) + (guidedExercises.has(flow.id) ? " " + flow.stop : "")]));
const ordinaryEntries = [...entryGuides].filter(([id]) => !guidedExercises.has(id)).map(([, guide]) => guide).join("\n");

// Until someone accepts, the writer only needs to know what it can offer.
export const reflectionOfferPrompt = "Если человек возвращается к трудности и хочет разобраться, предложи один уместный разбор. В ответе — короткое приглашение, в reflectionUpdate — action offer, flowId, входной step и дословная quote из новой реплики. При сомнении продолжи беседу. Не начинай упражнение без согласия. Доступные входы:\n" +
  companionFlows.filter(flow => !guidedExercises.has(flow.id))
    .map(flow => flow.id + ": " + flow.title + " (" + flow.start.join(", ") + ")").join("\n");

export function reflectionPrompt(exercise?: string, linkedFlow?: string) {
  // The linked thread already supplies its current step, alternatives and stop condition.
  const entries = exercise ? entryGuides.get(exercise) : linkedFlow && guidedExercises.has(linkedFlow) ? "" : ordinaryEntries;
  return entries ? reflectionRules + "\n" + entries : reflectionRules;
}

export function reconcileReflectionTopics(
  threads: ReflectionThread[] | undefined,
  store: Pick<TherapyStore, "themes" | "forgottenTopicItems">,
) {
  return threads?.flatMap(thread => {
    if (!thread.topicId) return [thread];
    if (store.forgottenTopicItems?.includes(thread.topicId)) return [];
    const topic = store.themes.find(item => item.id === thread.topicId || item.mergedIds?.includes(thread.topicId!));
    if (topic && !visiblePilotTopic(topic)) return [];
    return [topic && topic.id !== thread.topicId ? { ...thread, topicId: topic.id } : thread];
  });
}

export function reflectionReplyAnchor(threads: ReflectionThread[], exchangeId: number, quote?: string) {
  const thread = threads.find(item => !item.caseId && item.lastMessageId === exchangeId &&
    (item.status === "offered" || item.status === "active"));
  if (!thread) return;
  if (quote && (thread.status === "offered" ? !invitation.test(quote) : !quote.includes("?"))) return;
  return exchangeId;
}

export function evaluationResumeAnchor(
  threads: ReflectionThread[],
  recent: { messageId?: number; user: string; reply: string }[],
  text: string,
) {
  const last = recent.at(-1);
  if (!last || !companionProductFeedback(last.user)) return;
  const continuation = meaningFollowUp.test(text.trim()) && !last.reply.includes("?");
  if (!continuation && !evaluationCue.test(text) && !meaningCue.test(text)) return;
  const source = recent.findLast(item => !companionProductFeedback(item.user));
  return threads.find(thread => thread.status === "active" && thread.flowId === evaluationFlowId &&
    thread.lastMessageId === source?.messageId)?.lastMessageId;
}

// Plan against the same graph that validates the saved transition. Advance only one edge.
export function reachableThoughtStep(target?: ThoughtStep, current?: string): ThoughtStep | undefined {
  if (!target) return;
  const flow = byId.get("flow-thought-record")!;
  if (!current) return flow.start.includes(target) ? target : "alternative";
  if (!flow.steps[current]) return;
  if (current === target || flow.steps[current].next.includes(target)) return target;
  const via = flow.steps[current].next.find(step => flow.steps[step]?.next.includes(target));
  return via as ThoughtStep | undefined;
}

function stepView(flowId: string, step?: string) {
  const flow = byId.get(flowId);
  if (!flow) return;
  const next = step ? [step, ...(flow.steps[step]?.next ?? [])] : flow.start;
  return {
    step,
    next: Object.fromEntries(next.map(key => [key, flow.steps[key].guide])),
    stop: flow.stop,
    finish: cardProtocols[flow.id]?.finish,
  };
}

export function reflectionContext(
  threads: ReflectionThread[] | undefined,
  text: string,
  linkedMessageId: number | undefined,
  topicId?: string,
  relatedIds?: ReadonlySet<string>,
) {
  if (noKeep.test(text) || assessCompanionSafety(text)) return;
  const list = (threads ?? []).filter(thread => byId.has(thread.flowId) &&
    (thread.status !== "offered" || thread.lastMessageId === linkedMessageId));
  const current = list.find(thread => thread.lastMessageId === linkedMessageId &&
    (!topicId || !thread.topicId || thread.topicId === topicId) &&
    (thread.status === "offered" || thread.status === "active"));
  const pending = threads?.find(thread => thread.status === "offered" &&
    ((topicId && thread.topicId === topicId) || sameConcern(thread.origin.quote, text)));
  const acceptedId = current?.status === "offered" && accepts(text.trim()) ? current.id : undefined;
  const ranked = [...list].sort((a, b) =>
    Number(b.id === current?.id) - Number(a.id === current?.id) ||
    Number(Boolean(topicId && b.topicId === topicId)) - Number(Boolean(topicId && a.topicId === topicId)) ||
    Number(Boolean(relatedIds?.has(b.id))) - Number(Boolean(relatedIds?.has(a.id))) ||
    Number(sameConcern(b.origin.quote, text)) - Number(sameConcern(a.origin.quote, text)));
  return {
    linkedId: current?.id,
    acceptedId,
    ...(pending && { pendingOfferFlowId: pending.flowId }),
    ...((stop.test(text.trim()) || stopsExercise(text) || defers(text.trim())) && { stopping: true }),
    threads: ranked.slice(0, 6).map((thread, index) => ({
      id: thread.id, flowId: thread.flowId, topicId: thread.topicId, status: thread.status,
      startedWith: thread.origin.quote, updatedAt: thread.updatedAt,
      ...(thread.thoughtFacts && { thoughtFacts: thread.thoughtFacts }),
      ...(thread.reportedOutcome && { reportedOutcome: thread.reportedOutcome }),
      ...(thread.observation && { observation: thread.observation }),
      ...(index < 3 && { lastReply: thread.lastReply }),
      ...(thread.plan && { plan: { proposal: thread.plan.proposal, confirmed: thread.plan.confirmed } }),
      evidence: thread.evidence
        .filter((item, position) => position >= thread.evidence.length - (index < 3 ? 5 : 2) ||
          item.step === "prediction" ||
          (thread.flowId === "flow-thought-record" && position === thread.evidence.findLastIndex(other => other.step === item.step)) ||
          (thread.flowId === evaluationFlowId && ["contrast", "meaning", "past", "reframe"].includes(item.step) &&
            position === thread.evidence.findLastIndex(other => other.step === item.step)))
        .map(item => ({ step: item.step, text: item.quote })),
      ...stepView(thread.flowId, thread.step),
      ...(thread.offeredStep && thread.status === "offered" && { offeredStep: thread.offeredStep }),
    })),
  };
}

function evidenceFrom(raw: unknown, text: string) {
  if (typeof raw !== "string") return "";
  const quote = raw.trim();
  return quote && quote.length <= 280 && text.includes(quote) ? quote : "";
}

function sameConcern(left: string, right: string) {
  const words = (value: string) => new Set((value.toLowerCase().replace(/ё/gu, "е").match(/\p{L}{5,}/gu) ?? [])
    .map(word => word.slice(0, 5)));
  const a = words(left), b = words(right);
  const shared = [...a].filter(word => b.has(word)).length;
  return shared >= 2 && shared >= Math.min(a.size, b.size) / 3;
}

type ReflectionTurnInput = {
  interventionRemoved?: boolean;
  text: string; reply: string; messageId: number; at: string; topicId?: string; linkedMessageId?: number; previousUser?: string;
  topicEnding?: "stop" | "settled"; previouslyOffered?: boolean; stopExploring?: boolean;
  sharingMoment?: boolean;
};

const explicitTopicStop = /^(?:(?:ну|ладно|да|спасибо|вс[её])[,!.… ]+)*(?:(?:давай(?:те)? )?(?:на этом )?(?:закончим|завершим|остановимся)(?: (?:на этом|разбор|упражнение|дневник))?|хватит(?: (?:об этом|на сегодня))?|(?:больше )?не хочу (?:об этом говорить|это обсуждать))[.!?… ]*$/iu;
const endsCurrentExercise = /(?:^|[,.!?…]\s*|\sи\s+)(?:давай(?:те)?\s+)?(?:закончим|завершим|прерв[её]м|остановим)\s+(?:(?:этот|это)\s+)?(?:разбор|упражнение|дневник|с (?:разбором|упражнением|дневником))(?=$|[.!…])/iu;
const settledTopic = /^(?:(?:да|спасибо)[, ]+)*(?:мне (?:теперь |вс[её] )?ясно|(?:теперь )?разобрал(?:ась|ся)|(?:с этим |теперь )?понятно)[.!… ]*$/iu;

// A chosen next activity already answers the switching question.
function alreadyChoseNextTurn(text: string) {
  return /(?<!\p{L})(?:расскажи(?:те)?|отвлеки(?:те)?|пошути(?:те)?|подскажи(?:те)?|помоги(?:те)?|напиши(?:те)?|поговорим (?:лучше )?(?:про|о|об)|(?:давай(?:те)?|лучше|хочу) (?:лучше )?(?:про|обсудим|поговорим о)|без вопросов|не отвечай(?:те)?)(?!\p{L})/iu.test(text);
}

// Match the entire answer. A refusal followed by a question or a new subject is a turn of its own.
export function declinesConversationOffer(text: string) {
  const words = text.toLowerCase().replaceAll("ё", "е").replace(/[,!.…🤝🙏]+/gu, " ").trim().replace(/\s+/gu, " ");
  return (!text.includes("?") && explicitTopicStop.test(words)) || /^(?:(?:ну|ой|спасибо) )?(?:(?:нет|неа|не|не хочу|не надо)(?: (?:это |на этом )?все)?|(?:на этом |это )?все|на сегодня (?:все|хватит)|мне (?:хватит|достаточно)|пока|давай закончим|закончим)(?: (?:на сегодня|спасибо|пока)){0,2}$/u.test(words);
}

export function applyReflectionTurn(threads: ReflectionThread[] | undefined, raw: unknown, input: ReflectionTurnInput) {
  const line = input.text.trim();
  if (noKeep.test(line) || assessCompanionSafety(line) || threads?.some(t => t.sourceIds.includes(input.messageId))) {
    return { threads: threads ?? [], handled: undefined, conversationOffer: undefined };
  }
  const topicEnding = (explicitTopicStop.test(line) || endsCurrentExercise.test(line)) ? "stop" :
    input.topicEnding === "settled" && !outcomeEvidence(line, line) ? undefined : input.topicEnding;
  const turn = { ...input, topicEnding };
  const result = applyReflectionUpdate(threads, raw, turn);
  const applied = result.handled || !raw || typeof raw !== "object" ? result : applyReflectionUpdate(threads, undefined, turn);
  const current = applied.handled && applied.threads.find(thread => thread.lastMessageId === input.messageId);
  const completed = current && current.status === "done";
  let conversationOffer: string | undefined;
  if (!alreadyChoseNextTurn(line)) {
    if (topicEnding === "stop") conversationOffer = "Переключимся на что-нибудь другое?";
    // Resolving a worry can start a new exchange, for instance sharing a joke.
    else if (!input.sharingMoment && (!current || completed) && !input.previouslyOffered && (completed || input.previousUser) &&
      (topicEnding === "settled" || (completed && settledTopic.test(line)))) {
      conversationOffer = "Ещё немного поговорим об этом или переключимся на что-нибудь другое?";
    }
  }
  return { ...applied, conversationOffer };
}

function applyReflectionUpdate(
  threads: ReflectionThread[] | undefined,
  raw: unknown,
  input: ReflectionTurnInput,
) {
  const list = threads ?? [];
  const { text, reply, messageId, at, topicId, linkedMessageId } = input;
  const line = text.trim();
  const linked = list.find(thread => thread.lastMessageId === linkedMessageId &&
    (thread.status === "offered" || thread.status === "active"));
  if (linked && (input.stopExploring || stop.test(line) || input.topicEnding === "stop" || stopsExercise(line) || defers(line) || (linked.status === "offered" && decline.test(line)))) {
    const paused: ReflectionThread = {
      ...linked, status: linked.status === "offered" ? "declined" : "paused", updatedAt: at, lastMessageId: messageId,
      sourceIds: [...new Set([...linked.sourceIds, messageId])],
    };
    return { threads: [paused, ...list.filter(thread => thread !== linked)], handled: true };
  }
  if (input.interventionRemoved) {
    // The intervention was removed, not the person's contribution. Preserve
    // adjacency so a stop on the very next turn still pauses this exercise.
    if (!linked || linked.status !== "active" || linked.lastMessageId >= messageId) return { threads: list };
    const heard = { ...linked, updatedAt: at, lastMessageId: messageId,
      sourceIds: [...new Set([...linked.sourceIds, messageId])] };
    return { threads: list.map(t => t === linked ? heard : t), handled: true };
  }
  const evaluationRequested = evaluationReflectionRequest(text, input.previousUser);
  const startingEvaluation = evaluationRequested && !list.some(thread =>
    thread.flowId === evaluationFlowId && (thread.status === "active" || thread.status === "paused") &&
    (thread === linked || (topicId && thread.topicId === topicId) || sameConcern(thread.origin.quote, line)));
  const asksToContinue = meaningFollowUp.test(line);
  const extendsEvaluation = linked?.flowId === evaluationFlowId && linked.status === "active" &&
    (!topicId || !linked.topicId || topicId === linked.topicId) &&
    (asksToContinue || shortConfirmation(line) || evaluationCue.test(line) || meaningCue.test(line) ||
      sameConcern(linked.origin.quote, line));
  const acceptedStart = linked?.status === "offered" && (!topicId || !linked.topicId || linked.topicId === topicId) && accepts(line) && !asksToExplore(reply)
    ? linked.offeredStep ?? byId.get(linked.flowId)?.start[0] : undefined;
  const requestedMethod = requestedExercise(line);
  const method = requestedMethod ? byId.get(requestedMethod) : undefined;
  const proposal = raw && typeof raw === "object" ? raw as ReflectionUpdate : undefined;
  // A card case ID is not a native exercise ID. Explicit consent is enough to start the real graph.
  const startRequested = method && !list.some(t => t.flowId === method.id &&
    (t.status === "active" || t.status === "offered" || t.status === "paused") &&
    (!topicId || !t.topicId || t.topicId === topicId));
  const proposed: ReflectionUpdate | undefined = startRequested && method
    ? { action: "begin", flowId: method.id,
      step: proposal?.step && method.start.includes(proposal.step) ? proposal.step : method.start[0], quote: line.slice(0, 280) }
    : proposal ? proposal
    : input.topicEnding === "settled" && linked?.status === "active"
      ? { action: "finish", id: linked.id, quote: line.slice(0, 280) }
    : acceptedStart && linked
      ? { action: "step", id: linked.id, step: acceptedStart }
      : extendsEvaluation && linked.step
      ? { action: "step", id: linked.id, step: linked.step, quote: line.slice(0, 280) }
      : startingEvaluation && !linked && !shortConfirmation(line)
        ? { action: "begin", flowId: evaluationFlowId, step: "contrast", quote: line.slice(0, 280) }
        : undefined;
  if (!proposed || ((stop.test(line) || stopsExercise(line) || defers(line)) && proposed.action !== "pause")) return { threads: list };
  let update = proposed;
  // A named exercise is an explicit request in the incoming message itself. Models sometimes drop quotation marks when citing it.
  const explicitExercise = update.action === "begin" && requestedExercise(line) === update.flowId && Boolean(update.flowId);
  const quote = evidenceFrom(update.quote, text) || (explicitExercise ? line.slice(0, 280) : "");
  const lastReply = reply.trim().slice(0, 360);
  if (update.action === "offer" || update.action === "begin") {
    const flow = byId.get(update.flowId ?? "");
    if (!flow || !quote || shortConfirmation(line)) return { threads: list };
    if (update.action === "offer" && linked &&
        (!topicId || !linked.topicId || linked.topicId === topicId)) return { threads: list };
    if (update.action === "offer" ? !invitation.test(reply) || decline.test(line) :
      !(directReflectionRequest.test(line) || requestedExercise(line) === flow.id || (flow.id === evaluationFlowId && evaluationRequested)) ||
      !update.step || !flow.start.includes(update.step)) return { threads: list };
    if (list.some(thread => thread.flowId === flow.id &&
        (thread.status === "active" || thread.status === "paused" || thread === linked ||
          (thread.status === "declined" && update.action === "offer")) && (
      Boolean(topicId && thread.topicId === topicId) || thread.origin.quote === quote ||
      (thread.status === "declined" && sameConcern(thread.origin.quote, quote))
    ))) return { threads: list };
    const thread: ReflectionThread = {
      id: String(messageId), flowId: flow.id, topicId, status: update.action === "offer" ? "offered" : "active",
      ...(update.action === "begin" && { step: update.step }),
      ...(update.action === "offer" && update.step && flow.start.includes(update.step) && { offeredStep: update.step }),
      origin: { messageId, step: "origin", quote }, evidence: [],
      sourceIds: [messageId], lastMessageId: messageId, updatedAt: at, lastReply,
    };
    // Keep at most one invitation waiting for a reply.
    return { threads: [thread, ...list.filter(item => thread.status !== "offered" || item.status !== "offered")].slice(0, 12), handled: true };
  }
  const thread = list.find(item => item.id === update.id);
  const flow = thread && byId.get(thread.flowId);
  if (!thread || !flow || thread.status === "done" || thread.status === "declined") return { threads: list };
  const isLinked = thread === linked;
  const acceptance = isLinked && thread.status === "offered" && accepts(line) && !asksToExplore(reply);
  const declineOffer = isLinked && thread.status === "offered" && update.action === "pause" && Boolean(quote);
  if (thread.status === "offered" && !declineOffer && (!acceptance || update.action !== "step")) return { threads: list };
  if (!acceptance && (!quote || (!isLinked && shortConfirmation(line)))) return { threads: list };
  const report = outcomeReport(line, quote);
  if (update.action === "finish" && (thread.status !== "active" || !report)) return { threads: list };
  if (topicId && thread.topicId && topicId !== thread.topicId) return { threads: list };
  const currentStep = thread.step;
  // An observed reply or worsening answers the current question without
  // closing the exercise or authorizing a new trial.
  if (update.action === "finish" && (!report?.canFinish || report.observation === "feeling")) {
    if (!report?.observation || !currentStep || !isLinked) return { threads: list };
    update = { ...update, action: "step", step: currentStep, resultKind: "outcome" };
  }
  // Reporting a change in feeling answers a question. The user can still continue the exercise.
  if (update.action === "finish" && input.topicEnding !== "settled" && currentStep && isLinked && guidedExercises.has(flow.id) &&
      !/(?:закончим|закончить|завершим|достаточно|хватит|на этом вс[её]|мне (?:вс[её] )?ясно|разобрал(?:ась|ся)|больше не (?:хочу|надо))/iu.test(line)) {
    const review = flow.id === "flow-thought-record" ? "check" : "notice";
    update = { ...update, action: "step", step: flow.steps[currentStep]?.next.includes(review) ? review : currentStep };
  }
  const allowed = currentStep ? [currentStep, ...(flow.steps[currentStep]?.next ?? [])]
    : acceptance && thread.offeredStep ? [thread.offeredStep] : flow.start;
  const isEvaluation = flow.id === evaluationFlowId;
  const evaluationTrialOutcome = !asksToContinue && (currentStep === "trial" || currentStep === "result") &&
    !/^(?:в детстве|бывало|раньше|когда я (?:был[аи]?|учил\p{L}*)|у меня уже был случай)/iu.test(line);
  const reportsOutcome = update.resultKind === "outcome" && report && !shortConfirmation(line) &&
    (!isEvaluation || evaluationTrialOutcome) &&
    !intendsAction.test(line) && !didNotTry.test(line) && !defers(line);
  // A generated step is not permission to reopen a paused exercise. A
  // reported outcome can still be recorded without asking to start again.
  if (thread.status === "paused" && update.action === "step") {
    const consent = returnConsent(line, Boolean(thread.resumeOffer && thread.lastMessageId === linkedMessageId));
    const resultStep = reportsOutcome && update.step === "result" && flow.steps.result;
    if (consent === "stop" || (consent !== "resume" && !resultStep)) return { threads: list };
  }
  if (currentStep && reportsOutcome && flow.steps.result) allowed.push("result");
  const proposedStep = update.action === "step" ? update.step : currentStep;
  if (flow.id === "flow-thought-record" && currentStep === "evidence" && proposedStep === "check" &&
      (shortConfirmation(quote) || quote === thread.origin.quote || thread.evidence.some(item => item.quote === quote))) {
    return { threads: list };
  }
  if (update.action === "step" ? !proposedStep || !allowed.includes(proposedStep) :
    update.action !== "pause" && update.action !== "finish") return { threads: list };
  // Agreement to discuss something is not agreement to carry it out.
  const offeredPlan = isLinked && Boolean(thread.lastReply && invitation.test(thread.lastReply) &&
    thread.lastReply.split("?").length === 2 &&
    /(?:хочешь|хотите|будешь|будете) [^.!?]{0,80}попробовать[^.!?]*\?\s*$/iu.test(thread.lastReply) &&
    !/(?: или |обсуд|разбер|подум|разобр)/iu.test(thread.lastReply));
  const explicitlyCommits = intendsAction.test(line) && intendsAction.test(quote) && !uncertainPlan(line);
  const confirmsPlan = update.resultKind === "plan" &&
    (explicitlyCommits || (offeredPlan && affirmative.test(line) && affirmative.test(quote) && shortConfirmation(line)));
  // The model can describe a confirmed trial as its current step. Save the plan
  // in the result step when the flow allows it and the person actually committed.
  const step = update.action === "step" && confirmsPlan && explicitlyCommits && proposedStep &&
    flow.steps[proposedStep]?.next.includes("result") ? "result" : proposedStep;
  if (step === "result" && currentStep !== step &&
      !confirmsPlan && !reportsOutcome) return { threads: list };
  const recordEvidence = quote && update.action !== "pause" && !shortConfirmation(line) && !(isEvaluation && asksToContinue);
  const evidenceStep = currentStep ?? "origin";
  const previousEvidence = thread.evidence.findLast(item => item.step === evidenceStep && item.quote !== quote);
  const next: ReflectionThread = {
    ...thread,
    status: declineOffer ? "declined" : update.action === "pause" ? "paused" : update.action === "finish" ? "done" : "active",
    topicId: thread.topicId ?? topicId, step, lastMessageId: messageId, updatedAt: at, lastReply,
    sourceIds: [...new Set([...thread.sourceIds, messageId])],
    evidence: recordEvidence
      ? [...thread.evidence.filter(item => item.step !== evidenceStep || item === previousEvidence),
        { messageId, step: evidenceStep, quote: (update.action === "finish" || reportsOutcome) && report ? report.statement : quote }]
      : thread.evidence,
    // Being in the result step can mean waiting for a trial. Only an
    // actual report fills the outcome slot; a new trial clears the old one.
    ...(update.action === "step" && reportsOutcome && { reportedOutcome: report.statement }),
    ...(recordEvidence && (reportsOutcome || update.action === "finish") && report?.observation &&
      { observation: { messageId, kind: report.observation, quote: report.statement } }),
    ...(step === "result" && currentStep !== step && confirmsPlan && { reportedOutcome: undefined, observation: undefined, plan: {
      proposal: offeredPlan && !explicitlyCommits ? thread.lastReply ?? "" : "", confirmed: quote,
    } }),
  };
  return { threads: [next, ...list.filter(item => item !== thread)], handled: true };
}
