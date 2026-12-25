"use client";

import { useId, useState } from "react";
import "./subscribe-checkout.css";
import { SubscribeCheckout } from "./subscribe-checkout";
import { Star } from "lucide-react";
import { useI18n } from "@/components/locale-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatPremiumStatus } from "@/lib/messages";
import { LEGAL_INN } from "@/lib/legal";
import type { PremiumPlan, WeekAccessView } from "@/lib/week-access";

import { PREMIUM_PLANS, planDiscount } from "@/lib/premium-pricing";

/** Telegram also offers the native Stars invoice. */
export function PremiumPaywall({
  access,
  unavailable = false,
  inTelegram,
  telegramInit,
  inMax,
  canSubscribe = false,
  payingPlan,
  payError,
  onPay,
}: {
  access: WeekAccessView | null;
  unavailable?: boolean;
  inTelegram: boolean;
  telegramInit?: string;
  inMax: boolean;
  canSubscribe?: boolean;
  payingPlan: PremiumPlan | null;
  payError: string | null;
  onPay: (plan: PremiumPlan) => void;
}) {
  const { t, locale } = useI18n();
  const premiumText = access ? formatPremiumStatus(locale, access) : t(unavailable ? "accessUnavailable" : "loading");

  const [method, setMethod] = useState<"stars" | "sbp" | null>(null);
  // Keep the ruble choice when switching to Stars and back within this paywall.
  const renewal = useState(true);
  const [selected, setSelected] = useState<PremiumPlan>("month");
  const radioName = useId();
  function duration(plan: PremiumPlan) {
    return new Intl.NumberFormat(locale, { style: "unit", unit: plan, unitDisplay: "long" }).format(1);
  }

  const showSbp = !inTelegram && (canSubscribe || inMax);

  const purchasable = access && (access.premium !== "forever" || access.previewPaywall);
  const methodPicker = inTelegram && purchasable && telegramInit && (
    <div className="grid grid-cols-[2fr_3fr] gap-2 [&_.control]:px-2" role="group" aria-label={locale === "ru" ? "Способ оплаты" : "Payment method"}>
      <Button className="billing-choice" type="button" aria-pressed={method === "stars"} variant={method === "stars" ? "default" : "outline"}
        disabled={!!payingPlan} onClick={() => setMethod("stars")}><Star aria-hidden /> Stars</Button>
      <Button className="billing-choice" type="button" aria-pressed={method === "sbp"} variant={method === "sbp" ? "default" : "outline"}
        disabled={!!payingPlan} onClick={() => setMethod("sbp")}>{locale === "ru" ? "Карта или СБП" : "Card or SBP"}</Button>
    </div>
  );

  return (
    <section className="space-y-3">
      <h3 className="paywall-heading font-display text-lg tracking-tight text-foreground">{t("premiumMark")}</h3>
      {inTelegram && access && access.premium !== "forever" && (
        <div className="space-y-2">
          <p className="text-sm leading-relaxed text-muted-foreground">{locale === "ru" ? "Продолжай разговор с того места, где остановились. Between сохранит важное в дневнике и соберёт записи по темам." : t("webLead")}</p>
        </div>
      )}
      <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{premiumText}</p>
      {methodPicker}
      {access && purchasable ? (
        <div className="space-y-2">
          {inTelegram && method === "sbp" ? (
            <SubscribeCheckout embed surface="telegram" telegramInit={telegramInit} renewal={renewal} />
          ) : inTelegram
            ? (!methodPicker || method === "stars") && (<>
                <fieldset className="space-y-2" disabled={payingPlan !== null}>
                  <legend className="sr-only">{t("premiumMark")}</legend>
                  {PREMIUM_PLANS.map(plan => (
                    <label key={plan} className={selected === plan ? "sub-plan sub-plan-on" : "sub-plan"}>
                      <input type="radio" name={radioName} checked={selected === plan} onChange={() => setSelected(plan)} />
                      <span>{duration(plan)}</span>
                      {planDiscount(plan) > 0 && <span className="sub-off">−{planDiscount(plan)}%</span>}
                      <strong className="ms-auto whitespace-nowrap">{access.prices[plan]} Stars</strong>
                    </label>
                  ))}
                </fieldset>
                <p className="text-xs text-muted-foreground">{t(selected === "month" ? "starsRenewal" : "starsOnce")}</p>
                <Button type="button" className="w-full" disabled={payingPlan !== null} onClick={() => onPay(selected)}>
                  <Star aria-hidden />{t(payingPlan ? "paying" : "payInTelegram")}
                </Button>
                {locale === "ru" && <p className="mt-5 text-center text-xs text-muted-foreground">ИНН {LEGAL_INN}</p>}
              </>)
            : showSbp ? (
                <a href="/subscribe" className={buttonVariants({ className: "w-full" })}>
                  {t("sbpBuy")}
                </a>
              ) : null}
          {payError && method !== "sbp" ? (
            <p className="text-sm text-destructive" role="alert">
              {payError}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
