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
  introAt: number;
  failed: Set<number>;
  activity: Set<string>;
  flags: Set<string>;
  stalled: boolean;
  historical?: boolean;
};

export function readProgress(data: Record<string, unknown>, now = Date.now()): Progress {
  const durations = Array.from({length: freeAnswers+1}, (_,i) => Number(data["trial:ms:"+i]) || 0);
  const flags = new Set(["earlyText","request","tourSent","continued","day:1","day:3", ...Object.keys(problems)]
    .filter(field => data["trial:"+field]));
  const begin = Number(data["trial:begin"] || 0);
  const stalled = begin > Number(data["trial:end"] || 0) && now-begin > 180000;
  const failed = new Set(durations.flatMap((_,i) =>
    data["trial:failed:"+i] || (stalled && Number(data["trial:beginSlot"])===i) ? [i] : []));
  return {
    intro: durations[0] > 0, depth: Math.max(0,durations.findLastIndex(ms => ms>0)), durations,
    introDay: typeof data["trial:introDay"]==="string" ? data["trial:introDay"] : undefined,
    activity: new Set(Object.keys(data).filter(k=>k.startsWith("trial:active:")).map(k=>k.slice(13))),
    flags, stalled, failed, introAt: Number(data["trial:introAt"]) || 0,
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

export function trialTables(rows: Row[], today: string, now = Date.now()): Table[] {
  const all = rows.flatMap(r=>r.progress ? [r.progress] : []);
  const count = (flag: string) => all.filter(p=>p.flags.has(flag)).length;
  const intro = all.filter(p=>p.intro);
  const continued = intro.filter(p=>p.flags.has("continued") || p.depth>0);
  const history = intro.filter(p=>p.historical).length;
  const unconfirmed = rows.filter(r=>r.steps.has("onboarding_complete") && !r.progress?.intro).length;
  const steps: Table = {
    title:"После первого запроса",
    caption:"Вводный ответ не расходует лимит. Прочтение неизвестно. Восстановлено по счётчикам триала — "+history+". Первый запрос есть, подтверждения вводного ответа нет — "+unconfirmed+". Время измеряем от начала обработки до подтверждения отправки. Сбои и время доступны только с момента подключения измерений. В последнем столбце остаются люди, для которых после сбоя ещё нет подтверждения отправки ответа с этим номером.",
    columns:["Ответ Луны","Доставлено людям","Пока последний в триале","Замеров","Медиана","Дольше 30 с","Был сбой","После сбоя без подтверждения"],
    rows:Array.from({length:freeAnswers+1},(_,i)=>{
      const times=all.map(p=>p.durations[i]).filter(ms=>ms>0);
      const reached=all.filter(p=>i===0?p.intro:p.depth>=i);
      const failures=all.filter(p=>p.failed.has(i));
      const missing=failures.filter(p=>i===0 ? !p.intro : p.depth<i);
      return [i?"№ "+i:"Вводный",String(reached.length),String(reached.filter(p=>p.depth===i).length),
        String(times.length),median(times),String(times.filter(ms=>ms>30000).length),
        String(failures.length),String(missing.length)];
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
    return [n===1?"На следующий календарный день":"На третий календарный день",eligible ? String(returned) : "—",String(eligible)];
  };
  const elapsedRetention = (n: 1 | 3) => {
    const eligible = intro.filter(p=>p.introAt>0 && now-p.introAt >= (n+1)*86400000);
    const returned = eligible.filter(p=>p.flags.has("day:"+n));
    return [n===1?"Через сутки (24–48 ч)":"Через трое суток (72–96 ч)",
      eligible.length ? String(returned.length) : "—",String(eligible.length)];
  };
  const engagement: Table = {
    title:"Продолжили разговор",columns:["Действие","Человек","Из скольких"],
    caption:"Учитываем новое сообщение, даже если генерация сорвалась. Для старых диалогов продолжение подтверждает расход триала. Возвраты считаем от вводного ответа по часам и отдельно по датам Москвы. В расчёт попадают только люди с известным началом и полностью прошедшим периодом наблюдения.",
    rows:[["Написали ещё",String(continued.length),String(intro.length)],
      elapsedRetention(1),elapsedRetention(3),retention(1),retention(3)],
  };
  const errors: Table = {
    title:"Технические сбои",columns:["Событие","Человек"],
    caption:"Учитываем ошибки с начала измерений, даже если повторная попытка удалась. В каждой строке один человек учитывается один раз. Долгая обработка требует проверки.",
    rows:[
      ...Object.entries(problems).map(([key,title])=>[title,String(count(key))]),
      ["Обработка без отметки о завершении больше 3 минут",String(all.filter(p=>p.stalled).length)],
    ].filter(([,n])=>Number(n)>0),
  };
  const affected = all.filter(p=>p.flags.has("service"));
  const outcome: Table = {
    title:"Что известно об ошибках обработки",
    caption:"При необработанной ошибке бот может оставить сообщение без ответа. Учитываем весь путь этих людей, в том числе до ошибки. Порядок событий и причину ухода по старым данным установить нельзя.",
    columns:["Среди столкнувшихся с ошибкой","Человек"],
    rows: affected.length ? [
      ["Получили вводный ответ",String(affected.filter(p=>p.intro).length)],
      ["Продолжили разговор",String(affected.filter(p=>p.intro && (p.depth>0 || p.flags.has("continued"))).length)],
      ["Дошли до пейвола",String(rows.filter(r=>r.progress?.flags.has("service") && r.steps.has("paywall")).length)],
      ["Есть сбой ответа с известным номером без подтверждения доставки", String(affected.filter(p=>[...p.failed].some(i=>i===0 ? !p.intro : p.depth<i)).length)],
      ["Нет привязки сбоя к номеру ответа",String(affected.filter(p=>!p.failed.size).length)],
    ] : [],
  };
  return [steps,engagement,errors,outcome];
}
