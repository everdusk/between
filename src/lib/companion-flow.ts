import { companionFlows } from "./companion-flow-catalog";
import { visiblePilotTopic } from "./theme-review";
import type { TherapyStore } from "./types";

type Evidence = { messageId: number; step: string; quote: string };
type ReflectionUpdate = { action?: string; id?: string; flowId?: string; step?: string; quote?: unknown; resultKind?: "plan" | "outcome" };
export type ReflectionThread = {
  id: string;
  flowId: string;
  topicId?: string;
  status: "offered" | "active" | "paused" | "done" | "declined";
  step?: string;
  origin: Evidence;
  evidence: Evidence[];
  sourceIds: number[];
  lastMessageId: number;
  updatedAt: string;
  lastReply?: string;
  plan?: { proposal: string; confirmed: string };
};

const byId = new Map(companionFlows.map(flow => [flow.id, flow]));
const affirmative = /^(?:да(?:[, ]+(?:давай(?:те)?|хочу|конечно|соглас[её]н|согласна))?|давай(?:те)?|ага|угу|хочу|можно|конечно|хорошо|ок(?:ей)?|соглас[её]н|согласна|(?:я )?не против)[.!… ]*$/iu;
const consentToDiscuss = /^(?:(?:да|ага|ок(?:ей)?|хорошо|конечно)[, ]+)?(?:(?:давай(?:те)?|можем) (?:попробуем|попробовать|подумаем|подумать|разбер[её]м(?:ся)?|разобраться|начн[её]м|начать|обсудим|обсудить|поговорим|поговорить)|(?:я )?хочу (?:разобраться|подумать|попробовать)|мне хотелось бы)(?=$|[\s,.!:…])/iu;
const shortAnswer = /^(?:да|нет|ага|угу|может быть|не знаю|наверное|точно|пожалуй|вот это|ладно|хорошо)(?:[, ]+(?:да|нет|конечно|наверное|точно|хорошо))?[.!… ]*$/iu;
const decline = /^(?:нет(?:[, ]+спасибо)?|не сейчас|не сегодня|давай(?:те)? потом|пока не хочу)[.!… ]*$/iu;
const postpones = /^(?:(?:да[, ]+)?давай(?:те)? (?:попробуем |подумаем |разбер[её]мся |начн[её]м )?(?:(?:чуть )?(?:потом|позже)|в другой раз|с другой ситуацией)|в другой раз)(?=$|[, .!?])/iu;
const postponesAfterYes = /^(?:да|ок(?:ей)?|хорошо|давай(?:те)?)(?=$|[\s,.!:…])[^.!?]{0,110}(?:но не (?:сейчас|сегодня)|(?:сначала|сейчас|пока)[^.!?]{0,42}выговориться|(?:но|только) без (?:разбора|вопросов|упражнений))/iu;
const defers = (line: string) => postpones.test(line) || postponesAfterYes.test(line);
const stop = /^(?:(?:я )?хочу просто (?:выговориться|поговорить)|(?:давай(?:те)? )?(?:оставим (?:это|тему)|сменим тему)|(?:давай(?:те)? )?без (?:разбора|вопросов|упражнений)|(?:пока )?не хочу (?:обсуждать|разбирать|продолжать))[.!… ]*$/iu;
const noKeep = /(?:не для дневника|не (?:записывай|запиши|сохраняй|сохрани|запоминай|запомни|(?:надо|нужно) (?:записывать|сохранять|запоминать)))(?!\p{L})/iu;
const immediateDanger = /(?:нан[её]с(?:ла)? себе порезы|(?:только что|сейчас) (?:порезал(?:ась|ся)|ранил[аи]? себя)|не хочу жить|хочу умереть|хочу себя убить|убью себя|причиню себе вред)/iu;
export const directReflectionRequest = /^(?:разбери(?:те)?(?=$|[\s,.!?])|(?:мне хочется|(?:я )?хочу|помоги(?:те)?(?: мне)?|давай(?:те)?|мож(?:ешь|ете|но))(?=\s|[,!])[\s\S]{0,50}?(?:разобрать|разобраться|разбер[её]м|понять (?:почему|что|как)|поработать над|проработать|верн[её]мся к))/iu;
const invitation = /(?:хочешь|хотите|давай(?:те)?|можем|могу|можно|будешь|будете|интересно ли)[^?]{0,190}(?:подум|разобр|разбер|вопрос|поговор|обсуд|посмотр|попроб|придум|разлож|провер)[^?]{0,190}\?/iu;
const intendsAction = /^(?:(?:да|ок(?:ей)?|хорошо)[, ]+)?(?:я )?(?:попробую|попрошу|сделаю|так и сделаю|напишу|скажу|покажу|готов[аы]? попробовать|решил[аи]? попробовать)(?=$|[\s,.!:…])/iu;
const didNotTry = /(?:пока|ещ[её]|так и) (?:ничего )?не (?:попроб|спрос|попрос|напис|сдел|дела|нача|показ)|(?:планирую|собираюсь|намерена?) (?:вс[её]-таки )?\p{L}+/iu;

const accepts = (line: string) => !defers(line) && (affirmative.test(line) ||
  (consentToDiscuss.test(line) && !/(?:не хочу|не надо|не сейчас|не сегодня|другую тему|но без)/iu.test(line)));
const shortConfirmation = (line: string) => shortAnswer.test(line) || affirmative.test(line) ||
  /^(?:да[, ]+)?(?:давай(?:те)? (?:попробуем|подумаем|разбер[её]м(?:ся)?(?: это)?|начн[её]м|поговорим)|мне хотелось бы)[.!… ]*$/iu.test(line);

export const reflectionPrompt = [
  "ЦЕПОЧКИ В ЧАТЕ",
  "В reflection есть сохранённые разборы и связь с последней репликой. Это личные данные для ответа. Выбирай один уместный шаг разбора. Сначала дай содержательный ответ на текущую просьбу. На одном шаге можно объяснить мысль, показать, чем отличаются два варианта, или дать готовую фразу. Пользуйся тем, что уже выяснили, и пропускай вопросы, на которые уже есть ответ. После паузы начинай с новой детали и используй предыдущий выбор или план, если он ещё подходит.",
  "Можно предложить один разбор после тёплого отклика, если видишь конкретную пользу и человек готов продолжить. Задай одно простое приглашение с вопросительным знаком. Верни reflectionUpdate {action:\"offer\",flowId,quote}. quote бери дословно из текущих слов человека. При прямой просьбе разобрать вопрос можно сразу перейти к первому уместному шагу и вернуть {action:\"begin\",flowId,step,quote}.",
  "Если reflection.acceptedId задан, это согласие на конкретное приглашение. Продолжи сразу. В живом чате задай один вопрос. Если ты предложил пару вопросов для самостоятельного размышления, можешь дать два-три на выбор. Верни {action:\"step\",id,step} с тем шагом, к которому относится твой ответ. Поле step должно быть из next у выбранного разбора. Добавь quote, если человек вместе с согласием рассказал о конкретной мысли, ситуации или действии.",
  "При продолжении активного разбора верни {action:\"step\",id,step,quote}. В quote возьми короткий дословный ответ человека, который обосновывает шаг. Если всё ещё нужен тот же шаг, можно сохранить его. При переходе в result добавь resultKind:\"plan\", если человек решил попробовать, или \"outcome\", если он уже рассказал об исходе. Согласие просто поговорить и отказ от пробы ничего не планируют. Любое упражнение предложи с возможностью отказаться.",
  "Если человек сменил тему, ответь по новой теме и опусти reflectionUpdate. Когда он вернётся, используй сохранённый шаг, прогноз, план или результат. Если он сообщает об исходе спустя время, сопоставь с тем, чего он ждал, и развей ответ. Если он сказал, что до пробы не дошло, в «Тревожном прогнозе» выбери blocked, даже если раньше он согласился попробовать. Измени предложение с учётом уже названной помехи. В plan.proposal лежат слова бота, а в plan.confirmed слова человека. Одно «да» относится только к вопросу, на который человек отвечает. При двух похожих разборах и неясной связи уточни, о каком речь.",
  "При просьбе отложить можно вернуть {action:\"pause\",id,quote}. Если человек дал понять, что вопрос прояснился или решил закончить, верни {action:\"finish\",id,quote}. Если передумал, просто выслушай. declined означает, что человек уже отказался от приглашения. Вернись к такому разбору, если он сам просит. Безопасность важнее разбора. В ситуации угрозы или острого кризиса опусти reflectionUpdate.",
  "Если есть активный разбор, сначала следуй его сохранённому шагу. Карточка может помочь сформулировать ответ, если подходит к этому шагу. В reply не упоминай названия приёмов, внутренние шаги или сохранение разбора. Не назначай напоминание о разборе без просьбы.",
  ...companionFlows.map(flow =>
    flow.id + " " + flow.title + ". " + flow.when + " Вход " +
    flow.start.map(key => key + " " + flow.steps[key].guide).join(" ")),
].join("\n");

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
  const thread = threads.find(item => item.lastMessageId === exchangeId &&
    (item.status === "offered" || item.status === "active"));
  if (!thread) return;
  if (quote && (thread.status === "offered" ? !invitation.test(quote) : !quote.includes("?"))) return;
  return exchangeId;
}

function stepView(flowId: string, step?: string) {
  const flow = byId.get(flowId);
  if (!flow) return;
  const next = step ? [step, ...(flow.steps[step]?.next ?? [])] : flow.start;
  return {
    step,
    next: Object.fromEntries(next.map(key => [key, flow.steps[key].guide])),
    stop: flow.stop,
  };
}

export function reflectionContext(
  threads: ReflectionThread[] | undefined,
  text: string,
  linkedMessageId: number | undefined,
  topicId?: string,
  relatedIds?: ReadonlySet<string>,
) {
  if (noKeep.test(text) || immediateDanger.test(text)) return;
  const list = (threads ?? []).filter(thread => byId.has(thread.flowId) &&
    (thread.status !== "offered" || thread.lastMessageId === linkedMessageId));
  const current = list.find(thread => thread.lastMessageId === linkedMessageId &&
    (thread.status === "offered" || thread.status === "active"));
  const acceptedId = current?.status === "offered" && accepts(text.trim()) ? current.id : undefined;
  const ranked = [...list].sort((a, b) =>
    Number(b.id === current?.id) - Number(a.id === current?.id) ||
    Number(Boolean(topicId && b.topicId === topicId)) - Number(Boolean(topicId && a.topicId === topicId)) ||
    Number(Boolean(relatedIds?.has(b.id))) - Number(Boolean(relatedIds?.has(a.id))) ||
    Number(sameConcern(b.origin.quote, text)) - Number(sameConcern(a.origin.quote, text)));
  return {
    linkedId: current?.id,
    acceptedId,
    threads: ranked.slice(0, 6).map((thread, index) => ({
      id: thread.id, flowId: thread.flowId, topicId: thread.topicId, status: thread.status,
      startedWith: thread.origin.quote, updatedAt: thread.updatedAt,
      ...(index < 3 && { lastReply: thread.lastReply }),
      ...(thread.plan && { plan: { proposal: thread.plan.proposal, confirmed: thread.plan.confirmed } }),
      evidence: thread.evidence
        .filter((item, position) => position >= thread.evidence.length - (index < 3 ? 5 : 2) ||
          item.step === "prediction")
        .map(item => ({ step: item.step, text: item.quote })),
      ...stepView(thread.flowId, thread.step),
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

export function applyReflectionTurn(
  threads: ReflectionThread[] | undefined,
  raw: unknown,
  input: { text: string; reply: string; messageId: number; at: string; topicId?: string; linkedMessageId?: number },
) {
  const list = threads ?? [];
  const { text, reply, messageId, at, topicId, linkedMessageId } = input;
  const line = text.trim();
  const linked = list.find(thread => thread.lastMessageId === linkedMessageId &&
    (thread.status === "offered" || thread.status === "active"));
  if (noKeep.test(line) || immediateDanger.test(line)) return { threads: list };
  if (linked && (stop.test(line) || defers(line) || (linked.status === "offered" && decline.test(line)))) {
    const paused: ReflectionThread = {
      ...linked, status: linked.status === "offered" ? "declined" : "paused", updatedAt: at, lastMessageId: messageId,
      sourceIds: [...new Set([...linked.sourceIds, messageId])],
    };
    return { threads: [paused, ...list.filter(thread => thread !== linked)], handled: true };
  }
  const proposed = raw && typeof raw === "object" ? raw as ReflectionUpdate : undefined;
  if (!proposed || ((stop.test(line) || defers(line)) && proposed.action !== "pause")) return { threads: list };
  const update = proposed;
  const quote = evidenceFrom(update.quote, text);
  const lastReply = reply.trim().slice(0, 360);
  if (update.action === "offer" || update.action === "begin") {
    const flow = byId.get(update.flowId ?? "");
    if (!flow || !quote || shortConfirmation(line)) return { threads: list };
    if (update.action === "offer" && linked &&
        (!topicId || !linked.topicId || linked.topicId === topicId)) return { threads: list };
    if (update.action === "offer" ? !invitation.test(reply) || decline.test(line) :
      !directReflectionRequest.test(line) || !update.step || !flow.start.includes(update.step)) return { threads: list };
    if (list.some(thread => thread.flowId === flow.id &&
        (thread.status === "active" || thread.status === "paused" || thread === linked ||
          (thread.status === "declined" && update.action === "offer")) && (
      Boolean(topicId && thread.topicId === topicId) || thread.origin.quote === quote ||
      (thread.status === "declined" && sameConcern(thread.origin.quote, quote))
    ))) return { threads: list };
    const thread: ReflectionThread = {
      id: String(messageId), flowId: flow.id, topicId, status: update.action === "offer" ? "offered" : "active",
      ...(update.action === "begin" && { step: update.step }),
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
  const acceptance = isLinked && thread.status === "offered" && accepts(line);
  const declineOffer = isLinked && thread.status === "offered" && update.action === "pause" && Boolean(quote);
  if (thread.status === "offered" && !declineOffer && (!acceptance || update.action !== "step")) return { threads: list };
  if (!acceptance && (!quote || (!isLinked && shortConfirmation(line)))) return { threads: list };
  if (topicId && thread.topicId && topicId !== thread.topicId && !isLinked) return { threads: list };
  const currentStep = thread.step;
  const allowed = currentStep ? [currentStep, ...(flow.steps[currentStep]?.next ?? [])] : flow.start;
  const reportsOutcome = update.resultKind === "outcome" && !shortConfirmation(line) &&
    !intendsAction.test(line) && !didNotTry.test(line) && !defers(line);
  if (currentStep && reportsOutcome && flow.steps.result) allowed.push("result");
  const proposedStep = update.action === "step" ? update.step : currentStep;
  if (update.action === "step" ? !proposedStep || !allowed.includes(proposedStep) :
    update.action !== "pause" && update.action !== "finish") return { threads: list };
  const offeredPlan = isLinked && Boolean(thread.lastReply && invitation.test(thread.lastReply));
  const explicitlyCommits = intendsAction.test(line) && intendsAction.test(quote);
  const confirmsPlan = update.resultKind === "plan" &&
    (explicitlyCommits || (offeredPlan && accepts(line) && accepts(quote)));
  // The model can describe a confirmed trial as its current step. Save the plan
  // in the result step when the flow allows it and the person actually committed.
  const step = update.action === "step" && confirmsPlan && explicitlyCommits && proposedStep &&
    flow.steps[proposedStep]?.next.includes("result") ? "result" : proposedStep;
  if (step === "result" && currentStep !== step &&
      !confirmsPlan && !reportsOutcome) return { threads: list };
  const recordEvidence = quote && update.action !== "pause" && !shortConfirmation(line);
  const evidenceStep = currentStep ?? "origin";
  const previousEvidence = thread.evidence.findLast(item => item.step === evidenceStep && item.quote !== quote);
  const next: ReflectionThread = {
    ...thread,
    status: declineOffer ? "declined" : update.action === "pause" ? "paused" : update.action === "finish" ? "done" : "active",
    topicId: thread.topicId ?? topicId, step, lastMessageId: messageId, updatedAt: at, lastReply,
    sourceIds: [...new Set([...thread.sourceIds, messageId])],
    evidence: recordEvidence
      ? [...thread.evidence.filter(item => item.step !== evidenceStep || item === previousEvidence),
        { messageId, step: evidenceStep, quote }]
      : thread.evidence,
    ...(step === "result" && currentStep !== step && confirmsPlan && { plan: {
      proposal: offeredPlan ? thread.lastReply ?? "" : "", confirmed: quote,
    } }),
  };
  return { threads: [next, ...list.filter(item => item !== thread)], handled: true };
}
