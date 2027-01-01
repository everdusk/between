import { test } from "node:test";
import assert from "node:assert/strict";
import { brokenCompanionReply, spaceReplySigh } from "./companion-reply";
import { attributesProposal, proposalEvidence, type ProposalEvidence } from "./companion-agency";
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
  replyFocus?: string;
  proposal?: ProposalEvidence;
  disputedClaim?: string;
};

async function run({message, recent, replies, need, answeredGoal, replyFocus, proposal, disputedClaim}: Fixture) {
  const prior = recent.at(-1)!;
  const authorTurn = planConversationTurn({text:message, previousReply:prior.reply,
    intent:disputedClaim ? "clarification" : undefined, plan:{need,replyFocus,proposal,answeredGoal}});
  const calls: {schema:string; system:string; prompt:string; fields:string[]; replyGuide?:string}[] = [];
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
    previousReply:prior.reply,previousMessage:prior.user,
    context:{recent,authorTurn,cardWork:[],answeredGoal,replyFocus,proposal,disputedClaim,clarifiesFacts:!!disputedClaim},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body = JSON.parse(String(init?.body));
      const data = replies[Math.min(calls.length,replies.length-1)];
      calls.push({schema:body.response_format?.json_schema.name,system:body.messages[0].content,prompt:JSON.stringify(body.messages),
        replyGuide:body.response_format?.json_schema.schema.properties.reply?.description,
        fields:body.response_format?.json_schema?.schema?.required ?? []});
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        notes:[],usedCards:[],noCardReason:"support",...data})}}]});
    }});
  return {result,calls};
}

test("a standalone reaction can end the turn, but cannot disguise an echo or leak control text", async () => {
  const recent = [{ user: "Пытаюсь попасть на курсы", reply: "Что пока мешает?" }];
  const message = "Все места заняты до марта.";
  const reaction = { move:"response", shortReaction:"Как жалко(", reply:"" };
  const help = { move:"help", shortReaction:"Сочувствую(", reply:"Спроси, есть ли лист ожидания." };
  const { calls, result } = await run({ need:"orient", message, recent, replies:[reaction] });
  assert.ok(calls[0].fields.includes("shortReaction"), calls[0].schema);
  assert.equal(result.reply, reaction.shortReaction);
  assert.ok(!("shortReaction" in result));
  assert.doesNotMatch(calls[0].replyGuide ?? "", /строго пустая/);
  const two = "Вот обидно. Сочувствую(";
  for (const payload of [{...reaction,shortReaction:two},{...reaction,shortReaction:null,reply:two}]) {
    const recovered = await run({need:"orient", message, recent, replies:[payload]});
    assert.equal(recovered.result.reply,two);
    assert.equal(recovered.calls.length,1);
  }
  for (const bad of [{ ...help, reply:message }, { ...reaction, shortReaction:"[internal]" },
    { ...reaction, shortReaction:"..." }, { ...reaction, shortReaction:null },
    { ...reaction, reply:help.reply, usedCards:["rumination"], recallTags:{ assistant:["hidden"] } }]) {
    const next = await run({ need:"orient", message, recent, replies:[bad, help] });
    assert.equal(next.calls.length, 2, JSON.stringify(bad));
    if (bad.shortReaction === null) {
      assert.match(next.calls[1].system, /не удалось прочитать/);
      assert.doesNotMatch(next.calls[1].system, /содержал сбой языка/);
    }
    assert.equal(next.result.reply, help.shortReaction + " " + help.reply);
  }
});

test("the reply to our own question keeps the answer, not a second summary or a discarded suggestion", async () => {
  const answeredGoal = "Никак не могу собраться на выставку";
  const question = "А что в прошлый раз помешало?";
  const message = "В прошлый раз я пришла слишком поздно и уже никого не застала";
  const replacement = "Может, сначала узнать время последнего входа?";
  const { calls, result } = await run({ answeredGoal, message, recent: [{ user: answeredGoal, reply: question }],
    replies: [{ reply: message }, { reflectionOnly: {known: "answered", missing: "Уточнить время входа"}, reply: replacement }] });
  assert.equal(calls.length, 2);
  for (const [index, call] of calls.entries()) {
    assert.equal(call.schema, "companion_question_answer");
    assert.equal(call.fields.includes("recapTail") && call.fields.includes("recapOpening"), index === 1);
    assert.equal(call.fields.includes("established") && call.fields.includes("stillOpen"), index === 0);
    assert.equal(call.fields.includes("reflectionOnly"), index === 1);
    const body = JSON.parse(call.prompt);
    const context = body.slice(1).map((m: { content: string }) => JSON.parse(m.content));
    assert.deepEqual(context.at(-1).currentExchange, { beforeQuestion: answeredGoal, question, answer: message });
    assert.deepEqual(context.filter((c: { discardedDraft?: string }) => c.discardedDraft).map((c: { discardedDraft: string }) => c.discardedDraft), index ? [message] : []);
    if (index) assert.match(call.system, /discardedDraft/);
  }
  assert.equal(result.reply, replacement);
  assert.ok(!("reflectionOnly" in result));
});

test("a concrete suggestion before a question survives the answer format", async () => {
  const answeredGoal = "Хочу пойти на выставку.";
  const reply = "Сохрани электронный билет заранее. Ты знаешь, как это сделать?";
  const { calls, result } = await run({ answeredGoal, message: "Там требуют электронный билет. Я боюсь, что пропадёт связь.",
    recent: [{ user: answeredGoal, reply: "Что тебя останавливает?" }],
    replies: [{ move: "question", reply, recapOpening: null }] });
  assert.equal(calls.length, 1);
  assert.equal(result.reply, reply);
});

test("the continuation after a question keeps its recap checks and leaves room for a different topic", async () => {
  const recent = [{ user: "Я волнуюсь перед экзаменом", reply: "А как это проявляется?" }];
  const message = "Я перед выходом на сцену смеюсь от волнения. Мне так стыдно.";
  const lead = "Иногда смех помогает сбросить лишнее напряжение.";
  const tail = "Ты перед выходом на сцену смеёшься от волнения.";
  const { calls, result } = await run({ recent, message, need:"orient",
    replies: [{ move:"response", reply:lead+" "+tail, recapTail:tail,
      recallTags:{user:["сцена"],assistant:["выход на сцену"]} }] });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].fields.includes("recapTail"));
  assert.equal(result.reply, lead);
  assert.deepEqual(result.recallTags, {user:["сцена"]});
  const next = await run({ recent, message:"Не хочу отвечать на этот вопрос. У меня завтра собеседование", need:"orient",
    replies:[{move:"response",reply:"Удачи завтра!"}] });
  assert.doesNotMatch(next.calls[0].system,/вопрос уже выполнил/);
  assert.equal(next.result.reply,"Удачи завтра!");
});

test("a mislabeled change of perspective stays in the answer, private fields stay out", async () => {
  const recent = [{ user:"Мне очень тяжело.", reply:"Что случилось?" }];
  const tail = "За его крик отвечает он.";
  const reply = "Очень сочувствую тебе, это тяжело. "+tail;
  const { result } = await run({ recent, message:"Я виню себя за его крик.", need:"steady",
    replies:[{move:"response", reply, recapTail:tail}] });
  assert.equal(result.reply,reply);
  assert.ok(brokenCompanionReply("reflectionOnly: текст\nДа.", "Я волнуюсь."));
  assert.ok(brokenCompanionReply("Да. **reflectionOnly:** текст", "Я волнуюсь."));
  assert.ok(brokenCompanionReply('remaining: {"known":"story","missing":null}\nКак дела?', "Я волнуюсь."));
  assert.ok(brokenCompanionReply("Да. **missing:** текст", "Я волнуюсь."));
  assert.ok(brokenCompanionReply("Да. missing: текст", "Я волнуюсь."));
  assert.ok(!brokenCompanionReply("Seats remaining: one.", "Переведи на английский"));
  assert.ok(brokenCompanionReply("Поняла. «reflectionOnly»: текст", "Я волнуюсь."));
});

test("after a question only a real echo is cut, and a surviving hypothesis still has its quote", async () => {
  const recent = [{ user:"Готовлюсь к выступлению.",reply:"Чего ты боишься?" }];
  const message = "Я боюсь забыть слова.";
  const question = "Ты боишься, что остальные примут смех за насмешку?";
  const hypothesis = {tag:"страх осуждения",quote:question};
  const { result } = await run({ recent, message, need:"orient", replies:[{
    reply:"Ты боишься забыть слова. "+question, move:"question", recapOpening:null,
    recallTags:{assistant:["слова"],hypothesis},
  }] });
  assert.equal(result.reply,question);
  assert.deepEqual(result.recallTags,{hypothesis});
  const answeredGoal = "Я боюсь опоздать на поезд.";
  const obstacle = "Там требуют электронный билет на поезд, а телефон не ловит сеть в метро.";
  const advice = "Сохрани электронный билет на поезд в телефон.";
  const reply = advice+" Ты знаешь, как это сделать?";
  const retry = await run({ message:obstacle, answeredGoal,
    recent:[{user:answeredGoal,reply:"А что тебя больше всего тревожит?"}],
    replies:[{reply:obstacle},{move:"help",reply,recapOpening:advice}] });
  assert.equal(retry.calls.length,2);
  assert.equal(retry.result.reply,reply);
});

test("a fresh conversation needs no introductory sigh, quoted and standalone reactions survive",()=>{
  assert.equal(spaceReplySigh("Ох, как же досадно( Попробуем другой путь?", [], "всё отменили"), "Как же досадно( Попробуем другой путь?");
  assert.equal(spaceReplySigh("Ох, как жаль. Успела вернуть билеты?", [], "всё отменили"), "Как жаль. Успела вернуть билеты?");
  for (const own of ["Ох…","Ох, уж эти соседи!", "Охота домой?", "«Ох, это больно»"]) {
    assert.equal(spaceReplySigh(own, [], "упс"), own);
  }
  assert.equal(spaceReplySigh("Ох, вот это да!", [], "ох, ну и день"), "Ох, вот это да!");
});

test("marked echoes after a short reaction need strong evidence",()=>{
  const text = "Я прождала весь вечер у вокзала.";
  const echo = "Ты прождала весь вечер у вокзала.";
  assert.equal(omitRecapTail("Мне жаль. " + echo, echo, [text]), "Мне жаль.");
  for (const keep of ["У вокзала весь вечер работает касса.", "Ты прождала весь вечер у вокзала?", "Если ждёшь у вокзала, зайди в тепло."]) {
    assert.equal(omitRecapTail("Мне жаль. " + keep, keep, [text]), "Мне жаль. " + keep);
  }
  const question = "Я заслуживаю уважения на работе?";
  const answer = "Ты заслуживаешь уважения на работе.";
  assert.equal(omitRecapTail("Я с тобой. " + answer, answer, [question]), "Я с тобой. " + answer);
  assert.equal(omitRecapTail("Я с тобой. " + answer, answer, [question, question.replace("?",".")]), "Я с тобой. " + answer);
  assert.equal(omitRecapTail("Вот она. " + text, text, ["Повтори дословно",text], true), "Вот она. " + text);
  assert.equal(omitRecapTail("Вот она. " + text, text, [text + " Повтори дословно."], true), "Вот она. " + text);
  const position = "За его крик отвечает он.";
  const support = "Очень сочувствую тебе, это тяжело. " + position;
  assert.equal(omitRecapTail(support, position, ["Я виню себя за его крик."], true), support);
  assert.equal(omitRecapTail("Понимаю. " + echo, echo, [text]), "Понимаю. " + echo);
});

test("sigh spacing keeps the person's punctuation, including light conversational smiles",()=>{
  const recent = [{reply:"Ох, это тяжело."},{reply:"Давай."},{reply:"Что вышло?"}];
  const reply = "Ох, ну теперь и я улыбаюсь))";
  assert.equal(spaceReplySigh(reply,recent,"получилось))"),"Ну теперь и я улыбаюсь))");
  assert.equal(spaceReplySigh("Ох… Мне жаль.",recent,"мне грустно"),"Мне жаль.");
  assert.equal(spaceReplySigh("Ух, как досадно.",recent,"мне грустно"),"Как досадно.");
  assert.equal(spaceReplySigh("Ух, ты какая!",recent,"смотри"),"Ух, ты какая!");
  assert.equal(spaceReplySigh(reply,[{reply:"Охота домой?"}],""),reply);
  assert.equal(spaceReplySigh(reply,[...recent,...recent.slice(1),{reply:"Привет!"}],""),reply);
  assert.equal(spaceReplySigh(reply,recent,"Повтори дословно «"+reply+"»"),reply);
  assert.equal(spaceReplySigh("Ох, обнимаю.",recent,"мне плохо"),"Обнимаю.");
  for (const own of ["Ох…","Ох, да.","«Ох, ну и погодка!»","Охота уже домой?","Ой, точно, я запуталась))"]) {
    assert.equal(spaceReplySigh(own,recent,""),own);
  }
});

test("a refusal can be followed by an update even if the classifier missed the second quote",async()=>{
  const recent = [{user:"Боюсь первой тренировки",reply:"Может, позвать подругу?"}];
  const proposal = {state:"declined",quote:"не буду звать"} as const;
  const message = "не буду звать. тренер прислала такое тёплое сообщение))";
  const reply = "Какая она милая))";
  for (const need of ["connect","witness"] as const) {
    const plan = {proposal,need};
    assert.equal(planConversationTurn({text:message,previousReply:recent[0].reply,plan}).need,"witness");
    const news = planConversationTurn({text:message,previousReply:recent[0].reply,
      plan:{...plan,sharedMoment:"joy",replyFocus:"тренер прислала такое тёплое сообщение))"}});
    assert.equal(news.need,"witness");
    const {calls,result} = await run({message,recent,proposal,need,replies:[{reply,move:"response"}]});
    assert.equal(result.reply,reply);
    assert.equal(calls.length,1);
    assert.equal(calls[0].schema,"companion_witness");
    const current = JSON.parse(JSON.parse(calls[0].prompt).at(-1).content);
    assert.match(calls[0].system,/Отдели в current отказ/);
    assert.equal(current.current,message);
    assert.match(calls[0].system,/скобками/);
    const script = await run({recent,proposal,need,message,
      replies:[{reply:"Напиши так: „Я скоро приду“."},{reply,move:"response"}]});
    assert.equal(script.calls.length,2);
    assert.equal(script.result.reply,reply);
    const question = await run({recent,proposal,need,message:"не буду звать. А как перестать волноваться?",
      replies:[{reply:"Давай начнём с самого трудного момента."}]});
    assert.doesNotMatch(question.calls[0].system,/Отдели в current отказ/);
  }
});

test("declining a method keeps an unanswered request for help",async()=>{
  const answeredGoal = "Помоги мне подготовиться к интервью";
  const recent = [{user:answeredGoal,reply:"Можно попросить о переносе. Какой вопрос пугает?"}];
  const message = "Не буду просить. Хуже всего вопрос о перерыве в работе.";
  const proposal = {state:"declined",quote:"Не буду просить"} as const;
  const {calls} = await run({message,recent,answeredGoal,proposal,need:"connect",
    replies:[{reply:"Попробуй сначала выбрать один факт об этом времени, которым готова поделиться."}]});
  assert.match(calls[0].prompt,/unresolvedUserConcern/);
  assert.notEqual(calls[0].schema,"companion_witness");
  assert.equal(proposalEvidence("Позвони в театр","Нет билетов","Нет","declined").state,"open");
  assert.equal(proposalEvidence("Позвони в театр","Нет, спасибо","Нет","declined").state,"declined");
});

test("overlapping evidence cannot erase the news or treat an attempt as a decision",async()=>{
  const recent = [{user:"Стесняюсь",reply:"Можно попробовать спеть с кем-нибудь."}];
  const replyFocus = "взяли в хор))";
  for (const state of ["declined","tried","chosen"] as const) {
    const message = (state === "declined" ? "Не хочу." : state === "chosen" ? "Попробую." : "Уже пробовала.") + " Меня " + replyFocus;
    const proposal = {state,quote:message};
    const {calls} = await run({recent,proposal,need:"witness",message,replyFocus,replies:[{reply:"Ура!"}]});
    const current = JSON.parse(JSON.parse(calls[0].prompt).at(-1).content);
    assert.deepEqual(current,{current:message,replyFocus});
    assert.match(calls[0].system,/В центре ответа replyFocus/);
    assert.doesNotMatch(calls[0].system,/settledChoice|Отдели в current отказ/);
  }
});

test("an explicit explanation is local to the turn, including after a listening request",()=>{
  const base = {style:"no_advice",plan:{need:"explain"}} as const;
  const why = planConversationTurn({...base,text:"А теперь объясни, почему я расплакалась"});
  assert.equal(why.need,"explain");
  assert.equal(why.step,undefined);
  assert.equal(why.episodeStyle,"no_advice");
  for (const text of ["Я всё ещё думаю об этом", "Он спросил «Почему ты расплакалась?»","Не объясняй, просто выслушай"]) {
    assert.equal(planConversationTurn({...base,style:why.episodeStyle,text}).step,"listen");
  }
  assert.equal(planConversationTurn({...base,text:"Почему так бывает?",intent:"stop_exploring"}).step,"listen");
  const follow = {style:"no_advice",plan:{need:"witness"}} as const;
  const question = planConversationTurn({...follow,text:"Я сама попросила о переводе. Почему тогда мне грустно?"});
  assert.equal(question.need,"explain");
  assert.equal(question.episodeStyle,"no_advice");
  const stale = planConversationTurn({...follow,intent:"continue_thought",text:"Почему мне всё ещё неловко?"});
  assert.equal(stale.need,"explain");
  assert.equal(planConversationTurn({...follow,intent:"continue_thought",continuingThought:true,text:"А если это только догадка?"}).step,"explore");
  assert.equal(planConversationTurn({...follow,text:"Соседка спросила «Почему ты уходишь?»"}).step,"listen");
  assert.equal(planConversationTurn({...follow,text:"А почему так вышло? Просто выслушай."}).step,"listen");
  assert.equal(planConversationTurn({...follow,text:"Я всё ещё об этом думаю."}).step,"listen");
});

test("sharing an update after advice keeps the new focus without reviving the proposal",async()=>{
  const plan = {replyFocus:"место освободилось",need:"witness"} as const;
  const update = planConversationTurn({text:"Не буду звонить. Место освободилось!",plan});
  assert.equal(update.need,"witness");
  assert.equal(update.direction,undefined);
  const recent = [{user:"Билетов нет",reply:"Можно позвонить в кассу. Хочешь так попробовать?"}];
  const reply = "Ура! 🥳";
  const {result,calls} = await run({...plan,recent,message:"Не буду звонить. Место освободилось!",replies:[{reply,move:"response"}]});
  assert.equal(result.reply,reply);
  assert.equal(calls[0].schema,"companion_witness");
  assert.match(calls[0].system,/replyFocus/);
  assert.doesNotMatch(calls[0].system,/Какие возможности он исключил/);
  assert.equal(planConversationTurn({text:"А теперь как быть?",plan,intent:"help"}).need,undefined);
});

test("a confirmed correction can stand alone and cannot introduce two repairs",async()=>{
  const disputedClaim = "Ты забрала щенка";
  const recent = [{user:"Мы обсуждали приют",reply:disputedClaim+" в субботу?"}];
  const base = {recent,disputedClaim,message:"Нет, это подруга его забрала)"};
  const acknowledgment = "Ой, я запуталась!";
  for (const [reply,expected] of [
    ["",acknowledgment],
    ["Точно, я перепутала. Как он освоился?", "Точно, я перепутала. Как он освоился?"],
    ["Как он освоился?", acknowledgment+" Как он освоился?"],
  ]) {
    const {result,calls} = await run({...base,replies:[{reply,previousClaim:disputedClaim,acknowledgment}]});
    assert.equal(result.reply,expected);
    assert.equal(calls.length,1);
  }
});

test("a direct correction still needs a real prior quote when the planner omitted it",async()=>{
  const recent = [{user:"Мы обсуждали приют",reply:"Ты забрала щенка в субботу?"}];
  const message = "Ты опять перепутала, это подруга его забрала)";
  const acknowledgment = "Ой, точно, я запуталась!";
  const data = {previousClaim:"Ты забрала щенка",acknowledgment,reply:""};
  const accepted = await run({recent,message,replies:[data]});
  assert.equal(accepted.result.reply,acknowledgment);
  assert.equal(accepted.calls.length,1);
  const unsupported = await run({recent,message,replies:[{...data,previousClaim:"ты взяла котёнка"},{reply:"Как он освоился?"}]});
  assert.equal(unsupported.result.reply,"Как он освоился?");
  for (const quote of ["«Ты опять перепутала»","„Ты опять перепутала“"]) {
    const reported = await run({recent,message:"Подруга сказала мне "+quote,replies:[{reply:"Обидно."}]});
    assert.notEqual(reported.calls[0].schema,accepted.calls[0].schema);
  }
});

test("a standalone interjection cannot replace a repair or double the apology",async()=>{
  const disputedClaim = "Ты забрала щенка";
  const recent = [{user:"Мы обсуждали приют",reply:disputedClaim+" в субботу?"}];
  const base = {recent,disputedClaim,message:"Нет, это подруга его забрала)"};
  const ack = {acknowledgment:"Ой! Я перепутала.",previousClaim:disputedClaim};
  const apology = await run({...base,replies:[{...ack,acknowledgment:"Прости! Раз ты сама искала питомца, ты готова его взять.",reply:""}]});
  assert.equal(apology.result.reply,"Прости!");
  const alone = await run({...base,replies:[{...ack,reply:""}]});
  assert.equal(alone.result.reply,ack.acknowledgment);
  const reply = "Ой! Прости, я спутала. Как он освоился?";
  const combined = await run({...base,replies:[{...ack,reply}]});
  assert.equal(combined.result.reply,reply);
  const invalid = {reply:"",previousClaim:"забрала щенка в субботу",acknowledgment:ack.acknowledgment};
  const retry = await run({...base,replies:[invalid,{reply:"Как он освоился?"}]});
  assert.equal(retry.calls.length,2);
  assert.equal(retry.result.reply,"Как он освоился?");
  const fallback = await run({...base,replies:[invalid]});
  assert.equal(fallback.calls.length,2);
  assert(fallback.result.reply.trim());
  assert.deepEqual(fallback.result.notes,[]);
});

test("a request for listening does not invite psychological interpretation, even on a retry",async()=>{
  const recent = [{user:"Вчера был выпускной",reply:"Как прошло?"}];
  const message = "Просто выслушай, без вопросов и разбора. Я на выпускном расплакалась, так стыдно.";
  const reply = "Обнимаю тебя.";
  const {result,calls} = await run({recent,message,need:"witness",
    replies:[{move:"explain",reply:"Слёзы бывают реакцией на истощение."},{reply}]});
  assert.equal(result.reply,reply);
  assert.deepEqual(calls.map(c=>c.schema),["companion_listen_only","companion_listen_only"]);
  assert.ok(calls[1].system.startsWith(calls[0].system.slice(0,1000)));
  assert.ok(calls[1].system.length < calls[0].system.length + 500);
  assert.match(calls[1].system,/discardedDraft/);
});

test("a tentative explanation must survive the generic reaction retry",async()=>{
  const recent = [{user:"Репетиции",reply:"Как всё прошло?"}];
  const message = "Я перед выходом на сцену смеюсь от волнения. Почему?";
  const reply = "Похоже, смех помогает сбросить напряжение.";
  for (const need of ["explore","explain"] as const) {
    const {result,calls} = await run({recent,message,need,replies:[{reply,move:"explain"},{reply:"Как так?"}]});
    assert.equal(result.reply,reply);
    assert.deepEqual(calls.map(c=>c.schema),["companion_follow_through"]);
  }
});

test("normalization and explanation survive a wrong recap label while plain echoes still go",async()=>{
  const recent = [{user:"Меня в театр пригласили",reply:"Ох, это неожиданно."}];
  const message = "Я перед выходом на сцену смеюсь от волнения. Мне так стыдно.";
  for (const [move,lead] of [
    ["normalize","Смеяться от волнения перед выходом на сцену нормально."],
    ["explain","От волнения перед выходом на сцену смех иногда возникает сам собой."],
    ["response","Ты перед выходом на сцену смеёшься от волнения."],
  ]) {
    const rest = "Тебе кто-то сделал замечание?";
    const reply = lead+" "+rest;
    const {result,calls} = await run({recent,message,need:"explore",replies:[{reply,recapOpening:lead,move}]});
    assert.equal(result.reply,move==="response" ? rest : reply);
    assert.equal(calls[0].schema,"companion_follow_through");
    assert.match(calls[0].system,/недавно начала ответ со вздоха/);
    assert.equal(calls.length,1);
  }
});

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

test("a tentative comparison survives, a tentative recap across turns still retries", async () => {
  const recent = [{ user: "Я отложила поездку, хотя сестре билеты купила сразу.", reply: "Что мешает?" }];
  const message = "Я каждый раз жду удобного момента.";
  const observation = "Похоже, для своей поездки ты ждёшь идеальных условий, а сестре хватило одного желания.";
  for (const [reply, expected] of [
    [observation, 1],
    ["А сестре хватило одного желания. Я рядом.", 1],
    ["Мне жаль. Я рядом.", 2],
    ["Угу. Я рядом.", 2],
    ["Похоже, сейчас непросто. Я рядом.", 2],
    ["Похоже, твои поездки до сих пор откладываются.", 2],
    ["Похоже, тебе очень хочется дождаться удобного момента.", 2],
    ["Кажется, для своей поездки ты ждёшь идеальных условий, а сестре хватило одного желания.", 1],
    ["Похоже, сейчас непросто.", 2],
    ["Похоже, ты откладываешь поездку, а сестре билеты купила сразу.", 2],
    ["Видимо, сестре билеты купила сразу, а сама ждёшь удобного момента.", 2],
  ] as const) {
    const { calls, result } = await run({ need: "explore", message, recent,
      replies: [{ reply, move: "response" }, { reply: "А как ты поймёшь, что момент настал?" }] });
    assert.equal(calls.length, expected, reply);
    if (expected === 1) assert.equal(result.reply, reply);
  }
});

test("a contrast must contribute more than synonyms for both known events", async () => {
  const recent = [{ user: "С полчаса выбирал себе наушники, в итоге закрыл вкладку. А сыну вчера спокойно купил конструктор за те же деньги.", reply: "А себе?" }];
  const message = "Я себе постоянно устраиваю такой экзамен на «а точно надо?»";
  const useful = "Похоже, твой экзамен учитывает, что без покупки можно обойтись, но совсем не учитывает, что тебе самому хочется.";
  for (const [reply, expected] of [
    [useful, 1],
    ["Похоже, сыну ты купил конструктор, а для себя ты долго выбирал наушники и передумал.", 2],
    ["Похоже, ты себе устроил настоящий экзамен. Я рядом.", 2],
  ] as const) {
    const {calls} = await run({ need: "explore", message, recent,
      replies: [{ reply, move: "response" }, { reply: "А по каким критериям ты решаешь?" }] });
    assert.equal(calls.length, expected, reply);
  }
});

test("a second celebration with a fresh observation is delivered on the first attempt", async () => {
  const reply = "Я так рада за твою сестру! У вас сегодня двойной праздник.";
  const { calls, result } = await run({ need: "connect", message: "А сестра наконец-то получила диплом!",
    recent: [{ user: "Меня взяли на стажировку!", reply: "Я рада за тебя!" }], replies: [{ reply }] });
  assert.equal(calls.length, 1);
  assert.equal(result.reply, reply);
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

test("requested drafts change the addressee without changing the general chat contract", async()=>{
  const recent=[{user:"Я так устала на работе",reply:"Что случилось?"}];
  const message="Помоги написать соседке, что я верну книгу во вторник. Не хочу, чтобы она решила, что я забыла.";
  const reply="Привет! Верну тебе книгу во вторник.";
  const draft=await run({need:"write",message,recent,replies:[{draftPreview:{facts:"Она помнит о книге",purpose:"Не говорить о забывчивости"},reply}]});
  assert.equal(draft.result.reply,reply);
  const retry=await run({need:"write",message,recent,replies:[
    {draftPreview:"Не забуду!",reply:"Я бы написала вот так:"},{draftPreview:"Не забуду!",reply}]});
  assert.equal(retry.calls.length,2);
  assert.equal(retry.result.reply,reply);
  assert.doesNotMatch(JSON.stringify(retry.result),/Не забуду/);
  assert.equal(draft.calls[0].fields[0],"draftPreview");
  assert.ok(!("draftPreview" in draft.result));
  const indirect=await run({message:"Как бы ей это написать, чтобы было понятно, когда я верну книгу?",recent,replies:[{reply}]});
  assert.equal(indirect.calls[0].fields[0],"draftPreview");
  assert.match(draft.calls[0].replyGuide ?? "",/адресату/u);
  assert.ok(draft.calls[0].fields.includes("notes"));
  const discussion=await run({need:"explore",message:"Я что-то не могу понять, чего я сама хочу",recent,
    replies:[{reply:"А что тебе сейчас ближе?"}]});
  assert.doesNotMatch(discussion.calls[0].replyGuide ?? "",/Готовое сообщение от имени/u);
  assert.ok(!discussion.calls[0].fields.includes("draftPreview"));
});

test("asking whether a request is appropriate does not request a script",async()=>{
  const thought="Я уже решила, как это сказать ей. Мы договорились.";
  assert.notEqual(planConversationTurn({text:thought}).step,"draft");
  assert.equal(planConversationTurn({text:"Я долго думала, как бы ей это написать. Просто послушай.",intent:"listen"}).step,"listen");
  assert.equal(planConversationTurn({text:"Без советов. Напиши сообщение соседке, что меня завтра не будет."}).step,"draft");
  assert.equal(planConversationTurn({text:"Без советов, напиши сообщение учителю о пропуске урока"}).step,"draft");
  assert.equal(planConversationTurn({text:"Напиши сообщение соседке. Хотя нет. Просто послушай."}).step,"listen");
  for (const text of ["Подскажи, как ему написать, что меня завтра не будет?", "Скажи, пожалуйста, как вежливо попросить у хозяйки отсрочку?"]) {
    const turn=planConversationTurn({text,style:"no_advice"});
    assert.equal(turn.step,"draft");
    assert.equal(turn.episodeStyle,"no_advice");
  }
  const recent=[{user:"Я в отпуске",reply:"Кто сейчас на работе?"}];
  const requested="Можно написать: «Я сегодня задержусь».";
  for (const text of [thought,"Я выяснил, что написать в заявлении."]) {
    const past=await run({need:"explore",message:text,recent,replies:[{reply:requested},{reply:"Как всё прошло?"}]});
    assert.equal(past.calls.length,2);
    assert.doesNotMatch(past.result.reply,/задержусь/);
  }
  const explicit=await run({need:"act",message:"Помоги мне, пожалуйста, написать сестре, что я задержусь.",recent,replies:[{reply:requested}]});
  assert.equal(explicit.calls.length,1);
  assert.equal(explicit.result.reply,requested);
  const refusal=await run({need:"explore",message:"Не пиши за меня. Я пока не знаю, как ему сказать про задержку.",recent,
    replies:[{reply:requested},{reply:"Что тревожит в предстоящем разговоре?"}]});
  assert.equal(refusal.calls.length,2);
  assert.doesNotMatch(refusal.result.reply,/задержусь/);
  const alternative="Если дело может подождать, поговори с ней на следующей смене.";
  const {calls,result}=await run({need:"act",message:"Как думаешь, можно коллегу об этом попросить? Боюсь, сочтёт меня ленивой.",recent,
    replies:[{reply:"Можно сказать: «Я не ленивая, просто у меня отпуск»."},{reply:alternative}]});
  assert.equal(calls.length,2);
  assert.equal(calls[1].schema,"companion_options");
  assert.equal(result.reply,alternative);
});

test("a question about the person's own words is not an offer to write for them", async () => {
  const recent = [{ user: "Я сомневаюсь, как поступить.", reply: "Что тебя смущает?" }];
  const message = "Мне неудобно написать, что не приеду.";
  for (const [reply, expected] of [
    ["Что для тебя сложного в том, чтобы написать: «не приеду»?", 1],
    ["Что для тебя сложного в том, чтобы написать: «приеду»?", 2],
    ["Что для тебя сложного в том, чтобы написать: «я уже занята»?", 2],
    ["Может, написать: «не приеду»?", 2],
    ["Напиши: «не приеду».", 2],
  ] as const) {
    const {calls, result} = await run({ message, recent, need: "explore",
      replies: [{reply}, {reply: "Что в этом разговоре тревожит сильнее всего?"}] });
    assert.equal(calls.length, expected, reply);
    if (expected === 1) assert.equal(result.reply, reply);
  }
  for (const [statement, quote] of [
    ["Мне неудобно написать, что приеду только если смену отменят.", "приеду"],
    ["Мне неудобно написать, что не приеду. А мама говорит «приезжай».", "приезжай"],
    ["Сестра решила написать: «Согласна». Я пока против.", "Согласна"],
    ["Сестра сказала: «Я уже отказалась. Мне трудно написать, что согласна. Не хочу менять решение». Я против.", "согласна"],
  ]) {
    const {calls} = await run({ message:statement, recent, need:"explore", replies:[
      {reply:"Что для тебя сложного в том, чтобы написать: «"+quote+"»?"},
      {reply:"Что в этом разговоре тревожит сильнее всего?"},
    ] });
    assert.equal(calls.length, 2);
  }
});

test("a plain fallback keeps independent advice before an unrequested sample without scheduling it", async () => {
  const prior = { user: "Меня звали на встречу со старой группой.", reply: "Получилось определиться?" };
  const message = "Вроде хочется сходить, но не знаю, ждали ли они меня всерьёз.";
  const authorTurn = planConversationTurn({text:message, previousReply:prior.reply, plan:{need:"orient"}});
  const direct = "Я бы сначала уточнила у организатора, осталось ли место в группе.";
  const result = await askCompanion({apiKey:"test",base:"https://example.test",message,
    previousReply:prior.reply, previousMessage:prior.user,
    context:{recent:[prior],authorTurn,cardWork:[]},
    read:raw=>JSON.parse(raw), request:async (_,init)=>{
      const body = JSON.parse(String(init?.body));
      if (body.response_format) return new Response(null, {status:422});
      const content = direct + " Можно просто спросить: «Вы ещё собираетесь? Есть место?» Тогда не придётся гадать.";
      return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
    }});
  assert.equal(result.reply, direct + " Тогда не придётся гадать.");
  assert.ok(!result.followUp);
  assert.deepEqual(result.usedCards, []);
});

test("a future question never substitutes for today's answer or leaks the discarded journal", async () => {
  const clean = "Уточни у организатора, осталось ли место в группе.";
  const { calls, result } = await run({
    recent: [{ user: "Я хочу на курс.", reply: "Что мешает записаться?" }],
    need: "explore", message: "Тренер приглашал ещё весной. Ждут ли меня сейчас?",
    replies: [
      { reply: "", move: "help", followUp: "Личные сведения из будущего вопроса", notes: [{ kind: "situation" }] },
      { reply: clean, move: "help", followUp: "" },
    ],
  });
  assert.equal(calls[0].schema, "companion_follow_through");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].schema, "companion_follow_through");
  assert.equal(result.reply, clean);
  assert.deepEqual(result.notes, []);
  assert.doesNotMatch(JSON.stringify(result), /Личные сведения/);
});

test("a long preamble to an unsolicited draft does not replace help with an open choice",async()=>{
  const prompt = "Тебе самой хочется выступать, если убрать страх подвести ребят?";
  const {calls,result}=await run({need:"explore",message:"Я так и не сказала, что сомневаюсь, выступать ли дальше",
    recent:[{user:"Меня снова зовут в группу",reply:"Вы уже договорились?"}],
    replies:[{reply:"Понимаю, неловко спорить с теми, кто на тебя рассчитывает. Можно написать им: «Я больше не выступаю».",usedCards:["wording"]},
      {reply:prompt}]});
  assert.equal(calls.length,2);
  assert.equal(result.reply,prompt);
  assert.deepEqual(result.usedCards,[]);
});

test("a condition after an unsolicited example cannot disappear", async () => {
  const {result}=await run({need:"explore", message:"У меня просят её телефон. Не знаю, можно ли делиться.",
    recent:[{user:"Дело в моей сестре.",reply:"А что произошло?"}],
    replies:[{reply:"Передай коллегам личный номер сестры. Например: «Вот её телефон». Только если сестра разрешила."}]});
  if (result.reply.includes("Передай коллегам")) assert.match(result.reply,/Только если сестра разрешила/);
  assert.doesNotMatch(result.reply,/Вот её телефон/);
  const uncertain=await run({need:"explore", message:"У меня просят её телефон. Без вопросов, пожалуйста.",
    recent:[{user:"Дело в моей сестре.",reply:"А что произошло?"}],
    replies:[{reply:"Передай коллегам личный номер сестры. Например: «Вот её телефон». Но она разрешила?"}]});
  assert.doesNotMatch(uncertain.result.reply,/Передай коллегам/);
});

test("thanks do not convert the companion's proposal into a decision", async () => {
  for (const message of ["Спасибо!", "Я пока не решила, спасибо", "Побудь со мной, спасибо"]) {
    const {calls,result}=await run({need:"connect", message, proposal:{state:"open"},
      recent:[{user:"Хочу сменить работу",reply:"Можно подать заявку."}],
      replies:[{reply:"Рада, что ты решила подать заявку!"},{reply:"Я с тобой."}]});
    if (message !== "Спасибо!") assert.notEqual(calls[0].schema, "companion_parting");
    assert.doesNotMatch(result.reply,/решила подать/);
  }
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
