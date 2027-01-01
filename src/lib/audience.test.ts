import assert from "node:assert/strict";
import { it } from "node:test";
import { adTags, category, classifyTopic } from "./audience-model";
import { audienceDays, readFilters, summarize, type Row } from "./audience-report";
import { audienceCsv, audiencePage } from "./audience-view";
import { GET, POST } from "../app/audience/route";
import type { Redis } from "@upstash/redis";
import { walletKey } from "./companion-credits";
import { hasRecurringSignal } from "./intake-goals";
import { landingKey, paidActor } from "./landing-funnel";
import { trialObserver } from "./trial-analytics";
import { readProgress, recoverDepth, trialTables } from "./trial-report";

function sample(i: number): Row {
  return {
    channel: i % 2 ? "telegram" : "max", direct: true, campaign: "455",
    gender: i < 80 ? "female" : "male", age: i % 2 ? "age25" : "age35",
    need: i < 60 ? "witness" : "unknown", topic: i < 95 ? "family" : "work",
    steps: new Set(["bot_start", ...(i<90 ? ["onboarding_complete"] : []),
      ...(i<24 ? ["paywall"] : []), ...(i<12 ? ["paid"] : []),
      ...(i<16 ? ["block"] : []), ...(i<4 ? ["restarted"] : [])]),
    blockedAfter: i < 16 ? "paywall" : undefined,
  };
}

it("classifies themes locally without placing text or name in the returned category", () => {
  assert.equal(classifyTopic("Мы расстались с парнем три месяца назад"), "separation");
  assert.equal(classifyTopic("Не могу найти общий язык с мамой"), "family");
  assert.equal(classifyTopic("На работе завал, а дома сложности с мужем"), "multiple");
  assert.equal(classifyTopic("Меня зовут Саша"), "unknown");
  assert.deepEqual(category("named"), {});
  assert.deepEqual(category("hello"), {});
  assert.deepEqual(category("witness","work"), { need:"witness", topic:"work" });
  assert.deepEqual(category("age25"), {age:"age25"});
  assert.deepEqual(adTags({campaign:"102",group:"выговориться",ad:"<script>",phrase:"{phrase_id}"}),{campaign:"102"});
});

it("requires completion, AND across questions and OR within a question, regardless of payment", () => {
  const people = Array.from({length:100},(_,i)=>sample(i));
  const f = readFilters(new URLSearchParams("gender=female&age=age25&age=age35&need=witness&spend=12000"));
  const summary = summarize(people,f);
  assert.equal(summary.cards[2][1],"60");
  assert.equal(summary.cards[4][1],"12");
  assert.equal(summary.cards[6][1].replace(/\D/g,""),"200");
  assert.equal(summary.tables[0].rows[10][3],"16");
  assert.equal(summary.tables[1].rows[2][1],"4");
  assert.equal(summarize(people,readFilters(new URLSearchParams("gender=male"))).cards[2][1],"10");
  assert.equal(summarize(people,readFilters(new URLSearchParams())).cards[2][1],"—");
});

it("does not export small answer groups, injected tags, or individual answers", () => {
  const f = readFilters(new URLSearchParams("topic=work&ad=personal&gender=%3Cimg%3E"));
  const summary = summarize(Array.from({length:100},(_,i)=>sample(i)),f);
  assert.equal(summary.cards[2][1],"—");
  const csv = audienceCsv(summary);
  assert.doesNotMatch(csv,/Работа и выгорание|personal|<img>|female|male|witness/);
  const html = audiencePage(f,summary);
  assert.doesNotMatch(html,/personal|<img>|<script>/);
  assert.ok(html.includes('method="post"'));
});

it("shows only aggregate first-request counts to the unfiltered owner, not to the export", () => {
  const people = [sample(0),{...sample(1),topic:"work",need:undefined},sample(99)] as Row[];
  const filters=readFilters(new URLSearchParams());
  const r=summarize(people,filters);
  assert.deepEqual(r.overview[0].rows,[["Родители и семья","1"],["Работа и выгорание","1"]]);
  assert.deepEqual(r.overview[1].rows,[["Выговориться","1"],["Нет данных","1"]]);
  assert.match(audiencePage(filters,r), /О чём пишут в первом сообщении/);
  assert.doesNotMatch(audienceCsv(r), /Работа и выгорание|Родители и семья/);
  for (const query of ["days=1","source=direct","channel=max","ad=5","topic=family"])
    assert.deepEqual(summarize(people,readFilters(new URLSearchParams(query))).overview,[]);
});

it("does not infer a lost reply from a service error without a slot", () => {
  const row = {...sample(0), progress:readProgress({"trial:service":1,"trial:ms:0":100,"trial:ms:1":500})};
  const table = trialTables([row],"2027-01-01").at(-1)!;
  assert.deepEqual(table.rows.map(r=>r[1]),["1","1","1","0","1"]);
});

it("denies anonymous and cross-origin access to the page and CSV", async () => {
  const url = "https://www.between-journal.ru/audience";
  const denied = await GET(new Request(url));
  assert.equal(denied.status,401);
  assert.match(denied.headers.get("cache-control")!,/no-store/);
  assert.equal((await POST(new Request(url, {method:"POST",headers:{origin:"https://example.org"},
    body:new URLSearchParams("download=csv")}))).status,403);
});

it("recovers only matching trial counters across pages and separates channels", async () => {
  const tg = readProgress({}), max = readProgress({});
  const queries: string[][] = [];
  const redis = {
    sscan: async (key: string, cursor: string) => {
      assert.equal(key, "between:users");
      return cursor === "0" ? ["2", [123, 444]] : [0, ["max:123", "max:555"]];
    },
    pipeline: () => ({
      hmget(...args: string[]) { queries.push(args); },
      exec: async () => [{ introduced: 1 }, { introduced: "1", used: "4" }],
    }),
  } as unknown as Redis;
  await recoverDepth(redis, new Map([
    [landingKey("telegram",123,"test"), tg], [landingKey("max",123,"test"), max],
  ]), "test");
  assert.deepEqual(queries, [walletKey(123),walletKey("max:123")].map(k=>[k,"introduced","used"]));
  assert.ok(tg.intro && max.intro);
  assert.equal(tg.depth,0);
  assert.equal(max.depth,4);
});

it("separates a reply attempt, completed delivery, lag and closed retention windows", () => {
  const a = readProgress({"trial:ms:0":1100, "trial:introDay":"2026-12-20",
    "trial:continued":1, "trial:active:2026-12-21":1, "trial:timeout":1,
    "trial:ms:1":32000, "trial:failed:1":1, "trial:begin":200, "trial:end":200}, 200000);
  const b = readProgress({"trial:ms:0":3100, "trial:introDay":"2026-12-23",
    "trial:continued":1, "trial:begin":200, "trial:beginSlot":1, "trial:end":100}, 200000);
  const rows = [a,b].map((progress,i)=>({...sample(i),progress}));
  const [steps,engagement,issues] = trialTables(rows,"2026-12-24");
  assert.deepEqual(steps.rows[0].slice(1),["2","1","2","2,1 с","0","0","0"]);
  assert.deepEqual(steps.rows[1].slice(1),["1","1","1","32,0 с","1","2","1"]);
  assert.deepEqual(engagement.rows.map(r=>r.slice(1)),[["2","2"],["—","0"],["—","0"],["1","1"],["0","1"]]);
  assert.equal(issues.rows.at(-1)?.[1],"1");
  const f = readFilters(new URLSearchParams());
  assert.match(audiencePage(f,summarize(rows,f)),/class="alert"/);
});

it("keeps midnight separate from 24 and 72 hour returns and excludes incomplete observations", () => {
  const at = Date.parse("2026-12-20T23:55:00+03:00");
  const rows = [0,1].map(i=>({...sample(i),progress:readProgress({
    "trial:ms:0":21000, "trial:introAt":at, "trial:introDay":"2026-12-20",
    "trial:continued":1, "trial:active:2026-12-21":1, "trial:day:1":i, "trial:day:3":i,
  })}));
  const returns = (hours:number) => trialTables(rows,"2026-12-25",at+hours*3600000)[1]
    .rows.slice(1,4).map(row=>row.slice(1));
  assert.deepEqual(returns(47),[["—","0"],["—","0"],["2","2"]]);
  assert.deepEqual(returns(48),[["1","2"],["—","0"],["2","2"]]);
  assert.deepEqual(returns(96),[["1","2"],["1","2"],["2","2"]]);
});

it("records the intro and trial slots only, with no identity or message in event data", async () => {
  const calls: string[][] = [];
  const jobs: Promise<unknown>[] = [];
  const old = process.env.BOT_TOKEN;
  try {
    process.env.BOT_TOKEN = "test";
    const redis = {eval: async (_:string, keys:string[], args:string[])=>{
      assert.deepEqual(keys,[landingKey("max",123456,"test")]);
      calls.push(args);
    }} as unknown as Redis;
    const t = trialObserver(redis,"max",123456,job=>{
      jobs.push(Promise.resolve(typeof job==="function" ? job() : job));
    });
    t.mark("request");
    t.begin("intro");
    t.delivered(false,false,0,true);
    t.delivered(true,false,"intro",false);
    t.delivered(false,true,10,false);
    t.delivered(false,false,9,false);
    t.delivered(false,true,1,false);
    t.finish();
    await Promise.all(jobs);
    assert.deepEqual(calls.map(c=>c[0]),["request","begin","tourSent","delivered","delivered","delivered","end"]);
    assert.deepEqual(calls.filter(c=>c[0]==="delivered").map(c=>c[2]),["0","1","10"]);
    assert.ok(calls.every(c=>c.length===5 && /^\d{4}-\d\d-\d\d$/.test(c[1]) && /^\d+$/.test(c[3]) && /^\d{13}$/.test(c[4])));
    assert.equal(calls[0][2],"-1");
    assert.equal(calls[1][2],"0");
    t.begin(5);
    t.fail("timeout");
    t.fail("extra");
    assert.deepEqual(calls.slice(-3).map(c=>c[2]),["6","6","-1"]);
  } finally {
    if (old===undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = old;
  }
});

it("measures adjacent people even with skipped steps and early payments", () => {
  const f = readFilters(new URLSearchParams());
  const rows = [
    ["bot_start","onboarding_tour","onboarding_complete"],
    ["bot_start","onboarding_tour"],
    ["bot_start","onboarding_complete","paywall","paid"],
  ].map(steps=>({ ...sample(0), steps:new Set(steps) }));
  const report = summarize(rows, f);
  const { overview, full, rate, paywalls } = report.funnel;
  assert.equal(paywalls,1);
  assert.equal(rate,"33,3%");
  assert.deepEqual(overview[2],{label:"Первый запрос",n:2,share:"66,7%",conversion:"50,0%",lost:"1",skipped:true});
  assert.equal(full.at(-2)?.conversion,"—");
  assert.equal(full.at(-2)?.skipped,true);
  assert.equal(full.at(-1)?.conversion,"100,0%");
  assert.match(audienceCsv(report),/У части людей нет отметки/);
  const html = audiencePage(f, report);
  assert.match(html,/Все шаги/);
  assert.doesNotMatch(html,/NaN|Infinity|<script/);
});

it("keeps the intro, ten replies and the actual paywall separate", () => {
  const f = readFilters(new URLSearchParams("days=yesterday"));
  assert.deepEqual(audienceDays(f.days,"2026-12-30"),["2026-12-29"]);
  const row = {...sample(0),steps:new Set(["bot_start","onboarding_complete"]),
    progress:readProgress({"trial:ms:0":100,"trial:ms:10":200})};
  const {full,paywalls,rate} = summarize([row],f).funnel;
  assert.equal(full.length,23);
  assert.equal(full[10].label,"Вводный ответ");
  assert.equal(full[10].n,1);
  assert.equal(full.at(-3)?.label,"Ответ № 10");
  assert.equal(full.at(-3)?.n,1);
  assert.equal(paywalls,0);
  assert.equal(rate,"0,0%");
  assert.equal(full.at(-2)?.lost,"1");
  const empty = audiencePage(f,summarize([],f));
  assert.match(empty,/нет запусков бота/);
  assert.doesNotMatch(empty,/NaN|Infinity|Технические сбои/);
});

it("keeps normal interactions out of failures and counts technical issues once per person", () => {
  const f = readFilters(new URLSearchParams());
  const row = {...sample(0),progress:readProgress({"trial:earlyText":1,"trial:tourSent":1,"trial:request":1})};
  const report = summarize([row],f);
  assert.equal(report.cards.at(-1)?.[1],"0");
  assert.doesNotMatch(audienceCsv(report),/Технические сбои|Писали текст вместо кнопок|Отправлен экран/);
  assert.doesNotMatch(audiencePage(f,report),/Технические сбои|class="alert"/);
  const incident = {...sample(1),progress:readProgress({"trial:send":1,"trial:begin":10},180011)};
  const failures = summarize([row,incident],f);
  assert.equal(failures.cards.at(-1)?.[1],"1");
  assert.deepEqual(failures.tables.find(t=>t.title==="Технические сбои")?.rows,[
    ["Нет подтверждения от мессенджера","1"],["Обработка без отметки о завершении больше 3 минут","1"],
  ]);
});

it("counts people at each intent separately from goals and automatic paywalls", () => {
  const people = [sample(0),sample(1),sample(2)];
  people[0].goal="diary";
  people[0].recurring=true;
  people[0].progress=readProgress({"trial:ms:0":100,"trial:ms:1":120});
  people[0].steps.add("goal");
  people[0].steps.add("returned");
  people[1].steps.add("manual_offer");
  people[1].steps.add("checkout");
  people[1].steps.delete("paid");
  people[2].topic="unknown";
  people[2].need="unknown";
  people[2].steps.delete("paid");
  const report=summarize(people,readFilters(new URLSearchParams("spend=300")));
  const costs=report.tables.find(t=>t.title.includes("стоимость привлечения"))!;
  assert.deepEqual(costs.rows.map(r=>r[1]),["2","1","1","1","1","1","1"]);
  assert.deepEqual(costs.rows.map(r=>parseInt(r[3])),[150,300,300,300,300,300,300]);
  assert.deepEqual(report.overview.at(-1)?.rows,[["Отслеживать своё состояние","1"]]);
  assert.ok(hasRecurringSignal("Мне постоянно снится море"));
  assert.ok(hasRecurringSignal("Мне всё время не хватает денег"));
  assert.ok(hasRecurringSignal("Я каждую ночь не сплю и уже не знаю, что делать"));
  assert.ok(!hasRecurringSignal("Не постоянно, только раз"));
});

it("attributes confirmed purchases to the same channel as the launch", async () => {
  const lookup = async (id:string) => id==="linked" ? {telegramUserId:11,maxUserId:22} : null;
  assert.equal(await paidActor("max","web:linked",lookup),22);
  assert.equal(await paidActor("telegram","web:linked",lookup),11);
  assert.equal(await paidActor("max","max:22",lookup),"22");
  assert.equal(await paidActor("telegram","max:22",lookup),undefined);
  assert.equal(await paidActor("telegram","web:gone",lookup),undefined);
});
