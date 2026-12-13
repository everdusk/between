import { test } from "node:test";
import assert from "node:assert/strict";
import { planConversationTurn } from "./companion-turn";
import { linkCardTrial, commitCardWork, resolveCardWork, cardProtocols, planCardWork } from "./companion-card-work";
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

test("support progresses only when relevant and does not override listening, memory or a topic change", () => {
  const follow = { text: "и снова туда через час", previousReply: "Это обидно.", plan: { need: "connect" as const } };
  const offer = planConversationTurn({ ...follow, previousStage: "understand" });
  assert.equal(offer.supportStage, "offer");
  const trial = planConversationTurn({text: "Мне стало хуже после прогулки", plan:{ need: "witness", experience:{ kind:"episode" }}});
  assert.equal(trial.supportStage, "review");
  assert.notEqual(trial.step, "listen");
  assert.equal(planConversationTurn({ ...follow, previousStage: offer.supportStage }).supportStage, "review");
  assert.equal(planConversationTurn({ ...follow, previousStage: "understand", newEpisode: true }).supportStage, "meet");
  assert.equal(planConversationTurn({ ...follow, previousStage: "understand", style:"no_advice" }).step, "listen");
  assert.equal(planConversationTurn({ ...follow, previousStage: "understand", plan:{ need:"connect", sharedMoment:"memory" } }).moment, "memory");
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
