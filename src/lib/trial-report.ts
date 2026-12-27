import type { Redis } from "@upstash/redis";
import { walletKey, freeAnswers } from "./companion-credits";
import { landingKey } from "./landing-funnel";
import { problems } from "./trial-analytics";
import { shiftDay } from "./analytics-model";
import type { Row, Table } from "./audience-report";

export type Progress = {
  intro: boolean;
  depth: number;
  durations: number[];
  introDay?: string;
  activity: Set<string>;
  flags: Set<string>;
  stalled: boolean;
  historical?: boolean;
};

export function readProgress(data: Record<string, unknown>, now = Date.now()): Progress {
  const durations = Array.from({length: freeAnswers+1}, (_,i) => Number(data["trial:ms:"+i]) || 0);
  const flags = new Set(["earlyText","request","tourSent","continued", ...Object.keys(problems)]
    .filter(field => data["trial:"+field]));
  const begin = Number(data["trial:begin"] || 0);
  return {
    intro: durations[0] > 0, depth: Math.max(0,durations.findLastIndex(ms => ms>0)), durations,
    introDay: typeof data["trial:introDay"]==="string" ? data["trial:introDay"] : undefined,
    activity: new Set(Object.keys(data).filter(k=>k.startsWith("trial:active:")).map(k=>k.slice(13))),
    flags, stalled: begin > Number(data["trial:end"] || 0) && now-begin > 180000,
  };
}

// Before instrumentation the only durable proof of delivery was the wallet.
// Match the existing HMAC in memory. Never return or store the account list,
// fetch journal data, or infer a delivery from an onboarding event alone.
export async function recoverDepth(redis: Redis, missing: Map<string,Progress>, pepper: string) {
  if (!missing.size || !pepper) return;
  const matches: [Progress,string][] = [];
  let cursor = "0";
  const until = Date.now() + 3500;
  do {
    const [next, ids] = await redis.sscan("between:users",cursor,{count:250});
    cursor=String(next);
    for (const raw of ids) {
      const match = /^(max:)?([1-9]\d*)$/.exec(String(raw));
      if (!match || !Number.isSafeInteger(Number(match[2]))) continue;
      const key = landingKey(match[1]?"max":"telegram",match[2],pepper);
      const progress = missing.get(key);
      if (!progress) continue;
      matches.push([progress,walletKey(match[1] ? `max:${Number(match[2])}` : Number(match[2]))]);
      missing.delete(key);
    }
  } while (cursor!=="0" && missing.size && Date.now()<until);
  for (let i=0;i<matches.length;i+=200) {
    const batch = matches.slice(i,i+200);
    const pipe = redis.pipeline();
    for (const [,wallet] of batch) pipe.hmget(wallet,"introduced","used");
    const values = await pipe.exec<({introduced?: number; used?: number}|null)[]>();
    values.forEach((value,j)=>{
      if (Number(value?.introduced)!==1) return;
      const p = batch[j][0];
      p.intro = true;
      p.historical = true;
      p.depth = Math.max(p.depth, Math.min(freeAnswers,Number(value?.used)||0));
    });
  }
}

function median(times:number[]) {
  const sorted = times.filter(ms=>ms>0).sort((a,b)=>a-b);
  if (!sorted.length) return "—";
  const mid = Math.floor(sorted.length/2);
  const ms = (sorted[mid]+sorted[Math.floor((sorted.length-1)/2)])/2;
  return (ms/1000).toFixed(1).replace(".",",")+" с";
}

export function trialTables(rows: Row[], today: string): Table[] {
  const all = rows.flatMap(r=>r.progress ? [r.progress] : []);
  const count = (flag: string) => all.filter(p=>p.flags.has(flag)).length;
  const intro = all.filter(p=>p.intro);
  const continued = intro.filter(p=>p.flags.has("continued") || p.depth>0);
  const history = intro.filter(p=>p.historical).length;
  const unconfirmed = rows.filter(r=>r.steps.has("onboarding_complete") && !r.progress?.intro).length;
  const steps: Table = {
    title:"После первого запроса",
    caption:"Вводный ответ не расходует лимит. Прочтение неизвестно. Восстановлено по счётчикам триала — "+history+". Первый запрос есть, подтверждения вводного ответа нет — "+unconfirmed+". Время измеряем от начала обработки до подтверждения отправки, только с момента подключения измерений.",
    columns:["Ответ Луны","Доставлено людям","Пока последний в триале","Замеров","Медиана","Дольше 30 с"],
    rows:Array.from({length:freeAnswers+1},(_,i)=>{
      const times=all.map(p=>p.durations[i]).filter(ms=>ms>0);
      const reached=all.filter(p=>i===0?p.intro:p.depth>=i);
      return [i?"№ "+i:"Вводный",String(reached.length),String(reached.filter(p=>p.depth===i).length),
        String(times.length),median(times),String(times.filter(ms=>ms>30000).length)];
    }),
  };
  const retention = (n: number) => {
    let returned=0, eligible=0;
    for (const p of intro) {
      const day=p.introDay && shiftDay(p.introDay,n);
      if (!day || day>=today) continue;
      eligible++;
      if (p.activity.has(day)) returned++;
    }
    return [n===1?"Писали на следующий день":"Писали на третий день после ответа",String(returned),String(eligible)];
  };
  const engagement: Table = {
    title:"Продолжили разговор",columns:["Действие","Человек","Из скольких"],
    caption:"Учитываем новое сообщение после вводного ответа, даже если генерация сорвалась. Для старых диалогов продолжение подтверждает расход триала. Возвраты считаем по завершённым календарным дням Москвы от даты отправки вводного ответа, если она известна.",
    rows:[["Написали ещё",String(continued.length),String(intro.length)],retention(1),retention(3)],
  };
  const errors: Table = {
    title:"Сбои и затруднения",columns:["Событие","Человек"],
    caption:"Только с момента подключения измерений. Человек учитывается один раз в каждой строке, даже если повторная попытка удалась. Отсутствие подтверждения требует проверки.",
    rows:[
      ["Писали текст вместо кнопок в начале знакомства",String(count("earlyText"))],
      ["Отправлен экран с кнопкой «Как это работает?»",String(count("tourSent"))],
      ["Первый запрос без подтверждённого вводного ответа",String(all.filter(p=>p.flags.has("request")&&!p.intro).length)],
      ...Object.entries(problems).map(([key,title])=>[title,String(count(key))]),
      ["Обработка без отметки о завершении больше 3 минут",String(all.filter(p=>p.stalled).length)],
    ],
  };
  return [steps,engagement,errors];
}
