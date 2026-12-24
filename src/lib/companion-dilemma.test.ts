import { test } from "node:test";
import assert from "node:assert/strict";
import { readDilemma, dilemmaDirection, withDilemmaMove, type Dilemma } from "./companion-dilemma";
import { planCardWork, resolveCardWork } from "./companion-card-work";
import { planConversationTurn } from "./companion-turn";
import { askCompanion } from "./companion-model";

const generate = {apiKey:"test",base:"https://example.test",model:"test"};
const at = "2026-12-19T10:01:00Z";
const mock = (value: object) => Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(value)}}]});
const prior = {user:"Готовилась к забегу весь год", reply:"Кто теперь сможет подменить тебя?", at:"2026-12-19T10:00:00Z",messageId:1};
const message = "У коллеги такая беда, а я расстроилась из-за какой-то медальки";
const clue: Dilemma = {stage:"discount",quote:"из-за какой-то медальки",stake:"Готовилась к забегу весь год"};

test("dilemma needs two grounded speaker details and cannot use a suggestion or reported speech",()=>{
  assert.deepEqual(readDilemma(clue,message,[prior]),clue);
  for(const candidate of [undefined, {...clue,stage:"toString"}, {...clue,stake:prior.reply},
    {...clue,quote:"я эгоистка"}, {...clue,stake:clue.quote}]) {
    assert.equal(readDilemma(candidate,message,[prior]),undefined);
  }
  assert.equal(readDilemma(clue,"Она написала «"+message+"»",[prior]),undefined);
  assert.equal(readDilemma(clue,message,[]),undefined);
});

test("dilemma keeps both interests, switches to self-criticism, respects the question limit",()=>{
  const text = "Меня некому сменить, я три месяца ждала поездки";
  const first:Dilemma={stage:"clarify",quote:"Меня некому сменить",stake:"три месяца ждала поездки"};
  assert.deepEqual(readDilemma(first,text,[]),first);
  assert.match(dilemmaDirection(first,true),/один вопрос/u);
  assert.doesNotMatch(dilemmaDirection(first,false),/Выбери один вопрос/u);
  assert.match(dilemmaDirection({...first,stage:"divide"},true),/разделить/u);
  assert.match(dilemmaDirection({...first,stage:"compare"},false),/без вопросов/u);
});

test("a mixed feeling can carry a self-reproach, not an instruction to reopen a settled problem",async()=>{
  for(const intent of [null,"listen","stop_exploring","private_detail","new_episode","draft"]){
    const plan=await planCardWork({text:message,recent:[prior],at,messageId:2}, {
      ...generate,request:async()=>mock({dilemma:clue,need:{kind:"connect",quote:clue.quote}, ending:"open",
        authorRequest:intent && {intent,quote:message}, sharedMoment:{kind:"mixed",attention:"doubt",quote:clue.quote},moves:[]}),
    });
    if(intent){assert.equal(plan.dilemma,undefined,intent);continue;}
    assert.deepEqual(plan.dilemma,clue);
    const authorTurn=planConversationTurn({text:message,previousReply:prior.reply,plan});
    const reply="Тебе дорог результат, ради которого ты столько готовилась.";
    const output=await askCompanion({...generate,message,previousReply:prior.reply,remaining:8,
      context:{recent:[prior],authorTurn,cardWork:[],sharedMoment:plan.sharedMoment,mixedFocus:plan.mixedFocus,dilemma:plan.dilemma},
      read:v=>JSON.parse(v),request:async(_,init)=>{
        const {messages}=JSON.parse(String(init?.body));
        assert.match(messages[0].content,/Верни вес/u);
        assert.match(messages[0].content,/один мягкий вопрос/u);
        assert.ok(messages.some((m:{content:string})=>m.content.includes(clue.stake)));
        return mock({move:"normalize",shortReaction:null,reply,usedCards:[],noCardReason:"support",notes:[]});
      }});
    assert.equal(output.reply,reply);
    assert.ok(!("dilemma" in output));
  }
});

test("direct requests for action outrank an inferred self-reproach",async()=>{
  for (const [kind,signal] of [["act",clue],["act",null],["connect",clue]]) {
    const text=message+". Помоги найти подмену.";
    const plan=await planCardWork({text,recent:[prior],at,messageId:2},{
      ...generate,request:async(_,init)=>mock(JSON.parse(String(init?.body)).response_format.type==="json_object"
        ? {approved:["cbt-double-standard"]}
        : {dilemma:signal,need:{kind,quote:"Помоги найти подмену"},
          authorRequest:kind==="connect"?{intent:"help",quote:"Помоги найти подмену"}:null,ending:"open",
          moves:[{action:"use",quote:message,card:"cbt-double-standard",phase:"work",caseId:"new"}]}),
    });
    assert.equal(plan.dilemma,undefined);
    assert.deepEqual(plan.cues,[]);
  }
});

test("dilemma moves respect the existing schema and never mutate other turns",()=>{
  const moves=["ask","normalize","respond"];
  const format={json_schema:{schema:{properties:{move:{enum:moves},reply:{description:""}}}}};
  const prompt = withDilemmaMove(format,"clarify").json_schema.schema.properties;
  assert.deepEqual(prompt.move.enum,["ask"]);
  assert.match(prompt.reply.description,/прежнюю договорённость от необходимого минимума/u);
  assert.deepEqual(withDilemmaMove(format,"discount").json_schema.schema.properties.move.enum,["normalize"]);
  assert.equal(withDilemmaMove(format,"divide"),format);
  assert.deepEqual(format.json_schema.schema.properties.move.enum,["ask","normalize","respond"]);
});

test("excluded moves do not return through the one-turn dilemma direction",async()=>{
  for (const [card,stage] of [["cbt-double-standard","compare"],["practical-step","divide"]]) {
    const plan=await planCardWork({text:message,recent:[prior],at,messageId:2},{
      ...generate,request:async(_,init)=>mock(JSON.parse(String(init?.body)).response_format.type==="json_object"
        ? {approved:[],excluded:[card]}
        : {dilemma:{...clue,stage},ending:"open",moves:[{action:"use",quote:message,card,phase:"work",caseId:"new"}]}),
    });
    assert.ok(plan.excludedCards?.includes(card));
    assert.equal(plan.dilemma,undefined);
    assert.deepEqual(plan.cues,[]);
  }
});

test("declining a suggestion with a fresh self-reproach does not advance practical work",async()=>{
  const text="Нет, брата просить не буду. Стыдно, что хочу поехать на экзамен.";
  const user="Этот экзамен для меня очень важен";
  const recent=[{...prior,user,reply:"Попроси брата на час подменить тебя."}];
  const card="practical-step";
  const thread=resolveCardWork({text:user,recent:[],at,messageId:1},[{action:"start",quote:user,phase:"work",card,caseId:"new"}]).changes[0];
  const quote="Стыдно, что хочу поехать на экзамен";
  const plan=await planCardWork({text,recent,at,messageId:2,threads:[thread]},{
    ...generate,request:async()=>mock({dilemma:{stage:"compare",quote,stake:user},ending:"open",need:{kind:"witness",quote},
      afterSuggestion:{suggestion:"Попроси брата на час подменить тебя",state:"declined",decision:"Нет, брата просить не буду",fresh:quote},
      moves:[{action:"step",quote,card,phase:"work",caseId:thread.caseId,id:thread.id}]}),
  });
  assert.equal(plan.proposal?.state,"declined");
  assert.equal(plan.dilemma?.stage,"compare");
  assert.deepEqual(plan.cues,[]);
  assert.deepEqual(plan.changes,[]);
});

test("asking to explore shame is not a request for logistical help",async()=>{
  const quote="Помоги разобраться в стыде";
  const text=message+". "+quote;
  const plan=await planCardWork({text,recent:[prior],at,messageId:2},{
    ...generate,request:async()=>mock({dilemma:clue,need:{kind:"explore",quote},
      authorRequest:{intent:"help",quote},ending:"open",moves:[]}),
  });
  assert.deepEqual(plan.dilemma,clue);
});
