"use client";

import { useEffect, useId, useState } from "react";
import type { InvoiceStatuses } from "@twa-dev/types";
import { CalendarDays, ChevronDown, CircleUser, Languages } from "lucide-react";
import { BotChatSettings } from "@/components/bot-chat-gate";
import { DeleteMyData } from "@/components/delete-data";
import { FeedbackForm } from "@/components/feedback-form";
import { PasswordChange } from "@/components/password-change";
import { SchemeSwitch } from "@/components/scheme-switch";
import { WebAccountCard } from "@/components/web-account-card";
import { formatPremiumStatus } from "@/lib/messages";
import { PremiumPaywall } from "@/components/premium-paywall";
import { SubscriptionManager } from "./subscription-controls";
import { SubscribeCheckout } from "@/components/subscribe-checkout";
import { Button, buttonVariants } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FieldSelect } from "@/components/ui/field-select";
import { useI18n } from "@/components/locale-provider";
import type { WebAccount } from "@/hooks/use-web-account";
import { trackAnalytics } from "@/lib/analytics-client";
import { passwordSettingsKind } from "@/lib/password-settings";
import type { NotifyPrefs } from "@/lib/types";
import {
  createWeekInvoice,
  fetchWeekAccess,
} from "@/lib/week-access-client";
import { type PremiumPlan, type WeekAccessView } from "@/lib/week-access";

export function AccountButton({
  onClick,
}: {
  onClick: () => void;
}) {
  const { t } = useI18n();
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={t("accountOpen")}
      onClick={onClick}
    >
      <CircleUser aria-hidden />
    </Button>
  );
}

export function AccountPanel({
  onErased,
  profileEditor,
  sessions,
  sessionsOpen,
  inTelegram,
  inMax,
  initData,
  maxInitData,
  notify,
  onSaveNotify,
  disabled,
  account,
  onRefreshAccount,
  onLogout,
  openPremium = false,
}: {
  profileEditor?: React.ReactNode;
  sessions?: React.ReactNode;
  sessionsOpen?: boolean;
  onErased:()=>void;
  inTelegram: boolean;
  inMax: boolean;
  initData: string;
  maxInitData: string;
  notify: NotifyPrefs;
  onSaveNotify: (prefs: Omit<NotifyPrefs, "updatedAt">) => boolean;
  disabled?: boolean;
  account: WebAccount | null;
  onRefreshAccount: () => void;
  onLogout: () => void;
  openPremium?: boolean;
}) {
  const { t, locale, chooseLanguage } = useI18n();
  const [access, setAccess] = useState<WeekAccessView | null>(null);
  const [payingPlan, setPayingPlan] = useState<PremiumPlan | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [preview, setPreview] = useState(openPremium);
  const [accessFailed, setAccessFailed] = useState(false);
  const [accessRetry, setAccessRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const view = await fetchWeekAccess(inTelegram ? initData : "", inMax ? maxInitData : "");
      if (!cancelled) {
        setAccess(view);
        setAccessFailed(!view);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inTelegram, inMax, initData, maxInitData, accessRetry]);

  async function refreshAfterPay() {
    const first = await fetchWeekAccess(initData);
    if (first && first.status === "paid") {
      setAccess(first);
      setPayingPlan(null);
      setPreview(false);
      return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 800));
    const second = await fetchWeekAccess(initData);
    if (second) setAccess(second);
    setPayingPlan(null);
    if (second?.status === "paid") setPreview(false);
    if (!second || second.status !== "paid") setPayError(t("payPending"));
  }

  async function pay(plan: PremiumPlan) {
    if (!inTelegram || !initData || payingPlan) return;
    setPayingPlan(plan);
    setPayError(null);
    const url = await createWeekInvoice(initData, plan, locale);
    if (!url) {
      setPayingPlan(null);
      setPayError(t("payFail"));
      return;
    }
    trackAnalytics("checkout", initData, { plan });
    const webApp = (await import("@twa-dev/sdk")).default;
    webApp.openInvoice(url, (status: InvoiceStatuses) => {
      if (status === "paid") {
        void refreshAfterPay();
        return;
      }
      setPayingPlan(null);
      if (status === "failed") setPayError(t("payFail"));
    });
  }

  return (
    <div className="account-settings space-y-4">
      <div className="glass space-y-3 rounded-3xl p-5 sm:p-6">
        <SubscriptionManager surface={inMax ? "max" : inTelegram ? "telegram" : "web"} init={inMax ? maxInitData : initData}>
          {preview && access && (access.premium !== "forever" || access.previewPaywall) ? <>
            <Button type="button" variant="ghost" onClick={() => setPreview(false)}>← {t("accountClose")}</Button>
            {inTelegram ? <PremiumPaywall access={access} inTelegram telegramInit={initData} inMax={false}
              payingPlan={payingPlan} payError={payError} onPay={plan => void pay(plan)} />
              : <SubscribeCheckout embed surface={inMax ? "max" : "web"} />}
          </> : <>
            <h3 className="font-display text-lg">{t("premiumMark")}</h3>
            <p className="text-sm text-muted-foreground">{access ? formatPremiumStatus(locale, access) : t(accessFailed ? "accessUnavailable" : "loading")}</p>
            {accessFailed && <Button variant="secondary" onClick={() => setAccessRetry(value => value + 1)}>{t("accessRetry")}</Button>}
            {access && (access.premium !== "forever" || access.previewPaywall) && (
              <Button type="button" className="w-full" onClick={() => { trackAnalytics("paywall", initData); setPreview(true); }}>{t("botPremiumBuy")}</Button>
            )}
          </>}
        </SubscriptionManager>
      </div>
      <div className="glass space-y-4 rounded-3xl p-5 sm:p-6">
        {profileEditor}
        <div className="flex flex-wrap items-center gap-2">
          <SchemeSwitch host={inTelegram ? "telegram" : inMax ? "max" : undefined} />
          {inTelegram && chooseLanguage && (
            <FieldSelect label={t("language")} value={locale} onChange={chooseLanguage}
              options={[{ value: "ru", label: "Русский" }, { value: "en", label: "English" }]}
              leadingIcon={<Languages aria-hidden size={16} />} triggerClassName="preference-control" />
          )}
        </div>
      </div>

      {sessions && (
        <details className="group space-y-3" open={sessionsOpen}>
          <summary className="glass control-section-toggle flex cursor-pointer list-none items-center gap-3 rounded-3xl px-5 py-4 sm:px-6 [&::-webkit-details-marker]:hidden">
            <CalendarDays aria-hidden className="size-5" />
            <span className="diary-card-title flex-1">{t("sessionsTitle")}</span>
            <ChevronDown aria-hidden className="size-5 motion-safe:transition-transform group-open:rotate-180" />
          </summary>
          {sessions}
        </details>
      )}

      <BotChatSettings />
      {!inTelegram && !inMax && (
        <section className="glass space-y-3 rounded-3xl p-5 sm:p-6">
          <h2 className="font-display text-lg tracking-tight text-foreground">{t("botReminders")}</h2>
          <Switch label={t("eveningChatToggle")} checked={notify.moodPolls}
            disabled={disabled || !(account?.telegramLinked || account?.maxLinked)}
            onChange={event => onSaveNotify({ ...notify, moodPolls: event.target.checked })} />
        </section>
      )}

      {!inMax && account && (
        <div className="glass space-y-3 rounded-3xl p-5 sm:p-6">
          {!inTelegram && <PasswordSettings inTelegram={inTelegram} inMax={inMax} account={account} />}
          <WebAccountCard
            plain
            account={account}
            onRefresh={onRefreshAccount}
            onLogout={onLogout}
          />
        </div>
      )}

      <section className="glass space-y-3 rounded-3xl p-5 sm:p-6">
        <h2 className="font-display text-lg tracking-tight text-foreground">{t("feedbackTitle")}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{t("feedbackLead")}</p>
        <FeedbackForm initData={initData} maxInitData={maxInitData} />
      </section>

      <section className="glass space-y-3 rounded-3xl p-5 sm:p-6">
        <h2 className="font-display text-lg tracking-tight text-foreground">{t("deleteTitle")}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{t("deleteLead")}</p>
        {inTelegram || inMax ? (
          (inMax ? maxInitData : initData).trim() ? (
            <DeleteMyData initData={inMax ? "" : initData} maxInitData={inMax ? maxInitData : ""} onErased={onErased} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("deleteSignedOut")}</p>
          )
        ) : (
          <a href="/delete" className={buttonVariants({ variant: "destructive", className: "w-full" })}>
            {t("deleteAsk")}
          </a>
        )}
      </section>
    </div>
  );
}

function PasswordSettings({
  inTelegram,
  inMax,
  account,
}: {
  inTelegram: boolean;
  inMax: boolean;
  account: WebAccount | null;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(() => typeof window !== "undefined" && window.location.hash === "#password");
  const fieldsId = useId();
  const kind = passwordSettingsKind({
    inTelegram,
    inMax,
    signedIn: account != null,
    hasPassword: account?.hasPassword === true,
    telegramLinked: account?.telegramLinked === true,
    maxLinked: account?.maxLinked === true,
  });
  useEffect(() => {
    if (window.location.hash !== "#password") return;
    document.getElementById("password")?.scrollIntoView({ block: "center" });
  }, []);

  if (kind === "hidden") return null;
  const note =
    kind === "telegram"
      ? t("webSignedInTelegram")
      : kind === "max"
        ? t("webSignedInMax")
        : kind === "messenger"
          ? t("webSignedInMessenger")
          : kind === "none"
            ? t("webNoPassword")
            : null;
  return (
    <section id="password" className="space-y-3">
      {kind === "form" && (
        <Button type="button" variant="outline" aria-expanded={expanded} aria-controls={fieldsId} onClick={() => setExpanded(value => !value)}>
          {t("webPasswordChange")}
        </Button>
      )}
      <div id={fieldsId} hidden={kind === "form" && !expanded} className="space-y-3">
        <h2 className="font-display text-lg tracking-tight text-foreground">{t("webPasswordSection")}</h2>
        {kind === "form" ? expanded && <PasswordChange /> : <p className="text-sm leading-relaxed text-foreground">{note}</p>}
      </div>
    </section>
  );
}
