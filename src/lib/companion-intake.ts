import type { CompanionState } from "./companion-memory";
import type { IntakeMark } from "./bot-funnel";

import { goals, isGoal, type IntakeGoal } from "./intake-goals";

export const prompts: Record<IntakeGoal,string> = {
  situation: "Расскажи, что случилось. Можно начать с того момента, который больше всего не выходит из головы.",
  self: "А есть что-то в своих поступках или реакциях, что ты давно пытаешься понять?",
  stress: "Тебе сейчас тревожно или хочется разобраться, почему это происходит?",
  listen: "Я слушаю 🤍 Что накопилось?",
  diary: "Как ты сегодня себя чувствуешь? Расскажи, что за день больше всего повлияло на твоё настроение.",
  look: "Давай попробуем) Что тебя в последнее время чаще всего бесит?",
};

type Step = "welcome" | "methods" | "privacy" | "gender" | "name" | "age" | "therapy" | "reason" | "done";
export type Intake = {
  step: Step | "topic" | "rating" | "choice" | "profile" | "about";
  version?: 2;
  paused?: true;
  reasonPromptId?: number;
  resumedAfter?: number;
  topic?: string;
  rating?: number;
  adultConfirmed?: true;
  resumeProfile?: true;
  goal?: IntakeGoal;
  goalPromptDelivered?: true;
  age?: number; // Legacy profiles only.
  ageMessageId?: number;
  about?: string;
  aboutMessageId?: number;
};
export type IntakeReply = { text: string; rows?: { text: string; data: string }[][]; welcomeSticker?: true; mark?: IntakeMark; sessionTip?: string };

export const companionWelcome = "Привет 🤍 Я Between, твой ИИ-психолог.\n\n" +
  "Со мной можно разобраться в том, что беспокоит, найти выход из сложной ситуации или просто выговориться.\n\n" +
  "А ещё я сама веду твой дневник и помогаю замечать, как меняется твоё состояние.\n\n" +
  "Первые 10 ответов бесплатно. Дальше — по подписке.\n\n" +
  "Я могу ошибаться и не заменяю специалиста. Сервис предназначен для взрослых.";

export function intakeReplyBody(reply: string, name?: string) {
  const body = reply.trim();
  const opening = /^(?:привет|здравствуй(?:те)?)(?:,\s*([\p{L}\p{M}\d_@ -]+?))?(?:[.!]+|\s*(?=\p{Extended_Pictographic}|\n|$))\s*/iu.exec(body);
  return opening && (!opening[1] || opening[1].trim().toLowerCase() === name?.toLowerCase())
    ? body.slice(opening[0].length) : body;
}

export function greetAfterIntake(reply: string, state: CompanionState, text: string) {
  const name = state.name;
  const rules = state.personalMemory?.filter(item => item.kind === "rule").map(item => item.text) ?? [];
  const instructions = [text, ...rules].join("\n");
  const omit = /без приветств|не (?:здоровайся|приветствуй)|не используй «привет»/iu.test(instructions);
  const avoidName = /без (?:обращения по )?имени|не (?:зови|называй) меня|не (?:обращайся|пиши|используй)[^.!?\n]{0,30}(?:имени|имя)/iu.test(instructions) ||
    (name && rules.some(rule => rule.toLowerCase().includes("«" + name.toLowerCase() + "»")));
  const greeting = name && !avoidName ? "Привет, " + name + "!" : "Привет!";
  let body = intakeReplyBody(reply, name);
  // A separate greeting already addresses the person. Strip only an exact
  // leading vocative, leaving mentions of other people and quoted text alone.
  // A name in the story could also be the subject of the sentence.
  const ambiguous = name && text.toLowerCase().includes(name.toLowerCase());
  if (name && ((!omit && !ambiguous) || avoidName) && body.slice(0, name.length).toLowerCase() === name.toLowerCase() &&
      /^[,.!…]\s+\S/u.test(body.slice(name.length))) {
    body = body.slice(name.length + 1).trimStart().replace(/^\p{Ll}/u, letter => letter.toUpperCase());
  }
  if (omit) return body || reply;
  return body ? greeting + "\n\n" + body : greeting;
}

const methods = "Сюда можно прийти и с большой ссорой, и с мелочью, которая весь день не выходит из головы. Можно прикинуть, что сказать близкому, разобрать тревожную мысль или просто поболтать.\n\nЕсли хочется разобраться, я могу провести по шагам КПТ: взять конкретный момент, найти мысль и вместе проверить, насколько она точна. Если прямо сейчас накрывает, могу предложить короткое упражнение на заземление. А можно обойтись без упражнений.";
const privacy = "Мне можно написать в любое время, даже если пока получается только «мне паршиво». Можно передумать и вернуться к разговору позже.\n\nДля ответов я использую GPT. Я могу ошибаться. Я не ставлю диагнозов и не заменяю терапию с человеком. Если нужна срочная помощь, обратись к людям рядом или в местную экстренную службу.";
const benefits = "Если хочешь, открой «Сеансы» в «Аккаунте» и укажи расписание встреч с психологом. Тогда в «Обзоре» я буду собирать записи за время между встречами. Перед сеансом ты сможешь посмотреть, как менялось настроение и что хочется обсудить.";

function goalScreen(state: CompanionState): IntakeReply {
  if (isGoal(state.intake?.goal)) return { text: prompts[state.intake.goal] };
  return {
    text: (state.name ? state.name + ", а " : "А ") + "что тебе хотелось бы получить от нашего общения?\n\nМожно выбрать вариант или сразу написать, что случилось.",
    rows: Object.entries(goals).map(([key,text]) => [{ text, data: "ci:reason:" + key }]),
  };
}

export function screen(step: Step, max: boolean): IntakeReply {
  const b = (value: string, text: string) => ({ text, data: "ci:" + step + ":" + value });
  switch (step) {
    case "methods": case "privacy": case "age": return screen("welcome",max);
    case "welcome": return { text: companionWelcome, rows: [[b("adult", "Мне есть 18, начать")], [b("info", "Подробнее о Between")]] };
    case "gender": return { text: "В каком роде к тебе обращаться?", rows: [[b("f", "В женском"), b("m", "В мужском")]] };
    case "name": return { text: "Как мне тебя называть? Можно просто ник)" };
    case "therapy": return { text: "Ты сейчас занимаешься с психологом?", rows: [[b("yes", "Да"), b("no", "Нет")]] };
    case "reason": return { text: "Что привело тебя сюда сегодня?" };
    case "done": return { text: "Привет 🤍 Я на связи. Что у тебя сегодня?", rows: [[b("tour", "О Between")]] };
  }
}

export function advanceCompanionIntake(state: CompanionState, input: {
  text: string; start?: boolean; restartIntake?: boolean; action?: string; messageId?: number; max?: boolean;
}): IntakeReply | null {
  const max = Boolean(input.max);
  let intake = state.intake;
  if (!intake || intake.version !== 2 || (input.start && input.restartIntake)) {
    const finished = !input.restartIntake && (intake?.step === "done" || (!intake && state.recent.length > 0));
    intake = state.intake = { ...intake, version: 2, step: finished ? "done" : "welcome" };
    delete intake.resumeProfile;
    delete intake.goal;
    delete intake.goalPromptDelivered;
    delete intake.reasonPromptId;
    delete intake.adultConfirmed;
    delete intake.paused;
    if (input.start && !finished) return { ...screen("welcome", max), welcomeSticker: true, mark: "hello" };
  }
  // The old flow collected age after the name. A click on a retired
  // question never attests adulthood. A completed chat is left untouched.
  let step = intake.step;
  if (step === "methods" || step === "privacy" || step === "age" || step === "profile" ||
      step === "about" || step === "topic" || step === "rating" || step === "choice" ||
      (step !== "done" && step !== "welcome" && !intake.adultConfirmed && (intake.age ?? 0)<18)) {
    if (state.genderSource === "request" && (step==="name" || step==="age" || step==="therapy" || step==="reason"))
      intake.resumeProfile = true;
    intake.step = "welcome";
    if (input.start) delete intake.paused;
    if (intake.paused) return { text: "Знакомство на паузе. Продолжить можно командой /start." };
    if (input.action !== "ci:welcome:adult" && input.action !== "ci:welcome:info") return screen("welcome",max);
    step = "welcome";
  }
  if (input.start) {
    delete intake.paused;
    if (step === "reason" && intake.goal) intake.reasonPromptId = input.messageId;
    else delete intake.reasonPromptId;
    return step === "reason" ? goalScreen(state) : screen(step, max);
  }
  if (intake.paused) return { text: input.action ? "" : "Знакомство на паузе. Продолжить можно командой /start." };
  const action = input.action;
  if (step === "done") {
    if (action === "ci:done:tour") return { text: methods + "\n\n" + privacy };
    return action ? { text: "" } : null;
  }
  const move = (next: Step, mark: IntakeMark): IntakeReply => {
    intake.step = next;
    return { ...screen(next, max), mark };
  };
  if (action && !action.startsWith("ci:" + step + ":")) return { text: "" };
  const value = action?.slice(("ci:" + step + ":").length);
  if (step === "welcome" && (value === "info" || value === "tour" || value === "fill")) {
    const open = max ? "Открыть дневник — /journal." : "Дневник открывается кнопкой слева от поля ввода.";
    return { text: methods + "\n\n" + privacy + "\n\n" + open, rows: [screen("welcome",max).rows![0]] };
  }
  if (step === "welcome" && value === "adult") {
    intake.adultConfirmed = true;
    delete intake.age;
    delete intake.ageMessageId;
    const resume = intake.resumeProfile && state.gender && state.genderSource === "request";
    delete intake.resumeProfile;
    if (resume && state.name) {
      intake.step = "reason";
      return { ...goalScreen(state), mark: "adult" };
    }
    if (resume) return move("name", "adult");
    return move("gender", "adult");
  }
  if (step === "reason" && action) {
    if (intake.goal || !isGoal(value)) return { text: "" };
    intake.goal = value;
    intake.reasonPromptId = input.messageId;
    return { text: prompts[value], mark: "goal" };
  }
  const text = input.text.trim();
  const refusal = /^(?:стоп|хватит|отмена|пропусти(?:ть)?|оставь меня в покое|(?:я )?не (?:хочу|буду|скажу|готов[ао]?)(?: (?:отвечать|продолжать|говорить|указывать|рассказывать|называть|сообщать|делиться|знакомиться)(?: .*)?)?)[.!…]*$/iu;
  // Declining to share details can be followed by the reason for writing.
  const topic = step === "reason" && /(?:рассказывать|говорить) о себе(?:[,.!?…;:—–]+\s*|\s+(?:но|зато|а)\s+)(.+)$/iu.exec(text)?.[1]?.trim();
  if (!action && refusal.test(text) && (!topic || refusal.test(topic) || /^спасибо[.!…]*$/iu.test(topic))) {
    intake.paused = true;
    return { text: "Хорошо, остановимся. Если захочешь продолжить, нажми /start." };
  }
  if (!action && step !== "reason" && /(?:показать|поделиться|отправить)/iu.test(text) && /(?:запис|дневник|психолог|терапевт)/iu.test(text)) {
    return { ...screen(step, max), text: "Можно открыть нужные записи в дневнике и показать их психологу со своего телефона.\n\n" + (step === "welcome" ? "Продолжим знакомство?" : screen(step, max).text) };
  }
  if (step === "gender" && (value === "f" || value === "m")) {
    state.gender = value === "f" ? "feminine" : "masculine";
    state.genderSource = "request";
    return move("name", value === "f" ? "female" : "male");
  }
  if (step === "name" && !action) {
    if (!/^(?:да|нет|спасибо|привет|пропуск|грустно|тревожно|страшно|плохо|помоги)$/iu.test(text) &&
      text.length <= 50 && /\p{L}/u.test(text) && /^(?:[\p{L}\p{M}\d_@-]+|\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+){1,2})$/u.test(text)) {
      state.name = text;
      state.nameMessageId = input.messageId;
      intake.step = "reason";
      return { ...goalScreen(state), mark: "named" };
    }
    return { text: "Напиши, пожалуйста, только имя или ник. Можно придумать псевдоним." };
  }
  // Support replies to an already delivered question from the previous release.
  if (step === "therapy") {
    const answer = action ? value : text.toLowerCase().replace(/[.!]+$/, "");
    if (answer === "yes" || answer === "да" || answer === "no" || answer === "нет") {
      const yes = answer === "yes" || answer === "да";
      const question = move("reason", yes ? "withPsychologist" : "withoutPsychologist");
      if (yes) intake.reasonPromptId = input.messageId;
      else delete intake.reasonPromptId;
      return yes ? { ...question, sessionTip: benefits } : question;
    }
  }
  if (step === "reason" && !action && text) {
    delete intake.reasonPromptId;
    // Let the conversation handle this message once. A transient feeling isn't a permanent profile fact.
    intake.step = "done";
    return null;
  }
  const prompt = screen(step, max);
  if (!action && prompt.rows) {
    const intro = step === "welcome";
    const hint = intro ? "Чтобы начать знакомство, подтверди, пожалуйста, что тебе уже есть 18." : "Выбери, пожалуйста, один из вариантов ниже. " + prompt.text;
    return { ...prompt, text: hint };
  }
  return prompt;
}
