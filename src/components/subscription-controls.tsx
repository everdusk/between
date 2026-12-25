"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "./ui/button";
import { readMaxInitData } from "@/lib/max-webapp";
import { PLAN_DAYS, PREMIUM_PLANS, RUB_PRICES, type PremiumPlan } from "@/lib/premium-pricing";
import { SBP_PLANS } from "@/lib/sbp-plans";
import type { BillingView, Method } from "@/lib/subscription";
import { Check, CreditCard, ArrowRight } from "lucide-react";
import { SbpSign } from "./sbp-logo";

type Session={surface:"web"|"max"|"telegram"; init?:string};
const rub=(v:number)=>v.toLocaleString("ru-RU")+" ₽";
const date=(v:string)=>new Date(v).toLocaleString("ru-RU",{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"});
const period=(p:PremiumPlan)=>PLAN_DAYS[p]+" дней";
const errors:Record<string,string>={
  busy:"Платёж уже проверяется. Подожди немного.",
  invalid:"Проверь почту и обнови страницу с тарифами.",
  provider:"Банк пока не подтвердил платёж. Проверь статус перед повторной оплатой.",
  outdated:"Данные подписки изменились. Обнови статус в аккаунте.",
  unknown:"Платёж требует проверки. Не плати повторно, напиши на help@between-journal.ru.",
};

function useBilling({surface,init}:Session) {
  const [view,setView]=useState<BillingView>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const running=useRef(false);
  const send=useCallback(async (action:string,fields:Record<string,unknown>={})=>{
    if (running.current) return;
    running.current=true;
    if (action!=="refresh") setBusy(true);
    try {
      const signed=surface==="max"?init||readMaxInitData():init;
      if (surface!=="web" && !signed) throw new Error();
      const post=()=>fetch("/api/subscription",{method:"POST",cache:"no-store",credentials:"same-origin",
        headers:{"Content-Type":"application/json",...(surface==="web"?{}:{[surface==="max"?"x-max-init-data":"x-telegram-init-data"]:signed!})},
        body:JSON.stringify({action,...fields})});
      let response=await post();
      if (action==="refresh" && response.status===409) {
        await new Promise(resolve=>setTimeout(resolve,750));
        response=await post();
      }
      const data=await response.json();
      if (!response.ok || !data.ok) {
        setError(errors[data.error]??"Не удалось проверить подписку. Повтори попытку позже.");
        return;
      }
      setError("");
      setView(data);
      return data as BillingView;
    } catch {
      setError("Нет подтверждения от сервера. Проверь статус в аккаунте перед повторной оплатой.");
    } finally { running.current=false;setBusy(false); }
  },[surface,init]);
  const pending=!!view?.pending && !view.pending.review;
  useEffect(()=>{
    const refresh=()=>{if(!document.hidden) void send("refresh");};
    const initial=window.setTimeout(refresh,0);
    const interval=pending?window.setInterval(refresh,6000):undefined;
    window.addEventListener("focus",refresh);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearTimeout(initial);clearInterval(interval);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[send,pending]);
  return {view,send,busy,error};
}

type Controller=ReturnType<typeof useBilling>;
function Pending({billing,surface}:{billing:Controller;surface:Session["surface"]}) {
  const o=billing.view?.pending;
  if (!o) return null;
  const url=o.url;
  return <section className="space-y-3 text-sm" aria-live="polite">
    <strong>{o.review?"Проверяем платёж":o.renewal?"Проверяем продление":"Ожидаем оплату"} · {rub(o.rub)}</strong>
    <p>{SBP_PLANS[o.plan].title} · {o.method==="sbp"?"СБП":"Банковская карта"} · {o.recurring?"с автопродлением":"без автопродления"}</p>
    {url && !o.renewal && <a className={buttonVariants({className:"w-full"})} href={url} target="_blank" rel="noopener noreferrer"
      onClick={e=>{
        if (surface==="max") {
          const app=(window as unknown as {WebApp?:{openLink?:(url:string)=>void}}).WebApp;
          if(app?.openLink) { try {app.openLink(url);e.preventDefault();} catch {} }
        } else if (surface==="telegram") {
          e.preventDefault();
          void import("@twa-dev/sdk").then(({default:app})=>app.openLink(url)).catch(()=>window.open(url,"_blank","noopener"));
        }
      }}>Перейти к оплате <ArrowRight/></a>}
    <p className="text-muted-foreground">{o.review?errors.unknown:"После оплаты вернись сюда. Если деньги уже списались, дождись подтверждения банка."}</p>
    <Button className="w-full" variant="outline" type="button" disabled={billing.busy} onClick={()=>void billing.send("refresh")}>Проверить оплату</Button>
    {o.recurring && !o.renewal && <Button className="w-full" variant="ghost" type="button" disabled={billing.busy}
      onClick={()=>void billing.send("revoke",{started:o.started})}>Отключить автопродление</Button>}
  </section>;
}

export function SubscriptionManager({children,...session}:Session & {children:React.ReactNode}) {
  const billing=useBilling(session);
  const {view,send,error,busy}=billing;
  const s=view?.subscription;
  const [mode,setMode]=useState<"show"|"cancel"|"change">("show");
  const [plan,setPlan]=useState<PremiumPlan>("month");
  const next=s?.next??s?.plan;
  const unlink=s?.method==="sbp"?"отвязать счёт СБП":"отвязать карту";
  const active=!!s?.method;
  return <>
    {error && <p role="alert" className="text-sm text-destructive">{error} <button type="button" className="underline" onClick={()=>void send("refresh")}>Обновить</button></p>}
    {active && next && s ? <div className="space-y-3 text-sm">
      <h3 className="font-display text-lg">Премиум Between</h3>
      <p>{SBP_PLANS[s.plan].title} · до {date(s.until)}</p>
      <div className="glass space-y-1 rounded-2xl p-4">
        <p className="font-medium">{s.label}</p>
        <p>{s.next?"Следующий тариф — "+SBP_PLANS[s.next].title.toLowerCase()+". ":""}{rub(s.rub!)} каждые {period(next)}</p>
        {!view.pending && <p className="text-muted-foreground">Следующее списание · {date(s.until)}</p>}
      </div>
      {mode==="cancel" ? <>
        <h4 className="font-display text-lg">Отменить подписку?</h4>
        <p>Премиум останется до конца оплаченного срока. Новых списаний не будет.</p>
        {view.pending && <p>Уже начатый платёж ещё может пройти. Если он пройдёт, оплаченный срок добавится к доступу.</p>}
        <Button type="button" className="w-full" disabled={busy} onClick={async()=>{
          if(await send("cancel",{until:s.until}))setMode("show");
        }}>Отменить и {unlink}</Button>
      </> : mode==="change" ? <>
        <p>Новый тариф начнёт действовать {date(s.until)}. Сегодня ничего не спишется.</p>
        {PREMIUM_PLANS.map(p=><Button type="button" key={p} className="billing-choice w-full justify-between" aria-pressed={p===plan}
          variant={p===plan?"default":"outline"} onClick={()=>setPlan(p)}>{SBP_PLANS[p].title}<span>{rub(RUB_PRICES[p])}</span></Button>)}
        <Button type="button" className="w-full" disabled={busy || plan===next} onClick={async()=>{
          if(await send("change",{until:s.until,plan,rub:RUB_PRICES[plan]}))setMode("show");
        }}>Подтвердить · {rub(RUB_PRICES[plan])} каждые {period(plan)}</Button>
      </> : <>
        {!view.pending && <Button type="button" className="w-full" variant="secondary" onClick={()=>{setPlan(next);setMode("change");}}>Изменить тариф</Button>}
        <Button type="button" className="w-full" variant="outline" onClick={()=>setMode("cancel")}>Отменить подписку</Button>
      </>}
      {mode!=="show" && <Button type="button" variant="ghost" className="w-full" onClick={()=>setMode("show")}>Назад</Button>}
    </div> : null}
    {view?.pending && <Pending billing={billing} surface={session.surface}/>}
    {!active && s?.ended && <p role="status" className="text-sm">{s.ended==="canceled"?"Способ оплаты отвязан. Автопродление отключено.":s.ended==="declined"?"Платёж не прошёл. Автопродление отключено.":s.ended==="price_changed"?"Цена изменилась. Автопродление остановлено.":"Автопродление не подключено."} Оплаченный срок до {date(s.until)}.</p>}
    {!active && !s?.ended && s && <p className="text-sm">Последняя разовая оплата · до {date(s.until)}.</p>}
    {!active && !view?.pending && (view || error) && children}
  </>;
}

export function RubleCheckout({plan,email,onSbp,busy:sbpBusy,renewal,...session}:Session & {
  plan:PremiumPlan;email:string;onSbp:()=>void;busy:boolean;
  renewal: [boolean, (checked: boolean) => void];
}) {
  const billing=useBilling(session);
  const {view,send,error}=billing;
  const [method,setMethod]=useState<Method>("bank_card");
  const [consent,setConsent]=renewal;
  const [started,setStarted]=useState("");
  const [badEmail,setBadEmail]=useState(false);
  const busy=billing.busy||sbpBusy;
  const amount=rub(RUB_PRICES[plan]);
  const paid=!!started && view?.lastPaid===started;
  const active=view?.subscription?.method;
  async function pay() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {setBadEmail(true);return;}
    setBadEmail(false);
    if (!consent && method==="sbp") {onSbp();return;}
    const r=await send("start",{method,consent,plan,rub:RUB_PRICES[plan],email:email.trim()});
    setStarted(r?.failed?"":r?.pending?.started??r?.lastPaid??"");
  }
  return <section className="mt-4 space-y-3 text-sm">
    {(error || badEmail) && <p className="text-destructive" role="alert">{badEmail?"Укажи почту для чека.":error}</p>}
    {view?.pending ? <Pending billing={billing} surface={session.surface}/> : paid || active ? <div role="status" className="glass space-y-2 rounded-2xl p-4">
      <strong>{paid?"Платёж прошёл":"Подписка уже оформлена"}</strong>
      <p>Премиум до {view?.subscription && date(view.subscription.until)}. {active?"Изменить тариф или отключить продление можно в «Аккаунте».":"Автопродление не подключено."}</p>
      <Button className="w-full" type="button" onClick={()=>window.location.reload()}>Обновить статус</Button>
    </div> : <>
      {view?.failed && !error && <p>Последний платёж не прошёл. Можно выбрать другой способ.</p>}
      <fieldset disabled={busy} className="grid grid-cols-2 gap-2">
        <legend className="mb-2">Способ оплаты</legend>
        {(["bank_card","sbp"] as const).map(m=><Button key={m} className="billing-choice" type="button" variant={method===m?"default":"outline"}
          aria-pressed={method===m} onClick={()=>setMethod(m)}>
          {method===m ? <Check aria-hidden/> : m==="bank_card" ? <CreditCard aria-hidden/> : <SbpSign size={20}/>}
          {m==="bank_card"?"Карта":"СБП"}
        </Button>)}
      </fieldset>
      <label className="glass flex items-start gap-3 rounded-2xl p-4">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" disabled={busy} checked={consent} onChange={e=>setConsent(e.target.checked)}/>
        <span>Автопродление за {amount} каждые {period(plan)}
          <span className="mt-1 block text-muted-foreground">{consent
            ? `ЮKassa сохранит ${method==="sbp"?"счёт СБП":"карту"} для списаний до отмены. Отключить продление и отвязать ${method==="sbp"?"счёт":"карту"} можно в «Аккаунте». Для разовой оплаты сними галочку.`
            : "Платёж разовый. Автоматических списаний не будет."}</span>
        </span>
      </label>
      {method==="sbp" && consent && <p>Если банка нет в списке, оплати разово или выбери карту.</p>}
      <Button type="button" size="lg" className="sub-max-pay w-full" disabled={busy || !view} onClick={()=>void pay()}>
        {busy?"Создаём платёж…":<span className="leading-tight">Оплатить {amount}
          <span className="block text-xs">{consent?"с автопродлением":"разово"}</span>
        </span>}
      </Button>
      {error && <button type="button" className="underline" onClick={()=>void send("refresh")}>Обновить статус</button>}
    </>}
  </section>;
}
