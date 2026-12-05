import type { CompanionState } from "./companion-memory";

type Step = "welcome" | "methods" | "privacy" | "profile" | "gender" | "name" | "age" | "about" | "done";
export type Intake = {
  step: Step | "topic" | "rating" | "choice";
  version?: 2;
  topic?: string;
  rating?: number;
  age?: number;
  ageMessageId?: number;
  about?: string;
  aboutMessageId?: number;
};
export type IntakeReply = { text: string; rows?: { text: string; data: string }[][]; welcomeSticker?: true };

export const companionWelcome = "Привет 🤍 Я Between, ИИ-компаньон. Мне можно написать, когда хочется выговориться, что-то обдумать или просто поделиться хорошим.\n\nПока мы общаемся, я сама сохраняю в дневнике важные моменты из разговора твоими словами. В дневнике можно отмечать настроение и смотреть записи по темам, чтобы замечать, что повторяется и что уже меняется. Открыть дневник можно через /journal. Если ходишь на терапию, укажи даты в разделе «Сеансы» через /sessions. Тогда к встрече будет обзор именно за время между сеансами.\n\nПервые 10 ответов компаньона бесплатны. Чтобы ответить, я передаю модели твоё сообщение и нужные фрагменты переписки и дневника. Можешь сразу написать, что у тебя на уме. Или давай сначала познакомимся?";

const button = (step: Step, value: string, text: string) => ({ text, data: "ci:" + step + ":" + value });
function screen(step: Step, models: string): IntakeReply {
  const b = (value: string, text: string) => button(step, value, text);
  const chat = b("chat", "Сразу к разговору");
  const skip = b("skip", "Пропустить");
  switch (step) {
    case "welcome": return { text: companionWelcome, rows: [[b("tour", "Давай познакомимся")]] };
    case "methods": return {
      text: "Сюда можно прийти и с большой ссорой, и с мелочью, которая весь день не выходит из головы. Можно прикинуть, что сказать близкому, разобрать тревожную мысль или просто поболтать.\n\nЕсли хочется разобраться, я могу провести по шагам КПТ: взять конкретный момент, найти мысль и вместе проверить, насколько она точна. Если прямо сейчас накрывает, могу предложить короткое упражнение на заземление. А можно обойтись без упражнений.",
      rows: [[b("next", "Как это работает?"), chat]],
    };
    case "privacy": return {
      text: "Мне можно написать в любое время, даже если пока получается только «мне паршиво». Можно передумать, вернуться к разговору позже или попросить ответ покороче.\n\nДля ответов я использую " + models + ". Запросы проходят через AI Tunnel. Чтобы поддерживать разговор, сервис передаёт модели твоё сообщение и подходящий контекст из переписки и дневника. Лучше опускать фамилии, адреса и другие детали, которые не хочется передавать.\n\nЯ могу ошибаться. Я не ставлю диагнозов и не заменяю терапию с человеком. Если нужна срочная помощь, обратись к людям рядом или в местную экстренную службу.",
      rows: [[b("next", "Теперь обо мне"), chat]],
    };
    case "profile": return { text: "Хочешь немного рассказать о себе, чтобы мне было проще к тебе обращаться? Любой вопрос можно пропустить.", rows: [[b("fill", "Заполнить профиль"), chat]] };
    case "gender": return { text: "Какой пол указать в профиле?", rows: [[b("f", "Женский"), b("m", "Мужской"), skip], [chat]] };
    case "name": return { text: "Как мне тебя называть? Подойдёт имя или ник.", rows: [[skip, chat]] };
    case "age": return { text: "Подскажи, пожалуйста, сколько тебе лет?", rows: [[skip, chat]] };
    case "about": return { text: "Что мне стоит знать о тебе? Можно в паре слов — например, чем ты живёшь сейчас.", rows: [[skip, chat]] };
    case "done": return { text: "Я слушаю 🤍 О чём хочется поговорить?" };
  }
}

export function advanceCompanionIntake(state: CompanionState, input: { text: string; start?: boolean; restartIntake?: boolean; action?: string; messageId?: number }, models = "GPT-6 Luna"): IntakeReply | null {
  let intake = state.intake;
  if (!intake || intake.version !== 2 || (input.start && input.restartIntake)) {
    // Migrate old pilot profiles without discarding names, topics or conversation.
    intake = state.intake = { ...intake, version: 2, step: intake?.step === "done" && !input.start ? "done" : "welcome" };
    if (input.start) return { ...screen("welcome", models), welcomeSticker: true };
  }
  const step = intake.step as Step;
  if (input.start) return step === "done" ? { text: "Привет 🤍 Я на связи. Что у тебя сегодня?", rows: [[button("done", "tour", "О Between")]] } : screen(step, models);
  const action = input.action;
  if (action && !action.startsWith("ci:" + step + ":")) return { text: "" };
  const value = action?.split(":")[2];
  const move = (next: Step) => { intake.step = next; return screen(next, models); };
  if (value === "chat") return move("done");
  if (value === "tour" && (step === "welcome" || step === "done")) return move("methods");
  if (step === "done") return action ? { text: "" } : null;
  if (step === "methods" && value === "next") return move("privacy");
  if (step === "privacy" && value === "next") return move("gender");
  if (step === "profile" && value === "fill") return move("gender");
  if (step === "welcome" && value === "fill") return move("methods"); // Button from an older greeting.
  if (step === "gender" && (value === "f" || value === "m" || value === "skip")) {
    if (value !== "skip") { state.gender = value === "f" ? "feminine" : "masculine"; state.genderSource = "request"; }
    return move("name");
  }
  const text = input.text.trim();
  const looksLikeName = text.length <= 50 && /^(?:[\p{L}\p{M}\d_@-]+|\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+){1,2})$/u.test(text);
  if (step === "name" && (value === "skip" || (!action && looksLikeName))) {
    const question = move("age");
    if (action) return question;
    state.name = text;
    return { ...question, text: `Приятно познакомиться, ${text}! 🥰\n\n${question.text}` };
  }
  if (step === "age") {
    if (value === "skip") return move("about");
    if (!action && /^\d{1,3}$/.test(text) && Number(text) > 0 && Number(text) <= 120) {
      intake.age = Number(text);
      intake.ageMessageId = input.messageId;
      return move("about");
    }
    if (!action && /^\d+$/.test(text)) return screen(step, models);
  }
  if (step === "about" && (value === "skip" || (!action && text))) {
    if (!action) { intake.about = text.slice(0, 1000); intake.aboutMessageId = input.messageId; }
    return move("done");
  }
  if (action) return { text: "" };
  intake.step = "done";
  return null; // The same message goes straight into the conversation.
}
