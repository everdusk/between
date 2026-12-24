import assert from "node:assert/strict";
import { test } from "node:test";
import { commitCardWork, planCardWork, resolveCardWork } from "./companion-card-work";
import { applyReflectionTurn, reachableThoughtStep, reflectionContext } from "./companion-flow";
import { askCompanion } from "./companion-model";
import { personalReactions } from "./companion-reply";
import { planConversationTurn } from "./companion-turn";

const at = "2026-12-14T06:00:00Z";
const flowId = "flow-thought-record";
const origin = "Хочу разобрать мысль по КПТ. Я сдала проект и решила, что всё испортила.";
const reply = "Что говорит против этого вывода?";
const recent = [{ user: origin, reply, at, messageId: 1 }];
const active = applyReflectionTurn([], { action: "begin", flowId, step: "evidence", quote: origin },
  { text: origin, reply, at, messageId: 1 }).threads;

function planner(result: object) {
  return { apiKey: "test", base: "https://example.test", model: "test",
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }] }) };
}

test("a mixed feeling can supply the next piece of evidence in an active thought record", async () => {
  const first = "Мне приятно, что проект приняли";
  const second = "за ошибки всё ещё стыдно";
  const text = first + ", но " + second + ".";
  const plan = await planCardWork({ text, recent, at, messageId: 2, threads: active, linkedFlow: active[0].id, guidedMethod: flowId },
    planner({ moves: [], ending: "open", need: { kind: "witness", quote: second },
      concernRelation: "contrast", currentConcerns: [first, second], sharedMoment: { kind: "mixed", quote: first },
      thoughtEvidence: { counterexample: "проект приняли" } }));
  assert.equal(plan.sharedMoment, undefined);
  assert.equal(plan.thoughtQuote, "проект приняли");
  const turn = planConversationTurn({ text, plan, previousReply: reply, continuingThought: true,
    thoughtStep: reachableThoughtStep(plan.thoughtStep, active[0].step) });
  assert.equal(turn.step, "explore");
  assert.equal(turn.thoughtStep, "alternative");
});

test("a mixed answer keeps an active card and advances only a delivered intervention", async () => {
  const user = "Мне страшно показывать работы коллегам.";
  const previousReply = "Чего ты ждёшь от них?";
  const history = [{ user, reply: previousReply, messageId: 1, at }];
  const card = "judgment";
  const threads = resolveCardWork({ text: user, recent: [], messageId: 1, at },
    [{ action: "start", card, phase: "clarify", quote: user }]).changes;
  const first = "Я рада, что меня позвали";
  const second = "боюсь, что меня высмеют";
  const text = first + ", но " + second + ".";
  const plan = await planCardWork({ text, recent: history, at, messageId: 2, threads }, planner({
    moves: [{ action: "step", card, id: threads[0].id, phase: "work", quote: second }],
    ending: "open", need: { kind: "connect", quote: first }, concernRelation: "contrast", currentConcerns: [first, second],
  }));
  const authorTurn = planConversationTurn({ text, plan, previousReply });
  assert.equal(authorTurn.moment, undefined);
  assert.equal(plan.cues[0]?.action, "step");
  assert.ok(plan.cues[0]?.known.includes(user));
  const answer = "Кто-то из коллег уже так реагировал на твои работы?";
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message: text, previousReply,
    context: { recent: history, authorTurn, cardWork: plan.cues }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name, "companion_card_turn");
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "", nextTurn: answer, move: "question", notes: [], usedCards: [card] }) } }] });
    } });
  assert.equal(result.reply, answer);
  assert.equal(commitCardWork(threads, plan, result.reply, [])[0].step, "clarify");
  assert.equal(commitCardWork(threads, plan, result.reply, result.usedCards)[0].step, "work");
});

test("switching topics pauses just the current case even when the planner succeeds", async () => {
  for (const text of ["Давай сменим тему", "Давай о другом", "Другая тема: тревожусь из-за экзамена"]) {
    const sibling = { ...active[0], id: "1:judgment", caseId: active[0].id, flowId: "judgment", step: "work" };
    const other = { ...sibling, id: "0:judgment", caseId: "case-0", lastMessageId: 0 };
    const threads = [active[0], sibling, other];
    const plan = await planCardWork({ text, recent, at, messageId: 2, threads, linkedFlow: active[0].id, guidedMethod: flowId },
      planner({ ending: "stop", moves: [{ action: "pause_case", id: active[0].id, caseId: active[0].id, quote: text }] }));
    assert.equal(plan.continuity, "new");
    assert.deepEqual(plan.cues, []);
    assert.deepEqual(commitCardWork(threads, plan).map(t => [t.status, t.step]),
      [["paused", "evidence"], ["paused", "work"], ["active", "work"]]);
  }
});

test("an explicit return after listening reopens the saved step, a fresh boundary still wins", () => {
  const pause = "Хочу просто выговориться.";
  const paused = applyReflectionTurn(active, undefined,
    { text: pause, reply: "Слушаю.", at, messageId: 2, linkedMessageId: 1 }).threads;
  assert.equal(paused[0].status, "paused");
  const style = planConversationTurn({ text: pause, intent: "listen", continuingThought: true, stopping: true }).episodeStyle;
  assert.equal(style, "no_advice");
  const text = "Давай вернёмся к мысли. Меня похвалили за проект.";
  const input = { text, at, messageId: 4, threads: paused,
    recent: [{ user: pause, reply: "Слушаю.", messageId: 2 }, { user: "Тут ещё дождь пошёл.", reply: "Вот ещё!", messageId: 3 }] };
  const move = { action: "resume", card: flowId, id: paused[0].id, phase: "work", quote: "Давай вернёмся к мысли." };
  const plan = resolveCardWork(input, [move]);
  assert.equal(plan.cues[0]?.action, "resume");
  assert.equal(reflectionContext(paused, text, 3)?.linkedId, undefined);
  for (const intent of [undefined, "continue_thought"] as const) {
    const turn = planConversationTurn({ text, plan: { ...plan, need: "explore" }, style, intent, previousReply: "Вот ещё!" });
    assert.equal(turn.step, "explore");
    assert.equal(turn.episodeStyle, "no_advice");
  }
  const resumed = commitCardWork(paused, plan, reply, [flowId]);
  assert.deepEqual(resumed.map(t => [t.id, t.status, t.step]), [[active[0].id, "active", "evidence"]]);
  const refusal = "Нет, пока просто выслушай меня.";
  const mistaken = resolveCardWork({ ...input, text: refusal }, [{ ...move, quote: refusal }]);
  assert.notEqual(mistaken.cues[0]?.action, "resume");
  assert.equal(planConversationTurn({ text: refusal, plan, style, intent: "listen" }).step, "listen");
});

test("consent to resume belongs to the last invitation and cannot be inferred from a deferral", () => {
  const paused = applyReflectionTurn(active, undefined,
    { text: "Давай потом.", reply: "Хорошо.", at, messageId: 2, linkedMessageId: 1 }).threads;
  const cue = { card: flowId, id: paused[0].id, phase: "work" };
  const update = "Я снова думаю о проекте.";
  const invite = resolveCardWork({ text: update, recent: [], threads: paused, at, messageId: 3 },
    [{ ...cue, action: "invite", quote: update }]);
  const threads = commitCardWork(paused, invite, "Хочешь вернуться к разбору?");
  const action = (text: string, previous = 3) => resolveCardWork({
    text, at, messageId: previous + 1, threads,
    recent: [{ user: update, reply: previous === 3 ? "Хочешь вернуться к разбору?" : "Хочешь чаю?", messageId: previous }],
  }, [{ ...cue, action: "resume", quote: text }]).cues[0]?.action;
  assert.equal(action("Да, давай."), "resume");
  assert.notEqual(action("Да, давай.", 4), "resume");
  assert.notEqual(action("Давай вернёмся завтра."), "resume");
  assert.notEqual(action("Не хочу продолжать."), "resume");
  for (const line of ["Давай вернёмся завтра.", "Давай вернёмся к мысли завтра.", "Продолжим обсуждение позже.",
    "Да, давай продолжим завтра", "Хочу вернуться к этому позже", "Давай поговорим об этом позже", "Не хочу возвращаться к этой теме", "Я хочу вернуть деньги"]) {
    assert.notEqual(action(line), "resume");
    const mistaken = applyReflectionTurn(threads, { action: "step", id: paused[0].id, step: "alternative", quote: line },
      { text: line, reply, at, messageId: 4 });
    assert.equal(mistaken.threads[0].status, "paused");
  }
  assert.equal(action("Давай вернёмся к мысли, мне надо разобраться."), "resume");
  assert.equal(action("Давай продолжим, не хочу потерять работу."), "resume");
  assert.equal(action("Хочу разобрать ту же мысль по КПТ", 4), "resume");
  assert.equal(action("Помоги разобраться в той ссоре", 4), "resume");
  const relief = "Мне стало спокойнее";
  const mistakenOutcome = applyReflectionTurn(threads, {
    action: "step", id: paused[0].id, step:"alternative", quote:relief, resultKind:"outcome"
  }, {text:relief, reply, at, messageId:5});
  assert.equal(mistakenOutcome.threads[0].status,"paused");
  assert.equal(action("Вернёмся к завтрашней встрече."), "resume");
  assert.notEqual(action("Если вернёмся к той ссоре, мне будет больно."), "resume");
  assert.notEqual(action("Она сказала «давай вернёмся к мысли»."), "resume");
  for (const line of ["Тебе было обидно?", "Я тебя слушаю.", "Хочешь вернуть деньги?", "Ты хочешь вернуться домой?", ""]) {
    const noOffer = commitCardWork(paused, invite, line, []);
    assert.ok(!noOffer[0].resumeOffer);
    const plan = resolveCardWork({ text: "Да", at, messageId: 4, threads: noOffer,
      recent: [{user: update, reply: line, messageId: 3}] }, [{ ...cue, action:"resume", quote:"Да" }]);
    assert.ok(!plan.cues.some(c => c.action === "resume"));
  }
  const offered = resolveCardWork({ text: "Да", at, messageId: 4, threads,
    recent: [{user: update, reply:"Хочешь вернуться к разбору?", messageId:3}] },
    [{ ...cue, action:"resume", quote:"Да" }]);
  const missed = commitCardWork(threads, offered, "Тебе было обидно?", []);
  assert.equal(missed[0].status, "paused");
  assert.ok(!missed[0].resumeOffer);
});

test("resuming a side issue cannot cost a thought record its next step", () => {
  const cue = { card:"judgment", action:"resume" as const, phase:"work" as const,
    title:"", guide:"", goal:"", known:[] };
  const turn = planConversationTurn({text:"Давай продолжим. Проект всё-таки приняли.",
    continuingThought:true, thoughtStep:"alternative", plan:{cues:[cue], need:"explore"}});
  assert.equal(turn.step, "explore");
  assert.equal(turn.thoughtStep, "alternative");
});

test("a request for no questions also covers offers generated after the reply", () => {
  for (const text of ["Не хочу вообще это разбирать. Даже вопросов не надо.", "Вопросов сейчас не нужно."]) {
    const turn = planConversationTurn({text, style: "no_advice", intent: "listen", plan: {need:"witness"}});
    assert.equal(turn.noQuestions, true);
    assert.equal(turn.step, "listen");
  }
  assert.equal(planConversationTurn({text:"Она ответила «без вопросов» и пошла дальше."}).noQuestions, false);
});

test("the focus belongs to the speaker, not the mere presence of two emotions", async () => {
  const prior = [{user:"Мне предложили стажировку.",reply:"Очень за тебя рада!",at,messageId:1}];
  const parts = ["Я рада", "до сих пор боюсь туда идти"];
  const run = (attention:string, quote:string, extra = "") => {
    const text = parts.join(", но ") + "." + extra;
    return planCardWork({text, recent:prior, at, messageId:2}, planner({
      need:{kind:"connect",quote:parts[0]}, moves:[], ending:"open",
      currentConcerns:parts, concernRelation:"contrast", sharedMoment:{kind:"mixed",attention,quote},
    }));
  };
  for (const [mode, quote, extra] of [
    ["stay",parts[1],""], ["doubt","странно"," Как-то странно."],
  ]) {
    const plan = await run(mode,quote,extra);
    assert.deepEqual(plan.mixedFocus,{kind:mode,quote});
    const message = parts.join(", но ") + "." + extra;
    const authorTurn = planConversationTurn({text:message,plan,previousReply:prior[0].reply});
    const answer = mode === "stay" ? "А что там больше всего пугает?" : "Даже желанные перемены могут пугать своей неизвестностью.";
    let calls = 0;
    const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply:prior[0].reply,
      context:{authorTurn,sharedMoment:authorTurn.moment,mixedFocus:plan.mixedFocus,
        contrast:plan.contrast,recent:prior,cardWork:[]},read:raw=>JSON.parse(raw),
      request:async (_,init)=>{
        calls++;
        const body=JSON.parse(String(init?.body));
        assert.equal(body.response_format.json_schema.name,"companion_focused_feeling");
        assert.deepEqual(JSON.parse(body.messages.at(-1).content),{current:message,replyFocus:quote});
        const facts=JSON.parse(body.messages[1].content);
        for (const key of ["mixedFocus","sharedMoment","contrast"]) assert.equal(facts[key],undefined);
        assert.match(body.messages[0].content,mode === "stay" ? /исходное событие с учётом ответа/u : /сомнение чужое/u);
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          reply:mode === "stay" ? "Ты рада, но до сих пор боишься туда идти. "+answer : answer,
          notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.equal(result.reply,answer);
    assert.equal(calls,1);
  }
  for (const [kind,quote,extra] of [
    ["share",parts[1],""],["doubt","странно"," Она сказала «странно»."],
    ["stay",prior[0].user,""],["doubt",prior[0].reply,""],["other",parts[1],""],
  ]) {
    const plan=await run(kind,quote,extra);
    assert.equal(plan.sharedMoment,"mixed");
    assert.equal(plan.mixedFocus,undefined);
  }
});

test("own reactions include a second sentence, but not someone else's words", () => {
  assert.deepEqual([...personalReactions("Я очень рада за тебя! И меня тронуло, что это он. Как ты?")], ["рада", "тронуло"]);
  assert.deepEqual([...personalReactions("Меня особенно тронуло это письмо.")], ["тронуло"]);
  assert.deepEqual([...personalReactions("А меня это прямо поразило. Мне так жаль.")], ["поразило"]);
  for (const text of ["Он сказал «Меня это задело».", "Тебя задело?", "Мне нужно уточнить.", "Я не рада."]) {
    assert.equal(personalReactions(text).size, 0);
  }
});

test("a social follow-up can retry a repeated reaction once without asking again", async () => {
  const previousReply = "Вот это сюрприз! И меня удивило, что он играл один. Ты как?";
  const quote = "он запомнил все аккорды";
  const repeated = "Меня особенно удивило, что он запомнил все аккорды.";
  const fresh = "Вот это у него память)";
  for (const [draft, expectedCalls] of [[repeated, 2], [fresh, 1], ["Я рада за вас!", 1],
    [repeated + " Вот это у него память!", 1], [repeated + " Жаль, что вас не было рядом.", 2]] as const) {
    let calls = 0;
    const answer = await askCompanion({ apiKey: "test", base: "https://example.test", remaining: 9,
      message: draft === fresh ? quote : "чуть не расплакалась, " + quote, previousReply,
      context: { authorTurn: { episodeStyle: "default", noQuestions: false, need: "connect", moment: "mixed" },
        sharedMoment: "mixed", mixedFocus: { kind: "stay", quote }, cardWork: [] },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        assert.ok(body.response_format.json_schema.schema.properties.contextGap);
        assert.match(body.messages[0].content, /уже рассказала о своей реакции/u);
        if (draft === fresh) {
          assert.deepEqual(JSON.parse(body.messages.at(-1).content), { replyFocus: quote });
          assert.match(body.messages[0].content, /Не додумывай, как близкий отнёсся бы/u);
        }
        const content = JSON.stringify({ reply: ++calls === 1 ? draft : fresh, usedCards: [], noCardReason: "support", notes: [] });
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      } });
    assert.equal(calls, expectedCalls);
    assert.equal(answer.reply, expectedCalls === 2 ? fresh : draft);
  }
});

test("one previous question does not suppress a new clarification, including plain fallback", async () => {
  const quote = "мне тяжело прощаться с коллегами";
  const message = "Я рада переводу, но " + quote;
  const empathy = "Мне бы тоже было тяжело прощаться с коллегами.";
  const full = empathy + " С кем хочется остаться на связи?";
  for (const [previousReply, fallback, expected] of [
    ["Рада за тебя!",false,full],["Как ты?",false,full],["Как ты?",true,full],
  ] as const) {
    let calls = 0;
    const answer = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,
      context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},
        sharedMoment:"mixed",mixedFocus:{kind:"stay",quote},cardWork:[]},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        calls++;
        const body = JSON.parse(String(init?.body));
        assert.doesNotMatch(body.messages[0].content,/Сейчас без вопроса/u);
        if (fallback && body.response_format) return new Response(null,{status:422});
        const content=body.response_format ? JSON.stringify({reply:full,notes:[],usedCards:[],noCardReason:"support"}) : full;
        return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
      }});
    assert.equal(answer.reply,expected);
    assert.ok(calls >= (fallback ? 2 : 1));
  }
});

test("the context decision respects boundaries, consecutive questions and known circumstances", async () => {
  const message = "Ключи отдали, мне хочется рассказать Вале";
  const replies = ["А что случилось?", "И как ты?"];
  for (const [noQuestions, count, gap, allow] of [
    [false, 0, "relationship", true], [false, 1, "event", true],
    [false, 1, "none", true], [true, 1, "none", false], [false, 2, "none", false],
  ] as const) {
    const history = replies.slice(0,count).map((reply,i)=>({user:"вчера был переезд",reply,at,messageId:1+i}));
    const greeting = "Поздравляю с переездом!";
    const question = gap === "relationship" ? " Как вы с Валей познакомились?" : " У вас получилось созвониться?";
    const result = await askCompanion({apiKey:"test",base:"https://example.test",remaining:6,message,
      previousReply:history.at(-1)?.reply,
      context:{recent:history,authorTurn:{episodeStyle:"default",noQuestions,need:"connect",moment:"mixed"},
        sharedMoment:"mixed",...(count && {mixedFocus:{kind:"stay" as const,quote:message}}),cardWork:[]},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        const body = JSON.parse(String(init?.body));
        const schema = body.response_format.json_schema.schema;
        assert.equal(schema.required.includes("contextGap"),allow);
        if (allow) assert.equal(Object.keys(schema.properties)[0],"contextGap");
        const reply = greeting + (allow && gap === "none" ? "" : question);
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          contextGap:gap,reply,usedCards:[],noCardReason:"support",notes:[]})}}]});
      }});
    assert.equal(result.reply, greeting + (allow && gap !== "none" ? question : ""));
    assert.equal(result.contextGap,undefined);
  }
});

test("a fresh implication or recognition survives a familiar opening", async () => {
  for (const [message,previousReply,reply] of [
    ["Я отдала всю премию на лекарства для приюта","Здорово!","Ты очень щедро помогла приюту с лекарствами. Как там сейчас дела?"],
    ["Брат на выходных подменит меня в больнице","Я рада, что ей полегче.","Я рада, что у тебя тоже будет время на отдых."],
  ]) {
    let calls=0;
    const answer=await askCompanion({apiKey:"test",base:"https://example.test",remaining:5,message,previousReply,
      context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"joy"},sharedMoment:"joy",cardWork:[]},
      read:raw=>JSON.parse(raw),request:async ()=>{
        calls++;
        return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({reply,usedCards:[],noCardReason:"support",notes:[]})}}]});
      }});
    assert.equal(answer.reply,reply);
    assert.equal(calls,1);
  }
});

test("a mixed answer cannot ask the last question again even on plain fallback", async () => {
  const previousReply="С кем хочется остаться на связи?";
  const quote="мне тяжело расставаться";
  for (const plain of [false,true]) {
    const result = await askCompanion({apiKey:"test",base:"https://example.test",remaining:6,
      message:"С подругой. Хотя я рада переменам, "+quote, previousReply,
      context:{authorTurn:{episodeStyle:"default",noQuestions:false,need:"connect",moment:"mixed"},
        sharedMoment:"mixed",mixedFocus:{kind:"stay",quote},cardWork:[]},
      read:raw=>JSON.parse(raw),request:async(_,init)=>{
        if (plain && JSON.parse(String(init?.body)).response_format) return new Response(null,{status:422});
        const reply="Я рада за тебя! А с кем хочется остаться на связи?";
        const content=plain ? reply : JSON.stringify({contextGap:"none",reply,notes:[],usedCards:[],noCardReason:"support"});
        return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
      }});
    assert.equal(result.reply,"Я рада за тебя!");
  }
});

test("a request for someone's support without a second quote is not a new celebration", async () => {
  const text = "Мне хотелось услышать это именно от мамы";
  const run = (quote:string) => planCardWork({ text, recent:[], at, messageId:7 },
    planner({ moves:[],ending:"open", need:{kind:"connect",quote:text},
      sharedMoment:{kind:"different_reactions",quote}, concernRelation:"one_issue",currentConcerns:[] }));
  const plan = await run(text);
  assert.equal(planConversationTurn({text,plan}).moment, "different_reactions");
  const listening = planConversationTurn({text,plan,style:"no_advice"});
  assert.equal(listening.step, "listen");
  assert.equal(listening.moment, "different_reactions");
  const clarification = planConversationTurn({text,plan,intent:"clarification"});
  assert.equal(clarification.moment, "different_reactions");
  const previousReply = "Кого тебе не хватало?";
  const answer = "Близкие иногда даже не догадываются, как это важно.";
  let system = "";
  const response = await askCompanion({ apiKey:"test",base:"https://example.test",message:text,previousReply,
    context:{authorTurn:clarification, clarifiesFacts:true, sharedMoment:clarification.moment,
      recent:[{user:"Я скучаю.",reply:previousReply}],cardWork:[]},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body=JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name,"companion_support_follow_up");
      system=body.messages[0].content;
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        reply:answer,move:"respond",wish:text,askInstead:"Чего ты от неё ждала?",notes:[],usedCards:[],noCardReason:"support"})}}]});
    }});
  assert.match(system,/чьей поддержки/u);
  assert.equal(response.reply,answer);
  for (const wish of [null, text]) {
    const next = await askCompanion({apiKey:"test",base:"https://example.test",message:text,previousReply:"Как жаль.",
      context:{authorTurn:planConversationTurn({text,plan}),sharedMoment:plan.sharedMoment,cardWork:[]},
      read:raw=>JSON.parse(raw), request:async()=>Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
        reply:answer,move:"respond",wish,askInstead:"Чего ты от неё ждала?",notes:[],usedCards:[],noCardReason:"support"})}}]})});
    assert.equal(next.reply,wish ? answer : "Чего ты от неё ждала?");
    assert.equal(next.askInstead,undefined);
  }
  const formats:string[] = [];
  for (const context of [
    { authorTurn:listening, sharedMoment:listening.moment },
    { authorTurn:clarification, sharedMoment:clarification.moment, clarifiesFacts:true, disputedClaim:previousReply },
    { authorTurn:planConversationTurn({text,plan}), sharedMoment:plan.sharedMoment, contrast:["мне дали роль","дома только посмеялись"] },
  ]) {
    await askCompanion({apiKey:"test",base:"https://example.test",message:text,previousReply,
      context:{ ...context,recent:[{user:"Я скучаю.",reply:previousReply}],cardWork:[] },
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        formats.push(JSON.parse(String(init?.body)).response_format.json_schema.name);
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          reply:"Жаль, что так вышло.",notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
  }
  assert.deepEqual(formats,["companion_listen_only","companion_clarification","companion_mixed_moment"]);
  const stop = planConversationTurn({text,plan,intent:"stop_exploring"});
  assert.equal(stop.moment, undefined);
  assert.equal(stop.noQuestions,true);
  assert.equal(planConversationTurn({text,plan,intent:"draft"}).moment, undefined);
  assert.equal((await run("Мы с мамой договорились")).sharedMoment, undefined);
});
