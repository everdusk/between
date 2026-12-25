"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Crown } from "lucide-react";
import { useI18n } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { trackAnalytics } from "@/lib/analytics-client";
import { postSessionWeekAccess, postWeekAccess } from "@/lib/week-access-client";

interface WeekTabProps {
  inTelegram: boolean;
  initData: string;
  maxInitData: string;
  onBuy: () => void;
  children: ReactNode;
}

/** Billing only controls the offer. Never wait for billing to show the diary. */
export function WeekTab({ inTelegram, initData, maxInitData, onBuy, children }: WeekTabProps) {
  const { t } = useI18n();
  const [offer, setOffer] = useState(false);
  useEffect(() => {
    let current = true;
    if (inTelegram && !initData) return;
    trackAnalytics("week", inTelegram ? initData : "");
    const request = inTelegram ? postWeekAccess(initData, "open") : postSessionWeekAccess("open", maxInitData);
    void request.then(view => {
      if (current) setOffer(view?.premium === "none");
    });
    return () => { current = false; };
  }, [inTelegram, initData, maxInitData]);

  return <>
    {offer && <Button className="mb-4 w-full" type="button" onClick={() => {
      trackAnalytics("paywall", inTelegram ? initData : "");
      onBuy();
    }}><Crown aria-hidden />{t("botPremiumBuy")}</Button>}
    {children}
  </>;
}
