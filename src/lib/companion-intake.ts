import type { CompanionState } from "./companion-memory";
import type { IntakeMark } from "./bot-funnel";

type Step = "welcome" | "methods" | "privacy" | "gender" | "name" | "age" | "therapy" | "reason" | "done";
export type Intake = {
  step: Step | "topic" | "rating" | "choice" | "profile" | "about";
  version?: 2;
  paused?: true;
  reasonPromptId?: number;
  resumedAfter?: number;
  topic?: string;
  rating?: number;
  age?: number;
  ageMessageId?: number;
  about?: string;
  aboutMessageId?: number;
};
export type IntakeReply = { text: string; rows?: { text: string; data: string }[][]; welcomeSticker?: true; mark?: IntakeMark; sessionTip?: string };

function welcome(max: boolean) {
  const open = max ? "Открыть дневник можно командой /journal." : "Чтобы открыть дневник, нажми на кнопку слева от поля ввода в чате.";
  return "Привет 🤍 Я Between, ИИ-компаньон. Мне можно написать, когда хочется выговориться, что-то обдумать или просто поделиться хорошим.\n\n" +
    "Пока мы общаемся, я сохраняю в дневнике важные моменты твоими словами. Когда из разговора понятно, как ты себя чувствуешь, я сама отмечаю настроение. Его можно отметить и вручную. В дневнике можно посмотреть записи по темам и заметить, что повторяется, а что меняется.\n\n" +
    open + "\n\nПервые 10 ответов компаньона бесплатны. Перед разговором я задам несколько вопросов о тебе.";
}
export const companionWelcome = welcome(false);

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

export function screen(step: Step, max: boolean): IntakeReply {
  const b = (value: string, text: string) => ({ text, data: "ci:" + step + ":" + value });
  switch (step) {
    case "welcome": return { text: welcome(max), rows: [[b("tour", "Давай познакомимся")]] };
    case "methods": return { text: methods, rows: [[b("next", "Как это работает?")]] };
    case "privacy": return { text: privacy, rows: [[b("next", "Теперь обо мне")]] };
    case "gender": return { text: "В каком роде к тебе обращаться?", rows: [[b("f", "В женском"), b("m", "В мужском")]] };
    case "name": return { text: "Как мне тебя называть? Подойдёт имя или ник." };
    case "age": return { text: "Подскажи, пожалуйста, сколько тебе лет?" };
    case "therapy": return { text: "Ты сейчас занимаешься с психологом?", rows: [[b("yes", "Да"), b("no", "Нет")]] };
    case "reason": return { text: "Расскажешь немного о себе и о том, что привело тебя сюда сегодня? 🤍 Может, тебе тревожно, грустно или ты нервничаешь. А может, хочется поделиться радостью или чем-то ещё." };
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
    delete intake.paused;
    if (input.start && !finished) return { ...screen("welcome", max), welcomeSticker: true, mark: "hello" };
  }
  // Old profiles may be suspended on a removed screen.
  if (intake.step === "profile" || intake.step === "about") {
    intake.step = intake.step === "profile" ? "gender" : "therapy";
    return screen(intake.step, max);
  }
  if (intake.step === "topic" || intake.step === "rating" || intake.step === "choice") intake.step = "welcome";
  const step = intake.step;
  if (input.start) {
    delete intake.paused;
    delete intake.reasonPromptId;
    return screen(step, max);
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
  if (step === "welcome" && (value === "tour" || value === "fill")) return move("methods", "tour");
  if (step === "methods" && value === "next") return move("privacy", "how");
  if (step === "privacy" && value === "next") return move("gender", "profile");
  const text = input.text.trim();
  const refusal = /^(?:стоп|хватит|отмена|пропусти(?:ть)?|оставь меня в покое|(?:я )?не (?:хочу|буду|скажу|готов[ао]?)(?: (?:отвечать|продолжать|говорить|указывать|рассказывать|называть|сообщать|делиться|знакомиться)(?: .*)?)?)[.!…]*$/iu;
  // Declining to share details can be followed by the reason for writing.
  const topic = step === "reason" && /(?:рассказывать|говорить) о себе(?:[,.!?…;:—–]+\s*|\s+(?:но|зато|а)\s+)(.+)$/iu.exec(text)?.[1]?.trim();
  if (!action && refusal.test(text) && (!topic || refusal.test(topic) || /^спасибо[.!…]*$/iu.test(topic))) {
    intake.paused = true;
    return { text: "Хорошо, остановимся. Для знакомства нужны ответы на эти вопросы. Если захочешь продолжить, нажми /start." };
  }
  if (!action && step !== "reason" && /(?:показать|поделиться|отправить)/iu.test(text) && /(?:запис|дневник|психолог|терапевт)/iu.test(text)) {
    return { ...screen(step, max), text: "Можно открыть нужные записи в дневнике и показать их психологу со своего телефона.\n\n" + (step === "methods" || step === "privacy" || step === "welcome" ? "Продолжим знакомство?" : screen(step, max).text) };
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
      const question = move("age", "named");
      return { ...question, text: "Приятно познакомиться, " + text + "! 🥰\n\n" + question.text };
    }
    return { text: "Напиши, пожалуйста, только имя или ник. Можно придумать псевдоним." };
  }
  if (step === "age" && !action) {
    const age = Number(/^(?:мне\s+)?(\d{1,3})(?:\s*(?:год|года|лет))?[.!]?$/iu.exec(text)?.[1]);
    if (age > 0 && age <= 120) {
      intake.age = age;
      intake.ageMessageId = input.messageId;
      return move("therapy", age < 18 ? "under18" : age < 25 ? "age18" : age < 35 ? "age25" : age < 45 ? "age35" : "age45");
    }
    return { text: "Напиши, пожалуйста, возраст цифрами." };
  }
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
    const intro = step === "welcome" || step === "methods" || step === "privacy";
    const hint = intro ? "Спасибо, что пишешь 🤍 Чтобы начать разговор, сначала пройди знакомство по кнопке ниже." : "Выбери, пожалуйста, один из вариантов ниже. " + prompt.text;
    return { ...prompt, text: hint };
  }
  return prompt;
}
