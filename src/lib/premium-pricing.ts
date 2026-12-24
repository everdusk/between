// Public offer at feelbetween.app/#offer. All totals are per purchase.
export const PREMIUM_PLANS = ["week", "month", "year"] as const;
export type PremiumPlan = (typeof PREMIUM_PLANS)[number];
export type PaidPlan = PremiumPlan | "quarter";

export function isPremiumPlan(value: unknown): value is PremiumPlan {
  return PREMIUM_PLANS.some(plan => plan === value);
}

export const RUB_PRICES = { week: 416, month: 1249, year: 5830 } as const;
export const PLAN_DAYS = { week: 7, month: 30, quarter: 90, year: 365 } as const;

// Between's previous price ratio, 200 Stars for 350 RUB. Round only the final total.
const stars = (rub: number) => Math.round(rub * 200 / 350);
export const STAR_PRICES = {
  week: stars(RUB_PRICES.week),
  month: stars(RUB_PRICES.month),
  year: stars(RUB_PRICES.year),
};

export function weeklyPrice(plan: PremiumPlan, total: number) {
  return Math.round(total * 7 / PLAN_DAYS[plan]);
}

export function planDiscount(plan: PremiumPlan) {
  return Math.round(100 * (1 - RUB_PRICES[plan] * 7 / PLAN_DAYS[plan] / RUB_PRICES.week));
}

export const PRICE_VERSION = "v2";
export const WEEK_PLAN_PAYLOAD = {
  week: "between-v2-week",
  month: "between-v2-month",
  year: "between-v2-year",
} as const;

// Only for previously issued invoices, including auto-renewals at the original rate.
export function legacyPlanPrice(monthly: number, plan: Exclude<PaidPlan, "week">) {
  if (plan === "month") return monthly;
  if (plan === "quarter") return Math.round(monthly * 3 * 0.8);
  return Math.round(monthly * 12 * 0.5);
}
