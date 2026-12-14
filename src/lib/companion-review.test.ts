import { test } from "node:test";
import assert from "node:assert/strict";
import { attributesProposal, proposalEvidence } from "./companion-agency";
import { askCompanion } from "./companion-model";
import { planConversationTurn, type ConversationNeed } from "./companion-turn";
import { omitOutcomeBeforeQuestion, omitRecapTail } from "./companion-prose";

type Exchange = { user: string; reply: string };
type Fixture = {
  message: string;
  recent: Exchange[];
  replies: { reply: string; [key: string]: unknown }[];
  need?: ConversationNeed;
  answeredGoal?: string;
  disputedClaim?: string;
};

async function run({message, recent, replies, need, answeredGoal, disputedClaim}: Fixture) {
  const prior = recent.at(-1)!;
  const authorTurn = planConversationTurn({text:message, previousReply:prior.reply,
    intent:disputedClaim ? "clarification" : undefined, plan:{need}});
  const calls: {schema:string; system:string; prompt:string}[] = [];
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
    previousReply:prior.reply,previousMessage:prior.user,
    context:{recent,authorTurn,cardWork:[],answeredGoal,disputedClaim,clarifiesFacts:!!disputedClaim},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body = JSON.parse(String(init?.body));
      const data = replies[Math.min(calls.length,replies.length-1)];
      calls.push({schema:body.response_format?.json_schema.name,system:body.messages[0].content,prompt:JSON.stringify(body.messages)});
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        notes:[],usedCards:[],noCardReason:"support",...data})}}]});
    }});
  return {result,calls};
}

test("classifying a turn as a question is not evidence that the first sentence is redundant", () => {
  for (const text of ["Ты можешь передумать. Как тебе такая возможность?", "Я очень за тебя рада! Как ты это отметишь?"]) {
    assert.equal(omitOutcomeBeforeQuestion(text,"Я всё-таки согласилась.",true),text);
  }
  const tail = "Соглашаться на встречу не обязательно.";
  const text = "У тебя ещё есть время подумать. "+tail;
  assert.equal(omitRecapTail(text,tail,["Боюсь соглашаться на встречу."]),text);
});

test("useful answer survives a false opening label and two consecutive questions", async () => {
  const lead = "Ты не обязана соглашаться.";
  const {result,calls}=await run({need:"explore",message:"Кажется, он обидится.",
    recent:[{user:"Меня зовут на встречу",reply:"Ты сама хочешь пойти?"},{user:"Нет",reply:"Почему сомневаешься?"}],
    replies:[{move:"response",reply:lead+" Что изменится, если ты откажешься?",recapOpening:lead}]});
  assert.equal(result.reply,lead);
  assert.equal(calls.length,1);
});

test("denying a premise shared by both alternatives must permit a real correction", async () => {
  const disputedClaim = "Ты согласилась из вежливости";
  const previous = disputedClaim+" или из страха?";
  const {result,calls} = await run({message:"Нет, я вообще не соглашалась",disputedClaim,
    recent:[{user:"Он зовёт меня помочь.",reply:previous}],
    replies:[{previousClaim:disputedClaim,acknowledgment:"Прости, я поспешила.",reply:"А чего тебе хочется?"}]});
  assert.equal(calls[0].schema,"companion_clarification");
  assert.match(result.reply,/Прости/);
});

test("compact writer receives the refusal and the unresolved goal, also on retry", async () => {
  const answeredGoal="Я боюсь выступать";
  const {calls}=await run({need:"explore",message:"Я не могу перенести встречу, от меня это не зависит",answeredGoal,
    recent:[{user:answeredGoal,reply:"Можно перенести встречу."}],
    replies:[{reply:"Похоже, сейчас непросто."},{reply:"Давай подготовим начало выступления."}]});
  assert.equal(calls.length,2);
  for (const call of calls) {
    assert.match(call.system,/Прими это как условие/);
    assert.match(call.system,/unresolvedUserConcern/);
    assert(call.prompt.includes("unresolvedUserConcern") && call.prompt.includes(answeredGoal));
  }
});

test("a fresh loss may merit sympathy even on consecutive turns", async () => {
  const reply="Мне жаль, что и мамы больше нет.";
  const {calls,result}=await run({need:"connect",message:"И вчера умерла мама",
    recent:[{user:"Умер отец",reply:"Мне очень жаль, что твой отец умер."}],replies:[{reply}]});
  assert.equal(calls.length,1);
  assert.doesNotMatch(calls[0].system,/Не повторяй соболезнование/);
  assert.equal(result.reply,reply);
});

test("a writing suggestion alone cannot authorize a draft when the task is a question",()=>{
  for (const [text, expected] of [
    ["Вообще уместно попросить её подменить меня?",undefined],
    ["Как вежливо спросить у неё про подмену?","draft"],
    ["Помоги ей написать про подмену","draft"],
  ] as const) {
    const turn = planConversationTurn({text, intent:"help",plan:{need:"write"}});
    assert.equal(turn.step,expected);
  }
});

test("two proposed actions can share a verb or object without matching",()=>{
  const offer = "Можно написать тренеру.";
  const own = "Я решила написать брату.";
  const opposite = "Я решила не написать тренеру.";
  assert.equal(proposalEvidence(offer,opposite,opposite,"chosen").state,"open");
  assert.equal(attributesProposal("Ты решила написать тренеру.",offer,opposite),true);
  assert.equal(attributesProposal("Ты решила написать тренеру.",offer,"Напишу тренеру.",
    {state:"chosen",quote:"Напишу тренеру"}),false);
  const evidence = proposalEvidence(offer,own,own,"chosen");
  assert.equal(evidence.state,"open");
  assert.equal(attributesProposal("Ты решила написать тренеру.",offer,own,evidence),true);
  assert.equal(attributesProposal("Ты решила написать брату.",offer,own,evidence),false);
  assert.equal(attributesProposal("Ты решила отменить поездку.","Можно перенести поездку.",
    "Да, я решила отменить.",{state:"open"}),false);
  assert.equal(proposalEvidence("Можно перенести поездку.","Я решила отменить поездку.",
    "Я решила отменить поездку.","chosen").state,"open");
});

test("a choice has to match the action, not just its subject", async () => {
  const recent = [{user:"С поездкой всё сложно",reply:"Можно перенести поездку."}];
  const reply = "Ты решила отменить поездку. У тебя есть право менять свои планы.";
  const own = await run({recent,message:"Я решила отменить. Но что делать с виной?",replies:[{reply}]});
  assert.equal(own.calls.length,1);
  assert.equal(own.result.reply, reply);
  const unsure = await run({recent,message:"А перенести поездку вообще реально?",
    replies:[{reply:"Ты решила перенести поездку.",notes:[{kind:"action"}],usedCards:["practical-step"]}]});
  assert.equal(unsure.calls.length,2);
  assert.doesNotMatch(unsure.result.reply,/решила/);
  assert.deepEqual(unsure.result.notes,[]);
  assert.deepEqual(unsure.result.usedCards,[]);
});

test("quoting a thought differs from telling someone what to write, even with a familiar quote",async()=>{
  const recent = [{user:"Брат сказал «Я не приеду»",reply:"Как ты это восприняла?"}];
  const message = "Мне страшно, что все меня бросят";
  const reply = "Есть разница между двумя мыслями: «я боюсь остаться одна» и «я точно останусь одна».";
  const insight = await run({recent,message,replies:[{reply}]});
  assert.equal(insight.result.reply,reply);
  const comparison = "„Я могу ошибиться“ и „я точно провалюсь“ — разные вещи.";
  assert.equal((await run({recent,message,replies:[{reply:comparison}]})).result.reply,comparison);
  const script = await run({recent,message,replies:[{reply:"Напиши: „Я не приеду“."}]});
  assert.doesNotMatch(script.result.reply,/Напиши/);
});

test("one quoted condition does not erase the next useful sentence", async()=>{
  const lead = "Если попросят подменить коллегу в субботу с утра до самого вечера, возьми паузу. Сначала сверься с планами.";
  const {result}=await run({need:"explore",message:"Боюсь, что меня попросят подменить коллегу в субботу с утра до самого вечера",
    recent:[{user:"Нет сил",reply:"Из-за работы?"},{user:"Ага",reply:"А чего ты опасаешься?"}],
    replies:[{reply:lead+" Что думаешь?"}]});
  assert.equal(result.reply,lead);
  const short = lead.split(". ")[0]+".";
  const single = await run({need:"explore",message:"Боюсь, что меня попросят подменить коллегу в субботу с утра до самого вечера",
    recent:[{user:"Нет сил",reply:"Из-за работы?"},{user:"Ага",reply:"А чего ты опасаешься?"}],
    replies:[{reply:short+" Получится?"}]});
  assert.equal(single.result.reply,short);
});

test("a repeated unsolicited script is never delivered after retry exhaustion",async()=>{
  for (const reply of ["Напиши: «Я могу перенести встречу?»","Напиши: „Я могу перенести встречу?“","Например, так: „Я могу перенести встречу?“"]) {
    const {calls,result}=await run({message:"Вроде разумно",recent:[
      {user:"Хочу перенести встречу",reply:"Можно сначала узнать про перенос. Ты знаешь какие там условия?"}],
      replies:[{reply}]});
    assert.equal(calls.length,2);
    assert.doesNotMatch(result.reply,/перенести встречу/);
    assert(result.reply.length>0);
    assert.deepEqual(result.usedCards,[]);
  }
});
