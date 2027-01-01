import type { Redis } from "@upstash/redis";
import { privateHashFieldKey, readPrivateJson } from "./private-storage";
import { prefix, stages, labels, type Stage } from "./landing-funnel";
import { statsWindow } from "./analytics-model";
import { adFields, adTags, dimensions, fields, isRequestTopic, topicLabel, type RequestTopic, type Dimension, type Tags } from "./audience-model";
import { todayInTimeZone } from "./zoned";
import { readProgress, recoverDepth, trialTables, type Progress } from "./trial-report";
import { problems } from "./trial-analytics";
import { freeAnswers } from "./companion-credits";
import { DEFAULT_TIME_ZONE } from "./types";

export type Channel = "telegram" | "max";
export type Row = Partial<Record<Dimension, string>> & Tags & {
  channel: Channel;
  direct: boolean;
  steps: Set<string>;
  blockedAfter?: Stage;
  progress?: Progress;
  recurring?: boolean;
  topics?: RequestTopic[];
};
export const segmentLabels = {
  goal: "Что выбрали при знакомстве", gender: "Род обращения", age: "Возраст (прежняя анкета)", therapy: "Психолог (прежняя анкета)",
  topic: "Тема обращения", need: "Что хотят получить",
};
export const adLabels = { campaign: "Кампания", group: "Группа", ad: "Объявление", phrase: "Ключевая фраза" };
export type Table = { title: string; caption: string; columns: string[]; rows: string[][] };
const minimum = 10;
const channels = ["telegram","max"] as const;
const stepFields = [...stages, "block", "stopped", "restarted", "returned", "manual_offer", "checkout"];

export function readRow(key: string, channel: Channel, record: Record<string, unknown>, days: string[]): Row | null {
  if (!record?.bot_start || !days.includes(String(record.day))) return null;
  const details: Record<string, unknown> = {};
  for (const stage of ["bot_start", "onboarding_gender", "onboarding_age", "onboarding_therapy", "goal", "onboarding_complete"]) {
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
  if (Array.isArray(details.topics)) row.topics = [...new Set(details.topics.filter(isRequestTopic))].slice(0,3);
  if (details.recurring === true) row.recurring = true;
  row.blockedAfter = stages.find(s => s === record.blockedAfter);
  return row;
}

export function readFilters(params: URLSearchParams) {
  const period = Number(params.get("days"));
  const days = params.get("days") === "yesterday" ? "yesterday" as const : [1, 7, 14, 30].includes(period) ? period : 30;
  const channel = channels.find(c => c === params.get("channel"));
  const direct = params.get("source") === "direct";
  const tags = adTags(Object.fromEntries(params));
  const rules: Partial<Record<Dimension,string[]>> = {};
  for (const field of fields) {
    const values = params.getAll(field).filter(v => field==="topic" ? isRequestTopic(v) : Object.hasOwn(dimensions[field], v));
    if (values.length) rules[field] = values;
  }
  const amount = Number(params.get("spend")?.replace(",","."));
  const spend = Number.isFinite(amount) && amount > 0 && amount <= 1e9 ? amount : 0;
  return { days, channel, tags, rules, direct, spend };
}
export type Filters = ReturnType<typeof readFilters>;

export function audienceDays(period: Filters["days"], today = todayInTimeZone(DEFAULT_TIME_ZONE)) {
  return period === "yesterday" ? statsWindow(today, 2).slice(0, -1) : statsWindow(today, period);
}

export async function collectAudience(redis: Redis, filters: Filters) {
  const days = audienceDays(filters.days);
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

// Milestones are flags, not a time series. Use the actual intersection of
// adjacent steps, so a skipped question or early purchase cannot inflate conversion.
function audienceFunnel(rows: Row[]) {
  const steps: { label:string; main:boolean; reached:(r:Row)=>boolean }[] = [];
  function event(stage: Stage, label: string, main = false) {
    steps.push({ label, main, reached: r => r.steps.has(stage) });
  }
  event("bot_start", "Запуск бота", true);
  event("onboarding_welcome", "Приветствие");
  if (rows.some(r=>r.steps.has("adult"))) {
    steps.push({label:"18+ или прежнее знакомство",main:true,reached:r=>r.steps.has("adult") || r.steps.has("onboarding_tour")});
  } else {
    event("onboarding_tour", "Давай познакомимся", true);
    event("onboarding_methods", "Как это работает?");
    event("onboarding_profile", "Теперь обо мне");
  }
  event("onboarding_gender", "Род обращения");
  event("onboarding_name", "Имя");
  if (!rows.some(r=>r.steps.has("adult"))) {
    event("onboarding_age", "Возраст");
    event("onboarding_therapy", "Вопрос о психологе");
  }
  event("onboarding_complete", "Первый запрос", true);
  steps.push({ label:"Вводный ответ", main:true, reached:r=>!!r.progress?.intro });
  for (let i=1; i<=freeAnswers; i++) {
    steps.push({ label:"Ответ № "+i, main:i===1 || i===5 || i===freeAnswers,
      reached:r=>(r.progress?.depth ?? 0)>=i });
  }
  event("paywall", "Показ пейвола", true);
  event("paid", "Оплата", true);

  function series(selected: typeof steps) {
    return selected.map(({label,reached},i) => {
      const previous = selected[i-1];
      const n = rows.filter(reached).length;
      const base = previous ? rows.filter(previous.reached) : [];
      const both = base.filter(reached).length;
      return { label, n, share:pct(n,rows.length), conversion:pct(both,base.length),
        lost:base.length ? String(base.length-both) : "—", skipped:!!previous && both<n };
    });
  }
  const paywalls = count(rows,"paywall");
  return { total:rows.length, paywalls, rate:pct(paywalls,rows.length),
    overview:series(steps.filter(s=>s.main)), full:series(steps) };
}

function topicsOf(row: Row): RequestTopic[] {
  return row.topics?.length ? row.topics : isRequestTopic(row.topic) ? [row.topic] : [];
}

function substantive(row: Row) {
  const topics = topicsOf(row);
  return row.steps.has("onboarding_complete") && !topics.some(t=>t==="noise" || t==="test") &&
    (topics.some(t=>t!=="unknown" && t!=="unlisted") || (row.need && !["unknown","chat","connect"].includes(row.need)));
}

function groupsFor(field: Dimension, people: Row[]): [string,Row[]][] {
  if (field !== "topic") return Object.entries(dimensions[field]).map(([code,label])=>
    [label,people.filter(r=>r[field]===code)]);
  const groups = new Map<string,Row[]>(Object.values(dimensions.topic).map(label=>[label,[]]));
  for (const person of people) for (const label of new Set(topicsOf(person).map(topicLabel))) {
    const group = groups.get(label);
    if (group) group.push(person);
    else groups.set(label,[person]);
  }
  return [...groups];
}
// Withhold an additional group when only a single small one would be hidden.
function visibleGroups(groups: [string,Row[]][]) {
  const sorted = groups.filter(([,g])=>g.length).sort((a,b)=>b[1].length-a[1].length);
  const visible = sorted.filter(([,g])=>g.length>=minimum);
  if (visible.length && sorted.length-visible.length === 1) visible.pop();
  const hidden = sorted.length !== visible.length;
  return {visible,hidden};
}

export function summarize(rows: Row[], filters: Filters) {
  const total = rows.length;
  const complete = count(rows,"onboarding_complete");
  const rules = Object.keys(filters.rules) as Dimension[];
  // Recheck options in this slice. A previously visible label may now be rare.
  const topicOptions: Record<string,string> = {...dimensions.topic};
  const topicGroups = groupsFor("topic",rows);
  const visibleTopics = new Set(visibleGroups(topicGroups).visible.map(([label])=>label));
  for (const person of rows) for (const code of topicsOf(person)) {
    if (code.startsWith("new:") && visibleTopics.has(topicLabel(code))) topicOptions[code]=topicLabel(code);
  }
  const allowedTopics = new Set(filters.rules.topic?.filter(t=>Object.hasOwn(topicOptions,t)));
  const matches = (r: Row) => rules.every(f => f==="topic"
    ? topicsOf(r).some(t=>allowedTopics.has(t))
    : filters.rules[f]!.includes(r[f] ?? ""));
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
  cards.push(["Были сбои",String(issues.length),"Ошибка или долгая обработка"]);
  const tables: Table[] = [];
  const attr = (field: Dimension) => rows.filter(row => field==="topic" ? topicsOf(row).length : row[field]);
  const stagesTable: Table = { title:"Прохождение знакомства", caption:"Каждый шаг считается один раз. Последний столбец показывает, после какого шага бот впервые был заблокирован или остановлен.", columns:["Шаг","Дошли","От запусков","Первая блокировка"], rows:[] };
  const displayed: readonly Stage[] = rows.some(r=>r.steps.has("adult") || r.steps.has("goal"))
    ? ["bot_start","onboarding_welcome","adult","onboarding_gender","onboarding_name","goal","onboarding_complete","paywall","paid",
       "onboarding_tour","onboarding_methods","onboarding_profile","onboarding_age","onboarding_therapy"]
    : stages;
  for (const step of displayed) {
    const i = stages.indexOf(step);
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
      ["Писали в другой день после знакомства",String(count(rows,"returned")),pct(count(rows,"returned"),complete),"Отправившие первый запрос"],
    ]});
  tables.push(...trialTables(rows,todayInTimeZone(DEFAULT_TIME_ZONE)).filter(t=>t.rows.length));
  const metricRows: [string,number][] = [
    ["Содержательный первый запрос",rows.filter(substantive).length],
    ["Продолжили разговор",rows.filter(r=>r.progress?.intro && (r.progress.flags.has("continued") || r.progress.depth>0)).length],
    ["Признак регулярной потребности",rows.filter(r=>r.steps.has("onboarding_complete") && (r.recurring || r.goal==="diary")).length],
    ["Вернулись в другой день",count(rows,"returned")],
    ["Сами открыли тарифы",count(rows,"manual_offer")],
    ["Начали оплату",count(rows,"checkout")],
    ["Оплатили",count(rows,"paid")],
  ];
  const costs:Table = {title:"Действия и стоимость привлечения",
    caption:"Расход за выбранные запуски делим на число людей с действием. Для расчёта по кампании или объявлению укажи его ID и расход. Содержательный запрос — распознана тема или конкретная цель помимо общения. Явные проверки бота и бессмыслицу исключаем. Признак регулярности — выбрали отслеживание состояния или в первом запросе есть слова о повторяемости. Это приблизительная оценка. Регулярность, самостоятельный просмотр тарифов и начало оплаты измеряем с 1 января 2027, без восстановления старых действий.",
    columns:["Действие","Человек","От запусков","За человека"],
    rows:metricRows.map(([label,n])=>[label,String(n),pct(n,total),money(filters.spend,n)])};
  tables.push(costs);
  const columns = ["Группа","Человек","Доля","Первый запрос","Вернулись","Тарифы","Оплатили","Блокировали"];
  const metrics = (group: Row[]) => ["onboarding_complete","returned","paywall","paid","block"].map(k => {
    const n=count(group,k);
    return n >= minimum && group.length-n >= minimum ? pct(n,group.length) : "—";
  });
  const segments = (title: string, groups: [string,Row[]][], base: number, caption: string) => {
    const { visible, hidden } = visibleGroups(groups);
    tables.push({title,caption: caption + (hidden ? " Часть групп скрыта." : ""),columns,
      rows:visible.map(([label,group])=>[label,String(group.length),pct(group.length,base),...metrics(group)])});
  };
  if (rules.length && showLeads) {
    const picked = rows.filter(matches);
    segments("Выбранный сегмент", [["Совпали ответы",picked],["Остальные",rows.filter(r=>!matches(r))]],total,
      "В сегмент попадают и те, кто успел ответить на выбранные вопросы, но не завершил знакомство.");
  }
  for (const dim of ["goal","gender","age","therapy","need","topic"] as const) {
    const answered = attr(dim);
    const caption = "База — " + (answered.length >= minimum ? answered.length + " ответов" : "меньше 10 ответов") +
      (dim==="topic" ? ". В первом запросе может быть несколько тем. Один человек учитывается один раз в каждой из них." :
        dim==="need" ? ". Оценка цели первого обращения компаньоном." : ". Доля считается среди ответивших.");
    segments(segmentLabels[dim],dim==="topic" ? topicGroups : groupsFor(dim,answered),answered.length,caption);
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
  // Only the owner page's full 30-day cohort. No slices, conversions or CSV for rare categories.
  const overview: Table[] = [];
  if (complete && filters.days === 30 && !filters.channel && !filters.direct && !Object.keys(filters.tags).length && !rules.length) {
    const requests = rows.filter(r => r.steps.has("onboarding_complete"));
    for (const field of ["topic","need"] as const) {
      const counts = groupsFor(field,requests).filter(([,group])=>group.length)
        .sort((a,b)=>b[1].length-a[1].length).map(([label,group])=>[label,String(group.length)]);
      const missing = requests.filter(r=>field === "topic" ? !topicsOf(r).length : !r[field]).length;
      if (missing) counts.push(["Нет данных",String(missing)]);
      overview.push({
        title:field === "topic" ? "О чём пишут в первом сообщении" : "Чего ждут от разговора",
        caption:"Всего запросов — " + complete + ". " + (field === "topic"
          ? "Луна выделяет до трёх тем первого сообщения. В каждой строке человек учтён один раз. Сумма может быть больше числа запросов. Прежние данные не пересчитывались."
          : "Цель по оценке Луны в первом ответе. У каждого своя категория."),
        columns:["Категория","Человек"],rows:counts,
      });
    }
  }
  if (filters.days === 30 && !filters.channel && !filters.direct && !Object.keys(filters.tags).length && !rules.length) {
    const chosen = attr("goal");
    if (chosen.length) overview.push({title:"Что выбрали при знакомстве",caption:"Только нажатия кнопок. Можно написать сразу, без выбора.",
      columns:["Цель","Человек"],rows:Object.entries(dimensions.goal).map(([k,label])=>[label,String(chosen.filter(r=>r.goal===k).length)]).filter(r=>r[1]!=="0")});
  }
  return {cards,tables,overview,topicOptions,funnel:audienceFunnel(rows)};
}
