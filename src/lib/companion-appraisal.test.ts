import assert from "node:assert/strict";
import { test } from "node:test";
import { appraisalDirection, needsCare, readAppraisal, readOpening, withFeelingFocus, withOpening, withStoryReading, type Appraisal } from "./companion-appraisal";
import { companionCardTurnFormat, companionPersonalMemoryFormat, firstContactFormat, followThroughFormat, storyContributionFormat, withConversationFocus, withInquiryQuestion, withIntakeFocus, withStoryContext } from "./companion-reply-format";
import { clarificationReply } from "./companion-prose";
import { asksForExplanation, brokenCompanionReply } from "./companion-reply";
import { trialStoryFormat, withTrialFocus } from "./companion-trial";
import type { CompanionTurn } from "./companion-memory";
import { cardTopicEnding, planCardWork } from "./companion-card-work";
import { keepTopicOffer } from "./companion-response-plan";
import { askCompanion } from "./companion-model";
import { planConversationTurn } from "./companion-turn";

const event = "меня не взяли в команду";
const text = "Короче, " + event + ". Остаюсь чемпионом дивана))";
const scene: Appraisal = { event, stakes: "setback", tone: "wry", feeling: "other" };
const mock = (value: object) => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
const generate = { apiKey: "test", base: "https://example.test", model: "test" };

test("an open story can carry interest even with a known emotion, without adding competing moves", () => {
  const base = followThroughFormat.json_schema.schema;
  const active = withOpening(followThroughFormat, "discovery", true).json_schema.schema;
  const quiet = withOpening(followThroughFormat, "discovery", false).json_schema.schema;
  assert.deepEqual(active.required,base.required);
  assert.deepEqual(Object.keys(active.properties),Object.keys(base.properties));
  const description = (properties:object,key:string) => Reflect.get(properties,key).description;
  assert.match(description(active.properties,"openPoint"),/открытый вопрос/u);
  assert.match(description(active.properties,"reply"),/move=question/u);
  assert.deepEqual(Reflect.get(quiet.properties,"openPoint"),Reflect.get(base.properties,"openPoint"));
  assert.doesNotMatch(description(quiet.properties,"reply"),/move=question/u);
});

test("the writer can accept a correction without defending the discarded explanation", () => {
  const shape = {json_schema:{schema:{properties:{acknowledgment:{type:"string"},reply:{type:"string",description:"Старая цель"}},required:["acknowledgment","reply"]}}};
  const next=withOpening(shape,"uncertainty",true).json_schema.schema;
  assert.match(Reflect.get(next.properties,"reply").description,/спорное оставь открытым/u);
  assert.match(Reflect.get(next.properties,"reply").description,/Обязательно заполни reply/u);
  assert.ok(brokenCompanionReply('«concern»: что будет на экзамене', 'Завтра экзамен'));
  assert.equal(shape.json_schema.schema.properties.reply.description,"Старая цель");
});

test("a discovery in small talk is not a request to examine it", async () => {
  const quote="впервые захотелось остаться";
  const concern="не понимаю, почему передумала";
  const previous={user:"Еду в город",reply:"Как поездка?",messageId:1,at:"2026-12-19T10:00:00Z"};
  for (const kind of ["chat","connect","explore"]) {
    const plan=await planCardWork({text:quote+", "+concern,recent:[previous],at:"2026-12-19T10:01:00Z",messageId:2}, {
      ...generate,request:async()=>mock({need:{kind,quote:concern}, opening:{kind:"discovery",quote}, ending:"open",moves:[]}),
    });
    assert.deepEqual(plan.opening,kind==="explore" ? {kind:"discovery",quote,concern} : undefined);
    if (kind!=="explore") continue;
    const saved=process.env.COMPANION_NEED_FIRST;
    try {
      process.env.COMPANION_NEED_FIRST="1";
      const message=quote+", "+concern;
      const authorTurn=planConversationTurn({text:message,previousReply:previous.reply,plan});
      assert.equal(authorTurn.personalFocus,"explore");
      let delivered=false;
      await askCompanion({...generate,message,remaining:8,previousReply:previous.reply,
        context:{opening:plan.opening,authorTurn,recent:[previous],cardWork:plan.cues},
        read:raw=>JSON.parse(raw),request:async(_,init)=>{
          const body=JSON.parse(String(init?.body));
          assert.ok(body.messages.some((m:{content:string})=>m.content===JSON.stringify({newDetail:quote,concern})));
          assert.doesNotMatch(JSON.stringify(body.response_format),/При openPoint задай/u);
          delivered=true;
          return mock({reply:"Что в этот раз было иначе?",notes:[],usedCards:[],noCardReason:"support"});
        }});
      assert.ok(delivered);
    } finally {
      if (saved===undefined) delete process.env.COMPANION_NEED_FIRST;
      else process.env.COMPANION_NEED_FIRST=saved;
    }
  }
});

test("continued loss follows the new detail without assuming another person or overriding boundaries", async t => {
  const saved=process.env.COMPANION_NEED_FIRST;
  t.after(() => {
    if (saved===undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST=saved;
  });
  process.env.COMPANION_NEED_FIRST="1";
  const original=JSON.stringify(followThroughFormat);
  for (const mode of ["open","quiet","shame","regret","worse","open"] as const) {
    const feeling=mode==="shame" || mode==="regret" ? mode : "other";
    const quote="скучаю по виду из окна";
    const message="До сих пор "+quote;
    let seen=false;
    await askCompanion({...generate,message,remaining:8,previousReply:"Мне жаль.",
      trialFocus:{kind:"share_loss",quote},
      context:{authorTurn:{episodeStyle:"default",noQuestions:mode==="quiet",need:"connect",
        personalFocus:"connect",direction:"Поддержи.",worsening:mode==="worse" ? true : undefined},
        cardWork:[],appraisal:{event:quote,stakes:"loss",tone:"direct",feeling}},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body=JSON.parse(String(init?.body));
        const schema=body.response_format.json_schema.schema;
        assert.equal(body.messages[0].content.includes("В новой детали есть начало истории"),mode==="open");
        assert.equal(JSON.stringify(schema).includes("ответ на новую деталь"),mode==="open");
        if (mode==="open") {
          assert.match(body.messages[0].content,/без намёка на временную разлуку/);
          assert.doesNotMatch(body.messages[0].content,/их обычной жизни|кем он был/u);
          assert.deepEqual(schema.required,Object.keys(schema.properties));
          assert.doesNotMatch(fieldInstruction(schema.properties,"contextGap"),/исход контакта/u);
          assert.doesNotMatch(fieldInstruction(schema.properties,"reply"),/делали вместе/u);
          assert.ok(body.messages.some((m:{content:string})=>m.content===JSON.stringify({currentFocus:quote})));
        }
        seen=true;
        return mock({reply:"Я представляю, как тебе дорог этот вид.",contextGap:"none",move:"response",
          openPoint:"",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(seen);
  }
  assert.equal(JSON.stringify(followThroughFormat),original);
});

test("a memory offered after a question keeps its own choices and never borrows the personal question slot", () => {
  for (const format of [companionPersonalMemoryFormat,storyContributionFormat(companionPersonalMemoryFormat,true,false)]) {
    const before=JSON.stringify(format);
    const regular=withStoryContext(format,true).json_schema.schema;
    const loss=withStoryContext(format,"sharedLoss").json_schema.schema;
    assert.deepEqual([...loss.required].sort(),[...regular.required].sort());
    assert.deepEqual(loss.required,Object.keys(loss.properties));
    if (loss.required.includes("alreadySaid")) {
      assert.ok(loss.required.indexOf("alreadySaid")<loss.required.indexOf("move"));
      assert.match(fieldInstruction(loss.properties,"alreadySaid"),/только в планах/u);
      assert.match(fieldInstruction(loss.properties,"reply"),/результат ещё неизвестен/u);
    }
    const move="speechAct" in loss.properties ? "speechAct" : "move";
    const choices=(fields:object)=>Reflect.get(fields,move).enum;
    assert.deepEqual(choices(loss.properties),choices(regular.properties));
    assert.notEqual(fieldInstruction(loss.properties,move),fieldInstruction(regular.properties,move));
    assert.doesNotMatch(fieldInstruction(loss.properties,"reply"),/openPoint|при question/iu);
    assert.equal(JSON.stringify(format),before);
  }
});

test("a bittersweet trial memory keeps the loss task instead of checking a known outcome", async () => {
  const quote="скучаю по нашим разговорам";
  const message="Переезд удался, а я "+quote;
  await askCompanion({...generate,message,remaining:8,previousReply:"Рада, что получилось!",
    trialFocus:{kind:"share_loss",quote},
    context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},
      sharedMoment:"mixed",mixedFocus:{kind:"stay",quote},cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name,"companion_focused_feeling");
      assert.match(body.messages[0].content,/прояви интерес к тому, кого или чего ему недостаёт/iu);
      assert.match(body.messages[0].content,/перестало радовать/iu);
      assert.doesNotMatch(body.messages[0].content,/удалось ли то, что хотелось/u);
      return mock({reply:"О чём вы обычно болтали?",notes:[],usedCards:[],noCardReason:"support"});
    }});
});

test("an open suggestion does not hide a discovery in a correction or become a decision", async t => {
  const saved = process.env.COMPANION_NEED_FIRST;
  t.after(() => {
    if (saved === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = saved;
  });
  process.env.COMPANION_NEED_FIRST = "1";
  const quote = "боюсь показывать черновики";
  const message = "я уже всё написала. Только сейчас поняла, что " + quote;
  const previous = {user:"Готовлю доклад",reply:"Может, начать с плана?",messageId:1,at:"2026-12-19T10:00:00Z"};
  for (const kind of ["explore","connect"]) for (const dispute of [true,false]) {
    const plan = await planCardWork({text:message,recent:[previous],trial:true,at:"2026-12-19T10:01:00Z",messageId:2}, {
      ...generate,request:async()=>mock({
        need:{kind,quote},opening:{kind:"discovery",quote},
        correctionPair:{claim:"начать с плана",correction:"я уже всё написала"},
        afterSuggestion:{suggestion:"начать с плана",state:"open",decision:"",fresh:"",feedback:null},
        ending:"repair",moves:[]}),
    });
    assert.equal(plan.proposal?.state,"open");
    assert.equal(plan.opening?.quote,kind==="explore" ? quote : undefined);
    assert.deepEqual(plan.changes,[]);
    const authorTurn = planConversationTurn({text:message,previousReply:previous.reply,plan,intent:plan.authorIntent});
    await askCompanion({...generate,message,remaining:8,previousReply:previous.reply,
      context:{opening:plan.opening,authorTurn,recent:[previous],cardWork:plan.cues,proposal:plan.proposal,clarifiesFacts:true,
        disputedClaim:dispute ? plan.disputedClaim : undefined},
      read:raw=>{
        assert.ok(!("discoveryBasis" in JSON.parse(raw)));
        return JSON.parse(raw);
      }, request:async(_,init)=>{
        const body=JSON.parse(String(init?.body));
        const shape=body.response_format.json_schema;
        assert.equal(shape.name,dispute ? "companion_clarification" : "companion_follow_through");
        assert.equal(shape.schema.required.includes("discoveryBasis"),kind==="explore");
        assert.equal(body.messages.some((m:{content:string})=>m.content===JSON.stringify({newDetail:quote})),kind==="explore");
        return mock({discoveryBasis:"private",reply:"Чьей реакции ты боишься?",notes:[],usedCards:[],noCardReason:"support"});
      }});
  }
  assert.ok(brokenCompanionReply('discoveryBasis: private',message));
});

test("the planner keeps a new disclosure alongside a correction, not a quoted or invented one", async () => {
  const quote = "почему-то боюсь показывать черновики";
  const message = "нет, я уже всё написала. " + quote;
  const previous = {user:"Готовлю доклад",reply:"Может, начать с плана?",messageId:1,at:"2026-12-19T10:00:00Z"};
  for (const intent of ["clarification","private_detail","stop_exploring","listen"] as const) {
    const plan = await planCardWork({text:message,recent:[previous],at:"2026-12-19T10:01:00Z",messageId:2}, {
      ...generate,request:async(_,init)=>{
        const schema=JSON.parse(String(init?.body)).response_format.json_schema.schema;
        assert.ok(schema.required.includes("opening"));
        return mock({need:null,opening:{kind:"discovery",quote},authorRequest:{intent,quote:"я уже всё написала"},
          ending:"repair",moves:[]});
      },
    });
    assert.deepEqual(plan.opening,intent==="clarification" ? {kind:"discovery",quote} : undefined);
    assert.deepEqual(plan.changes,[]);
    if(intent === "clarification"){
      const authorTurn = planConversationTurn({text:message,previousReply:previous.reply,plan});
      let seen=false;
      await askCompanion({...generate,message,remaining:8,previousReply:previous.reply,
        context:{opening:plan.opening,authorTurn,recent:[previous],cardWork:plan.cues},
        read:raw=>JSON.parse(raw), request:async(_,init)=>{
          const body=JSON.parse(String(init?.body));
          assert.ok(body.messages.some((m:{content:string})=>m.content===JSON.stringify({newDetail:quote})));
          seen=true;
          return mock({reply:"А что самое трудное в том, чтобы поделиться?",notes:[],usedCards:[],noCardReason:"support"});
        }});
      assert.ok(seen);
    }
  }
  assert.equal(readOpening("discovery",quote,"Коллега сказала «"+quote+"»"),undefined);
  assert.equal(readOpening("discovery",quote,"Прошлое сообщение"),undefined);
  assert.equal(readOpening("toString",quote,message),undefined);
  assert.equal(asksForExplanation.test("Почему-то радуюсь переезду"),false);
  assert.equal(asksForExplanation.test("Почему я радуюсь переезду?"),true);
  for(const source of ["Она написала:\n— хочу выступить","Я не хочу выступить","Я бы не сказала, что не хочу выступить",
    "Я не говорила, что хочу выступить","Она написала: хочу выступить","Я хочу выступить? Нет, спасибо",
    "Она написала:\nхочу выступить","Ты думаешь, я хочу выступить на сцене?", "Я хочу выступить. Нет, передумала."]){
    assert.equal(readOpening("initiative","хочу выступить",source),undefined);
  }
  assert.equal(readOpening("initiative","хочу выступить","Я хочу выступить")?.kind,"initiative");
});

test("a new detail survives rewriting but cannot override contact limits or a method", async () => {
  const message = "И тут впервые захотелось прийти пораньше.";
  const opening = {kind:"contrast" as const,quote:"захотелось прийти пораньше"};
  const previousReply="Как прошла встреча?";
  const recent=[{user:"Я иду на встречу.",reply:previousReply}];
  for (const state of ["ordinary","no_advice","method","last","stop","focus"] as const) {
    const requests:string[]=[];
    const result = await askCompanion<Record<string,unknown>>({...generate,message,remaining:state==="last"?1:8,previousReply,
      context:{opening,recent,authorTurn:{need:"chat",episodeStyle:state==="no_advice"?"no_advice":"default",noQuestions:true},
        consentStop:state==="stop",replyFocus:state==="focus"?"встреча":undefined,
        cardWork:state==="method"?[{action:"step",phase:"work",card:"cbt-evidence",title:"Мысль",guide:"Проверка",goal:"Уточнить",known:[]}]:[]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        requests.push(String(init?.body));
        const schema=JSON.parse(String(init?.body)).response_format?.json_schema?.schema;
        if (schema) assert.deepEqual(schema.required,Object.keys(schema.properties));
        return mock({reply:state==="ordinary"&&requests.length===1 ? message : "Как здорово, что нашлась компания!",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(result.reply);
    if(state==="ordinary") assert.ok(requests.length>1);
    for (const request of requests) {
      assert.equal(request.includes("newDetail"),state==="ordinary" && request.includes("json_schema"));
      if (state==="ordinary" && request.includes("json_schema")) assert.match(request,/наблюдение без вопроса/u);
      assert.equal(request.includes("Оставь шутку ему"),state==="ordinary" && request.includes("json_schema"));
    }
  }
});

test("the first story asks for one anchor and a distinct contribution", () => {
  const first = firstContactFormat(followThroughFormat);
  const before = JSON.stringify(first);
  const schema = withStoryReading(first, true).json_schema.schema;
  assert.match(Reflect.get(schema.properties.add, "description"), /сверх storyAnchor/u);
  assert.deepEqual(schema.required, Object.keys(schema.properties));
  assert.equal(JSON.stringify(first), before);
});

test("a feeling alone does not require a rebuttal or override a real contrast or a pause", () => {
  const first = firstContactFormat(followThroughFormat);
  const scene: Appraisal = {event:"Пропустила занятие", stakes:"ordinary", tone:"direct", feeling:"shame"};
  const read = (ask: boolean, contrast = false) =>
    withStoryReading(first,ask,false,contrast,scene).json_schema.schema;
  const normal = read(true), quiet = read(false), contrast = read(true,true);
  assert.match(fieldInstruction(normal.properties,"move"), /без явного самообвинения/u);
  assert.match(fieldInstruction(normal.properties,"add"), /что хочешь узнать/iu);
  assert.doesNotMatch(fieldInstruction(quiet.properties,"add"), /что хочешь узнать/iu);
  assert.match(fieldInstruction(quiet.properties,"reply"), /без вопросов/u);
  assert.match(fieldInstruction(contrast.properties,"add"), /между двумя частями/u);
  for (const other of [quiet,contrast]) {
    assert.deepEqual(other.required,normal.required);
    assert.deepEqual(Reflect.get(other.properties,"move"),Reflect.get(first.json_schema.schema.properties,"move"));
  }
});

test("a playful cue can carry a true story but never overrides a setback", () => {
  const format = firstContactFormat(followThroughFormat);
  const read = (a: Appraisal) => withStoryReading(format,true,false,false,a).json_schema.schema;
  const light = read({...scene, stakes:"ordinary", tone:"play"});
  const hard = read(scene);
  assert.match(fieldInstruction(light.properties,"add"), /кто что сделал/iu);
  assert.match(fieldInstruction(light.properties,"move"), /история только начинается/u);
  assert.doesNotMatch(fieldInstruction(light.properties,"reply"), /При стыде/u);
  const closed = withStoryReading(format,false,false,false,{...scene,stakes:"ordinary",tone:"play"}).json_schema.schema;
  assert.doesNotMatch(fieldInstruction(closed.properties,"reply"), /спроси о самом интересном/u);
  assert.match(fieldInstruction(light.properties,"reply"), /продолжи логику/iu);
  assert.doesNotMatch(fieldInstruction(hard.properties,"reply"), /продолжи логику/iu);
  assert.deepEqual(light.required, hard.required);
});

test("hurt and mixed reactions keep the speaker distinct from the audience", () => {
  const text = { type:"string" };
  const inquiry = {json_schema:{name:"companion_trial_inquiry",schema:{properties:{
    contextGap:text,move:text,reply:text,askNext:text,
  }}}};
  const normal = withConversationFocus(inquiry,true,false,true).json_schema.schema;
  const both = withConversationFocus(inquiry,true,false,"contrast").json_schema.schema;
  assert.deepEqual(Object.keys(both.properties), Object.keys(normal.properties));
  assert.match(fieldInstruction(both.properties,"reply"), /чужое внимание/u);
  assert.match(fieldInstruction(both.properties,"respondTo"), /связь|свяжи/u);
  assert.ok(Array.isArray(Reflect.get(normal.properties,"respondTo").enum));
  assert.doesNotMatch(fieldInstruction(both.properties,"reply"), /В anecdote/u);
  assert.match(fieldInstruction(normal.properties,"reply"), /В anecdote/u);
  assert.deepEqual(inquiry.json_schema.schema.properties.reply,text);
});

test("a discovery can matter before planning a step, without replacing guided or witness instructions", () => {
  const text = { type:"string", description:"original" };
  for (const extra of [{}, {nextFocus:text}, {previousClaim:text}, {nextFocus:{...text,enum:["none"]}}]) {
    const properties = {observation:text,remaining:text,nextTurn:text,askNow:text,...extra};
    const format = {json_schema:{name:"companion_card_turn",schema:{properties}}};
    const active = withConversationFocus(format,true).json_schema.schema.properties;
    const witness = withConversationFocus(format,false,true).json_schema.schema.properties;
    assert.deepEqual(Reflect.get(witness,"nextTurn"),text);
    if ("previousClaim" in extra || "enum" in (extra.nextFocus ?? {})) {
      assert.deepEqual(Reflect.get(active,"nextTurn"),text);
    } else {
      assert.match(fieldInstruction(active,"nextTurn"), /открытия/u);
      assert.match(fieldInstruction(active,"remaining"), /препятствие/u);
      assert.match(fieldInstruction(active,"nextTurn"), /В explain объясни/u);
      assert.doesNotMatch(fieldInstruction(active,"remaining"), /конфликт/u);
    }
    assert.deepEqual(Reflect.get(active,"askNow"),text);
  }
});

test("the focus distinguishes feeling from judgment and excludes the action option in witness mode", () => {
  for (const witness of [false,true]) {
    const { properties, required } = withConversationFocus(followThroughFormat, !witness, witness).json_schema.schema;
    const options = Reflect.get(Reflect.get(properties, "respondTo"), "enum");
    assert.ok(Array.isArray(options));
    assert.ok(options.includes("feeling") && options.includes("judgment"));
    assert.equal(options.includes("action"), !witness);
    assert.deepEqual(required, Object.keys(properties));
    assert.ok(Object.keys(properties).indexOf("respondTo") < Object.keys(properties).indexOf("move"));
  }
});

test("intake keeps the cause open and focuses only the question on disclosed shame", () => {
  const first = withIntakeFocus({json_schema:{schema:{properties:{askNow:{type:["string","null"]},nextTurn:{type:"string"}}}}});
  const intake = (shame: boolean) =>
    withInquiryQuestion(first, shame ? "shame" : undefined).json_schema.schema.properties;
  const ordinary = intake(false), admission = intake(true);
  assert.match(fieldInstruction(ordinary,"add"), /не путай реакцию/iu);
  assert.match(fieldInstruction(admission,"askNow"), /не подсказывай обвинение/iu);
  assert.deepEqual(ordinary.add,admission.add);
  assert.deepEqual(ordinary.nextTurn,admission.nextTurn);
  assert.deepEqual(Reflect.get(admission,"move").enum,["question","help"]);
});

test("inquiry can stand alone and does not displace first fatigue guidance", () => {
  const format = {json_schema:{schema:{properties:{askNow:{type:["string","null"],description:"base"}}}}};
  const question = withInquiryQuestion(format).json_schema.schema.properties.askNow;
  assert.match(question.description,/если его ещё не было/u);
  assert.match(question.description,/не проси объяснить чувство/iu);
  assert.deepEqual(question.type,format.json_schema.schema.properties.askNow.type);
  assert.match(withInquiryQuestion(format,"fatigue").json_schema.schema.properties.askNow.description,/посильный шаг/u);
  assert.equal(format.json_schema.schema.properties.askNow.description,"base");
});

test("a repair in the second clause is not prefixed to the same admission twice", () => {
  const fields = { previousClaim: "весь класс", acknowledgment: "Да, я зря сказала про весь класс." };
  const clarify = (reply: string) => clarificationReply(reply, "Пришёл весь класс.", "Только двое.", fields, "весь класс");
  const answer = "Да, тут я зря обобщила. Расскажи, как прошло.";
  assert.equal(clarify(answer), answer);
  const quoted = "А когда она сказала «я зря приехала»?";
  assert.equal(clarify(quoted), fields.acknowledgment + " " + quoted);
  const reported = "От неё было обидно услышать „может, я зря приехала“.";
  assert.equal(clarify(reported), fields.acknowledgment + " " + reported);
});

test("the writer checks missing context before committing to a reaction and keeps the question separate", () => {
  const format=withStoryContext(trialStoryFormat,false);
  const follow=withStoryReading(format,true,true).json_schema.schema;
  assert.ok(follow.properties.storyFocus.enum.includes("initiative"));
  assert.match(Reflect.get(follow.properties,"alreadySaid").description,/последней реплики/u);
  assert.ok(follow.required.indexOf("contextGap")<follow.required.indexOf("reply"));
  assert.ok(follow.required.indexOf("reply")<follow.required.indexOf("storyQuestion"));
  const first=withStoryReading(format,true).json_schema.schema;
  assert.ok(first.properties.storyFocus.enum.includes("initiative"));
  assert.ok(!("storyQuestion" in withStoryReading(trialStoryFormat,false).json_schema.schema.properties));
  assert.deepEqual(follow.required, Object.keys(follow.properties));
});

function fieldInstruction(properties: object, key: string): string {
  const field = Reflect.get(properties, key);
  assert.equal(typeof field?.description,"string");
  return field.description;
}

test("the author cannot reopen shared fun over a burden merely told with irony", () => {
  for (const format of [followThroughFormat,withStoryContext(trialStoryFormat,false)]) {
    const focus=(a: Appraisal)=>withStoryReading(format,true,true,false,a).json_schema.schema.properties.storyFocus;
    const burden=focus({...scene,stakes:"ordinary",tone:"wry"});
    assert.ok(!burden.enum.includes("shared_fun"));
    assert.doesNotMatch(burden.description,/shared_fun/);
    assert.ok(focus({...scene,tone:"play"}).enum.includes("shared_fun"));
    assert.ok(focus({...scene,tone:"wry",feeling:"relief"}).enum.includes("shared_fun"));
  }
});

test("the new uncertainty guides the reply while storyFocus only sets tone", () => {
  for (const canAsk of [true,false]) {
    const base=withStoryReading(followThroughFormat,canAsk,true);
    const schema=withOpening(base,"uncertainty",canAsk).json_schema.schema;
    const fields=schema.properties;
    assert.deepEqual(schema.required,base.json_schema.schema.required);
    assert.equal(fields.storyFocus,base.json_schema.schema.properties.storyFocus);
    assert.match(fieldInstruction(fields,"storyAnchor"),/последней реплики/u);
    const instruction=fieldInstruction(fields,"reply");
    assert.match(instruction,/сомнение/u);
    assert.doesNotMatch(instruction,/подхвати общую шутку|сделай ход storyFocus/u);
    assert.equal(instruction.includes("move=question"),canAsk);
  }
});

test("joy followed by a difficulty keeps the ending and the question policy", () => {
  const mixed: Appraisal={...scene,stakes:"mixed",tone:"uncertain",feeling:"joy"};
  const focus=(a: Appraisal,canAsk:boolean)=>fieldInstruction(
    withFeelingFocus(followThroughFormat,a,canAsk).json_schema.schema.properties,"reply");
  assert.match(focus(mixed,true),/к концу реплики/u);
  assert.doesNotMatch(focus(mixed,false),/задай его|назови саму новость/u);
  assert.match(focus({...mixed,stakes:"gain"},true),/назови саму новость/u);
});

test("the visible field follows the present moment, with a choice of relief or an opening ahead", () => {
  for (const format of [companionCardTurnFormat,followThroughFormat]) {
    const snapshot = JSON.stringify(format);
    const schema = withStoryReading(format,false).json_schema.schema;
    const fields = schema.properties;
    assert.deepEqual(Object.keys(fields), schema.required);
    assert.ok(fields.storyFocus.enum.includes("relief"));
    assert.ok(fields.storyFocus.enum.includes("hope"));
    const line = "nextTurn" in fields ? fields.nextTurn : fields.reply;
    assert.match(Reflect.get(line,"description"),/без вопросов/u);
    assert.equal(JSON.stringify(format),snapshot);
  }
  const trial = withTrialFocus(companionCardTurnFormat,"missing_information");
  assert.match(Reflect.get(trial.json_schema.schema.properties.nextTurn,"description"),/надеждой/u);
  assert.deepEqual(trial.json_schema.schema.properties.reply,companionCardTurnFormat.json_schema.schema.properties.reply);
});

test("a comedy card cannot steer an ambiguous social setback, but can follow genuine shared fun", async () => {
  for (const tone of ["wry","play",undefined] as const) {
    let seen = false;
    const marker = "HUMOR_WRITER_GUIDE";
    await askCompanion({...generate,message:text,remaining:7,context:{
      authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"different_reactions"},
      sharedMoment:"different_reactions",appraisal:tone && {...scene,tone},
      cardWork:[{card:"voice-playful-image",action:"use",phase:"work",title:"Юмор",guide:marker,goal:"",known:[]}]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body = JSON.parse(String(init?.body));
        seen = true;
        assert.equal(JSON.stringify(body.messages).includes(marker),tone==="play");
        return mock({reply:"Я болела за тебя.",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(seen);
  }
});

test("the appraisal requires the speaker's words and never infers shame from another person's account", () => {
  const raw = { ...scene, feeling:"shame", words:"мне стыдно" };
  assert.deepEqual(readAppraisal(raw, text+" Он сказал «мне стыдно»."), scene);
  assert.equal(readAppraisal(raw, "Он сказал «"+event+"»."), undefined);
  assert.equal(readAppraisal({...raw,tone:"defensive"}, text), undefined);
  assert.equal(readAppraisal(raw, text+" мне стыдно")?.feeling, "shame");
  assert.equal(readAppraisal(null, text), undefined);
  for (const words of ["Мне стыдно не знать ответ","Мне стыдно, что я не успела"]) {
    assert.equal(readAppraisal({...raw,words},text+" "+words)?.feeling, "shame");
  }
  const encounter = "она спросила «Ты сдал?»";
  assert.equal(readAppraisal({...raw,event:encounter}, encounter+" и мне стыдно")?.feeling, "shame");
  for (const [phrase,words] of [
    ["Может, мне стыдно?", "мне стыдно"],["я не жалею","жалею"], ["мужу стыдно за меня","мужу стыдно за меня"],
    ["сестре стыдно, мне нет","сестре стыдно"],["легче не стало","легче"],
  ]) {
    assert.equal(readAppraisal({...raw,words},text+" "+phrase)?.feeling,"other");
  }
});

test("a gain does not imply the speaker is happy about being singled out", async () => {
  const message="Меня вывели на сцену. Весь зал ликовал, я растерялась.";
  const event="Меня вывели на сцену.";
  for (const [tone,feeling,expected,sharedMoment] of [
    ["wry","other",true,"mixed"],["direct","other",true,"mixed"],["direct","joy",false,"mixed"],
    ["direct","other",true,"unread"],["direct","other",true,"different_reactions"],
    ["direct","joy",false,"different_reactions"],["direct","other",false,"joy"],
  ] as const) {
    const authorTurn=planConversationTurn({text:message,plan:{need:"connect",sharedMoment}});
    let guide=false;
    await askCompanion({...generate,message,remaining:10,fromIntake:true,
      context:{appraisal:{event,stakes:"gain",tone,feeling},authorTurn,sharedMoment,
        contrast:sharedMoment==="mixed"?[event,"Весь зал ликовал, я растерялась."]:undefined,recent:[],cardWork:[]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body=JSON.parse(String(init?.body));
        guide=body.messages[0].content.includes("Чья здесь радость?");
        return mock({reply:"Как тебе было на сцене?",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.equal(guide,expected,tone);
  }
});

test("a light tone can soften a setback while real shared play can continue", async () => {
  for (const tone of ["wry","play"] as const) {
    const plan = await planCardWork({ text, recent:[], at:"2026-12-19", messageId:1 }, {
      ...generate, request:async (_,init)=>{
        const schema = JSON.parse(String(init?.body)).response_format.json_schema.schema;
        assert.deepEqual(schema.required,Object.keys(schema.properties));
        assert.ok(schema.required.indexOf("appraisal") < schema.required.indexOf("sharedMoment"));
        return mock({appraisal:{...scene,tone,words:null},need:{kind:"connect",quote:event},
          sharedMoment:{kind:"joy",quote:event},ending:"open",moves:[]});
      },
    });
    assert.equal(plan.appraisal?.tone,tone);
    assert.equal(plan.sharedMoment,tone === "play" ? "joy" : undefined);
    assert.deepEqual(plan.changes,[]);
  }
});

test("a correction or a request to stop is not a request to explore emotional incongruity", async () => {
  for (const intent of ["stop_exploring","private_detail","clarification"]) {
    const plan = await planCardWork({text, recent:[], at:"2026-12-19", messageId:1}, {
      ...generate, request:async ()=>mock({appraisal:scene,authorRequest:{intent,quote:event},ending:"open",moves:[]}),
    });
    assert.equal(plan.appraisal,undefined);
  }
});

test("separates relief from shame and respects the no-question boundary", () => {
  const mixed = { ...scene, stakes:"mixed" } as const;
  assert.doesNotMatch(appraisalDirection(mixed,true),/раздели радость/u);
  assert.match(appraisalDirection({...mixed,feeling:"joy"},true),/раздели радость/u);
  assert.match(appraisalDirection({...mixed,tone:"wry"},true),/не принимай за хорошую новость/u);
  const wryFear = { ...scene, stakes:"exposure", tone:"wry", feeling:"other" } as const;
  assert.match(appraisalDirection(wryFear,true),/что именно пугает/);
  assert.doesNotMatch(appraisalDirection(wryFear,false),/спроси|поинтересуйся|уточни/u);
  assert.doesNotMatch(appraisalDirection({...wryFear, stakes:"ordinary"},true),/что именно пугает/);
  assert.doesNotMatch(appraisalDirection({...mixed,tone:"uncertain"},true),/шутк|шутлив/iu);
  assert.equal(needsCare({...scene,tone:"play",feeling:"shame"}),true);
  assert.doesNotMatch(appraisalDirection({...scene,feeling:"relief"},true),/заметь его/u);
  assert.match(appraisalDirection({...scene,feeling:"regret"},true),/хочется ли/u);
  for (const feeling of ["other","shame","regret"] as const) {
    assert.doesNotMatch(appraisalDirection({...scene,feeling},false),/спроси|поинтересуйся|уточни/u);
  }
});

test("the memory writer can leave a reaction unknown and keeps its evidence out of delivery", async () => {
  for (const quote of [null,"Я сперва засмеялась, а потом стало больно"] as const) {
    const event="После похорон нашла старую записку";
    const message=quote ? event+". "+quote : event;
    let seen=false;
    const result=await askCompanion<Record<string,unknown>>({...generate,message,remaining:8,
      context:{appraisal:{event,stakes:"loss",tone:"direct",feeling:"other"},
        authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"memory"},
        sharedMoment:"memory",cardWork:[]},
      read:raw=>JSON.parse(raw),request:async(_,init)=>{
        const body=JSON.parse(String(init?.body));
        const schema=body.response_format.json_schema.schema;
        assert.deepEqual(schema.required,Object.keys(schema.properties));
        assert.deepEqual(schema.properties.reactionEvidence.enum,["unknown","past_only","anecdote","game","hurt","mixed","other"]);
        if (body.response_format.json_schema.name === "companion_trial_inquiry" && schema.properties.person) {
          assert.ok(!schema.properties.speechAct);
          assert.match(schema.properties.contextGap.description,/своей реакции/u);
          assert.match(schema.properties.person.description,/источник переживания/u);
        }
        assert.match(body.messages[0].content,/Не проси вложений даже намёком/);
        assert.match(body.messages[0].content,/без намёка на временную разлуку/);
        assert.doesNotMatch(body.messages[0].content,/При play подхвати шутку/);
        assert.ok(schema.required.indexOf("reactionEvidence")<schema.required.indexOf("respondTo"));
        assert.doesNotMatch(JSON.stringify(body.messages),/eventQuote/u);
        seen=true;
        return mock({reactionEvidence:quote?"mixed":"unknown",respondTo:quote?"feeling":"share",person:"Я",contextGap:"none",
          move:"help",speechAct:"receive_story",askNext:"",reply:"Я с тобой.",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(seen);
    assert.ok(!("reactionEvidence" in result));
    assert.equal(result.reply,"Я с тобой.");
  }
});

test("the medium and recipient stay visible after switching to closing and first-contact formats", async () => {
  for (const final of [true,false]) {
    let seen=false;
    await askCompanion({...generate,remaining:final?1:8,
      message:final?"Какой забавный рисунок у меня получился!":"У коллег общий ящик. Хочу написать одному из них лично. Как поступить?",
      context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:final?"connect":"act"},
        ...(final && {sharedMoment:"memory" as const}),cardWork:[]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body=JSON.parse(String(init?.body));
        if (final) assert.match(body.messages[0].content,/Не проси вложений/);
        else assert.match(body.messages[0].content,/может прочитать кто-то другой/);
        seen=true;
        return mock({reply:final?"Здорово!":"Для такого разговора я бы выбрала личную почту.",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(seen);
  }
});

test("sharing a story can lead to curiosity even when the planner omitted the tone", async () => {
  let seen=false;
  await askCompanion({...generate,remaining:8,message:"В итоге полдвора пытались поймать один воздушный шар))",
    previousReply:"Как прошёл праздник?",context:{authorTurn:{episodeStyle:"default",noQuestions:false,moment:"enjoy_together"},
      sharedMoment:"enjoy_together",cardWork:[]},read:raw=>JSON.parse(raw),request:async(_,init)=>{
      const {properties}=JSON.parse(String(init?.body)).response_format.json_schema.schema;
      assert.ok(properties.reactionEvidence.enum.includes("anecdote"));
      assert.ok(properties.reactionEvidence.enum.includes("game"));
      seen=true;
      return mock({reactionEvidence:"anecdote",respondTo:"share",move:"help",reply:"Вот это я понимаю, соседи))",
        askNext:"",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.ok(seen);
});

test("a shared story may carry a short reaction into a question, never into a second standalone response", async () => {
  for (const ask of [true,false]) {
    let calls=0;
    const result=await askCompanion<Record<string,unknown>>({...generate,remaining:8,
      message:"В итоге к нам за стол сел весь оркестр))",previousReply:"Вы всё-таки добрались до кафе?",
      context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"enjoy_together"},
        sharedMoment:"enjoy_together",cardWork:[]},read:raw=>JSON.parse(raw),request:async(_,init)=>{
        calls++;
        const body=JSON.parse(String(init?.body));
        const {properties}=body.response_format.json_schema.schema;
        assert.ok(properties.shortReaction);
        assert.match(properties.move.description,/развязку/u);
        assert.doesNotMatch(body.messages[0].content,/Прояви интерес, спроси/u);
        return mock({reactionEvidence:"anecdote",respondTo:"share",move:ask?"question":"help",
          shortReaction:"Ничего себе!",askNext:ask?"Как вы все поместились?":"",
          reply:ask?"":"Вот это компания))",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.equal(result.reply,ask?"Ничего себе! Как вы все поместились?":"Вот это компания))");
    assert.equal(calls,1);
    assert.ok(!("shortReaction" in result));
  }
});

test("the crowd's laughter cannot supply the narrator's reaction or erase a useful question", async () => {
  for (const reactionEvidence of ["unknown","past_only","hurt","mixed","other",undefined,"game","retry"]) {
    const playing = reactionEvidence === "game";
    const socialSticker = reactionEvidence === "hurt" ? "heart" : "giggle";
    let calls=0;
    const askNext=playing?"А что ты придумала?":"А тебе как было это слышать?";
    const result=await askCompanion<Record<string,unknown>>({...generate,remaining:8,
      message:playing?"Я сама придумала шутку про нашу тренировку, подыграй))":"Тренер сказал, что с моей скоростью проще пешком. Вся группа хохотала))",previousReply:"Как прошла тренировка?",
      context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"enjoy_together"},
        sharedMoment:"enjoy_together",cardWork:[]},read:raw=>JSON.parse(raw),request:async(_,init)=>{
        calls++;
        const {properties}=JSON.parse(String(init?.body)).response_format.json_schema.schema;
        assert.ok(properties.shortReaction);
        assert.ok(properties.reactionEvidence.enum.includes("unknown"));
        const retry=reactionEvidence==="retry";
        return mock({reactionEvidence:retry?(calls===1?"unknown":"anecdote"):reactionEvidence,
          socialSticker,respondTo:"share",move:"question",shortReaction:"Ахаха!",
          askNext:retry&&calls===1?"":askNext,reply:"",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.equal(result.reply,playing?"Ахаха! "+askNext:askNext);
    assert.equal(result.socialSticker,playing || socialSticker==="heart" ? socialSticker : null);
    assert.equal(calls,reactionEvidence==="retry"?2:1);
    assert.ok(!("shortReaction" in result));
  }
});

test("reaction evidence cannot become visible and an ordinary memory can stay funny", () => {
  for (const prefix of ["reactionEvidence","«reactionEvidence»","ownJoy"]) {
    assert.ok(brokenCompanionReply(prefix+": Мне больно. Я с тобой.","Я смеюсь, когда вспоминаю собаку."));
  }
  const memory=storyContributionFormat(companionPersonalMemoryFormat,true,false);
  const schema=withConversationFocus(memory,true,false,true).json_schema.schema;
  assert.doesNotMatch(fieldInstruction(schema.properties,"reply"),/При утрате посочувствуй/u);
  assert.match(fieldInstruction(schema.properties,"reply"),/При боли посочувствуй/u);
  assert.ok(!("reactionEvidence" in memory.json_schema.schema.properties));
});

test("a contrast survives a missing appraisal after a question", async () => {
  const contrast=["Сначала я испугалась","Потом разозлилась"];
  const previousReply="Как тебе было там оказаться?";
  const message=contrast.join(". ");
  let seen=false;
  await askCompanion({...generate,message,remaining:9,previousReply,
    context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},
      sharedMoment:"mixed",contrast,cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const request=JSON.parse(String(init?.body));
      const {required,properties}=request.response_format.json_schema.schema;
      assert.doesNotMatch(request.messages[0].content,/что вызвало улыбку/iu);
      assert.ok(required.includes("reactionEvidence"));
      assert.ok(properties.reactionEvidence.enum.includes("unfinished"));
      assert.ok(required.indexOf("reactionEvidence")<required.indexOf("respondTo"));
      assert.ok(required.includes("ownJoy"));
      assert.ok(required.indexOf("ownJoy")<required.indexOf("gesture"));
      seen=true;
      return mock({reactionEvidence:"mixed",respondTo:"share",gesture:"curious",move:"question",
        askNext:"Что случилось потом?",reply:"",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.ok(seen);
});

test("a shortened quote cannot erase a grounded turn in the story or assign joy to the speaker", async () => {
  const contrast=["Я сначала обрадовалась","А потом увидела его лицо"];
  const message=contrast.join(". ");
  const appraisal=readAppraisal({event:contrast[1],stakes:"mixed",tone:"direct",feeling:"joy",words:"обрадовалась"},message);
  assert.equal(appraisal?.feeling,"other");
  assert.equal(readAppraisal({event:"При мне он обрадовался",stakes:"mixed",tone:"direct",
    feeling:"joy",words:"обрадовался"},"При мне он обрадовался")?.feeling,"other");
  const question="Что ты тогда заметила?";
  const answer=await askCompanion<{reply:string}>({...generate,message,remaining:9,previousReply:"Как прошла встреча?",
    context:{appraisal,authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},
      sharedMoment:"mixed",contrast,cardWork:[]},read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const {properties}=JSON.parse(String(init?.body)).response_format.json_schema.schema;
      assert.ok(properties.reactionEvidence.enum.includes("unfinished"));
      assert.match(properties.contextGap.description,/storyQuestion/);
      return mock({reactionEvidence:"unfinished",ownJoy:"personal",respondTo:"share",gesture:"curious",
        storyFocus:"turn",move:"respond",reply:"",contextGap:"meaning",storyQuestion:question,
        notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.equal(answer.reply,question);
});

test("the author can focus on the event in a mixed story without storing an inferred tone", async () => {
  const message="Меня зачислили, а с друзьями теперь не увижусь";
  const appraisal:Appraisal = {event:"Меня зачислили", stakes:"mixed", tone:"direct", feeling:"other"};
  const requests:string[]=[];
  const result = await askCompanion<{reply:string;storyFocus?:string;storyAnchor?:string}>({...generate, message, remaining:9, context:{
    appraisal, authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},
    sharedMoment:"mixed",cardWork:[]}, read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body = JSON.parse(String(init?.body));
      requests.push(JSON.stringify(body.messages));
      const schema = body.response_format.json_schema.schema;
      assert.deepEqual(schema.required, Object.keys(schema.properties));
      assert.deepEqual(schema.required.slice(0,8), ["alreadySaid","occasion","storyFocus","contextGap","respondTo","gesture","reply","storyQuestion"]);
      assert.ok(schema.required.includes("contextGap"));
      return mock({respondTo:"relationship",occasion:"поступление",gesture:"celebrate",storyFocus:"turn",reply:"Поздравляю!",contextGap:"event",storyQuestion:"Вы уже успели обсудить, как будете видеться?",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.match(requests[0],/eventQuote/u);
  assert.doesNotMatch(requests[0],/appraisal/u);
  assert.equal(result.storyFocus,undefined);
  assert.equal(result.storyAnchor,undefined);
  assert.equal(result.reply,"Поздравляю! Вы уже успели обсудить, как будете видеться?");
  assert.ok(!("storyQuestion" in result));
  assert.ok(!("occasion" in result));
});

test("the optional question must add context and only delivered content can enter assistant recall", async () => {
  const message="Меня зачислили, а с друзьями теперь не увижусь";
  const followUp="Как прошла встреча?";
  for (const [question, gap, deliver] of [
    ["А встреча всё ещё 20.12?", "event", true],
    ["Вы будете созваниваться? 🙂", "event", true],
    ["Что значило «ты придёшь?» для тебя?!","meaning",true],
    ["Что значило „ты придёшь?“ для тебя?","meaning",true],
    ["Когда она сказала это? 🤷‍♀️","event",true],
    ["Как это было?..","event",true],
    ["Ты уверена, что хочешь?", "none",false],
    ["Сделай это сама. Сможешь?", "event",false],
    ["storyQuestion: Вы близки?", "relationship",false],
    ["Встреча где? И когда?", "event",false],
  ] as const) {
    const result=await askCompanion<{reply:string;followUp:string;recallTags?:{user:string[];assistant?:string[]}}>({
      ...generate,message,remaining:9,context:{
        appraisal:{event:"Меня зачислили", stakes:"mixed",tone:"direct",feeling:"other"},
        authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},sharedMoment:"mixed",cardWork:[]},
      read:raw=>JSON.parse(raw), request:async()=>mock({
        storyFocus:"turn",gesture:"celebrate",reply:"Поздравляю!",contextGap:gap,storyQuestion:question,followUp,
        recallTags:{user:["учёба"],assistant:["встреча"]},notes:[],usedCards:[],noCardReason:"support"}),
    });
    assert.equal(result.reply,deliver?"Поздравляю! "+question:"Поздравляю!");
    assert.equal(result.followUp,followUp);
    assert.deepEqual(result.recallTags?.user,["учёба"]);
    if (!deliver) assert.equal(result.recallTags?.assistant,undefined);
  }
});

test("an unexplained reaction keeps a reading of the current disclosure after a stale appraisal is discarded", async () => {
  const message="Она спросила «Ты уже выступаешь?» и мне стало стыдно.";
  const previousReply="И что произошло?";
  const appraisal=readAppraisal({event:"Пришёл тренер",stakes:"gain",tone:"direct",feeling:"joy",words:"я обрадовалась"},message);
  assert.equal(appraisal,undefined);
  const authorTurn=planConversationTurn({text:message,previousReply,plan:{need:"connect",sharedMoment:"unread"}});
  let shape:string[]=[];
  await askCompanion({...generate,message,remaining:9,previousReply,
    context:{appraisal,authorTurn,sharedMoment:"unread",cardWork:[],recent:[{user:"Пришёл тренер, я обрадовалась.",reply:previousReply}]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      shape=body.response_format.json_schema.schema.required;
      return mock({storyFocus:"shame",reply:"Что в её вопросе так задело?",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.deepEqual(shape.slice(0,2),["storyAnchor","storyFocus"]);
});

test("a plain story needs no duplicate free-form summary, but explicit routes and corrections survive", () => {
  for (const [extra, expected] of [
    [{nextFocus:{type:"string"}},false],
    [{nextFocus:{type:"string",enum:["background","pause"]}},true],
    [{nextFocus:{type:"string"},previousClaim:{type:"string"}},true],
  ] as const) {
    const properties={storyFocus:{type:"string"},openPoint:{type:"string"},...extra,move:{type:"string"},reply:{type:"string"}};
    const input={json_schema:{name:"companion_follow_through",schema:{properties,required:Object.keys(properties)}}};
    const result=withConversationFocus(input,true).json_schema.schema;
    assert.equal(result.required.includes("nextFocus"),expected);
    assert.deepEqual(result.required,Object.keys(result.properties));
    assert.ok(input.json_schema.schema.required.includes("nextFocus"));
    assert.ok(result.required.includes("move") && result.required.includes("reply"));
  }
});

test("exploring a contrast without an active method preserves the event for the first writer", async () => {
  const message="Я ждала этого праздника месяц, а через час заказала такси домой.";
  const authorTurn=planConversationTurn({text:message,plan:{need:"explore"}});
  let shape:string[]=[];
  await askCompanion({...generate,message,remaining:10,
    context:{appraisal:{event:"Я ждала этого праздника месяц",stakes:"mixed",tone:"direct",feeling:"other"},authorTurn,cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      shape=body.response_format.json_schema.schema.required;
      return mock({respondTo:"uncertainty",storyFocus:"turn",move:"question",reply:"А что произошло на празднике?",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.deepEqual(shape.slice(0,4),["storyAnchor","storyFocus","respondTo","add"]);
});

test("a memory after a question keeps explicit humour and protects an unresolved contrast", async () => {
  for (const tone of ["play","wry"] as const) {
    const message = tone === "play" ? "Проиграли конкурс, но теперь хохочем вместе!" : "Проиграли конкурс, и я у всех повод посмеяться))";
    const previousReply = "А что в итоге было на конкурсе?";
    const authorTurn = planConversationTurn({text:message,previousReply,plan:{need:"chat",sharedMoment:"memory"}});
    let seen = false;
    await askCompanion({...generate,message,previousReply,
      context:{appraisal:{event:"Проиграли конкурс",tone,feeling:"other",stakes:"mixed"},authorTurn,sharedMoment:"memory",cardWork:[],
        recent:[{user:"У нас с братом конкурс.",reply:previousReply}]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body = JSON.parse(String(init?.body));
        const moves = body.response_format.json_schema.schema.properties.move.enum;
        assert.equal(moves.includes("story"),tone === "play");
        if (tone === "wry") assert.doesNotMatch(JSON.stringify(body.messages),/eventQuote/u);
        seen = true;
        return mock({move:"respond",reply:"Я за вас болела.",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(seen);
  }
});

test("trial interest survives the memory and reaction writers even without a context gap", async () => {
  for (const sharedMoment of ["memory", "different_reactions"] as const) {
    const message = "Даже наш учитель зашёл!";
    const previousReply = "Кто пришёл?";
    const question = "Вы с ним общались после школы?";
    const authorTurn = planConversationTurn({text:message, previousReply, plan:{need:"connect",sharedMoment}});
    let calls = 0;
    const result = await askCompanion({...generate,message,remaining:5,previousReply,
      context:{authorTurn,sharedMoment,cardWork:[],recent:[{user:"У нас выпускной.",reply:previousReply}]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        calls++;
        const props = JSON.parse(String(init?.body)).response_format.json_schema.schema.properties;
        assert.ok(props.askNext);
        return mock({move:"question",contextGap:"none",askNext:question,reply:"",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.equal(result.reply,question);
    assert.equal(calls,1);
  }
});

test("the mixed memory writer stays out of an active method and a declined proposal", async () => {
  const message="После встречи я ещё улыбалась, а потом хотелось плакать.";
  const previousReply="Как прошла встреча?";
  const authorTurn=planConversationTurn({text:message,previousReply,plan:{need:"witness",sharedMoment:"memory"}});
  for (const action of ["start","step","declined"] as const) {
    let seen=false;
    await askCompanion({...generate,message,remaining:9,previousReply,
      context:{appraisal:{event:"после встречи",stakes:"mixed",tone:"wry",feeling:"other"},authorTurn,sharedMoment:"memory",
        ...(action==="declined" ? {proposal:{state:"declined" as const,quote:"не хочу"}} :
          {cardWork:[{action,phase:"work" as const,card:"cbt-evidence",title:"Мысль",guide:"Проверка",goal:"Уточнить",known:[]}]}),
        recent:[{user:"Я иду на встречу.",reply:previousReply}]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body=JSON.parse(String(init?.body));
        assert.doesNotMatch(JSON.stringify(body.response_format),/Что изменилось для рассказчика/u);
        seen=true;
        return mock({move:"respond",reply:"Мне жаль, что так вышло.",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.ok(seen);
  }
});

test("the one-turn writer receives the open question behind shame in its visible field", async () => {
  const message="Она спросила «Ты уже выступаешь?» и мне стало стыдно.";
  const previousReply="И что произошло?";
  const authorTurn=planConversationTurn({text:message,previousReply,plan:{need:"explore"}});
  let visible="";
  await askCompanion({...generate,message,remaining:9,previousReply,
    context:{authorTurn,appraisal:{event:"Она спросила",stakes:"exposure",tone:"direct",feeling:"shame"},
      cardWork:[{card:"shame-after-admission",action:"use",phase:"clarify",title:"Стыд",guide:"Уточни причину",goal:"",known:[]}],
      recent:[{user:"Я увидела тренера",reply:previousReply}]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      visible=body.response_format.json_schema.schema.properties.nextTurn?.description ?? "";
      return mock({move:"question",nextTurn:"А что в её вопросе задело?",reply:"",notes:[],usedCards:["shame-after-admission"]});
    }});
  assert.match(visible,/причина стыда/u);
});

test("the writer can veto a festive sticker even if the classifier abstained", async () => {
  for (const storyFocus of ["unmet","shame","hurt","shared_fun"]) {
    const result = await askCompanion<{socialSticker?:string | null;storyFocus?:string}>({
      ...generate,message:text,remaining:9,context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect"}},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const schema=JSON.parse(String(init?.body)).response_format.json_schema.schema;
        assert.ok(schema.required.includes("storyFocus"));
        return mock({storyFocus,reply:"Вот это поворот.",socialSticker:"giggle",usedCards:[],notes:[],noCardReason:"support"});
      },
    });
    assert.equal(result.storyFocus,undefined);
    assert.equal(result.socialSticker,storyFocus==="shared_fun"?"giggle":null);
  }
});

test("a conflicting joke goes through the empathy retry, not a punchline rewrite", async () => {
  const prompts:string[]=[];
  const message="В стипендии отказали. Ну хоть конверт красивый))";
  const authorTurn=planConversationTurn({text:message,plan:{need:"chat"}});
  const result = await askCompanion<{reply:string;socialSticker?:string|null}>({
    ...generate, message, context:{authorTurn,cardWork:[],recent:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      prompts.push(body.messages[0].content);
      const fields=body.response_format.json_schema.schema.properties;
      const draft={notes:[],usedCards:[],noCardReason:"support",socialSticker:"giggle",...(prompts.length===1
        ? {storyFocus:"unmet",tone:"playful",humorContext:"shared",nextMove:"other",
           reply:"Хоть будет куда складывать новые награды!"}
        : {tone:"neutral",humorContext:"none",nextMove:"other",reply:"Как обидно."})};
      for (const field of Object.keys(draft)) assert.ok(field in fields,field);
      return mock(draft);
    }});
  assert.equal(prompts.length,2);
  assert.match(prompts[1],/насмешка/u);
  assert.doesNotMatch(prompts[1],/Сократи discardedDraft/u);
  assert.equal(result.reply,"Как обидно.");
  assert.equal(result.socialSticker,null);
});

test("a request for explanation after a question keeps its own writer", async () => {
  const message="Почему я ревную подругу к её друзьям?";
  let requests=0;
  await askCompanion({...generate,message,remaining:8,previousReply:"Что было дальше?",
    context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"explain"},
      recent:[{user:"У подруги новая компания",reply:"Что было дальше?"}]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      requests++;
      const body=String(init?.body);
      assert.doesNotMatch(body,/storyAnchor|storyFocus/u);
      return mock({reply:"Иногда за этим стоит страх потерять близость.",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.ok(requests);
});

test("a chosen goal keeps priority when the obstacle comes with shame", async () => {
  const message="Снова не открыла учебник. Мне стыдно.";
  await askCompanion({...generate,message,remaining:6,previousReply:"Как прошёл вечер?",
    trialFocus:{kind:"chosen_goal",quote:"не открыла учебник",goal:"хочу учиться вечером"},
    context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect"},
      appraisal:{...scene,event:"не открыла учебник",feeling:"shame",tone:"direct"}},
    read:raw=>JSON.parse(raw),request:async(_,init)=>{
      const body=String(init?.body);
      assert.match(body,/помеху/u);
      assert.doesNotMatch(body,/Повод известен|без намёка на проступок|storyFocus/u);
      return mock({reply:"Можно попробовать перенести занятия на начало вечера.",notes:[],usedCards:[],noCardReason:"support"});
    }});
});

test("shame or regret does not revive the preceding question or force a social celebration", async () => {
  const previousReply="Как ты к этому относишься?";
  const message="Я рада свободе и всё же жалею, что ушла из группы";
  const lead="Сразу после ухода бывает трудно понять, чего будет не хватать.";
  for (const feeling of ["shame","regret"] as const) {
    for (const plain of [false,true]) {
      const mixed = feeling === "shame";
      const seen:string[]=[];
      const result = await askCompanion<{reply:string}>({...generate,message,remaining:8,previousReply,
        context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect"},
          appraisal:{...scene,event:"ушла из группы",feeling,tone:"direct"},
          ...(mixed && {sharedMoment:"mixed" as const}),
          cardWork:mixed?[]:[{card:"quiet-good-news",action:"use",phase:"work",title:"Радость",guide:"Порадуйся",goal:"",known:[]}]},
        read:raw=>JSON.parse(raw), request:async(_,init)=>{
          const body=JSON.parse(String(init?.body));
          if (plain && body.response_format) return new Response(null,{status:422});
          seen.push(body.messages[0].content);
          const reply=lead+" "+previousReply;
          const content=plain?reply:JSON.stringify({reply,notes:[],usedCards:[],noCardReason:"support"});
          return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
        }});
      assert.equal(result.reply,lead,JSON.stringify({feeling,plain,calls:seen.length,tail:seen.at(-1)?.slice(-300)}));
      assert.doesNotMatch(seen.join(" "),/Если это первая новость, порадуйся/u);
    }
  }
});

test("a contrast alone cannot turn an ordinary follow-up into exploration", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const previous = {user:"Наконец еду на прослушивание",reply:"Как прошло?",messageId:1,at:"2026-12-19T10:00:00Z"};
  const contrast = "думала обрадуюсь, а мне грустно";
  const puzzled = "не пойму, почему мне обидно";
  for (const [text, need, expected] of [
    [contrast, null, undefined],
    [contrast, {kind:"connect",quote:"мне грустно"}, "connect"],
    [contrast + ". " + puzzled, {kind:"explore",quote:puzzled}, "explore"],
    [contrast + ". Подруга сказала «" + puzzled + "»", {kind:"explore",quote:"Подруга сказала «" + puzzled + "»"}, undefined],
    [contrast + ". Коллега написал мне: " + puzzled, {kind:"explore",quote:"Коллега написал мне: " + puzzled}, undefined],
    [contrast + ". Подруга сказала: " + puzzled, {kind:"explore",quote:puzzled}, undefined],
    [contrast + ". Подруга сказала «" + puzzled + "»", {kind:"explore",quote:puzzled}, undefined],
    [contrast, {kind:"explore",quote:puzzled}, undefined],
    ["Мне написали: «Поздравляем», а я " + puzzled, {kind:"explore",quote:puzzled}, "explore"],
    ["Почему меня задело их «Поздравляем»?", {kind:"explore",quote:"Почему меня задело их «Поздравляем»?"}, "explore"],
  ] as const) {
    const plan = await planCardWork({text, recent:[previous], at:"2026-12-19T10:01:00Z",messageId:2, trial:true}, {
      ...generate, request:async(_,init)=>{
        const field = JSON.parse(String(init?.body)).response_format.json_schema.schema.properties.need;
        assert.match(field.description, /Контраста и смеси чувств мало/);
        return mock({need, opening:{kind:"contrast",quote:contrast}, ending:"open",moves:[]});
      }
    });
    assert.equal(plan.need,expected);
    assert.deepEqual(plan.cues,[]);
  }
});

test("a joyful start does not override the hard turn in a mixed story", async () => {
  for (const stakes of ["mixed","gain"] as const) {
    const message = "Я так рада поступлению" + (stakes === "mixed" ? ", но с друзьями теперь не увижусь" : "");
    const requests:string[] = [];
    await askCompanion({...generate,message,remaining:9,context:{
      appraisal:{event:"поступлению",stakes,tone:"direct",feeling:"joy"},
      authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect"},cardWork:[]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body = JSON.parse(String(init?.body));
        requests.push(JSON.stringify(body.messages));
        return mock({reply:"Поздравляю!",notes:[],usedCards:[],noCardReason:"support"});
      }});
    assert.equal(requests[0].includes("Что вызвало радость"), stakes === "gain");
    if (stakes === "mixed") {
      assert.match(requests[0],/продолжи с того, что его задело/);
      assert.doesNotMatch(requests[0],/eventQuote/);
    }
  }
});

test("a mixed feeling cannot replace the writer checking a hypothesis with a blank reply", async t => {
  const prior=process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST="1";
  t.after(()=>{
    if (prior===undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST=prior;
  });
  const message="Я рада, что меня приняли, но расставаться тяжело";
  const previousReply="Что тебя удивило?";
  const authorTurn=planConversationTurn({text:message,previousReply,plan:{need:"explore"}});
  const result=await askCompanion<{reply:string}>({...generate,message,previousReply,remaining:8,
    context:{authorTurn,appraisal:{event:"меня приняли",stakes:"mixed",tone:"direct",feeling:"joy"},cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const props=JSON.parse(String(init?.body)).response_format.json_schema.schema.properties;
      assert.equal(props.reactionEvidence,undefined);
      assert.match(props.reply.description,/поделись догадкой/u);
      return mock({move:"question",reply:"Может, теперь прощание стало реальным.",askNext:"По чему будешь скучать?",
        notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.match(result.reply,/По чему будешь скучать/u);
});

test("an answer may keep the original concern while checking the person's own puzzle", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const user = "Мне стало не по себе, когда мне впервые дали вести собрание";
  const previousReply = "А что в этот момент происходило?";
  const recent = [{user,reply:previousReply,messageId:1,at:"2026-12-19T10:00:00Z"}];
  const detail = "все замолчали, хотя обычно меня перебивают";
  const quote = "не пойму, почему мне так неловко";
  const message = detail + ", " + quote;
  const input = {text:message,recent,trial:true,at:"2026-12-19T10:01:00Z",messageId:2};
  const choice = {need:{kind:"explore",quote},answeredGoal:user,opening:{kind:"contrast",quote:detail},ending:"open",moves:[]};
  const plan = await planCardWork(input,{...generate,request:async()=>mock(choice)});
  assert.equal(plan.need,"explore");
  assert.equal(plan.answeredGoal,user);
  assert.deepEqual(plan.cues,[]);
  const authorTurn = planConversationTurn({text:message,previousReply,plan});
  const reply = "Может, в этой тишине ты вдруг заметила, что все ждут именно твоих слов. Как обычно начинаются ваши встречи?";
  const result = await askCompanion({...generate,message,remaining:8,previousReply,
    context:{recent,authorTurn,answeredGoal:plan.answeredGoal,opening:plan.opening,cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body = JSON.parse(String(init?.body));
      const props = body.response_format.json_schema.schema.properties;
      assert.ok(props.observation);
      assert.match(props.reply.description,/с опорой на observation/);
      assert.match(props.askNext.description,/открытым вопросом/);
      assert.ok(body.messages.some((m: {content:string}) => m.content.includes(user)));
      const [thought,askNext] = reply.split(". ");
      return mock({move:"question",observation:detail,shortReaction:null,askNext,reply:thought+".",
        notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.equal(result.reply,reply);

  const older = {user:"Я новенькая",reply:"Что тебя тревожит?",messageId:0,at:"2026-12-19T09:59:00Z"};
  const seen:string[] = [];
  await askCompanion({...generate,message,remaining:7,previousReply,
    context:{recent:[older,...recent],authorTurn,answeredGoal:plan.answeredGoal,
      opening:plan.opening,concernAfterAnswer:true,cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body = JSON.parse(String(init?.body));
      seen.push(body.response_format.json_schema.name);
      assert.doesNotMatch(body.messages[0].content,/Вопрос только в askNext/);
      return mock({move:"help",reply:"Может, раньше приходилось добиваться внимания, а тут оно сразу твоё.",
        notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.equal(seen.length,1);
  assert.notEqual(seen[0],"companion_trial_inquiry");

  const acuteImpact = "до сих пор трясёт и не могу встать";
  const acute = await planCardWork({...input,text:message + ". " + acuteImpact},
    {...generate,request:async()=>mock({...choice,acuteImpact})});
  assert.equal(acute.need,"steady");
});

test("leaving the chat can also stop a topic without inviting a new one", async () => {
  const quote = "я спать";
  for (const [text,departureQuote,leaves] of [
    ["всё, я спать", quote, true],
    ["она сказала «я спать»", quote, false],
    ["закончили с этим", null, false],
    ["закончили с этим", quote, false],
  ] as const) {
    const plan = await planCardWork({text, recent:[], at:"2026-12-19T10:01:00Z",messageId:1, trial:true},
      {...generate,request:async()=>mock({ending:"stop",departureQuote,moves:[]})});
    assert.equal(cardTopicEnding(plan),"stop");
    assert.equal(plan.departureQuote,leaves ? quote : undefined);
    assert.equal(keepTopicOffer(text,undefined,plan.departureQuote),!leaves);
  }
});

test("trial context preserves an older question only across uninterrupted conversation", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const worry = "Почему я злюсь на похвалу";
  const reported = {user:"Сестра написала мне: " + worry};
  const text = "не пойму, почему мне опять так неловко";
  for (const boundary of [undefined,reported,{trialBoundary:true},{stoppedExploring:true},{startedNewContext:true},
    {rehearsal:true},{trialResetBefore:true},{user:"не записывай это в дневник"}] as const) {
    const recent:CompanionTurn[] = [worry,"всё прошло хорошо","там были друзья","коллеги тоже"].map((user,i) =>
      ({user,reply:i === 3 ? "А кто ещё пришёл?" : "Расскажи",messageId:i+1,...(i === (boundary && "user" in boundary ? 0 : 1) && boundary)}));
    const plan = await planCardWork({text, recent, trial:true, messageId:5,at:"2026-12-19T10:01:00Z"},
      {...generate,request:async(_,init)=>{
        const payload = JSON.parse(JSON.parse(String(init?.body)).messages.at(-1).content);
        assert.equal(payload.episodeStart,boundary === reported ? reported.user : boundary ? undefined : worry);
        return mock({need:{kind:"explore",quote:text},ending:"open",answeredGoal:worry,moves:[]});
      }});
    assert.equal(plan.answeredGoal,boundary ? undefined : worry);
  }
});
