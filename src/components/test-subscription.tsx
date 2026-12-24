"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, CreditCard, X } from "lucide-react";
import { Button } from "./ui/button";
import { billingView, changePlan, endRenewals, type Subscription, type BillingView, type Method } from "@/lib/billing-test";
import { isPremiumPlan, PLAN_DAYS, PREMIUM_PLANS, RUB_PRICES, type PremiumPlan } from "@/lib/premium-pricing";
import { SBP_PLANS } from "@/lib/sbp-plans";

const price = (p: PremiumPlan) => RUB_PRICES[p].toLocaleString("ru-RU") + "\u00a0₽";
const interval = (p: PremiumPlan) => "каждые " + PLAN_DAYS[p] + " дней";
const date = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" }).replace(/ г\.$/, "");
type Screen = "status" | "cancel" | "change" | "checkout";

function Plans({ value, choose }: { value: PremiumPlan; choose: (p: PremiumPlan) => void }) {
  return <fieldset className="space-y-2">
    <legend className="sr-only">Тариф</legend>
    {PREMIUM_PLANS.map(p => <label key={p} className={"flex cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 " +
      (value === p ? "border-foreground bg-foreground/5" : "border-border")}>
      <input type="radio" name="test-plan" value={p} checked={value === p} onChange={() => choose(p)} />
      <span className="flex-1">{SBP_PLANS[p].title}<small className="block text-muted-foreground">{PLAN_DAYS[p]} дней</small></span>
      <strong>{price(p)}</strong>
    </label>)}
  </fieldset>;
}

export function TestSubscription({ telegram, init, children, demo }: { demo?: boolean; telegram: boolean; init: string; children: React.ReactNode }) {
  const [example, setExample] = useState<Subscription | undefined>(() => {
    if (!demo) return;
    const value = sessionStorage.getItem("test-subscription-web");
    const record: Subscription = value ? JSON.parse(value) : {
      plan: "month", until: "2027-01-24T11:00:00Z", agreedRub: RUB_PRICES.month,
      card: { brand: "Mastercard", last4: "4444", id: "demo", email: "", consent: "" },
    };
    return record;
  });
  const [view, setView] = useState<BillingView | undefined>(example ? billingView({ subscription: example }) : undefined);
  const [screen, setScreen] = useState<Screen>("status");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<PremiumPlan>("month");
  const [method, setMethod] = useState<Method>("bank_card");
  const [consent, setConsent] = useState(false);
  const inflight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useCallback(async (action: string, fields: Record<string, unknown> = {}) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError("");
    try {
      if (demo) {
        const current = example;
        if (!current) return;
        let updated = current;
        if (action === "change" && isPremiumPlan(fields.plan)) updated = changePlan(current, fields.plan);
        if (action === "cancel") updated = endRenewals(current, "canceled");
        sessionStorage.setItem("test-subscription-web", JSON.stringify(updated));
        setExample(updated);
        setView(billingView({ subscription: updated }));
        setScreen("status");
        return;
      }
      const r = await fetch("/api/billing-test", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(init ? { [telegram ? "x-telegram-init-data" : "x-max-init-data"]: init } : {}) },
        body: JSON.stringify({ action, ...fields }),
      });
      if (!r.ok) {
        setError(r.status === 404 ? "Тестовый магазин пока не подключён." :
          r.status === 409 ? "Статус изменился. Обнови данные подписки." : "Не удалось связаться с магазином. Проверь статус ещё раз.");
        return;
      }
      const result = await r.json();
      setView(result.view);
      setScreen("status");
      setConsent(false);
    } catch { setError("Не удалось обновить подписку. Попробуй ещё раз."); }
    finally { inflight.current = false; setBusy(false); }
  }, [telegram, init, demo, example]);

  const s = view?.subscription;
  const next = s?.next ?? s?.plan;
  const card = s?.card;
  const pending = view?.pending;
  const active = s?.active;
  useEffect(() => {
    if (!pending) return;
    const poll = () => { if (!document.hidden) void request("refresh"); };
    const timer = setInterval(poll, 5000);
    document.addEventListener("visibilitychange", poll);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", poll); };
  }, [pending, request]);
  useEffect(() => {
    if (screen !== "status") dialog.current?.showModal();
  }, [screen]);

  const feedback = error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p>
    <Button variant="secondary" disabled={busy} onClick={() => void request("refresh")}>Обновить статус</Button></div>;
  const close = () => { setError(""); setScreen("status"); setConsent(false); };
  const mask = card && <div className="flex items-center gap-3 text-sm">
    <CreditCard size={20} aria-hidden />{card.brand} •••• {card.last4}
  </div>;
  if (!view) return <>{children}
    <Button variant="secondary" className="w-full" disabled={busy} onClick={() => void request("refresh")}>
      {busy ? "Проверяем…" : "Тест подписки ЮKassa"}
    </Button>{feedback}
  </>;

  return <div className="space-y-4" aria-label="Тестовая подписка">
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">{demo ? "Тестовые данные" : "Тестовый магазин ЮKassa"}</span>
      {!demo && <Button variant="ghost" size="icon-sm" aria-label="Закрыть тест" onClick={() => setView(undefined)}><X/></Button>}
    </div>
    <h2 className="paywall-heading font-display text-xl">Премиум Between</h2>
    {s && next && <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <strong>{SBP_PLANS[s.plan].title}</strong>
        <span className="text-sm">{active ? "До" : "Истёк"} {date(s.until)}</span>
      </div>
      {mask}
      {card ? <>
        <p className="text-sm">{s.next && <>Новый тариф «{SBP_PLANS[next].title}» вступит в силу {date(s.until)}. </>}
          {date(s.until)} спишем {price(next)}. Дальше — {interval(next)}.</p>
        <Button className="w-full" variant="secondary" disabled={busy || !!pending || !active}
          onClick={() => { setPlan(next); setScreen("change"); }}>Изменить тариф</Button>
        <Button className="w-full" variant="ghost" disabled={busy} onClick={() => setScreen("cancel")}>Отменить подписку</Button>
      </> : <div role="status" className="space-y-1 text-sm">
        <p className="flex items-center gap-2">{s.ended === "canceled" && <Check size={18}/>}
          {s.ended === "canceled" ? "Подписка отменена. Карта отвязана." :
            s.ended === "declined" ? "Продление не прошло. Автоплатежи отключены." :
            s.ended === "price_changed" ? "Цена изменилась. Автоплатежи отключены." :
            s.ended === "not_saved" ? "Оплата прошла, но карта не привязалась." : "Разовая оплата через СБП."}</p>
        <p>Автоматических списаний не будет.</p>
      </div>}
    </div>}
    {pending ? <div className="space-y-2 text-sm">
      <p>{pending.renewal ? "Проверяем продление." : "После оплаты вернись в приложение. Статус обновится автоматически."}</p>
      {pending.url && <a className="control control-primary flex min-h-11 items-center justify-center rounded-full" href={pending.url}
        target="_blank" rel="noopener noreferrer" onClick={e => {
          const app = (window as unknown as { WebApp?: { openLink?: (url: string) => void }; Telegram?: { WebApp?: { openLink?: (url: string) => void } } });
          const bridge = !init ? undefined : telegram ? app.Telegram?.WebApp : app.WebApp;
          if (bridge?.openLink) { bridge.openLink(pending.url!); e.preventDefault(); }
        }}>Перейти в ЮKassa <ArrowRight size={16}/></a>}
      <Button variant="secondary" className="w-full" disabled={busy} onClick={() => void request("refresh")}>Проверить оплату</Button>
      {!pending.renewal && <Button variant="ghost" className="w-full" disabled={busy} onClick={() => void request("abandon")}>Сбросить тестовый счёт</Button>}
    </div> : !card && !demo && <>
      {!s && <p className="text-sm">Проверь подписку без настоящих списаний. Используй только тестовые карты.</p>}
      <Button className="w-full" disabled={busy} onClick={() => { setScreen("checkout"); setConsent(false); }}>
        {s ? "Оформить заново" : "Выбрать тариф"}</Button>
    </>}
    {screen === "status" && feedback}
    {screen !== "status" && <dialog ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) close(); }}
      aria-labelledby="subscription-heading"
      className="glass-strong m-auto max-h-[88dvh] w-[min(92vw,25rem)] space-y-4 overflow-y-auto overscroll-contain rounded-3xl p-5 text-foreground backdrop:bg-background/70 backdrop:backdrop-blur-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 id="subscription-heading" className="font-display text-xl">
          {screen === "cancel" ? "Отменить подписку?" : screen === "change" ? "Изменить тариф" : "Премиум Between"}
        </h2>
        <Button variant="ghost" size="icon-sm" aria-label="Закрыть" disabled={busy} onClick={close}><X /></Button>
      </div>
      {demo && <p className="text-xs text-muted-foreground">Тестовые данные</p>}
      {screen === "cancel" && s ? <>
        <div className="glass space-y-2 rounded-2xl p-4">
          <p className="text-xs text-muted-foreground">Привязанная карта</p>{mask}
        </div>
        <p>Мы сразу отвяжем карту и отключим автопродление. Новых списаний не будет.</p>
        {pending?.renewal && <p>Платёж за начавшийся период уже отправлен в банк.</p>}
        {active && <p>Премиум останется до <strong>{date(s.until)}</strong>.</p>}
        {s.next && <p>Запланированная смена тарифа тоже отменится.</p>}
        <Button className="w-full" variant="destructive" disabled={busy} onClick={() => void request("cancel", { until: s.until })}>Отменить и отвязать карту</Button>
        <Button className="w-full" variant="secondary" disabled={busy} onClick={close}>Назад</Button>
      </> : screen === "change" && s ? <>
        <Plans value={plan} choose={setPlan}/>
        <p className="text-sm">Сегодня ничего не спишем. Первый платёж по этому тарифу — {date(s.until)}. Дальше по {price(plan)} {interval(plan)} до отмены.</p>
        {mask}
        <Button className="w-full" disabled={busy || plan === next} onClick={() => void request("change", { plan, rub: RUB_PRICES[plan], until: s.until })}>
          {plan === s.plan ? "Оставить текущий тариф" : "Подтвердить смену тарифа"}</Button>
        <Button className="w-full" variant="ghost" disabled={busy} onClick={close}>Назад</Button>
      </> : <form className="space-y-4" onSubmit={e => {
        e.preventDefault();
        void request("start", { method, plan, email: new FormData(e.currentTarget).get("email"), rub: RUB_PRICES[plan], consent });
      }}>
        <p className="text-sm text-muted-foreground">Тестовая оплата без списания денег</p>
        <Plans value={plan} choose={p => { setPlan(p); setConsent(false); }}/>
        <div className="flex gap-2">
          {(["bank_card","sbp"] as const).map(m => <Button key={m} type="button" className="flex-1" aria-pressed={method === m}
            variant={method === m ? "default" : "secondary"} onClick={() => { setMethod(m); setConsent(false); }}>
            {m === method && <Check size={16}/>}{m === "bank_card" ? "Карта" : "СБП"}</Button>)}
        </div>
        <label className="block text-sm">Email для чека
          <input required name="email" type="email" className="glass mt-1 block min-h-11 w-full rounded-2xl px-3" placeholder="test@example.org" />
        </label>
        {method === "bank_card" ? <label className="flex items-start gap-3 text-sm">
          <input required type="checkbox" className="mt-1 size-4 shrink-0" checked={consent} onChange={e => setConsent(e.target.checked)} />
          <span>Разрешаю привязать карту и автоматически списывать {price(plan)} {interval(plan)} до отмены подписки. Отвязать карту можно в «Аккаунте».</span>
        </label> : <p className="text-sm">Разовый платёж через СБП. Автопродления нет.</p>}
        <Button className="w-full" type="submit" disabled={busy || (method === "bank_card" && !consent)}>Оплатить {price(plan)}</Button>
        <p className="text-center text-xs text-muted-foreground"><a href="/terms">Публичная оферта</a>
          {!telegram && <> · <a href="/privacy">Политика конфиденциальности</a></>}</p>
      </form>}
      {feedback}
    </dialog>}
  </div>;
}
