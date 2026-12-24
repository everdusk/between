import { telegramCall } from "./telegram-bot";
import { translate } from "./messages";
import { SUBSCRIPTION_PERIOD_SEC, WEEK_PLAN_PAYLOAD, type PremiumPlan } from "./week-access";

import { STAR_PRICES } from "./premium-pricing";

export async function createStarsInvoice(plan: PremiumPlan, locale: "ru" | "en") {
  const amount = STAR_PRICES[plan];
  const label = translate(locale, plan === "month" ? "payStars" : plan === "week" ? "payWeek" : "payYear", { price: amount });
  const created = await telegramCall<string>("createInvoiceLink", {
    title: "Between",
    description: label + ". " + translate(locale, plan === "month" ? "starsRenewal" : "starsOnce"),
    payload: WEEK_PLAN_PAYLOAD[plan],
    provider_token: "",
    currency: "XTR",
    prices: [{ label, amount }],
    ...(plan === "month" ? { subscription_period: SUBSCRIPTION_PERIOD_SEC } : {}),
  });
  return { created, amount };
}
