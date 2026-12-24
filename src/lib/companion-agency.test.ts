import { test } from "node:test";
import assert from "node:assert/strict";
import { attributesProposal, proposalEvidence } from "./companion-agency";
import { planCardWork } from "./companion-card-work";
import { readPersonalUpdates } from "./companion-personal-memory";
import { omitVerbatimLead } from "./companion-prose";
import { repeatsReassurance } from "./companion-reply";
import { askCompanion } from "./companion-model";
import { planConversationTurn } from "./companion-turn";
import { applyReflectionTurn, type ReflectionThread } from "./companion-flow";

test("feedback on an option cannot renew a help request quoted from an earlier turn", async () => {
  const text = "Вроде разумно";
  const user = "Помоги выбрать день для поездки";
  const plan = await planCardWork({ text, recent:[{user, reply:suggestion+" Когда у тебя отпуск?"}], at:"2026-12-14",messageId:3 }, {
    apiKey:"test",base,model:"test",request:async () => Response.json({choices:[{finish_reason:"stop",
      message:{content:JSON.stringify({moves:[], ending:"open", need:{kind:"act",quote:user}, answeredGoal:user,
        afterSuggestion:{suggestion,state:"open",decision:"",fresh:""}})}}]}),
  });
  assert.equal(plan.need,undefined);
  assert.equal(plan.answeredGoal,undefined);
  assert.equal(plan.proposal?.state,"open");
  const turn = planConversationTurn({text,previousReply:suggestion,plan});
  assert.equal(turn.need,"connect");
  assert.match(turn.direction!, /Без новых инструкций/);
});

const suggestion = "Можно попросить отсрочку.";
const previous = "Мне надо платить завтра.";
const base = "https://example.test";

test("the same refusal cannot both close an offer and request more help", async()=>{
  const decision = "Нет, отсрочку просить не буду.";
  for (const [fresh,quote,expectHelp] of [
    ["Деньги уже пришли))",decision,false],
    ["Как дотянуть до зарплаты?",decision,true],
    ["Помоги распланировать остаток","Помоги распланировать остаток",true],
  ] as const) {
    const text = decision + " " + fresh;
    const plan = await planCardWork({text, recent:[{user:previous,reply:suggestion}], at:"2026-12-14",messageId:3},{
      apiKey:"test",base,model:"test",request:async()=>Response.json({choices:[{finish_reason:"stop",
        message:{content:JSON.stringify({moves:[],ending:"open",need:{kind:"connect",quote:fresh},
          authorRequest:{intent:"help",quote},afterSuggestion:{suggestion,state:"declined",decision,fresh}})}}]}),
    });
    if (expectHelp) { assert.equal(plan.authorIntent,"help"); continue; }
    assert.equal(plan.replyFocus,fresh);
    assert.equal(plan.authorIntent,undefined);
    assert.equal(planConversationTurn({text,previousReply:suggestion,plan,intent:plan.authorIntent}).need,"witness");
  }
});

test("even a grounded quote can be a hypothetical, someone else's words or a different trial", async () => {
  for (const [text, state, expected, quote = text] of [
    ["Да.", "chosen", "open"],
    ["Попрошу отсрочку, если решусь.", "chosen", "open", "Попрошу отсрочку"],
    ["Может попрошу отсрочку.", "chosen", "open", "попрошу отсрочку"],
    ["Он сказал «попрошу отсрочку»", "chosen", "open", "попрошу отсрочку"],
    ["Я в прошлый раз попросила отсрочку", "tried", "open"],
    ["Я заняла у подруги", "tried", "open"],
    ["Решила попросить отсрочку", "tried", "open"],
    ["Не буду просить отсрочку", "declined", "declined"],
    ["Попрошу отсрочку", "chosen", "chosen"],
    ["Я уже попросила отсрочку", "tried", "tried"],
  ] as const) {
    const plan = await planCardWork({ text, recent: [{user: previous, reply: suggestion}], at: "2026-12-14", messageId: 3 }, {
      apiKey: "test", base, model: "test", request: async () => Response.json({ choices: [{finish_reason:"stop",
        message: { content: JSON.stringify({moves: [], afterSuggestion: {suggestion, state, decision:quote, fresh:""}}) }}] }),
    });
    assert.equal(plan.proposal?.state, expected, text);
    assert.equal(Boolean(plan.decidedSuggestion), expected === "chosen", text);
  }
  assert.equal(proposalEvidence(suggestion, "Возьму такси", "Возьму такси", "chosen").state, "open");
});

test("options and a self-chosen next step reach distinct author contracts without editorial leakage", async () => {
  for (const [message, schema, answer, expected] of [
    ["Помоги понять как быть", "companion_options",
      "Сначала стоит выяснить, когда истекает срок. Можно написать: «Я займу денег у брата».",
      "Сначала стоит выяснить, когда истекает срок."],
    ["Я решила узнать про рассрочку. Пока не звонила.", "companion_own_plan", "Удачи тебе!", "Удачи тебе!"],
  ] as const) {
    const authorTurn = planConversationTurn({text:message, previousReply:suggestion,plan:{need:"act"}});
    const result = await askCompanion({apiKey:"test",base,message,previousReply:suggestion,previousMessage:previous,
      context:{recent:[{user:previous,reply:suggestion}], authorTurn,cardWork:[
        ...(schema === "companion_own_plan" ? [{action:"step" as const,card:"practical-step",phase:"work" as const,
          title:"Шаг",guide:"Придумай новое действие",goal:"Выбор",known:[]}] : []),
        {action:"use",card:"wording",phase:"work",title:"Текст",guide:"Черновик для адресата",goal:"Текст",known:[]}]},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        const body = JSON.parse(String(init?.body));
        assert.equal(body.response_format.json_schema.name,schema);
        assert.doesNotMatch(JSON.stringify(body.messages),/Черновик для адресата|Придумай новое действие/);
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          reply:answer,notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.equal(result.reply,expected);
  }
});

test("consenting to think together is distinct from adopting the proposed plan", () => {
  const thread: ReflectionThread = {
    id:"7", flowId:"flow-prediction", status:"active", step:"trial", origin:{ step:"origin", quote:previous, messageId:7 },
    lastReply:"Хочешь обсудить, как попросить отсрочку?", lastMessageId:7, sourceIds:[7], evidence:[], updatedAt:"2026-12-14",
  };
  for (const text of ["Да", "Попробую, если решусь", "Попрошу, может быть"]) {
    const next = applyReflectionTurn([thread], {action:"step", id:"7", step:"result", quote:text, resultKind:"plan"},
      {text, messageId:9, linkedMessageId:7, reply:"Хорошо.", at:"2026-12-14"});
    assert.equal(next.threads[0].step, "trial");
    assert.equal(next.threads[0].plan, undefined);
  }
});

test("a barrier to an assistant idea cannot establish a user goal", async () => {
  const text = "Мне от одной мысли страшно.";
  for (const [user, activityGoal, accepted] of [
    ["Опять не сплю", "попросить отсрочку", false],
    ["Хочу выйти погулять", "выйти погулять", true],
  ] as const) {
    const plan = await planCardWork({ text, recent:[{user, reply:suggestion}], at:"2026-12-14",messageId:3 }, {
      apiKey:"test",base,model:"test",request:async () => Response.json({choices:[{finish_reason:"stop",
        message:{content:JSON.stringify({moves:[], activityGoal, activityBarrierQuote:text, need:{kind:"connect",quote:text},
          afterSuggestion:{suggestion,state:"open",decision:"",fresh:""}})}}]}),
    });
    assert.equal(Boolean(plan.activityBarrierQuote), accepted);
    if (!accepted) {
      const turn = planConversationTurn({text,previousReply:suggestion,plan});
      assert.equal(turn.need,"connect");
      assert.match(turn.direction!, /Без новых инструкций/);
    }
  }
});

test("a change of state alone is not evidence that a specific technique helped", () => {
  const updates = (text: string, quote = text) =>
    readPersonalUpdates([{kind:"episode",key:"после спора",quote}], text);
  assert.deepEqual(updates("Мне стало легче."), []);
  assert.deepEqual(updates("Может быть, мне поможет прогулка", "мне поможет прогулка"), []);
  assert.equal(updates("Я прогулялась и мне стало легче.").length, 1);
});

test("rephrasing a short consolation with new modifiers is still repeating it", () => {
  const prior = "Эх, это правда может сильно расстроить. Расскажешь?";
  assert.equal(repeatsReassurance("Эх, это может очень расстроить.",prior),true);
  assert.equal(repeatsReassurance("Эх, это может помочь.",prior),false);
  assert.equal(repeatsReassurance("Эх, это тебя могло расстроить?",prior),false);
});

test("remove a repackaged echo only before an independent contribution", () => {
  const words = ["Я переживаю из-за переезда."];
  const question = "А что будет с работой?";
  assert.equal(omitVerbatimLead("Похоже, из-за переезда ты переживаешь. " + question, words), question);
  assert.equal(omitVerbatimLead("Поняла: из-за переезда тебе страшно. " + question, ["Мне страшно из-за переезда."]), question);
  for (const answer of ["Мне правда жаль. " + question, "Тебе страшно из-за переезда? Я рядом.",
    "Мне страшно из-за переезда. Поэтому я не сплю.", "Тебе страшно из-за переезда. Я рядом."]) {
    assert.equal(omitVerbatimLead(answer, ["Мне страшно из-за переезда."]), answer);
  }
});

test("do not infer adoption from an earlier assistant message, even with no planner verdict", async () => {
  const previousReply = "Можно выбрать время и проверить расписание вечером.";
  const message = "Мне на минуту легче, потом опять лезу.";
  const invented = "Одного выбранного времени мало.";
  assert.equal(attributesProposal(invented,previousReply,message), true);
  assert.equal(attributesProposal("Если ты выбрала время, удобно поставить таймер.",previousReply,message), false);
  assert.equal(attributesProposal("Ты выбрала время?",previousReply,message), false);
  const helpful = "У перевозчика есть срок, до которого нужно подтвердить поездку?";
  const card = "cbt-reassurance-loop";
  for (const defective of [invented, "Я рядом.", "Напиши так: «Я не могу прийти»."]) {
    let calls = 0;
    const result = await askCompanion({apiKey:"test",base,message,previousReply,previousMessage:previous,
      context:{recent:[{user:previous,reply:previousReply}], authorTurn:planConversationTurn({text:message,
        previousReply, plan:{need:"connect"}}), cardWork:[
        {action:"use",card:"wording",phase:"work",title:"Текст",guide:"Черновик для адресата",goal:"Текст",known:[]},
        {action:"use",card,phase:"work",title:"Проверка",guide:"Уточни срок",goal:"Выбор",known:[]}]},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        const body = JSON.parse(String(init?.body));
        assert.match(body.messages[0].content,/не свидетельствуют/);
        assert.match(body.messages[0].content,/guide и stop из cardWork/);
        assert.match(JSON.stringify(body.messages),/Уточни срок/);
        assert.doesNotMatch(JSON.stringify(body.messages),/Черновик для адресата/);
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          reply:"",nextTurn:calls++ ? helpful : defective,notes:[],usedCards:[card]})}}]});
      }});
    assert.equal(result.reply, helpful);
    assert.equal(calls, 2);
  }
});

test("a personal plan is different from asking for a draft or reporting a further difficulty", () => {
  const follow = (text: string) => planConversationTurn({text,previousReply:suggestion,plan:{need:"act"}});
  assert.equal(follow("Решила сначала сама узнать условия. Ещё не звонила.").selfDirected,true);
  assert.equal(follow("Решила узнать условия, но боюсь отказа.").selfDirected,undefined);
  assert.equal(follow("Решила узнать условия. Помоги написать сообщение.").step,"draft");
  assert.equal(follow("Решила бы узнать условия, если бы могла.").selfDirected,undefined);
  assert.equal(follow("Я ещё ничего не решила").selfDirected,undefined);
});
