import assert from "node:assert/strict";
import { test } from "node:test";
import { askCompanion } from "./companion-model";
import { planConversationTurn } from "./companion-turn";

const earlier = {user:"У нас с друзьями походы каждое лето.",reply:"Вы давно вместе ходите?",messageId:1,at:"2026-12-24T11:00:00Z"};
const prior = {user:"Я всем одалживала снаряжение.",reply:"А тебе они помогали?",messageId:2,at:"2026-12-24T11:01:00Z"};
const text = "Да я ни разу и не спрашивала";
const question = "А как у вас вообще появилась эта традиция?";

for (const kind of ["plain","clarification","boundary","pause","decision","final","no_advice"] as const) {
  test("personal follow-up eligibility and private fields: "+kind,async()=>{
    const active = kind === "plain" || kind === "clarification" || kind === "pause";
    const message = kind === "boundary" ? "Не хочу это обсуждать, без вопросов" :
      kind === "decision" ? "Я решила поехать одна" : text;
    const authorTurn = planConversationTurn({text:message,previousReply:prior.reply,
      style:kind==="no_advice"?"no_advice":"default",
      intent:kind==="clarification"?"clarification":undefined,
      plan:{need:"witness"}});
    const seen: boolean[]=[];
    const result = await askCompanion<{reply:string}>({message,previousReply:prior.reply,remaining:kind==="final"?1:6,
      apiKey:"test",base:"https://example.test",
      context:{recent:kind==="pause"?[earlier,prior]:[prior],authorTurn,cardWork:[]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const req=JSON.parse(String(init?.body));
        const props=req.response_format?.json_schema?.schema?.properties;
        const eligible=!!props?.reflectionOnly?.properties.missing.enum?.includes("reciprocity");
        seen.push(eligible);
        if(eligible) {
          assert.doesNotMatch(req.messages[0].content,/В openPoint ищи|Без нового расспроса/u);
          assert.equal(props.move.enum.includes("question"),true);
        }
        const reply=active ? question : "Рада, что ты рассказала.";
        const content=JSON.stringify({reply,move:active?"question":"response",shortReaction:null,
          ...(eligible && {reflectionOnly:{known:"answered",missing:"history"}}),
          notes:[],usedCards:[],noCardReason:"support"});
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      }});
    assert.equal(seen[0],active,JSON.stringify({authorTurn,seen}));
    if(active) {
      assert.equal(result.reply,question);
      assert(!("reflectionOnly" in result));
    }
  });
}

test("a resolved turn closes curiosity even without a departure quote",()=>{
  const turn=planConversationTurn({text:"Теперь с учёбой разобралась, давай закончим",
    intent:"resolved",previousReply:prior.reply,plan:{need:"witness"}});
  assert.equal(turn.noQuestions,true);
});

test("a private stop survives a conflicting visible move and a retry",async()=>{
  for(const first of ["response","question","empty","conflict","discardedSafety"]) {
    const message="Вчера не стала им писать";
    const authorTurn=planConversationTurn({text:message,previousReply:prior.reply,plan:{need:"witness"}});
    let calls=0;
    const result=await askCompanion<{reply:string}>({message,previousReply:prior.reply,remaining:6,
      apiKey:"test",base:"https://example.test",context:{recent:[prior],authorTurn,cardWork:[]},
      read:raw=>JSON.parse(raw), request:async()=>{
        const short=first!=="question"&&!calls;
        const content=JSON.stringify({move:short?"response":"question",
          shortReaction:short&&first!=="empty"?question:null,
          reply:short?(first==="discardedSafety"?"Ты сейчас в безопасности?":first==="conflict"?"Как здорово!":""):question,reflectionOnly:{known:"answered",missing:++calls===1?"stop":"history"},
          notes:[],usedCards:[],noCardReason:"support"});
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      }});
    assert(!result.reply.includes("?"),result.reply);
    assert.doesNotMatch(result.reply,/рассказать/iu);
    assert.ok(calls>0);
  }
});

test("a specific opening keeps its instructions after a question",async()=>{
  for (const [kind,message,expected] of [
    ["uncertainty","Может, я напрасно расстроилась","Не подтверждай самообвинение"],
    ["initiative","Думаю подать заявку на курс","Замысел ещё не результат"],
  ] as const) {
    const authorTurn=planConversationTurn({text:message,previousReply:prior.reply,plan:{need:"witness"}});
    const seen:string[]=[];
    await askCompanion({message,previousReply:prior.reply,remaining:6,apiKey:"test",base:"https://example.test",
      context:{recent:[prior],authorTurn,opening:{kind,quote:message},cardWork:[]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        seen.push(JSON.stringify(JSON.parse(String(init?.body)).response_format));
        const content=JSON.stringify({reply:"А как ты сама к этому относишься?",move:"question",notes:[],usedCards:[],noCardReason:"support"});
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      }});
    assert.ok(seen[0]?.includes(expected),kind);
  }
});

test("personal questions only enter one-off clarification and stay private",async()=>{
  for (const [action,missing,ask,alongside] of [
    ["use","history",question,[]], ["step",null,question,[]],
    ["use",null,question,["Выбираю между двумя маршрутами"]],
    ["use","stop",question,[]], ["use","stop","Ты сейчас в безопасности?",[]]
  ] as const) {
    const text = "Да у нас только я пишу «чем помочь?»";
    const authorTurn=planConversationTurn({text,previousReply:prior.reply,plan:{need:"witness"}});
    const seen:boolean[]=[];
    const result=await askCompanion<{reply:string}>({message:text,previousReply:prior.reply,remaining:6,
      apiKey:"test",base:"https://example.test",context:{recent:[prior],authorTurn,
        cardWork:[{action,alongside:[...alongside],phase:"clarify",card:"mi-thinking-aloud",title:"Разговор",guide:"",goal:"",known:[]}]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const props=JSON.parse(String(init?.body)).response_format?.json_schema?.schema?.properties;
        const eligible=!!props?.remaining?.enum?.includes("reciprocity");
        seen.push(eligible);
        const content=JSON.stringify({move:eligible?"question":"response",reply:"",
          ...(eligible?{askNow:ask,nextTurn:"",remaining:missing,shortReaction:null}:{nextTurn:"Хорошо, не буду расспрашивать."}),
          notes:[],usedCards:[],noCardReason:"support"});
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      }});
    assert.equal(seen[0],missing!==null,JSON.stringify({action,seen,alongside}));
    if (missing!==null) {
      if (missing==="stop" && ask===question) assert(!result.reply.includes("?"));
      else assert.equal(result.reply,ask);
      assert(!("remaining" in result),JSON.stringify({result,missing,ask,seen}));
    }
  }
});
