import assert from "node:assert/strict";
import { test } from "node:test";
import { appraisalDirection, needsCare, readAppraisal, readOpening, withFeelingFocus, withOpening, withStoryReading, type Appraisal } from "./companion-appraisal";
import { companionCardTurnFormat, firstContactFormat, followThroughFormat, withStoryContext } from "./companion-reply-format";
import { clarificationReply } from "./companion-prose";
import { asksForExplanation, brokenCompanionReply } from "./companion-reply";
import { trialStoryFormat, withTrialFocus } from "./companion-trial";
import { planCardWork } from "./companion-card-work";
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
      assert.match(body.messages[0].content,/Прояви интерес к тому/u);
      assert.doesNotMatch(body.messages[0].content,/удалось ли то, что хотелось/u);
      return mock({reply:"О чём вы обычно болтали?",notes:[],usedCards:[],noCardReason:"support"});
    }});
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

test("the writer can respond to an idea before deciding whether clarification helps", () => {
  const format=withStoryContext(trialStoryFormat,false);
  const follow=withStoryReading(format,true,true).json_schema.schema;
  assert.ok(follow.properties.storyFocus.enum.includes("initiative"));
  assert.match(Reflect.get(follow.properties,"alreadySaid").description,/последней реплики/u);
  assert.ok(follow.required.indexOf("reply")<follow.required.indexOf("contextGap"));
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
  assert.doesNotMatch(appraisalDirection({...mixed,tone:"uncertain"},true),/шутк|шутлив/iu);
  assert.equal(needsCare({...scene,tone:"play",feeling:"shame"}),true);
  assert.doesNotMatch(appraisalDirection({...scene,feeling:"relief"},true),/заметь его/u);
  assert.match(appraisalDirection({...scene,feeling:"regret"},true),/хочется ли/u);
  for (const feeling of ["other","shame","regret"] as const) {
    assert.doesNotMatch(appraisalDirection({...scene,feeling},false),/спроси|поинтересуйся|уточни/u);
  }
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
      assert.deepEqual(schema.required.slice(0,7), ["alreadySaid","occasion","storyFocus","gesture","reply","contextGap","storyQuestion"]);
      assert.ok(schema.required.includes("contextGap"));
      return mock({occasion:"поступление",gesture:"celebrate",storyFocus:"turn",reply:"Поздравляю!",contextGap:"event",storyQuestion:"Вы уже успели обсудить, как будете видеться?",notes:[],usedCards:[],noCardReason:"support"});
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

test("exploring a contrast without an active method preserves the event for the first writer", async () => {
  const message="Я ждала этого праздника месяц, а через час заказала такси домой.";
  const authorTurn=planConversationTurn({text:message,plan:{need:"explore"}});
  let shape:string[]=[];
  await askCompanion({...generate,message,remaining:10,
    context:{appraisal:{event:"Я ждала этого праздника месяц",stakes:"mixed",tone:"direct",feeling:"other"},authorTurn,cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      shape=body.response_format.json_schema.schema.required;
      return mock({storyFocus:"turn",move:"question",reply:"А что произошло на празднике?",notes:[],usedCards:[],noCardReason:"support"});
    }});
  assert.deepEqual(shape.slice(0,3),["storyAnchor","storyFocus","add"]);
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
