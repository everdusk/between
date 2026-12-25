import assert from "node:assert/strict";
import { test } from "node:test";
import { planCardWork, type CardWorkInput } from "./companion-card-work";
import { currentConversationTurns, emptyCompanion } from "./companion-memory";
import { forgetExchange } from "./companion-forget";
import { askCompanion } from "./companion-model";
import { planConversationTurn } from "./companion-turn";
import { emptyStore } from "./types";

const from = "2026-12-24T11:06:00Z", at = "2026-12-24T13:33:00Z";
const prior = {messageId: 31, at: from,
  user:"Он всегда говорил, что мы оба можем пользоваться студией. Если откажет, не хочу больше иметь с ним дела.",
  reply:"Тебе будет важно узнать почему или самого «нет» будет достаточно?"};
const answer = "Одно «нет» всё решит. Его объяснения меня мало интересуют.";
const api = {apiKey:"test",base:"https://example.test",model:"gpt-6-luna"};
const response = (data:object) => Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(data)}}]});
const input = (text:string, recent: CardWorkInput["recent"]=[prior]) => ({recent, text, at, messageId:39});
const unavailable = {...api, request:async()=>Response.json({}, {status:503})};

test("intake keeps an open question independent of method selection, only from this disclosure", async () => {
  const part = "ушла посреди встречи";
  const text = "Все ждали моего выступления, а я " + part + ".";
  for (const [fromIntake, quote, ending, expected] of [
    [true, part, "open", part], [false, part, "open", undefined],
    [true, "мне стыдно", "open", undefined], [true, part, "stop", undefined],
    [true, "ждали моего выступления, но я " + part, "open", part],
  ] as const) {
    const plan = await planCardWork({ ...input(text, []), fromIntake }, { ...api, request: async (_, init) => {
      const fields = JSON.parse(String(init?.body)).response_format.json_schema.schema.properties;
      assert.equal("intakeGap" in fields, fromIntake);
      return response({ intakeGap: quote, ending, moves: [],
        appraisal: {event: part, stakes:"setback", tone:"direct", feeling:"other", words:null} });
    }});
    assert.equal(plan.intakeGap, expected);
    assert.deepEqual(plan.cues, []);
  }
});

test("only a grounded separate concern can reopen an answered question after a pause", async () => {
  const recent = [{...prior,user:"Не могу решить, остаться ли на курсе",reply:"Ты договорилась с преподавателем?"}];
  for (const [text,quote,expected] of [
    ["Да, договорились, но страшно идти.", "но страшно идти",true],
    ["Да, договорились.", "Да, договорились",false],
    ["Да, договорились.", "договорились",false],
    ["Да, перенесли.", "перенесли",false],
    ["Да, перенесли, но я потеряю аванс.", "но я потеряю аванс",true],
    ["Да, перенесли, но я потеряю аванс.", "я потеряю аванс",true],
    ["Да, договорились.", "но страшно идти",false],
    ["Да, договорились, всё.", "договорились",false],
  ] as const) {
    const plan = await planCardWork(input(text,recent),{...api,request:async()=>response({
      continuity:"answer",linkQuote:text.includes("перенесли") ? text : "Да, договорились",need:{kind:"explore",quote},
      answeredGoal:recent[0].user,ending:"open",moves:[],
    })});
    assert.equal(Boolean(plan.concernAfterAnswer),expected,text);
  }
});

test("a delayed replacement answers the surviving question without restoring the erased exchange",async()=>{
  const removed = {user:"Моя прежняя формулировка",reply:"Мой прежний пересказ",messageId:33,at:"2026-12-24T11:08:00Z"};
  const privateTurn = {user:"Не записывай это. Я вынуждена скрывать диагноз.",reply:"Как ты?",messageId:29,at:from};
  const state = {...emptyCompanion(),recent:[privateTurn,prior,removed],lastExchangeId:33};
  const forgotten = forgetExchange(emptyStore(),state,33,null,at);
  const recent = currentConversationTurns(forgotten.state.recent);
  assert.deepEqual(recent,[privateTurn,prior]);
  const seen:string[]=[];
  const plan=await planCardWork(input(answer,recent),{...api,request:async(_,init)=>{
    seen.push(String(init?.body));
    return response({continuity:"unclear",linkQuote:"",moves:[],ending:"open",need:{kind:"witness",quote:answer}});
  }});
  assert.equal(plan.continuity,"answer");
  const authorTurn=planConversationTurn({text:answer,previousReply:prior.reply,plan});
  await askCompanion({...api,message:answer,previousReply:removed.reply,previousMessage:removed.user,
    context:{recent,receivedAt:at,continuity:plan.continuity,authorTurn,cardWork:plan.cues},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      seen.push(String(init?.body));
      return response({reply:"А раньше вы выручали друг друга?",shortReaction:null,move:"question",
        reflectionOnly:{known:"answered",missing:"reciprocity"},notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.equal(seen.length,2);
  for(const body of seen) {
    const visible=JSON.parse(body).messages.map((m:{content:string})=>m.content).join(" ");
    assert.ok(visible.includes(prior.user) && visible.includes(prior.reply));
    assert(!visible.includes(privateTurn.user));
    assert(!visible.includes(removed.user) && !visible.includes(removed.reply));
  }
  const schema=JSON.parse(seen[1]).response_format.json_schema.schema.properties;
  assert.ok(schema.reflectionOnly);
  assert.equal(schema.storyAnchor,undefined);
});

test("a delayed answer can paraphrase the question and needs grounded evidence",async()=>{
  const text="С меня хватит и самого отказа";
  for (const [quote,expected] of [["самого отказа","answer"],["студия","unclear"],["","unclear"]]) {
    const result=await planCardWork(input(text),{...api,request:async()=>response({
      continuity:"answer",linkQuote:quote,moves:[],ending:"open"})});
    assert.equal(result.continuity,expected);
  }
  const plan=await planCardWork(input(text,[{...prior,reply:"Удачи!"}]),{
    ...api,request:async()=>response({continuity:"answer",linkQuote:text,moves:[]})});
  assert.equal(plan.continuity,"unclear");
});

test("a quoted option can survive planner outage but cannot force a new or private topic back",async()=>{
  assert.equal((await planCardWork(input(answer),unavailable)).continuity,"answer");
  assert.equal((await planCardWork(input("«Нет» всё решает",[{...prior,user:"Не записывай это в дневник"}]),unavailable)).continuity,"unclear");
  const novel=await planCardWork(input(answer),{...api,request:async()=>response({continuity:"new",linkQuote:"",moves:[]})});
  assert.equal(novel.continuity,"new");
  for (const text of ["Нет", "Мне тревожно", "Вообще не знаю", "Мне «да» не ответили", "«нет»"]) {
    assert.equal((await planCardWork(input(text),unavailable)).continuity,"unclear",text);
  }
  const other = { ...prior,reply:"Так что ты решила?",messageId:32 };
  assert.equal((await planCardWork(input(answer,[prior,other]),unavailable)).continuity,"unclear");
  assert.equal((await planCardWork(input("Давай о другом. "+answer),unavailable)).continuity,"new");
});

test("a quoted choice is distinct from a title, an older question or a rehearsal",async()=>{
  const question={...prior,reply:"Для тебя это скорее „свобода“ или „одиночество“?"};
  for (const [text,expected] of [
    ["«Свобода»","answer"], ["„Свобода“ теперь мой любимый журнал","unclear"], ["Фильм «Свобода» понравился","unclear"]
  ]) assert.equal((await planCardWork(input(text,[question]),unavailable)).continuity,expected);
  assert.equal((await planCardWork(input(answer,[{...prior,rehearsal:true}]),unavailable)).continuity,"unclear");
});

test("a delayed answer can still identify the user's earlier concern and coping experience",async()=>{
  const last={...prior,user:"Перед собеседованием я всегда волнуюсь.",reply:"Что ты попробовала и помогло ли?"};
  const text="Я вышла на улицу, и мне стало легче.";
  const plan=await planCardWork(input(text,[last]),{...api,request:async()=>response({
    continuity:"answer",linkQuote:text,answeredGoal:last.user,moves:[],ending:"open",
    experience:{kind:"episode",situationQuote:"собеседованием",priorSituation:"собеседованием",revisesKey:null,quote:text}
  })});
  assert.equal(plan.answeredGoal,last.user);
  assert.ok(plan.experience);
});
