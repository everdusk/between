import { isPremiumPlan, planDiscount, RUB_PRICES, weeklyPrice, type PremiumPlan } from "./premium-pricing";

export type SbpPlanId = PremiumPlan;
export const isSbpPlan = isPremiumPlan;

export function sbpCatalog(prices: Record<PremiumPlan, number> = RUB_PRICES) {
  function item(plan: PremiumPlan, title: string, span: string) {
    return { rub: prices[plan], perWeek: weeklyPrice(plan, prices[plan]), title, span, off: planDiscount(plan) };
  }
  return {
    week: item("week", "Неделя", "на неделю"),
    month: item("month", "Месяц", "на месяц"),
    year: item("year", "Год", "на год"),
  };
}

export const SBP_PLANS = sbpCatalog();

export function sbpMoney(rub: number): string {
  return `${rub}.00`;
}
