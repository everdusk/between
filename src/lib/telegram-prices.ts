import { SBP_PLANS } from "./sbp-plans";
import { PREMIUM_PLANS, STAR_PRICES } from "./premium-pricing";

export function telegramPrices() {
  return PREMIUM_PLANS.map(plan => ({
    plan,
    title: SBP_PLANS[plan].title,
    rub: SBP_PLANS[plan].rub,
    stars: STAR_PRICES[plan],
    off: SBP_PLANS[plan].off,
  }));
}

export function formattedPrice(value: number) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
