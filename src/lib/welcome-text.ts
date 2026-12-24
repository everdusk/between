import { freeAnswers } from "./companion-credits";
import type { LocaleId } from "./i18n";
import { translate } from "./messages";
import { DEFAULT_RUB_PRICE, DEFAULT_STAR_PRICE } from "./week-access";

/** Welcome caption. Show the current monthly price in the platform's currency. */
export function welcomeCaption(locale: LocaleId, kind: "telegram" | "max" = "telegram"): string {
  const price =
    kind === "max"
      ? DEFAULT_RUB_PRICE
      : DEFAULT_STAR_PRICE;
  return translate(locale, "botHelp", {
    count: freeAnswers,
    price: `${price} ${kind === "max" ? "₽" : "⭐"}`,
  });
}
