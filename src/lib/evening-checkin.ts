import type { CompanionState } from "./companion-memory";
import { advanceCompanionIntake, type IntakeReply } from "./companion-intake";
import { RUB_PRICES, STAR_PRICES } from "./premium-pricing";
import { translate } from "./messages";
import type { LocaleId } from "./i18n";

export const intervalMs = 24 * 60 * 60 * 1000;
export type Channel = "max" | "telegram";
export type Stage = "questions" | "chat" | "paid" | "paywall";
export type PreviousPing = {
  at: number;
  stage: Stage;
  count: number;
  channel: Channel;
  chat: number;
  mid?: number | string;
};

export function returnStage(state: CompanionState | null, paid: boolean, left: number, offered: boolean): Stage | null {
  if (state?.intake?.paused || state?.pendingDelivery || state?.safety?.unsafeContact) return null;
  if (!paid && left <= 0) return offered ? "paywall" : null;
  if (state?.intake && state.intake.step !== "done") return "questions";
  if (!state?.intake && !state?.recent?.length && !paid) return null;
  return paid ? "paid" : "chat";
}

export function duePing(now: number, activity: number, stage: Stage, previous: PreviousPing | null) {
  if (!Number.isFinite(activity) || !(activity > 0) || now - activity < intervalMs) return null;
  if (!previous || activity > previous.at) return 1;
  if (previous.stage !== stage || previous.count >= 2 || stage === "paywall") return null;
  return now - previous.at >= intervalMs ? 2 : null;
}

function resumeIntake(state: CompanionState, max: boolean, repeat: boolean): IntakeReply {
  // Preview /start on a copy so old profiles receive the same migration as in chat.
  const preview = { ...state, intake: { ...state.intake! } };
  const prompt = advanceCompanionIntake(preview, { start: true, text: "", max })!;
  const lead = repeat ? "Если захочешь продолжить, начнём отсюда." : "Привет! Продолжим знакомство?";
  if (preview.intake.step === "reason") {
    // Don't repeat a personal question in a notification or introduce another one.
    if (preview.intake.goal) return { text: repeat
      ? "Когда захочешь поговорить, просто напиши сюда. Можно начать с пары слов."
      : "Привет! Можешь продолжить с того же места или рассказать, что у тебя сегодня на уме." };
    return { text: lead + "\n\n" + prompt.text, rows: prompt.rows };
  }
  const intro = preview.intake.step === "welcome"
    ? "Первые 10 ответов бесплатны. Для начала я задам несколько вопросов о тебе."
    : prompt.text;
  return { text: lead + "\n\n" + intro, rows: prompt.rows };
}

export function pingMessage(stage: Stage, repeat: boolean, state: CompanionState | null,
  max: boolean, locale: LocaleId, name?: string): IntakeReply {
  if (stage === "questions" && state?.intake) return resumeIntake(state, max, repeat);
  const vars = { name: name ? ", " + name : "" };
  if (stage === "paywall") {
    const price = RUB_PRICES.week + " ₽" + (max ? "" : " / " + STAR_PRICES.week + " ⭐");
    return {
      text: translate(locale, "returnPlans", { price }),
      rows: [[{ text: translate(locale, "eveningPlans"), data: "premium:open" }]],
    };
  }
  if (repeat) return { text: translate(locale, stage === "paid" ? "returnPaidAgain" : "returnChatAgain") };
  return { text: translate(locale, stage === "paid" ? "eveningChatGreeting" : "returnChat", vars) };
}
