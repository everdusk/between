import type { Redis } from "@upstash/redis";
import { privateHashFieldKey, readPrivateJson } from "./private-storage";
import { prefix, stages, labels, type Stage } from "./landing-funnel";
import { statsWindow } from "./analytics-model";
import { adFields, adTags, dimensions, fields, type Dimension, type Tags } from "./audience-model";
import { todayInTimeZone } from "./zoned";
import { readProgress, recoverDepth, trialTables, type Progress } from "./trial-report";
import { problems } from "./trial-analytics";
import { DEFAULT_TIME_ZONE } from "./types";

export type Channel = "telegram" | "max";
export type Row = Partial<Record<Dimension, string>> & Tags & {
  channel: Channel;
  direct: boolean;
  steps: Set<string>;
  blockedAfter?: Stage;
  progress?: Progress;
};
export const segmentLabels = {
  gender: "Род обращения", age: "Возраст", therapy: "Работают с психологом",
  topic: "Тема обращения", need: "Что хотят получить",
};
export const adLabels = { campaign: "Кампания", group: "Группа", ad: "Объявление", phrase: "Ключевая фраза" };
export type Table = { title: string; caption: string; columns: string[]; rows: string[][] };
const minimum = 10;
const channels = ["telegram","max"] as const;
const stepFields = [...stages, "block", "stopped", "restarted", "returned"];

export function readRow(key: string, channel: Channel, record: Record<string, unknown>, days: string[]): Row | null {
  if (!record?.bot_start || !days.includes(String(record.day))) return null;
  const details: Record<string, unknown> = {};
  for (const stage of ["bot_start", "onboarding_gender", "onboarding_age", "onboarding_therapy", "onboarding_complete"]) {
    if (record.skip && stage !== "bot_start") continue;
    const field = "detail:" + stage;
    if (record[field]) Object.assign(details, readPrivateJson(privateHashFieldKey(key, field), record[field]));
  }
  const row: Row = { channel, direct: details.direct === true, ...adTags(details), progress:readProgress(record),
    steps: new Set(stepFields.filter(s => record[s])) };
  for (const field of fields) {
    const value = details[field];
    if (typeof value === "string" && Object.hasOwn(dimensions[field], value)) row[field] = value;
  }
  row.blockedAfter = stages.find(s => s === record.blockedAfter);
  return row;
}

export function readFilters(params: URLSearchParams) {
  const period = Number(params.get("days"));
  const days = [1, 7, 14, 30].includes(period) ? period : 30;
  const channel = channels.find(c => c === params.get("channel"));
  const direct = params.get("source") === "direct";
  const tags = adTags(Object.fromEntries(params));
  const rules: Partial<Record<Dimension,string[]>> = {};
  for (const field of fields) {
    const values = params.getAll(field).filter(v => Object.hasOwn(dimensions[field], v));
    if (values.length) rules[field] = values;
  }
  const amount = Number(params.get("spend")?.replace(",","."));
  const spend = Number.isFinite(amount) && amount > 0 && amount <= 1e9 ? amount : 0;
  return { days, channel, tags, rules, direct, spend };
}
export type Filters = ReturnType<typeof readFilters>;

export async function collectAudience(redis: Redis, filters: Filters) {
  const days = statsWindow(todayInTimeZone(DEFAULT_TIME_ZONE), filters.days);
  const index = redis.pipeline();
  const sources: Channel[] = [];
  for (const channel of channels) {
    if (filters.channel && filters.channel !== channel) continue;
    for (const day of days) {
      index.smembers(prefix(channel) + day + ":members");
      sources.push(channel);
    }
  }
  const lists = await index.exec<string[][]>();
  const entries = new Map<string, Channel>();
  lists.forEach((list, i) => { for (const key of list) {
    if (/^between:landing:steps:[a-f0-9]{64}$/.test(key)) entries.set(key, sources[i]);
  } });
  const result: Row[] = [];
  const historical = new Map<string,Progress>();
  const keys = [...entries.keys()];
  for (let cursor = 0; cursor < keys.length; cursor += 200) {
    const part = keys.slice(cursor, cursor + 200);
    const pipe = redis.pipeline();
    for (const key of part) pipe.hgetall(key);
    const records = await pipe.exec<Record<string,unknown>[]>();
    records.forEach((value,i) => {
      const row = readRow(part[i], entries.get(part[i])!, value, days);
      if (row && (!filters.direct || row.direct) &&
        adFields.every(f => !filters.tags[f] || row[f] === filters.tags[f])) {
        result.push(row);
        if (row.steps.has("onboarding_complete") && row.progress && !row.progress.intro &&
            !row.progress.flags.has("request")) historical.set(part[i],row.progress);
      }
    });
  }
  try {
    await recoverDepth(redis,historical,process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim() || "");
  } catch {
    console.warn("trial_history_unavailable");
  }
  return result;
}

const pct = (n: number, base: number) => base ? (100*n/base).toFixed(1).replace(".", ",") + "%" : "—";
const count = (rows: Row[], step: string) => rows.filter(r => r.steps.has(step)).length;
const money = (spend: number, base: number) => spend && base ? Math.round(spend / base).toLocaleString("ru-RU") + " ₽" : "—";

export function summarize(rows: Row[], filters: Filters) {
  const total = rows.length;
  const complete = count(rows,"onboarding_complete");
  const rules = Object.keys(filters.rules) as Dimension[];
  const matches = (r: Row) => rules.every(f => filters.rules[f]!.includes(r[f] ?? ""));
  const qualified = (r: Row) => matches(r) && r.steps.has("onboarding_complete");
  const leads = rows.filter(qualified).length;
  const safeLeads = (n: number, base: number) => rules.length && n >= minimum && base-n >= minimum;
  const showLeads = safeLeads(leads,total);
  const cards = [
    ["Запустили", String(total), "С меткой лендинга"],
    ["Первый запрос", String(complete), pct(complete,total) + " от запусков"],
    ["Подходят", showLeads ? String(leads) : "—", rules.length ? (showLeads ? pct(leads,total) + " от запусков" : "Малая группа") : "Выбери критерии"],
    ["Заблокировали",String(count(rows,"block")),pct(count(rows,"block"),total) + " от запусков"],
    ["Оплатили", String(count(rows,"paid")),pct(count(rows,"paid"),total) + " от запусков"],
  ];
  if (filters.spend) cards.push(["Цена запуска",money(filters.spend,total),"По введённому расходу"],
    ["Цена подходящего",showLeads ? money(filters.spend,leads) : "—","По введённому расходу"],
    ["Цена плательщика",money(filters.spend,count(rows,"paid")),"По введённому расходу"]);
  const issues = rows.filter(({progress:p})=>p && (p.stalled || Object.keys(problems).some(k=>p.flags.has(k))));
  cards.push(["Были сбои",String(issues.length),"Человек с ошибкой или зависанием"]);
  const tables: Table[] = [];
  const attr = (field: Dimension) => rows.filter(row => row[field]);
  const stagesTable: Table = { title:"Прохождение знакомства", caption:"Каждый шаг считается один раз. Последний столбец показывает, после какого шага бот впервые был заблокирован или остановлен.", columns:["Шаг","Дошли","От запусков","Первая блокировка"], rows:[] };
  for (const [i, step] of stages.entries()) {
    const n = count(rows,step);
    stagesTable.rows.push([labels[i], String(n), pct(n,total), String(rows.filter(r=>r.blockedAfter === step).length)]);
  }
  tables.push(stagesTable);
  const blocked = count(rows,"block");
  tables.push({title:"Остановки и возвраты",caption:"Telegram сообщает о блокировке, MAX — об остановке. Повторный запуск сохраняет факт первой блокировки. Отсутствие событий не считается блокировкой.",
    columns:["Действие","Человек","Доля","От кого"],rows:[
      ["Блокировали хотя бы раз",String(blocked),pct(blocked,total),"Запустившие"],
      ["Заблокированы по последнему событию",String(count(rows,"stopped")),pct(count(rows,"stopped"),blocked),"Блокировавшие"],
      ["Запустили снова после блокировки",String(count(rows,"restarted")),pct(count(rows,"restarted"),blocked),"Блокировавшие"],
      ["Писали в другой день после знакомства",String(count(rows,"returned")),pct(count(rows,"returned"),complete),"Завершившие"],
    ]});
  tables.push(...trialTables(rows,todayInTimeZone(DEFAULT_TIME_ZONE)));
  const columns = ["Группа","Человек","Доля","Первый запрос","Вернулись","Тарифы","Оплатили","Блокировали"];
  const metrics = (group: Row[]) => ["onboarding_complete","returned","paywall","paid","block"].map(k => {
    const n=count(group,k);
    return n >= minimum && group.length-n >= minimum ? pct(n,group.length) : "—";
  });
  const segments = (title: string, groups: [string,Row[]][], base: number, caption: string) => {
    // Suppress a second group if the only small one would be derivable by subtraction.
    const sorted = groups.filter(([,g])=>g.length).sort((a,b)=>b[1].length-a[1].length);
    const visible = sorted.filter(([,g])=>g.length>=minimum);
    if (visible.length && sorted.length-visible.length === 1) visible.pop();
    const hidden = sorted.length !== visible.length;
    tables.push({title,caption: caption + (hidden ? " Часть групп скрыта." : ""),columns,
      rows:visible.map(([label,group])=>[label,String(group.length),pct(group.length,base),...metrics(group)])});
  };
  if (rules.length && showLeads) {
    const picked = rows.filter(matches);
    segments("Выбранный сегмент", [["Совпали ответы",picked],["Остальные",rows.filter(r=>!matches(r))]],total,
      "В сегмент попадают и те, кто успел ответить на выбранные вопросы, но не завершил знакомство.");
  }
  for (const dim of ["gender","age","therapy","need","topic"] as const) {
    const answered = attr(dim);
    const caption = "База — " + (answered.length >= minimum ? answered.length + " ответов" : "меньше 10 ответов") +
      (dim==="topic" ? ". Оценка по словам в первом обращении, без анализа последующей переписки." :
        dim==="need" ? ". Оценка цели первого обращения компаньоном." : ". Доля считается среди ответивших.");
    segments(segmentLabels[dim],Object.entries(dimensions[dim]).map(([code,label])=>[label,answered.filter(row=>row[dim]===code)]),answered.length,caption);
  }
  for (const f of adFields) {
    const groups = new Map<string,Row[]>();
    for (const row of rows) {
      const tag = row[f] ?? "Без ID";
      if (!groups.has(tag)) groups.set(tag,[]);
      groups.get(tag)!.push(row);
    }
    const data = [...groups].sort((a,b)=>b[1].length-a[1].length).filter(([,g])=>g.length>=minimum);
    tables.push({title:adLabels[f],caption:"Числовые ID из ссылки. Доли считаются внутри строки.",
      columns:["ID","Запустили","Подходят","Первый запрос","Вернулись","Тарифы","Оплатили","Блокировали"],
      rows:data.map(([tag,group])=>{
        const q=group.filter(qualified).length;
        return [tag,String(group.length),safeLeads(q, group.length) ? String(q) : "—",...metrics(group)];
      })});
  }
  return {cards,tables};
}
