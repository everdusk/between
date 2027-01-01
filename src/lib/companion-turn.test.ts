import { test } from "node:test";
import assert from "node:assert/strict";
import { planConversationTurn } from "./companion-turn";
import { listenOpening } from "./companion-author";
import { deniedAction } from "./companion-agency";
import { personalAnswerFormat, companionQuestionAnswerFormat, followThroughFormat, witnessFormat, companionCardTurnFormat, withTrialInquiry, withConversationFocus, obstacleReplyFormat, firstContactFormat, withCapacityStep, focusedFeelingFormat, withStoryContext } from "./companion-reply-format";
import { restatesOutcome, repeatsReassurance } from "./companion-reply";
import { omitOutcomeBeforeQuestion, omitRecapTail } from "./companion-prose";
import { linkCardTrial, commitCardWork, resolveCardWork, cardProtocols, planCardWork } from "./companion-card-work";
import { chooseSocialSticker } from "./companion-stickers";
import { rankCardIds } from "./companion-card-search";
import examples from "./companion-search-examples.json";
import { askCompanion, proofreadCompanionReply } from "./companion-model";
test("the spoken request beats a guessed mood, draft and stale task", () => {
  const opening = planConversationTurn({ text: "Без вопросов. Хочу просто выговориться.", intent: "clarification",
    plan: { need: "write", sharedMoment: "joy" } });
  assert.equal(opening.step, "listen");
  assert.equal(opening.noQuestions, true);
  assert.equal(opening.moment, undefined);
  const local = planConversationTurn({ text: "Как вежливо спросить у хозяина, свободен ли дом?", style: "no_advice" });
  assert.equal(local.step, "draft");
  assert.equal(local.episodeStyle, "no_advice");
  assert.equal(planConversationTurn({ text: "Передумала. Мне всё ещё больно.", style: local.episodeStyle }).step, "listen");
  assert.equal(planConversationTurn({ text: "Может, стоит написать?", plan: { need: "explore" } }).step, undefined);
  assert.equal(planConversationTurn({ text: "Всё, хватит копаться", intent: "stop_exploring",
    continuingThought: true, plan: { need: "explore" } }).noQuestions, true);
});

test("inferred listening is temporary, explicit thought work stays on its current step", () => {
  const once = planConversationTurn({ text: "Сегодня совсем паршиво", plan: { need: "witness" } });
  assert.equal(once.step, "listen");
  assert.equal(once.episodeStyle, "default");
  const task = planConversationTurn({ text: "Давай проверим", intent: "thought", plan: { need: "connect", sharedMoment: "mixed" }, thoughtStep: "evidence" });
  assert.equal(task.step, "explore");
  assert.equal(task.thoughtStep, "evidence");
  assert.equal(task.moment, undefined);
});

test("the writer chooses a contribution without first composing a recap", () => {
  for (const format of [followThroughFormat, witnessFormat, companionCardTurnFormat]) {
    const keys = Object.keys(format.json_schema.schema.properties);
    const card = format === companionCardTurnFormat;
    // Only the missing information can precede the choice. Never ask the
    // writer to summarize known events or emotions before replying.
    assert.deepEqual(keys.slice(0, 3), [card ? "remaining" : "openPoint", "move", card ? "nextTurn" : "reply"]);
    if (!card) assert.ok(!keys.includes("remaining"));
    for (const field of ["alreadyHeard","focus","answered"]) assert.ok(!keys.includes(field));
    assert.ok(keys.includes("usedCards") && keys.includes("notes"));
  }
});

test("sharing never advances to advice on a timer, actual help or experience changes the task", () => {
  const follow = { text:"и снова туда через час", previousReply:"Это обидно.", plan:{need:"connect" as const} };
  const story = planConversationTurn(follow);
  const old = {...follow, previousStage:"offer"};
  assert.deepEqual(planConversationTurn(old),story);
  assert.ok(!("supportStage" in story));
  const help = planConversationTurn({...follow,intent:"help"});
  assert.notEqual(help.direction,story.direction);
  const answer = planConversationTurn({...follow,previousReply:"По кому скучаешь?",text:"По сестре",
    plan:{need:"connect",answeredGoal:"Мне одиноко на новом месте"}});
  assert.notEqual(answer.direction,help.direction);
  const trial = planConversationTurn({text:"Мне стало хуже после прогулки", plan:{ need:"witness", experience:{kind:"episode"}}});
  assert.equal(trial.need,"explore");
  assert.notEqual(trial.step,"listen");
  assert.notEqual(planConversationTurn({...follow,newEpisode:true}).direction,story.direction);
  assert.equal(planConversationTurn({...follow,style:"no_advice"}).step,"listen");
  assert.equal(planConversationTurn({...follow,plan:{need:"connect",sharedMoment:"memory"}}).moment,"memory");
});

test("asking for listening at either end leaves the story available to the writer", () => {
  const story = "Сегодня была защита. Всё позади!";
  const request = "Можно просто выговориться?";
  for (const text of [request+" "+story,story+" "+request]) {
    assert.deepEqual(listenOpening(text),{story,request});
  }
  assert.equal(listenOpening(request),undefined);
  assert.equal(listenOpening('Он сказал «без советов». Я ушла.'),undefined);
});

test("a listening request cannot itself authorize advice, but a separate task can", async () => {
  const opening = "Давай просто выслушай меня.";
  const task = "Объясни, откуда такая усталость.";
  for (const [text,quote] of [
    [opening+" Совсем устала.",opening],
    [opening+" Совсем устала.","Совсем устала."],
    ["Я не знаю, что делать. "+opening,"что делать"],
    [opening+" Я не знаю, что делать.","что делать"],
    [opening+" "+task,task],
    ["Без советов. Можешь объяснить, почему трудно начать?", "Можешь объяснить, почему трудно начать?"],
  ]) {
    const explain = quote === task || quote.startsWith("Можешь");
    const plan = await planCardWork({text, recent:[],messageId:8,at:"2026-12-14"}, {
      apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
        choices:[{finish_reason:"stop",message:{content:JSON.stringify({moves:[],authorRequest:{intent:"help",quote},
          need:{kind:explain ? "explain" : "connect",quote}})}}]})});
    const turn = planConversationTurn({text,previousReply:"Как ты?",intent:plan.authorIntent,plan});
    assert.equal(turn.episodeStyle,"no_advice");
    assert.equal(turn.step,explain ? undefined : "listen");
    assert.equal(turn.need,explain ? "explain" : "witness");
  }
});

test("two sides of the same event stay together without displacing requests or merging unrelated concerns", async () => {
  const first = "Мне дали роль";
  const second = "дома только посмеялись";
  const text = first + ", а " + second;
  const classify = (relation:string, quotes:string[], intent?:string) =>
    planCardWork({text,recent:[],messageId:8,at:"2026-12-14"}, {
      apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
        choices:[{finish_reason:"stop",message:{content:JSON.stringify({moves:[],ending:"open",
          authorRequest:intent && {intent,quote:second},need:{kind:"connect",quote:first},
          sharedMoment:{kind:"joy",quote:first},concernRelation:relation,currentConcerns:quotes})}}]})});
  const plan = await classify("contrast",[second,first]);
  assert.deepEqual(plan.contrast,[first,second]);
  assert.equal(plan.currentConcerns,undefined);
  assert.equal(planConversationTurn({text,plan}).moment,"mixed");
  assert.equal(planConversationTurn({text,plan,style:"no_advice"}).step,"listen");
  const reactions = await classify("different_reactions",[first,second]);
  assert.equal(planConversationTurn({text,plan:reactions}).moment,"different_reactions");
  assert.deepEqual(reactions.contrast,[first,second]);
  assert.equal(reactions.currentConcerns,undefined);
  const invalid = await classify("contrast",[first,"они рады"]);
  assert.equal(invalid.contrast,undefined);
  assert.equal(invalid.sharedMoment,undefined);
  assert.equal((await classify("contrast",[first,second],"draft")).sharedMoment,undefined);
  for (const relation of ["separate","unclear_link"]) {
    const two = await classify(relation,[first,second]);
    assert.deepEqual(two.currentConcerns,[first,second]);
    assert.equal(two.contrast,undefined);
  }
});

test("a request for explanation in a listening episode is local, even without the classifier", () => {
  for (const text of [
    "Без советов, можете пояснить, почему трудно начать?",
    "Можешь объяснить без советов, почему трудно начать?",
    "Без советов. Можешь объяснить, откуда эта тревога?",
    "Просто выслушай. Поясни, отчего это бывает.",
  ]) {
    const turn = planConversationTurn({text});
    assert.equal(turn.need,"explain");
    assert.equal(turn.episodeStyle,"no_advice");
    assert.equal(planConversationTurn({text:"А потом я ушла", style:turn.episodeStyle}).step,"listen");
  }
  const withdrawn = "Без советов. Можешь пояснить, почему мне неловко? Хотя нет, не надо.";
  for (const intent of ["listen","help"] as const) {
    assert.equal(planConversationTurn({text:withdrawn,intent,plan:{need:"explain"}}).step,"listen");
  }
  for (const text of ["Без советов. Почему опять я?", "Без советов. Он спросил «можешь объяснить?»",
    "Без советов. Можешь объяснить, почему трудно начать? Хотя нет, не надо.",
    "Объясни, почему это так. Нет, просто выслушай."]) {
    assert.equal(planConversationTurn({text}).step,"listen");
  }
});

test("sharing never erases a task, a departure, a stop or a reported result", async () => {
  const goal = "Помоги решить, стоит ли соглашаться";
  const first = "Я рада надбавке", second = "переезд пугает";
  const exercise = "Я вышла на прогулку и сначала успокоилась, а потом мне стало хуже.";
  const classify = (text:string, parts:string[], extra:object) =>
    planCardWork({text, recent:[{user:goal,reply:"Что изменилось?"}],messageId:8,at:"2026-12-14"}, {
      apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
        choices:[{finish_reason:"stop",message:{content:JSON.stringify({moves:[],ending:"open",need:{kind:"connect",quote:parts[0]},
          sharedMoment:{kind:"mixed",quote:parts[0]},concernRelation:"contrast",currentConcerns:parts,approved:["unsafe-control"],...extra})}}]})});
  const news = first+", но "+second;
  const task = await classify(news,[first,second],{answeredGoal:goal});
  assert.equal(task.answeredGoal,goal);
  const leaving = await classify(news+". Всё, я пошла на урок.",[first,second],{departureQuote:"я пошла на урок"});
  assert.equal(leaving.departureQuote,"я пошла на урок");
  const stop = await classify(news+". Сменим тему.",[first,second],{ending:"stop"});
  const trial = await classify(exercise,["сначала успокоилась","мне стало хуже"],
    {experience:{kind:"episode",situationQuote:"вышла на прогулку",quote:exercise}});
  assert.ok(trial.experience);
  const bad = "муж заставил показать переписку и мне страшно";
  const risk = await classify(first+", а "+bad,[first,bad],{
    moves:[{action:"use",card:"unsafe-control",quote:bad,phase:"clarify"}]});
  assert.equal(risk.cues[0]?.card,"unsafe-control");
  for (const plan of [task,leaving,stop,trial,risk]) {
    assert.equal(plan.sharedMoment,undefined);
    assert.equal(plan.contrast,undefined);
  }
});

test("categorical denials only challenge an actual assertion about the same action", () => {
  const correction = "Я вообще никуда не ходила) Потом прогуляюсь.";
  assert.equal(deniedAction("Здорово, что ты ходила в бассейн.",correction),"ты ходила");
  for (const other of ["Ты ходила туда?", "Если ты ходила туда, расскажи.", "Она уверена, что ты поехала.", "Он сказал «ты ходила туда».", "Ты не ходила туда."]) {
    assert.equal(deniedAction(other,correction),undefined);
  }
  assert.equal(deniedAction("Ты ходила на почту.","Я не ходила в парк."),undefined);
});

test("a correction survives a new memory only with evidence from both sides", async () => {
  const text = "Я не ездила туда. Мы раньше любили отдыхать вместе.";
  const reply = "Здорово, что ты съездила.";
  for (const [claim, correction, accepted] of [
    ["ты съездила", "Я не ездила туда", true],
    ["ты позвонила", "Я не ездила туда", false],
    ["ты съездила", "Я не звонила", false],
  ] as const) {
    const plan = await planCardWork({text, recent:[{user:"Я скучаю",reply}], messageId:7, at:"2026-12-17"},{
      apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
        choices:[{finish_reason:"stop", message:{content:JSON.stringify({moves:[],ending:"open",authorRequest:null,
          correctionPair:{claim,correction}, concernRelation:"one_issue",sharedMoment:{kind:"memory",quote:text,attention:"share"}})}}]})});
    assert.equal(plan.disputedClaim,accepted ? claim : undefined);
    assert.equal(plan.authorIntent,accepted ? "clarification" : undefined);
    assert.equal(plan.sharedMoment,accepted ? undefined : "memory");
  }
});

test("feedback on the user's own wording is not another outgoing message", async () => {
  const message = "Я бы выкинула начало. Может, просто «встретимся во дворе?»";
  const previousReply = "Если не возражаешь, встретимся во дворе?";
  const plan = await planCardWork({text:message,recent:[{user:"Помоги написать другу",reply:previousReply}],messageId:7,at:"2026-12-17"},{
    apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
      choices:[{finish_reason:"stop",message:{content:JSON.stringify({moves:[],ending:"open",need:{kind:"write",quote:message},
        authorRequest:{intent:"review_draft",quote:message}})}}]})});
  assert.equal(plan.authorIntent,"review_draft");
  const input = {text:message,priorDraft:true,previousReply,style:"no_advice" as const,plan};
  const turn = planConversationTurn({...input,intent:plan.authorIntent});
  assert.equal(turn.step,"review_draft");
  assert.equal(turn.episodeStyle,"no_advice");
  assert.equal(turn.need,"chat");
  assert.equal(turn.noQuestions,true);
  assert.equal(planConversationTurn({...input,text:"Убери начало, пожалуйста",intent:"revise_draft"}).step,"draft");
  assert.equal(planConversationTurn({...input,text:"Не хочу раскрывать детали",intent:"private_detail"}).step,"listen");
  assert.equal(planConversationTurn({...input,text:"Не надо помягче, просто послушай",intent:"listen",plan:{}}).step,"listen");
  assert.equal(planConversationTurn({...input,text:"Хватит разбирать",intent:"stop_exploring"}).step,"listen");
  assert.equal(planConversationTurn({...input,intent:"review_draft",plan:{worsening:"Попробовал и стало хуже"}}).worsening,true);
  const answer = "Звучит дружелюбно. Ты предлагаешь встретиться и оставляешь ему выбор.";
  let prompt = "";
  let attempts = 0;
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
    context:{authorTurn:turn,cardWork:[]}, read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const request = JSON.parse(String(init?.body));
      assert.equal(request.response_format.json_schema.name,"companion_wording_feedback");
      prompt = request.messages[0].content;
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply:++attempts === 1 ? 'В слове «вечером» опечатка.' : answer,notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.equal(attempts,2);
  assert.match(prompt,/как звучит предложенный вариант/u);
  assert.doesNotMatch(prompt,/Выдай только сам текст|Напиши готовый текст/u);
  assert.equal(result.reply,answer);
});

test("the mixed writer gets one task, with no late invitation to violate a question boundary", async () => {
  const contrast = ["Дети в восторге", "мне грустно"];
  const message = contrast.join(", а ");
  const answer = "Мне жаль, что тебе сейчас так тяжело.";
  let calls = 0;
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
    context:{sharedMoment:"mixed",contrast,cardWork:[],
      authorTurn:{episodeStyle:"default",noQuestions:true,need:"connect",moment:"mixed"}},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      calls++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name,"companion_mixed_moment");
      assert.deepEqual(JSON.parse(body.messages[1].content).contrast,contrast);
      assert.match(body.messages[0].content,/без вопроса/u);
      assert.doesNotMatch(body.messages[0].content,/спроси прямо о событии|Уточни только если/u);
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        move:"respond",alreadyHeard:message,ownJoy:"others",reply:answer,notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.equal(result.reply,answer);
  assert.equal(calls,1);
});

test("the other side of a disclosure can arrive one turn later, never from assistant speech", async () => {
  const earlier = "Я уезжаю в столицу";
  const text = "А папа не пришёл проводить";
  const run = (user:string, reply:string) => planCardWork({ text, recent:[{user,reply}], at:"2026-12-14",messageId:7 },
    {apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
      choices:[{finish_reason:"stop",message:{content:JSON.stringify({ moves:[],ending:"open", need:{kind:"connect",quote:text},
        sharedMoment:{kind:"mixed",quote:text}, concernRelation:"different_reactions",currentConcerns:[earlier,text] })}}]})});
  const followup = await run(earlier,"Поздравляю!");
  assert.equal(followup.sharedMoment,"different_reactions");
  assert.equal(followup.contrast,undefined);
  assert.equal((await run("Составь сообщение",earlier)).sharedMoment,undefined);
});

test("a new disclosure after a decision takes precedence over a parting wish", () => {
  const prior = {previousReply:"Что ты решила?", plan:{need:"connect" as const}};
  assert.equal(planConversationTurn({...prior,text:"Я решила уехать."}).selfDirected,true);
  assert.equal(planConversationTurn({...prior,text:"Я решила уехать. Мне до слёз жаль бросать хор."}).selfDirected,undefined);
});

test("a hypothetical question keeps the actual speaker separate and respects listening", () => {
  const ordinary = withTrialInquiry(personalAnswerFormat);
  const fields = (hypothetical:boolean, witness=false) => JSON.parse(JSON.stringify(
    withConversationFocus(ordinary, true, witness, false, hypothetical).json_schema.schema
  ));
  const base = fields(false);
  const scoped = fields(true);
  assert.deepEqual(scoped.required, base.required);
  assert.deepEqual(scoped.properties.respondTo.required, ["real", "imagined", "unknown"]);
  assert.deepEqual(scoped.properties.move, base.properties.move);
  assert.deepEqual(scoped.properties.reply, base.properties.reply);
  assert.ok(Array.isArray(fields(true,true).properties.respondTo.enum));
  assert.ok(Array.isArray(fields(false).properties.respondTo.enum));
});

test("a grounded cue for an easy opening never replaces an explicit task or starts a method", async () => {
  for (const [text,kind,expected] of [
    ["Не знаю, о чём поболтать", "chat", true],
    ["Не знаю, как вернуть долг. Помоги", "act", false],
    ["Не знаю, отчего бывает грустно", "explain", false],
    ["Не знаю, что написать?", "connect", false],
    ["Хочу поболтать", "chat", false],
  ] as const) {
    const plan = await planCardWork({text, recent:[], messageId:1, at:"2026-12-30"},
      {apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
        choices:[{finish_reason:"stop", message:{content:JSON.stringify({moves:[], ending:"open",
          need:{kind,quote:text},newCard:{card:"little-to-say",quote:"Не знаю"}})}}]})});
    assert.equal(!!plan.lowEffortOpening,expected,text);
    assert.deepEqual(plan.changes,[]);
    assert.deepEqual(plan.cues,[]);
  }
});

test("a new difficulty can survive an open suggestion without promoting it to an agreement", async () => {
  const saved = process.env.COMPANION_NEED_FIRST;
  const scope = process.env.COMPANION_NEED_SCOPE;
  process.env.COMPANION_NEED_FIRST = "1";
  delete process.env.COMPANION_NEED_SCOPE;
  try {
    const suggestion = "Можно встретиться в выходные.";
    const wish = "Хочу увидеться с ребятами";
    const barrier = "мне даже одеться тяжело";
    for (const [quote,need,state,limit,expected] of [
      [barrier,"connect","open",false,true],
      [wish,"connect","open",false,false],
      [barrier,"witness","open",false,false],
      [barrier,"connect","chosen",false,true],
      [barrier,"connect","chosen",true,false],
    ] as const) {
      if (limit) process.env.COMPANION_NEED_SCOPE = "constraint";
      const decision = state === "chosen" ? "Встречусь в выходные" : "";
      const text = (decision || wish) + ", только " + barrier;
      const plan = await planCardWork({ text, recent:[{user:"Давно не видел друзей", reply:suggestion}],messageId:5,at:"2026-12-30" },
        {apiKey:"test",base:"https://example.test",model:"test",request:async()=> Response.json({
          choices:[{finish_reason:"stop",message:{content:JSON.stringify({moves:[],ending:"open",need:{kind:need,quote:barrier},
            blockedGoal:{kind:"capacity",quote:barrier,point:"start"},
            afterSuggestion:{suggestion,state,decision,fresh:barrier},
            sharedMoment:{kind:"mixed",attention:"stay",quote},
            concernRelation:"contrast",currentConcerns:[decision || wish,barrier]})}}]})});
      assert.equal(plan.capacityFocus, expected ? barrier : undefined);
      assert.ok(!plan.decidedSuggestion);
      assert.equal(plan.blockedGoal,undefined);
      assert.equal(plan.obstacleQuote,undefined);
      if (expected) assert.equal(decision ? plan.replyFocus : plan.mixedFocus?.quote,barrier);
    }
  } finally {
    if (scope === undefined) delete process.env.COMPANION_NEED_SCOPE;
    else process.env.COMPANION_NEED_SCOPE = scope;
    if (saved === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = saved;
  }
});

test("overlapping refusal and concern labels never erase a separate feeling", async () => {
  const suggestion = "Можно обменяться билетами.";
  const decision = "Меняться не буду.";
  const feeling = "Мне всё ещё неловко.";
  const fresh = "За меня уже заплатили";
  for (const first of [feeling,decision+" "+feeling,"Не буду меняться, мне стыдно."]) {
    const declined = first === feeling ? decision : first;
    const plan = await planCardWork({ text: [declined,first === feeling ? feeling : "",fresh].join(" "),
      recent:[{user:"У меня лишний билет",reply:suggestion}],messageId:4,at:"2026-12-14" },
      {apiKey:"test",base:"https://example.test",model:"test",request:async()=> Response.json({
        choices:[{finish_reason:"stop",message:{content:JSON.stringify({moves:[],need:{kind:"connect",quote:fresh},
          afterSuggestion:{suggestion,state:"declined",decision:declined,fresh},
          concernRelation:"separate",currentConcerns:[first,fresh]})}}]})});
    assert.equal(plan.replyFocus,fresh);
    assert.deepEqual(plan.currentConcerns,[first,fresh]);
  }
});

test("a refusal can stay implicit while the other concern reaches the chat", async () => {
  const decision = "Нет, менять не буду.";
  const fresh = "Очень жаль, что мы не увидимся.";
  const answer = "Мне жаль, что встреча сорвалась.";
  const calls:string[] = [];
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message:decision+" "+fresh,
    context:{currentConcerns:[decision,fresh],proposal:{state:"declined",quote:decision},cardWork:[]},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      calls.push(JSON.parse(String(init?.body)).response_format.json_schema.name);
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply:"",secondPart:answer,notes:[],usedCards:[]})}}]});
    }});
  assert.deepEqual(calls,["companion_two_concerns"]);
  assert.equal(result.reply,answer);
});

test("card explanations survive recap and generic opener filters without another generation", async () => {
  const message = "Я боюсь выходить на улицу после переезда. Почему?";
  const recent = [{user:"Я в новом городе",reply:"Как прошёл переезд?"}];
  const answer = "Похоже, резкая перемена усилила тревогу.";
  let calls = 0;
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
    previousReply:recent[0].reply,previousMessage:recent[0].user,
    context:{recent,authorTurn:planConversationTurn({text:message,plan:{need:"explore"}}), cardWork:[
      {action:"use",card:"changed-life",phase:"clarify",title:"Перемены",guide:"Помоги",goal:"Понимание",known:[]}]},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      calls++;
      assert.equal(JSON.parse(String(init?.body)).response_format.json_schema.name,"companion_card_turn");
      return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
        reply:"",nextTurn:answer,move:"explain",recapOpening:answer,notes:[],usedCards:["changed-life"]})}}]});
    }});
  assert.equal(calls,1);
  assert.equal(result.reply,answer);
});

test("interest in an unfolding story respects explicit listening, pauses and no questions", () => {
  const follow = { text:"Они вообще ничего мне не сказали", previousReply:"Как обидно.", plan:{need:"witness" as const} };
  const turn = planConversationTurn(follow);
  assert.equal(turn.need,"connect");
  assert.equal(turn.witnessReply,true);
  assert.equal(planConversationTurn({...follow, plan:{need:"connect"}}).witnessReply, undefined);
  assert.equal(turn.step,undefined);
  assert.equal(planConversationTurn({...follow,newEpisode:true}).step,"listen");
  assert.equal(planConversationTurn({...follow,style:"no_advice"}).step,"listen");
  assert.equal(planConversationTurn({...follow,intent:"listen"}).step,"listen");
  assert.equal(planConversationTurn({...follow,text:"только без вопросов"}).noQuestions,true);
  assert.notEqual(planConversationTurn({...follow,previousReply:"Они знали?"}).direction,turn.direction);
});

test("a closing recap needs an exact separate sentence, user evidence and an independent contribution", () => {
  const sources = ["В прошлый раз подменила её и потом весь вечер плакала."];
  const lead = "Благодарность не обязывает соглашаться на каждую просьбу.";
  const end = "В прошлый раз тебе пришлось тяжело после подмены.";
  assert.equal(omitRecapTail(lead+" "+end,end,sources),lead);
  assert.equal(omitRecapTail(lead+" "+end,"тяжело после подмены.",sources),lead+" "+end);
  assert.equal(omitRecapTail(lead+" "+end,end,["Я ничего не говорила"]),lead+" "+end);
  assert.equal(omitRecapTail(end,end,sources),end);
  const question = "А что в прошлый раз произошло?";
  assert.equal(omitRecapTail(lead+" "+question,question,sources),lead+" "+question);
});

test("notice repeated condolences even when the previous one came at the end", () => {
  const prior = "Как больно. Мне очень жаль, что тебе приходится через это проходить.";
  assert(repeatsReassurance("Это, наверное, особенно больно. Мне очень жаль.",prior));
  assert(!repeatsReassurance("А он что-нибудь ещё сказал?",prior));
  assert(!repeatsReassurance("Мне очень жаль.", "Расскажи."));
});

test("rephrased action and consequence trigger a single rewrite on the same task", async () => {
  const message = "я в прошлый раз уступила. потом злилась на всех две недели";
  const repeat = "Тогда уступить для тебя обошлось дорого: две недели злости на всех.";
  assert(restatesOutcome(repeat,message));
  const lead = "Похоже, в прошлый раз уступка обошлась тебе дорого.";
  const followUp = "Что тогда повлияло на твоё решение?";
  assert.equal(omitOutcomeBeforeQuestion(lead+" "+followUp,message,true),followUp);
  for (const prefix of ["Мне очень жаль.", "Ты вправе решить сама.", "Если есть риск, сначала обратись за помощью.", "Ты сейчас в безопасности?"]) {
    assert.equal(omitOutcomeBeforeQuestion(prefix+" "+followUp,message,true),prefix+" "+followUp);
  }
  assert(restatesOutcome("Прошлый опыт даёт важный ориентир: согласие из уступчивости не принесло тебе покоя, а оставило злость на две недели.",message));
  assert(restatesOutcome("Столько сил ушло на переезд — три дня в слезах.", "Я потратила кучу сил на переезд и плакала три дня"));
  assert(!restatesOutcome("Можно уточнить срок: две недели на всё или на каждый этап?",message));
  assert(!restatesOutcome("Уступить тогда не значит соглашаться сейчас.",message));
  assert(!restatesOutcome("Я бы разделила две вещи: кто решает и кто платит.",message));
  const previousReply = "Хочешь подумать вместе?";
  const answer = "А что в прошлый раз помешало тебе отказаться?";
  let calls = 0;
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
    context:{recent:[{user:"Я хочу поехать одна",reply:previousReply}],
      authorTurn:planConversationTurn({text:message,previousReply,plan:{need:"explore"}})},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name,"companion_follow_through");
      if (++calls === 2) assert.match(body.messages[0].content,/Начни сразу с нового/);
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply:calls === 1 ? repeat+" Давай разберёмся, чего тебе хочется." : answer,notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.equal(calls,2);
  assert.equal(result.reply,answer);
});

test("when the planner abstains, preserve the question without the redundant preamble", async () => {
  const message = "я уже один раз согласилась, потом всю неделю перед выступлением не спала";
  const previousReply = "Вот это поворот.";
  const question = "Ты уже согласилась на соло в этот раз?";
  const recap = "Неделя без сна перед выступлением – правда тяжёлая цена.";
  const insight = "Если с составом сложно, решение всё равно за тобой.";
  for (const [first, marked, expected, move] of [
    [recap, null, question],
    ["Ты уже однажды согласилась на выступление.", "Ты уже однажды согласилась на выступление.", question],
    ["Тебе уже пришлось тяжело.", "Тебе уже пришлось тяжело.", "Тебе уже пришлось тяжело. "+question],
    [insight, "Не совпадает.", insight+" "+question],
    ["Всю неделю ты переживала перед выступлением.", null, question, "question"],
    [insight, insight, insight+" "+question, "question"],
  ] as const) {
    let calls = 0;
    const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
      context:{recent:[{user:"В хоре зовут петь соло",reply:previousReply}],
        authorTurn:planConversationTurn({text:message,previousReply})},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        calls++;
        const body = JSON.parse(String(init?.body));
        assert.equal(body.response_format.json_schema.name,"companion_follow_through");
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          move,reply:first+" "+question,recapOpening:marked,notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.equal(calls,1);
    assert.equal(result.reply,expected);
  }
});

test("when a suggestion ends in a question, feedback alone does not authorise a script", async () => {
  const message = "Вроде разумно";
  const previousReply = "Можно сначала узнать про перенос. Ты знаешь какие там условия?";
  let calls = 0;
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
    previousMessage:"Я хотела перенести встречу",
    context:{recent:[{user:"Я хотела перенести встречу",reply:previousReply}],cardWork:[],
      authorTurn:planConversationTurn({text:message,previousReply})},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name,"companion_follow_through");
      const reply = ++calls === 1 ? "Тогда начни с вопроса: «Я могу перенести встречу?»" : "Рада, если пригодится.";
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply,notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.equal(calls,2);
  assert.equal(result.reply,"Рада, если пригодится.");
});

test("an answer to an open question is not a correction of an invented claim", async () => {
  const message = "нет, он не просил. я сама так решила";
  for (const [previousReply,disputedClaim,isCorrection,inquiry] of [
    ["Он просил тебя об этом, или ты сама решила?",undefined,false,true],
    ["Он просил тебя об этом?",undefined,false],
    ["Он просил тебя об этом?","Он просил тебя об этом?",true],
    // The writer checks whether an alleged premise was really an assertion.
    ["Он просил тебя об этом, или ты сама решила?","Он просил тебя об этом",true],
    ["Почему он просил тебя об этом, или тебе пока неясно?","Почему он просил тебя об этом",true],
  ] as const) {
    const authorTurn = planConversationTurn({text:message,previousReply,
      ...(inquiry ? {plan:{need:"explore" as const}} : {intent:"clarification" as const})});
    const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
      context:{recent:[{user:"Я должна помочь",reply:previousReply}],cardWork:[],authorTurn,
        clarifiesFacts:!inquiry,disputedClaim},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        const body = JSON.parse(String(init?.body));
        if (inquiry) assert.match(body.messages[0].content,/поменяться ролями/);
        assert.equal(body.response_format.json_schema.name,isCorrection ? "companion_clarification" : "companion_follow_through");
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          previousClaim:null,acknowledgment:"Я неправильно поняла.",reply:"А от него ты бы такого ждала?",notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.equal(result.reply,"А от него ты бы такого ждала?");
  }
});

test("an informal continuation must pass card review and cannot silently start a thread", async () => {
  const text = "Захожу проверить снова, хотя минуту назад всё было в порядке";
  const card = "cbt-reassurance-loop";
  for (const approved of [true, false]) {
    let calls = 0;
    const plan = await planCardWork({ text, recent: [{user:"Проверяю всё по три раза",reply:"А потом?"}],
      at: "2026-12-10", messageId: 7 }, { apiKey:"test", model:"test", base:"https://example.test", request:async () => {
      const data = calls++ === 0 ? { ending:"open", moves:[{ action:"step", id:"", caseId:"new", card, phase:"work", quote:text }] }
        : { approved: approved ? [card] : [] };
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(data)}}]});
    } });
    assert.equal(calls, 2);
    assert.deepEqual(plan.cues.map(c => c.action), approved ? ["use"] : []);
    assert.deepEqual(plan.changes, []);
  }
});

test("only an approved, grounded exploration carries a working hypothesis into this turn", async () => {
  const text = "После каждой встречи до ночи вспоминаю свои слова";
  const card = "rumination", focus = "Что именно возвращается после встречи?";
  for (const [kind, quote, approved, pass] of [
    ["explore",text,true,true], ["act",text,true,false], ["steady",text,true,false],
    ["explore","Придуманное объяснение",true,false], ["explore",text,false,false],
  ] as const) {
    let calls = 0;
    const plan = await planCardWork({ text, recent:[], at:"2026-12-10", messageId:7 }, {
      apiKey:"test", model:"test", base:"https://example.test", request:async () => {
        const data = calls++ === 0 ? { need:{kind,quote}, ending:"open",
          moves:[{action:"start",id:"",caseId:"new",card,phase:"clarify",quote:text,focus}] }
          : {approved:approved ? [card] : []};
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(data)}}]});
      }
    });
    assert.equal(calls,2);
    assert.deepEqual(plan.inquiry, pass ? {card, quote:text, hypothesis:focus, discovery:false} : undefined);
    assert.equal(planConversationTurn({text,plan}).inquiry,plan.inquiry);
    assert.equal(planConversationTurn({text,plan,intent:"listen"}).inquiry,undefined);
    assert.equal(planConversationTurn({text,plan,style:"no_advice"}).inquiry,undefined);
    assert.equal(planConversationTurn({text:"Теперь про другое",plan}).inquiry,undefined);
  }
});

test("the writer distinguishes a tentative inquiry from help now and a closing trial", async () => {
  const message = "Замечаю, что после каждого спора я целый вечер мысленно оправдываюсь";
  const card = "rumination", protocol = cardProtocols[card];
  const inquiry = {card, quote:message, hypothesis:"Понять момент перехода к оправданиям", discovery:true};
  for (const remaining of [9,3,2,1]) {
    const prompts: string[] = [];
    await askCompanion({ apiKey:"test",base:"https://example.test",remaining,message,
      context:{ authorTurn:{episodeStyle:"default",noQuestions:false,need:"explore",inquiry,blockedGoal:"loop"},
        cardWork:[{action:"start",opening:true,card,phase:"clarify",title:protocol.title,
          guide:protocol.clarify,goal:protocol.finish,known:[]}] },
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        const body = JSON.parse(String(init?.body));
        prompts.push(JSON.stringify(body.messages));
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          move:"response",nextTurn:"Какой ответ ты всё ещё ищешь?",reply:"Вспомни, что именно тебе хотелось отстоять. Если появился конкретный вопрос, запиши его на завтра.",openNeed:null,takeaway:null,notes:[],usedCards:[card]})}}]});
      }});
    assert.ok(prompts.length);
    assert.equal(prompts[0].includes(inquiry.hypothesis),remaining > 1);
    assert.equal(prompts[0].includes("До конца разговора мало времени"), remaining === 2 || remaining === 3);
    assert.doesNotMatch(prompts[0],/Человеку сейчас что-то мешает/);
  }
});

test("a clarification may connect one observation to one question without echoing the opening", async () => {
  const message = "Замечаю, что после каждого спора я целый вечер мысленно оправдываюсь";
  const card = "rumination", protocol = cardProtocols[card];
  const inquiry = {card, quote:message, hypothesis:"Понять момент перехода к оправданиям", discovery:true};
  const line = "Иногда мы продолжаем спор, чтобы вернуть себе последнее слово. Что тебе особенно важно донести?";
  for (const invalid of [false,true]) {
    let calls = 0;
    const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply:"Я слушаю.",
      context:{ authorTurn:{episodeStyle:"default",noQuestions:false,need:"explore",inquiry},
        cardWork:[{action:"start",opening:true,card,phase:"clarify",title:protocol.title,
          guide:protocol.clarify,goal:protocol.finish,known:[]}] },
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        assert.ok(JSON.parse(String(init?.body)).response_format.json_schema.schema.properties.askNow);
        calls++;
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          move:"question",shortReaction:null,nextTurn:"",askNow:invalid && calls === 1 ?
            "Ты о чём думаешь? Как часто это бывает?" : line,notes:[],usedCards:[card]})}}]});
      }});
    assert.equal(result.reply,line);
    assert.equal(calls,invalid ? 2 : 1);
  }
});

test("a guess of high distress alone does not prescribe an exercise", () => {
  const turn = planConversationTurn({text: "Мне тревожно за результат", plan:{ need: "steady" }});
  assert.match(turn.direction ?? "", /Одного тревожного ожидания недостаточно/);
  const boundary = planConversationTurn({text: "Просто выслушай", intent:"listen", plan:{ need:"steady" }});
  assert.equal(boundary.step, "listen");
  assert.equal(boundary.direction, undefined);
});

test("an unsupported need has no mandate", async () => {
  const result = await planCardWork({ text: "Сегодня тяжело", messageId: 8, at: "2026-12-10", recent: [] },
    { apiKey: "test", base: "https://example.test", model: "test", request: async () => Response.json({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ need:{kind:"write", quote:"пришли текст"}, moves:[] }) } }],
    }) });
  assert.equal(result.need, undefined);
});

test("two parallel concerns keep evidence but only the addressed one records delivery", () => {
  const quotes = ["Проверяю почту.", "Стыдно, что жду."];
  const cards = ["cbt-reassurance-loop", "shame-after-admission"];
  const plan = resolveCardWork({ text: quotes.join(" "), messageId: 8, at: "2026-12-10", recent: [] },
    cards.map((card, i) => ({ action: "start", card, quote: quotes[i], phase: "work", focus: "new", caseId: "new" })));
  const reply = "За что себя ругаешь?";
  const stored = commitCardWork([], plan, reply, [cards[1]]);
  assert.equal(stored.length, 2);
  assert.equal(stored[0].step, "clarify");
  assert.equal(stored[0].lastReply, undefined);
  assert.equal(stored[0].pendingFocus, undefined);
  assert.equal(stored[0].origin.quote, quotes[0]);
  assert.equal(stored[1].lastReply, reply);
  assert.equal(stored[1].step, "work");
  assert.deepEqual(commitCardWork(stored, plan, reply, [cards[0]]), stored);
  assert(commitCardWork([], plan, reply, []).every(t => !t.lastReply));
});

test("a trial belongs to a single concern, not to the suggestion or the entire episode", () => {
  const tried = "Я отключила уведомления, стало только хуже.";
  const shame = "Стыдно, что жду.";
  const card = "cbt-reassurance-loop";
  const plan = resolveCardWork({ text: tried + " " + shame, messageId: 5, at: "2026-12-10", recent: [] },
    [card, "shame-after-admission"].map((id, i) => ({ action: "start", card: id, phase: "work", quote: i ? shame : tried, caseId: "new" })));
  linkCardTrial(plan, tried + " " + shame);
  assert(plan.changes.every(t => !t.trialMessageId));
  linkCardTrial(plan, tried);
  const threads = commitCardWork([], plan, "Другой ответ", ["shame-after-admission"]);
  assert.equal(threads[0].trialMessageId, 5);
  assert.equal(threads[1].trialMessageId, undefined);
  const text = "Снова хочу проверить";
  const next = resolveCardWork({ text, messageId: 7, at: "2026-12-11", recent: [], threads },
    [{action:"step", card, id:threads[0].id, caseId:threads[0].caseId, phase:"review", quote:text}]);
  assert.equal(next.cues[0].userTrial, tried);
  assert.equal(next.cues[0].earlierSuggestion, undefined);
});

test("the search corpus covers every selectable card, and local fallback and continuity remain usable", () => {
  assert.deepEqual(Object.keys(examples).sort(), Object.keys(cardProtocols).filter(id => cardProtocols[id].mode !== "guided").sort());
  assert(rankCardIds("После ночных пробуждений я разбита", "", new Set()).length > 0);
  assert.equal(rankCardIds("ага", "", new Set(["loss-memory"]))[0], "loss-memory");
  assert.equal(rankCardIds("ага", "", new Set(), new Map([["judgment", 1]]))[0], "judgment");
});

test("after two ordinary questions, keep the contribution without another prompt", async () => {
  const message = "На минуту легче, и опять страшно";
  const recent = [{user:"Жду письмо",reply:"Оно срочное?"},{user:"Нет",reply:"А что меняется после проверки?"}];
  const answer = "Если срочного ответа не требуется, можно выбрать одно время для проверки.";
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
    context:{recent, authorTurn:planConversationTurn({text:message, plan:{need:"explore"}}), cardWork:[
      {action:"use",card:"cbt-reassurance-loop",phase:"work",title:"Проверка",guide:"Помоги",goal:"Выбор",known:[]}]},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body = JSON.parse(String(init?.body));
      assert.match(body.messages[0].content,/два уточнения подряд/);
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply:"",nextTurn:answer+" Как тебе идея?",notes:[],usedCards:["cbt-reassurance-loop"]})}}]});
    }});
  assert.equal(result.reply,answer);
});

test("a good reply does not incur a model edit", async () => {
  let calls = 0;
  const draft = { reply: "Как я за вас рада! 🥳" };
  const result = await proofreadCompanionReply(draft, { apiKey: "mock", base: "https://example.test",
    defectsOnly: true, currentUtterance: "Мы выиграли чемпионат!", protectedSources: [],
    request: async () => { calls++; return Response.error(); } });
  assert.equal(calls, 0);
  assert.equal(result.reply, draft.reply);
});

test("preference for a channel does not commission a message, asking for wording does", async () => {
  for (const [text, draft, intent] of [
    ["Мне легче обсудить это письменно", false, null],
    ["Подбери слова, чтобы вежливо отказаться", true, null],
    ["Можешь подобрать слова для разговора с учителем?", true, null],
    ["Помоги сформулировать отказ от командировки", true, null],
    ["Предложите формулировку для ответа арендодателю", true, null],
    ["«Подбери слова», сказал мне коллега", false, null],
    ["Как мне ему об этом сообщить?", true, "draft"],
    ["Не могу описать, как мне сейчас страшно.", false, "draft"],
    ["Сложно объяснить, что я чувствую.", false, "draft"],
    ["Не знаю, как объяснить врачу, что меня беспокоит.", true, "draft"],
  ] as const) {
    if (!intent) assert.equal(planConversationTurn({text,style:"no_advice"}).step,draft ? "draft" : "listen");
    const plan = await planCardWork({ text, messageId: 7, at: "2026-12-15", recent: [] },
      { apiKey:"test", base:"https://example.test", model:"test", request:async()=>Response.json({
        choices:[{finish_reason:"stop", message:{content:JSON.stringify({ moves:[],
          need:{kind:"write",quote:text},authorRequest:intent ? {intent,quote:text} : null })}}]}) });
    const turn = planConversationTurn({text,plan,intent:plan.authorIntent});
    assert.equal(turn.step === "draft",draft);
    assert.equal(planConversationTurn({text,plan,intent:plan.authorIntent,style:"no_advice"}).step,draft ? "draft" : "listen");
  }
});

test("a disclosure in an answer stays personal even when the planner quotes it as a writing task", async () => {
  for (const [text,quote,intent,draft] of [
    ["Да. Хз как сказать что совсем не тянет","как сказать что совсем не тянет","draft",false],
    ["Мне трудно ему сказать об этом. Подскажи, как пережить этот страх","трудно ему сказать","draft",false],
    ["Не знаю, как ей написать. Она говорит «напиши ответ»","как ей написать","revise_draft",false],
    ["Мне стыдно рассказать об этом","стыдно рассказать","",false],
    ["Сложно объяснить. Можно пример письма директору?","пример письма директору","draft",true],
    ["Сложно объяснить. Можно пример письма директору?","Сложно объяснить. Можно пример письма директору?","draft",true],
    ["Не знаю как объяснить это. Можно оставить письмо без ответа?","Можно оставить письмо без ответа?","draft",false],
    ["Не знаю как объяснить это. Можно не говорить ни слова?","Можно не говорить ни слова?","draft",false],
    ["Мне трудно ответить. Можно пример сообщения клиенту?","Можно пример сообщения клиенту?","draft",true],
    ["Мне трудно ответить. Дай готовую фразу для него","Дай готовую фразу для него","draft",true],
    ["Стыдно сказать подруге. Как бы ты ей это написала?","Как бы ты ей это написала?","draft",true],
    ["Я боюсь сказать отцу. Можешь написать ему пару строк?","Можешь написать ему пару строк?","draft",true],
    ["Я не знаю, как ему ответить. Сделай мне черновик письма","Сделай мне черновик письма","draft",true],
    ["Я не знаю, как ему ответить. Дай два варианта ответа","Дай два варианта ответа","draft",true],
    ["Я не знаю, как ему ответить. Можешь предложить вариант сообщения?","Можешь предложить вариант сообщения?","draft",true],
    ["Мне трудно объяснить отказ. Нужен черновик письма.","Нужен черновик письма","draft",true],
    ["Боюсь сказать, что ухожу. Замени „сегодня“ на „завтра“.","Замени „сегодня“ на „завтра“","revise_draft",true],
  ] as const) {
    const priorDraft = intent === "revise_draft";
    const recent = [{user:"У меня нет сил",reply:"Что ты замечаешь?",...(priorDraft && {authorTask:"draft" as const})}];
    const plan = await planCardWork({ text, recent, messageId:7, at:"2026-12-15" },
      { apiKey:"test", model:"test", base:"https://example.test", request:async()=>Response.json({
        choices:[{finish_reason:"stop", message:{content:JSON.stringify({ ending:"open",
          moves:[{action:"use",card:"wording",phase:"work",quote}],
          need:{kind:"write",quote}, authorRequest:intent ? {intent,quote} : null })}}]}) });
    const turn = planConversationTurn({text,plan,priorDraft,intent:plan.authorIntent,previousReply:recent[0].reply});
    assert.equal(turn.step === "draft",draft,text);
    if (!draft) {
      assert.notEqual(plan.need,"write");
      assert.ok(!plan.cues.some(c=>c.card==="wording"));
      assert.deepEqual(plan.changes,[]);
    }
  }
});

test("the trial disclosure cannot reopen a writing commission and capacity survives the follow-up format", () => {
  const personal = withConversationFocus(withTrialInquiry(followThroughFormat, undefined, false, "disclosure"),true,true);
  const fields = JSON.parse(JSON.stringify(personal.json_schema.schema.properties));
  assert.deepEqual(fields.move.enum, ["question","help","danger","stop"]);
  assert.ok(!fields.respondTo.enum.includes("action"));
  const opening = withCapacityStep(firstContactFormat(followThroughFormat,false,true));
  const fieldsOf = (format: unknown) => JSON.parse(JSON.stringify(format)).json_schema.schema.properties;
  const focused = fieldsOf(withCapacityStep(withStoryContext(focusedFeelingFormat, false)));
  assert.deepEqual(focused.contextGap.required, ["known","stillBlocked","aim","how","missing"]);
  assert.match(focused.contextGap.properties.how.description,/посильная часть stillBlocked/);
  assert.match(focused.reply.description,/При how=null.*без совета/);
  assert.match(focused.reply.description,/передай how.*aim/);
  assert.match(focused.reply.description,/по missing/);
  const trial = fieldsOf(withCapacityStep(withTrialInquiry(followThroughFormat)));
  assert.match(trial.move.description, /При help вопрос по missing помести в reply/);
  const add = fieldsOf(opening).add;
  assert.deepEqual(add.required,["known","stillBlocked","relief","how","missing"]);
  assert.match(add.properties.how.description,/без ущерба/);
  assert.match(add.properties.how.description,/повтор известного способа/);
  assert.match(add.properties.missing.description,/помогало/);
  const obstacle = fieldsOf(obstacleReplyFormat(followThroughFormat)).openPoint.properties;
  assert.match(obstacle.how.description,/how=null/);
  assert.match(obstacle.how.description,/Если просит помочь/);
  for (const [format, slot] of [
    [followThroughFormat,"openPoint"], [obstacleReplyFormat(followThroughFormat),"openPoint"],
    [obstacleReplyFormat(companionCardTurnFormat),"remaining"], [companionQuestionAnswerFormat,"stillOpen"],
  ] as const) {
    const followUp = fieldsOf(withCapacityStep(format))[slot];
    assert.deepEqual(followUp.required,["known","stillBlocked","how","missing"]);
    if (slot === "remaining") assert.match(followUp.properties.how.description,/получает желаемое/);
    else assert.deepEqual(followUp.properties.how,add.properties.how);
    assert.deepEqual(followUp.properties.missing,add.properties.missing);
    assert.match(followUp.properties.known.description,/до твоего вопроса/);
    assert.match(followUp.properties.known.description,/чужих ожиданий/);
    const quiet = fieldsOf(withCapacityStep(format, false));
    assert.deepEqual(quiet[slot].required,["known","stillBlocked","how"]);
  }
});

test("an opening about understanding keeps the ordinary choice of practical help for action requests", () => {
  const opening = (explain: boolean) => JSON.parse(JSON.stringify(
    firstContactFormat(followThroughFormat, false, false, explain).json_schema.schema.properties));
  assert.ok(!opening(true).move.enum.includes("help"));
  assert.ok(opening(true).move.enum.includes("question"));
  assert.ok(opening(true).move.enum.includes("explain"));
  assert.ok(opening(false).move.enum.includes("help"));
});

test("an inferred explanation respects a request for no questions", () => {
  const turn = planConversationTurn({text:"После экзамена не понимаю, что со мной. Без вопросов",plan:{need:"explain"}});
  assert.equal(turn.noQuestions,true);
  assert.doesNotMatch(turn.direction ?? "", /поинтересуйся|спроси|задай вопрос/iu);
});

test("capacity can deliver a useful step plus one question, respecting the trial, pacing and consent", async () => {
  const message = "Несколько недель трудно выйти из дома даже до магазина. Стыдно";
  const recent = [{user:"Мне тяжело", reply:"Что сейчас особенно трудно?"}];
  const answer = "Если есть силы, можно для начала выйти на крыльцо на минуту. Так бывало раньше?";
  for (const mode of ["open","follow","explore","listen","last","declined","no_advice"]) {
    const calls: string[] = [];
    const follow = mode === "follow" || mode === "explore";
    const both = mode === "open" || follow;
    const result = await askCompanion({ apiKey:"test",base:"https://example.test",remaining:mode === "last" ? 1 : 6,
      previousReply:follow ? recent[0].reply : undefined,
      fromIntake: mode === "open", message:mode === "declined" ? message + " Это пробовать не хочу." : message, context:{cardWork:[],
        ...(follow && {recent}),
        ...(mode === "declined" && {proposal:{state:"declined" as const, quote:"Это пробовать не хочу"}}),
        authorTurn:{episodeStyle:mode === "no_advice" ? "no_advice" : "default", noQuestions:mode === "listen",
          blockedGoal:"capacity",need:mode === "explore" ? "explore" : "connect", ...(mode === "listen" && {step:"listen" as const}) }},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        const body = JSON.parse(String(init?.body));
        calls.push(JSON.stringify(body));
        const reply = both ? answer : "Мне очень жаль, что тебе так тяжело.";
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          move:both ? "help" : "response", reply, notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.ok(calls.length);
    const fields = JSON.parse(calls[0]).response_format.json_schema.schema.properties;
    if (both) {
      if (mode === "explore") assert.equal(JSON.parse(calls[0]).reasoning.effort,"medium");
      const plan = fields.add ?? fields.openPoint ?? fields.stillOpen;
      assert.deepEqual(plan?.required,["known","stillBlocked",...(fields.add ? ["relief"] : []),"how","missing"],mode);
      assert.equal(result.reply,answer);
      assert.equal(calls.length,1);
      assert.doesNotMatch(calls[0],/дай цельный ответ без вопроса|только один конкретный вопрос, без подводки/);
    } else {
      assert.doesNotMatch(calls[0],/по missing|Выбери с учётом stillBlocked/);
    }
  }
});

test("a positive event is not evidence that an unexpected reaction is joy", async () => {
  for (const ownJoy of ["personal","unclear","others"]) {
    const message = ownJoy === "personal" ? "Я так счастлива, ключи у меня!" : "Ключи наконец у меня, а я стою в коридоре и плачу";
    const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
      context:{sharedMoment:"joy",cardWork:[],authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"joy"}},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        const body = JSON.parse(String(init?.body));
        assert.equal(body.response_format.json_schema.name,"companion_mixed_moment");
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          move:"respond",alreadyHeard:message,ownJoy,reply:ownJoy === "personal" ? "Поздравляю!" : "Как ты там?",socialSticker:"hooray",
          notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.equal(result.socialSticker,ownJoy === "personal" ? "hooray" : null);
  }
});

test("a first unread feeling asks for context without retrieving discarded practice cards", async () => {
  const message = "Посмотрела результаты и расплакалась";
  const calls: string[] = [];
  const result = await askCompanion({apiKey:"test", base:"https://example.test", knowledgeBaseId:"kb_test",
    message, context:{ sharedMoment:"unread", recent:[] }, read:raw=>JSON.parse(raw),
    request:async(url, init)=>{
      const body = JSON.parse(String(init?.body));
      calls.push(body.tools ? "tool" : String(url).endsWith("/search") ? "database" : "reply");
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        move:"respond",reply:"А что там было?",notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.deepEqual(calls, ["reply"]);
  assert.equal(result.reply, "А что там было?");
});

test("an unexplained reaction has to come from this speaker and never replaces an explicit task", async () => {
  const reaction = "рассмеялась";
  const run = (text:string, intent?:string) => planCardWork({text, recent:[],at:"2026-12-15",messageId:101},
    {apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
      choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        unexplainedReaction: reaction, sharedMoment:{kind:"joy",quote:text}, need:{kind:"connect",quote:text},
        authorRequest:intent ? {intent,quote:text} : null, concernRelation:"one_issue",
        moves:[{action:"use",card:"quiet-good-news",quote:text,phase:"work"}]})}}]})});
  const first = await run("Я увидела результат и рассмеялась");
  assert.equal(first.sharedMoment,"unread");
  assert.deepEqual(first.cues,[]);
  assert.equal((await run("Сдала и рассмеялась","continue_thought")).sharedMoment,"unread");
  for (const text of ["Я рассмеялась. Просто выслушай", "Я рассмеялась. Как так?"]) {
    const plan = await run(text);
    assert.equal(chooseSocialSticker("hooray",[],text,"",plan.sharedMoment),undefined);
  }
  assert.equal(chooseSocialSticker("heart",[],"","","mixed"),"heart");
  assert.equal(chooseSocialSticker("hooray",[],"","","joy"),"hooray");
  assert.notEqual((await run("Результат отличный!")).sharedMoment,"unread");
  assert.notEqual((await run("Он сказал «рассмеялась»")).sharedMoment,"unread");
  assert.notEqual((await run("Я рассмеялась. Помоги ответить","draft")).sharedMoment,"unread");
});

test("only feedback on a real proposal can hold a thread without advancing it", async () => {
  const suggestion = "Можно попросить коллегу подменить тебя. " + "Этот совет занимает больше одной строки. ".repeat(7).trim();
  const feedback = "Я пока только прикидываю";
  const run = (text:string,reply:string, intervening = false) => planCardWork({ text,
    recent:[{user:"Дежурю до утра",reply: reply + " Как тебе вариант?"},
      ...(intervening ? [{user:"Хорошая мысль",reply:"Здорово)"}] : [])],
    at:"2026-12-15",messageId:102 },
    {apiKey:"test",base:"https://example.test",model:"test",request:async()=>Response.json({
      choices:[{finish_reason:"stop", message:{content:JSON.stringify({ ending:"open",
        need:{kind:"connect",quote:text},answeredGoal:"Дежурю до утра",
        afterSuggestion:{suggestion,state:"open",decision:"",fresh:"",feedback},
        moves:[{action:"start",card:"waiting-news",quote:text,phase:"work",caseId:"new"}]})}}]})});
  const plan = await run(feedback,suggestion);
  assert.deepEqual(plan.proposal,{state:"open",feedbackOnly:true});
  assert.equal(plan.answeredGoal,undefined);
  assert.deepEqual(plan.changes,[]);
  assert.deepEqual((await run(feedback,suggestion,true)).proposal,plan.proposal);
  assert.equal(planConversationTurn({text:feedback,plan,previousReply:suggestion}).noQuestions,true);
  for (const other of [await run(feedback,"А как обычно проходит смена?"),
    await run(feedback+". Мне ещё страшно идти домой",suggestion)]) {
    assert.notDeepEqual(other.proposal,{state:"open",feedbackOnly:true});
  }
});

test("feedback stays a small response instead of soliciting another task", async () => {
  const message="Вроде неплохая идея";
  const previousReply="Можно посмотреть расписание после обеда.";
  const proposal = {state:"open",feedbackOnly:true} as const;
  const authorTurn=planConversationTurn({text:message,previousReply,plan:{proposal}});
  let seen = "";
  const result=await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
    context:{proposal,authorTurn,recent:[{user:"Я сомневаюсь",reply:previousReply}],cardWork:[]},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      seen=body.response_format.json_schema.name;
      assert.doesNotMatch(body.messages[0].content,/unresolvedUserConcern|Уточни, что мешает/u);
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply:"Рада, если пригодится)",notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.equal(seen,"companion_feedback");
  assert.equal(result.reply,"Рада, если пригодится)");
});
