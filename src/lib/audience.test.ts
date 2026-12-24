import assert from "node:assert/strict";
import { it } from "node:test";
import { adTags, category, classifyTopic } from "./audience-model";
import { readFilters, summarize, type Row } from "./audience-report";
import { audienceCsv, audiencePage } from "./audience-view";
import { GET, POST } from "../app/audience/route";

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

it("denies anonymous and cross-origin access to the page and CSV", async () => {
  const url = "https://www.between-journal.ru/audience";
  const denied = await GET(new Request(url));
  assert.equal(denied.status,401);
  assert.match(denied.headers.get("cache-control")!,/no-store/);
  assert.equal((await POST(new Request(url, {method:"POST",headers:{origin:"https://example.org"},
    body:new URLSearchParams("download=csv")}))).status,403);
});
