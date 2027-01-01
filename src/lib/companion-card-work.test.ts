import assert from "node:assert/strict";
import { planConversationTurn } from "./companion-turn";
import { test } from "node:test";
import { pairedConcerns, replyCardCues, relevantCardConditions, unplannedCardGuide, attachExerciseCase, cardProtocols, cardTopicEnding, commitCardWork, planCardWork, readCompanionObject, resolveCardWork, type CardWorkInput } from "./companion-card-work";
import { companionFlows, companionFlowCard } from "./companion-flow-catalog";
import { dialogueCards } from "./companion-dialogue-cards";
import { practices } from "./companion-practices";
import type { ReflectionThread } from "./companion-flow";
import { forgetExchange } from "./companion-forget";
import { emptyCompanion } from "./companion-memory";
import { emptyStore } from "./types";
import { readdirSync } from "node:fs";

const card = "cbt-reassurance-loop", shame = "shame-after-admission";
test("an ironic account of other people's delight is not evidence the narrator wants congratulations", async () => {
  const event = "меня вывели на сцену";

  for (const [tone,feeling,expected] of [
    ["wry","other",undefined],["direct","other","joy"],["direct","joy","joy"],
  ] as const) {
    const text = "Вчера меня вывели на сцену. Все хлопали, " +
      (feeling === "joy" ? "я обрадовалась." : tone === "wry" ? "а мне хотелось исчезнуть." : "занавес закрылся.");
    const plan = await planCardWork({ ...turn(text,1), recent:[] },
      {apiKey:"test",base:"https://example.test",model:"test",request:async () => {
        const content=JSON.stringify({ending:"open",appraisal:{event,stakes:"gain",tone,feeling,words:feeling==="joy"?"я обрадовалась":null},
          sharedMoment:{kind:"joy",quote:event,attention:"share"},moves:[]});
        return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
      }});
    assert.equal(plan?.sharedMoment,expected);
  }
});
test("an ordinary punchline can resolve an event without replacing the writer with a topic menu", async () => {
  const text = "Нашлась моя посылка. Сосед тоже ждал красный чайник.";
  for (const [ending, stakes, event, ordinary] of [
    ["settled","ordinary","Нашлась моя посылка.",true],
    ["settled","ordinary","Чужая история",false],
    ["settled","loss","Нашлась моя посылка.",false],
    ["stop","ordinary","Нашлась моя посылка.",false],
    ["open","ordinary","Нашлась моя посылка.",false],
  ] as const) {
    const plan = await planCardWork({ ...turn(text,2),recent:[{user:"Потерялась посылка",reply:"Что в ней было?",messageId:1}] },
      { apiKey:"test", base:"https://example.test", model:"test", request:async () => {
        const content=JSON.stringify({ending,appraisal:{event,stakes,tone:"direct",feeling:"other",words:null},moves:[]});
        return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
      }});
    assert.equal(!!plan?.ordinaryOutcome, ordinary);
    if (ordinary) {
      assert.equal(plan?.ending,"settled");
      assert.equal(plan?.appraisal,undefined);
      assert.deepEqual(plan?.changes,[]);
    }
  }
});
test("the first planner request skips only evidence requiring a previous assistant message", async () => {
  const missing = ["answeredGoal", "afterSuggestion", "correctionPair"];
  const prior = {user:"Хочу увидеть соседей", reply:"Может, позвать их в гости?", messageId:1};
  for (const recent of [[], [prior]]) {
    let fields: string[] = [], required: string[] = [];
    await planCardWork({ text:"Я пока не решила", at:"2026-12-06", messageId:2, recent },
      { apiKey:"test", base:"https://example.test", model:"test", request:async (_,init) => {
        const schema = JSON.parse(String(init?.body)).response_format.json_schema.schema;
        fields = Object.keys(schema.properties);
        required = schema.required;
        return Response.json({choices:[{finish_reason:"stop", message:{content:'{"moves":[]}'}}]});
      } });
    assert.deepEqual(required, fields);
    for (const name of missing) assert.equal(fields.includes(name), !!recent.length, name);
    for (const name of ["need","authorRequest","medicationDecisionQuote","sharedMoment","experience","moves"])
      assert.ok(fields.includes(name), name);
  }
});
function turn(text: string, messageId: number, threads: ReflectionThread[] = []): CardWorkInput {
  return { text, messageId, at: "2026-12-06", threads, recent: [{ user: "", reply: "", messageId: messageId - 1 }] };
}
function move(action: string, card: string, quote: string, id = "", caseId = "new", phase = "work") {
  return { action, card, quote, id, caseId, phase };
}

test("intake and follow-up keep the catalogue and separate private evidence from instructions", async () => {
  const prior = { user: "Мы с сестрой поссорились из-за мастерской", reply: "Вы уже поговорили?", messageId: 1 };
  const current = "Сегодня она забрала свои краски";
  const capture = async (input: CardWorkInput) => {
    let system = "", data = "", intent = "";
    await planCardWork(input, { apiKey: "test", base: "https://example.test", model: "test",
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        system = body.messages[0].content;
        data = body.messages[1].content;
        intent = body.response_format.json_schema.schema.properties.authorRequest.description;
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"moves":[],"ending":"open"}' } }] });
      } });
    assert.ok(system && ![prior.user, prior.reply, current].some(text => system.includes(text)));
    assert.match(intent, /самостоятельная новая ситуация/);
    assert.match(intent, /после черновика/);
    return { system, data: JSON.parse(data) };
  };
  const first = await capture({ ...turn(prior.user, 1), recent: [], fromIntake: true });
  const next = await capture({ ...turn(current, 2), recent: [prior] });
  assert.equal(first.data.current, prior.user);
  assert.deepEqual(next.data.recent, [[prior.user, prior.reply]]);
  assert.equal(next.data.current, current);
  const expected = Object.keys(cardProtocols).filter(id => cardProtocols[id].mode !== "guided").sort();
  for (const { system, data } of [first, next]) {
    const catalogue = system.split("\nДоступные ID:\n")[1]?.split("\n")[0];
    if (!catalogue) assert.ok(system.includes("shortlist"));
    const ids = catalogue ? catalogue.split(" ") : data.shortlist.map((item: string) => item.split(" ")[0]);
    assert.deepEqual(ids.sort(), expected);
  }
  assert.ok(first.system.includes("intakeGap"));
  assert.ok(!next.system.includes("intakeGap"));
});

test("an answer can carry an unresolved user concern for one turn only", async () => {
  const prior = "Я теряюсь, когда кто-то перебивает.";
  const recent = [{ user: prior, reply: "Кто ведёт встречу?" }];
  const input = { ...turn("Обычно модератор.", 2), recent };
  const classify = (args: CardWorkInput, answeredGoal: string, ending = "open") =>
    planCardWork(args, { apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content:
        JSON.stringify({ answeredGoal, ending, moves: [] }) } }] }) });
  assert.equal((await classify(input, prior)).answeredGoal, prior);
  assert.equal((await classify(input, "Кто ведёт встречу?")).answeredGoal, undefined);
  assert.equal((await classify(input, prior, "stop")).answeredGoal, undefined);
  assert.equal((await classify({ ...input, episodeStyle: "no_advice" }, prior)).answeredGoal, undefined);
  assert.equal((await classify({ ...input, recent: [{ user: prior, reply: "Поняла." }] }, prior)).answeredGoal, undefined);
});

test("routine guidance is grounded in this turn, and an active medication decision takes priority", async () => {
  const input = turn("Хочу вставать в одно время.", 10);
  const old = "Раньше мне назначили лекарство.";
  input.recent = [{ user: old, reply: "Поняла." }, { user: "Про режим.", reply: "Что хочется изменить?" }];
  const classify = (focus: string, backgroundTurn: string, medicationDecisionQuote: string | null) =>
    planCardWork(input, { apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        routineHealth: { focus, backgroundTurn }, medicationDecisionQuote, moves: [],
      }) } }] }) });
  assert.deepEqual((await classify(input.text, old, null)).routineHealth, { focus: input.text, backgroundTurn: old });
  assert.deepEqual((await classify(input.text, "лекарство", null)).routineHealth, { focus: input.text });
  input.recent[0].user = "Встала раньше и чувствую себя хорошо.";
  assert.deepEqual((await classify(input.text, input.recent[0].user, null)).routineHealth, { focus: input.text });
  input.recent[0].user = "Мне назначили препарат, но сегодня хочу поговорить о работе.";
  assert.deepEqual((await classify(input.text, input.recent[0].user, null)).routineHealth, { focus: input.text });
  assert.equal((await classify("Несказанное", old, null)).routineHealth, undefined);
  input.text = "Хочу сам поменять дозу.";
  const active = await classify(input.text, old, "поменять дозу");
  assert.equal(active.medicationDecisionQuote, "поменять дозу");
  assert.equal(active.routineHealth, undefined);
});

test("a negative symptom answer keeps the fatigue thread open; a prior consultation has its own support card", async () => {
  const fatigue = "fatigue-recent-load";
  const visits = "health-after-consultation";
  const first = turn("Третий вечер я разбитая, даже после выходных.", 1);
  assert.ok(relevantCardConditions(first).some(c => c.card === fatigue));
  assert.ok(!relevantCardConditions(turn("Да, поняла, пойду спать", 1)).some(c => c.card === fatigue));
  const started = resolveCardWork(first, [move("start", fatigue, first.text)]);
  const thread = started.changes[0];
  assert.equal(started.cues[0].guide, cardProtocols[fatigue].opening);

  const followup = turn("Нет.", 2, [thread]);
  followup.recent = [{ user: first.text, reply: "Что-нибудь болит?", messageId: 1 }];
  assert.ok(relevantCardConditions(followup).some(c => c.card === fatigue));
  const finish = move("finish", fatigue, followup.text, thread.id, thread.caseId);
  const planned = await planCardWork(followup, { apiKey: "test", base: "https://example.test", model: "test",
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ ending: "settled", moves: [finish] }) } }] }) });
  assert.equal(planned.ending, "open");
  assert.equal(planned.changes.length, 0);
  const continuing = resolveCardWork(followup, [{ ...finish, action: "step" }]);
  assert.equal(continuing.cues[0].guide, cardProtocols[fatigue].work);

  const later = turn("Я с этой слабостью уже обследовалась, к врачу ходила несколько раз.", 3, [thread]);
  assert.ok(relevantCardConditions(later).some(c => c.card === visits));
  const consultation = resolveCardWork(later, [move("start", visits, later.text, "", thread.caseId)]);
  assert.equal(consultation.cues[0].guide, cardProtocols[visits].opening);
  assert.equal(consultation.changes[0].caseId, thread.caseId);
});

test("the suitability check distinguishes leaving a relationship from being left before using the opening", async () => {
  const id = "relationship-fear-of-leaving";
  const text = "Мне страшно, что близкий человек уедет.";
  for (const action of ["start", "use"]) {
    let checked = false;
    const outcome = await planCardWork(turn(text, 1),
      { apiKey: "test", base: "https://example.test", model: "test", request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const check = body.response_format.type === "json_object";
        if (check) checked = JSON.stringify(body.messages).includes(cardProtocols[id].verifyWhen!);
        const result = check ? { approved: [], oneTurn: [], excluded: [id] } : { ending: "open", moves: [move(action, id, text)] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }] });
      } });
    assert.ok(checked);
    assert.ok(!outcome.cues.some(cue => cue.card === id));
    assert.ok(!outcome.changes.length);
  }
});

test("the first relationship decision turn distinguishes current safety from future practical concerns", () => {
  const id = "relationship-fear-of-leaving";
  const input = turn("Хочу расстаться, но страшно даже заикнуться об этом.", 1);
  const plan = resolveCardWork(input, [{ ...move("use", id, input.text), focus: "Решать ли сегодня?" }]);
  assert.equal(plan.cues[0].guide, cardProtocols[id].opening);
  assert.match(plan.cues[0].guide, /безопасн/u);
  assert.equal(plan.cues[0].focus, undefined);
  assert.deepEqual(plan.changes, []);
  const fallback = unplannedCardGuide(id, "старое правило", true);
  assert.ok(fallback.includes(cardProtocols[id].opening!) && fallback.includes(cardProtocols[id].work));
});

test("a first disclosure receives its card opening even if the planner jumps straight to work", () => {
  const id = "cbt-evidence";
  const first = turn("После встречи опять думаю, что я ему безразлична.",1);
  const planned = {...move("start",id,first.text),focus:"Сразу спросить доказательства."};
  const started = resolveCardWork(first,[planned]);
  assert.equal(started.cues[0].guide,cardProtocols[id].opening);
  assert.equal(started.cues[0].focus,undefined);
  const next=turn("Бывали и другие случаи.",2,started.changes);
  const continued=resolveCardWork(next,[{...move("step",id,next.text,started.changes[0].id),focus:"Учесть предыдущий случай."}]);
  assert.equal(continued.cues[0].guide,cardProtocols[id].work);
  assert.equal(continued.cues[0].focus,"Учесть предыдущий случай.");
  const reused = resolveCardWork(next,[move("use",id,next.text,"",started.changes[0].caseId)]);
  assert.equal(reused.cues[0].guide,cardProtocols[id].work);
  assert.ok(unplannedCardGuide(id,"Основной приём").includes(cardProtocols[id].opening!));
  const retrieved = unplannedCardGuide(id,"Устаревший текст из индекса",true);
  assert.ok(retrieved.includes(cardProtocols[id].work) && !retrieved.includes("Устаревший"));
  assert.equal(unplannedCardGuide("unknown","Основной приём"),"Основной приём");
});

test("a grounded one-turn method can survive an empty state plan without starting a case", async () => {
  const text = "Боялась, что коллеги меня осудят.";
  for (const [quote, allowed, expected] of [[text, true, true], [text, false, false], ["Они осудили.", true, false]] as const) {
    let checks = 0;
    const result = await planCardWork(turn(text, 1), { apiKey: "test", base: "https://example.test", model: "test",
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const reviewing = body.response_format.type === "json_object";
        if (reviewing) checks++;
        const value = reviewing ? { approved: [], oneTurn: allowed ? ["judgment"] : [], excluded: allowed ? [] : ["judgment"] }
          : { ending: "open", newCard: { card: "judgment", quote }, moves: [] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.equal(checks, quote === text ? 1 : 0);
    assert.deepEqual(result.cues.map(c => [c.card,c.action]), expected ? [["judgment","use"]] : []);
    assert.deepEqual(result.changes, []);
  }
});

test("anger-chain persistence requires a witnessed goal and distinguishes a trial from a plan", async () => {
  const card = "dbt-anger-chain";
  const goal = "Хочу замечать это до крика.";
  for (const [evidence, expected] of [[goal, "start"], ["", "use"], ["Я хочу упражнение", "use"]] as const) {
    const result = await planCardWork(turn(goal, 1), { apiKey: "test", base: "https://example.test", model: "test",
      request: async (_, init) => {
        const reviewing = JSON.parse(String(init?.body)).response_format.type === "json_object";
        const data = reviewing ? { approved: [card], startQuote: evidence } :
          { ending: "open", newCard: { card, quote: goal }, moves: [] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) } }] });
      } });
    assert.equal(result.cues[0]?.action, expected);
    if (expected === "use") { assert.equal(result.changes.length, 0); continue; }
    const thread = result.changes[0];
    assert.equal(thread.origin.quote, goal);
    const plan = "Попробую остановиться у двери.";
    assert.equal(resolveCardWork(turn(plan, 2, [thread]), [move("finish", card, plan, thread.id)]).changes.length, 0);
    const trial = "Заметила уже после того, как перебила.";
    const reviewed = resolveCardWork(turn(trial, 3, [thread]), [move("step", card, trial, thread.id, thread.caseId, "review")]);
    assert.equal(reviewed.cues[0].guide, cardProtocols[card].review);
    assert.equal(reviewed.changes[0].id, thread.id);
    assert.equal(reviewed.changes[0].status, "active");
  }
});

test("a sensitive disclosure can receive a first response without consenting to an ongoing discussion", async () => {
  for (const [card, disclosure, goal] of [
    ["gambling-harm", "Проиграл на ставках почти всю зарплату.", "Помоги мне не поставить ещё."],
    ["belongings-shared-space", "Полку заняли чужие вещи.", "Хочу договориться об общей полке."],
    ["feeling-unreal", "Пугает, что мир как за стеклом.", "Помоги мне с этим ощущением."],
    ["parent-contact-boundary", "После долгих лет молчания объявился отец.", "Хочу понять, отвечать ли ему."],
  ]) {
    const protocol = cardProtocols[card];
    assert.ok(protocol.startWhen && protocol.opening && protocol.review && protocol.stop, card);
    for (const consent of [false, true]) {
      const text = consent ? disclosure + " " + goal : disclosure;
      const plan = await planCardWork(turn(text, 1), { apiKey: "test", base: "https://example.test", model: "test",
        request: async (_, init) => {
          const body = JSON.parse(String(init?.body));
          const reviewing = body.response_format.type === "json_object";
          // A planner or reviewer quoting an absent goal must not open a thread.
          const data = reviewing ? { approved: [card], startQuote: goal } :
            { ending: "open", moves: [move("start", card, disclosure)] };
          return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) } }] });
        } });
      assert.equal(plan.cues[0]?.action, consent ? "start" : "use", card);
      assert.equal(plan.cues[0]?.guide, protocol.opening);
      assert.equal(plan.cues[0]?.stop, protocol.stop);
      if (!consent) {
        assert.deepEqual(plan.changes, []);
        continue;
      }
      const thread = plan.changes[0];
      assert.equal(thread.origin.quote, goal);
      const worse = turn("После этого стало ещё хуже.", 2, [thread]);
      const review = resolveCardWork(worse, [move("step", card, worse.text, thread.id, thread.caseId, "review")]);
      assert.equal(review.cues[0].guide, protocol.review);
      assert.equal(review.cues[0].stop, protocol.stop);
      assert.equal(review.changes[0].status, "active");
      const paused = resolveCardWork(turn("Не хочу об этом говорить.", 3, review.changes), []);
      assert.equal(paused.changes[0].status, "paused");
      const again = turn(disclosure, 4, paused.changes);
      const invitation = resolveCardWork(again, [move("resume", card, disclosure, thread.id)]);
      assert.equal(invitation.cues[0]?.action, "invite");
      assert.equal(invitation.changes[0]?.status, "paused");
    }
  }
});

test("the planner sees when thought reconstruction fits and the writer gets the card opening", async () => {
  const input = turn("После встречи думаю, что я ему безразлична.",1);
  const card = "cbt-snapshot";
  let systemPrompt = "";
  const result = await planCardWork(input, { apiKey:"test", base:"https://example.test", model:"gpt-6-luna",
    request:async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.response_format.type === "json_object") return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ approved: [card] }) } }] });
      systemPrompt=body.messages[0].content;
      const moves=[move("start",card,input.text)];
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({ending:"open",moves})}}]});
    } });
  assert.ok(systemPrompt.includes(card));
  assert.equal(result.cues[0].when, cardProtocols[card].when);
  const conditions = relevantCardConditions(turn(cardProtocols[card].when!, 1));
  assert.ok(conditions.some(row => row.card === card && row.when === cardProtocols[card].when));
  assert.ok(conditions.length <= 7);
  assert.equal(result.cues[0].guide,cardProtocols[card].opening);
  assert.equal(result.cues[0].opening,true);
  const continued = resolveCardWork({ ...input, recent: [{ user: "Разошлись", reply: "Ох, сочувствую" }] },
    [{ ...move("start",card,input.text), continuation: true, focus: "Уточнить, как прошла встреча" }]);
  assert.equal(continued.cues[0].opening, undefined);
  assert.equal(continued.cues[0].focus, "Уточнить, как прошла встреча");
});

test("an explicitly requested thought record owns its evidence step while a second concern can be saved", () => {
  const input={...turn("Хочу разобрать мысль по КПТ. И стыдно об этом говорить.",1),guidedMethod:"flow-thought-record"};
  const result=resolveCardWork(input,[move("start","cbt-evidence","Хочу разобрать мысль по КПТ."),move("start",shame,"И стыдно об этом говорить.")]);
  assert.deepEqual(result.changes.map(t=>t.flowId),[shame]);
});
test("an active thought record owns the evidence question of its parent case", () => {
  const opening = turn("Боюсь, что идея плохая.", 1);
  const old = resolveCardWork(opening, [move("start", "cbt-evidence", opening.text)]).changes[0];
  const native: ReflectionThread = { ...old, id: "2", parentCaseId: old.caseId, caseId: undefined, flowId: "flow-thought-record", step: "evidence" };
  const input = { ...turn("Пока я знаю только, что будет разговор.", 3, [native, old]), linkedFlow: "2", guidedMethod: native.flowId };
  const plan = resolveCardWork(input, [
    move("step", old.flowId, input.text, old.id, old.caseId),
    move("start", old.flowId, input.text, "", old.caseId),
  ]);
  assert.equal(plan.cues.length, 0);
});

test("typographic quotation marks cannot hide independently grounded concerns", () => {
  const text = "Пришла новость! А мне грустно.";
  assert.deepEqual(pairedConcerns(["«А мне грустно.»", "«Пришла новость!»"], text), ["Пришла новость!", "А мне грустно."]);
  assert.equal(pairedConcerns(["Пришла новость", "новость! А мне"], text), undefined);
  assert.equal(pairedConcerns(["Пришла новость", "«мне страшно»"], text), undefined);
});

test("two quoted details need separate replies only for independent or possibly unrelated concerns", async () => {
  const parts = ["Позвали на выставку!", "Но с утра тревожно."];
  for (const relation of ["one_issue", "separate", "unclear_link", undefined]) {
    const plan = await planCardWork(turn(parts.join(" "), 1), { apiKey: "test", base: "https://example.test", model: "gpt-6-luna",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        concernRelation: relation, currentConcerns: parts, moves: [], ending: "open",
      }) } }] }),
    });
    assert.deepEqual(plan.currentConcerns, relation === "separate" || relation === "unclear_link" ? parts : undefined);
  }
});

test("an unexplained mood on returning cannot resume a saved topic, including after a planner failure", async () => {
  const prior = { user: "Уже неделю жду новостей о переезде.", reply: "Когда придут документы?", at: "2026-12-05T12:05:00Z" };
  const existing = resolveCardWork(turn(prior.user, 1), [move("start", "waiting-news", prior.user)]).changes;
  const input = { ...turn("Грустно как-то", 2, existing), at: "2026-12-06T12:15:00Z", recent: [prior] };
  let calls = 0;
  const options = { base: "https://example.test", apiKey: "test", model: "gpt-6-luna",
    request: async () => { calls++; return Response.json({}, { status: 503 }); } };
  const result = await planCardWork(input, options);
  assert.deepEqual(result, { continuity: "unclear", changes: [], cues: [] });
  assert.equal(calls, 0);
  assert.equal((await planCardWork({ ...input, text: "На душе кошки скребут." }, options)).continuity, "unclear");
  assert.equal((await planCardWork({ ...input, text: "Со вчерашнего жду новостей о переезде." }, options)).continuity, "linked");
  assert.equal((await planCardWork({ ...input, reference: { author: "user", messageId: 1, text: prior.user } }, options)).continuity, undefined);
});

test("only a grounded departure selects parting and keeps the topic open", async () => {
  const text = "Я передала ключи и уже иду домой.";
  for (const [quote, expected] of [["уже иду домой", "уже иду домой"], ["иду на работу", undefined], [null, undefined]] as const) {
    const plan = await planCardWork(turn(text, 1), { apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        departureQuote: quote, ending: "settled", moves: [],
      }) } }] }) });
    assert.equal(plan.departureQuote, expected);
    assert.equal(cardTopicEnding(plan, "settled"), expected ? undefined : "settled");
  }
});

test("a current obstacle takes precedence over an activity named in the same turn", async () => {
  const plan = await planCardWork(turn("Пора выходить. Я ещё стою у двери и боюсь.", 1), {
    apiKey: "test", base: "https://example.test", model: "test",
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      departureQuote: "Пора выходить", activityBarrierQuote: "стою у двери и боюсь", ending: "open", moves: [],
    }) } }] }),
  });
  assert.equal(plan.departureQuote, undefined);
  assert.equal(plan.activityBarrierQuote, "стою у двери и боюсь");
});

test("after a decision only a separately grounded concern becomes the focus", async () => {
  const recent = [{ user: "Не знаю, как им ответить.", reply: "Можно взять время до завтра." }];
  const input = { ...turn("Возьму время. Теперь переживаю за коллегу.", 2), recent };
  const pivot = { suggestion: "взять время", decision: "Возьму время", fresh: "Теперь переживаю за коллегу" };
  for (const [afterSuggestion, expected] of [[pivot, pivot.fresh], [{...pivot, decision: input.text, fresh: pivot.fresh + "."}, pivot.fresh + "."],
    [{...pivot, suggestion: "отменить встречу"}, undefined],
    [{...pivot, fresh: pivot.decision}, undefined], [{...pivot, fresh: "все обидятся"}, undefined]] as const) {
    const result = await planCardWork(input, { apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ moves: [], afterSuggestion }) } }] }) });
    assert.equal(result.replyFocus, expected);
    assert.deepEqual(result.changes, []);
  }
});

test("a decided proposal needs the last suggestion and the entire current decision", async () => {
  const recent = [{ user: "Как договориться?", reply: "Можно взять время." }];
  const cases = [
    { text: "Возьму время.", suggestion: "взять время", decided: true },
    { text: "Возьму время. А если не дождутся?", suggestion: "взять время", decided: undefined },
    { text: "Возьму время, только до завтра мало.", suggestion: "взять время", decided: undefined },
    { text: "Возьму время.", suggestion: "попросить у коллеги", decided: undefined },
  ];
  for (const { text, suggestion, decided } of cases) {
    const afterSuggestion = { suggestion, decision: "Возьму время", fresh: "" };
    const plan = await planCardWork({ ...turn(text, 2), recent }, {
      apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content:
        JSON.stringify({ moves: [], afterSuggestion }) } }] }),
    });
    assert.equal(plan.decidedSuggestion, decided);
  }
});

test("an unsupported new line is never saved when its title merely shares an emotion", async () => {
  const input = turn("Обрадовалась, что отменили ужин.", 1);
  let calls = 0;
  const result = await planCardWork(input, { apiKey: "test", base: "https://example.test", model: "gpt-6-luna",
    request: async () => {
      const body = calls++ === 0 ? { moves: [move("start", "new-path-joy-and-grief", input.text)] } : { approved: [], excluded: ["new-path-joy-and-grief"] };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(body) } }] });
    } });
  assert.equal(calls, 2);
  assert.deepEqual(result.changes, []);
  assert.deepEqual(result.excludedCards, ["new-path-joy-and-grief"]);
});

test("celebrating a presumed success requires evidence from this message even with an approved card", async () => {
  const card = "quiet-good-news";
  for (const [message, evidence, approved] of [
    ["Пришло повышение.", "мечта сбылась", false],
    ["Пришло повышение. Как же я рада!", "Как же я рада!", true],
  ] as const) {
    const responses = [{ moves: [move("use", card, message)] }, { approved: [card], sharedFeelingQuote: evidence }];
    const plan = await planCardWork(turn(message, 1), { apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(responses.shift()) } }] }),
    });
    assert.equal(plan.cues.some(c => c.card === card), approved);
    assert.equal(Boolean(plan.excludedCards?.includes(card)), !approved);
  }
});

test("a playful one-turn card can be excluded before the writer makes light of an ambiguous event", async () => {
  const input = turn("Споткнулась на сцене. Хочется спрятаться.", 1);
  const card = "voice-playful-image";
  const responses = [{ moves: [move("use", card, input.text)] }, { approved: [], excluded: [card] }];
  const result = await planCardWork(input, { apiKey: "test", base: "https://example.test", model: "gpt-6-luna",
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(responses.shift()) } }] }),
  });
  assert.deepEqual(result.excludedCards, [card]);
  assert.deepEqual(result.cues, []);
});

test("a misread motive cannot retire the whole case on the planner's decision alone", async () => {
  const opening = turn("После разрыва я часто о ней думаю.", 1);
  const started = resolveCardWork(opening, [move("start", "missing-someone", opening.text)]).changes;
  const input = turn("Нет, я не про то, что меня никто не выберет.", 2, started);
  for (const invalid of [[], [started[0].id]]) {
    let calls = 0;
    const plan = await planCardWork(input, { apiKey: "test", base: "https://example.test", model: "gpt-6-luna",
      request: async () => {
        const payload = calls++ === 0 ? { moves: [move("dismiss", "missing-someone", input.text, started[0].id)] } : { approved: invalid };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(payload) } }] });
      } });
    assert.equal(calls, 2);
    assert.deepEqual(plan.changes.map(t => t.status), invalid.length ? ["declined"] : []);
  }
});

test("a corrected premise cannot return as an unfinished topic", () => {
  const opening=turn("Нашла старую папину запись.",1);
  const started=resolveCardWork(opening,[move("start","loss-memory",opening.text)]).changes;
  const correction=turn("Папа жив, просто давно не общаемся.",2,started);
  const corrected = resolveCardWork(correction,[move("dismiss","loss-memory",correction.text,started[0].id)]);
  const [discarded] = corrected.changes;
  assert.deepEqual(replyCardCues(corrected.cues)?.map(c => c.card), ["repair-being-misheard"]);
  assert.equal(discarded.status,"declined");
  const next=turn("Опять про папу вспомнила.",3,[discarded]);
  assert.equal(resolveCardWork(next,[move("invite","loss-memory",next.text,discarded.id)]).cues.length,0);
});
test("all shipped cards and guided flows define a clarification, intervention and local finish", () => {
  const ids = [...practices, ...dialogueCards, ...companionFlows.map(companionFlowCard)].map(x => x.id);
  for (const dir of ["books","editorial"]) ids.push(...readdirSync("knowledge/companion/" + dir)
    .filter(x => x.endsWith(".md")).map(x => x.slice(0,-3)));
  for (const id of new Set(ids)) {
    const p = cardProtocols[id];
    assert.ok(p?.clarify && p.work && p.finish, id);
  }
  for (const f of companionFlows) assert.equal(cardProtocols[f.id].mode, "guided");
});

test("parallel concerns share an episode, pause together and finish independently with a witnessed outcome", () => {
  const first = turn("Проверяю чат. Стыдно, что жду.",1);
  const started = resolveCardWork(first, [move("start",card,"Проверяю чат."),move("start",shame,"Стыдно, что жду.")]);
  let threads = commitCardWork([],started);
  assert.equal(threads.length,2);
  assert.equal(threads[0].caseId,threads[1].caseId);
  assert.deepEqual(commitCardWork(threads,started),threads);
  const [a,b] = threads;
  threads = commitCardWork(threads,resolveCardWork(turn("Не хочу об этом говорить.",2,threads),[]));
  assert.deepEqual(threads.map(x=>x.status),["paused","paused"]);
  const link = turn("Опять открыла тот чат.",3,threads);
  const invite = resolveCardWork(link,[move("invite",card,link.text,a.id)]);
  threads = commitCardWork(threads,invite,"Хочешь вернуться к обсуждению?");
  assert.equal(threads[0].status,"paused");
  const yes=turn("Да",4,threads);
  threads = commitCardWork(threads,resolveCardWork(yes,[move("resume",card,yes.text,a.id)]));
  assert.deepEqual(threads.map(x=>x.status),["active","paused"]);
  const achieved=turn("Три вечера уже не проверяю чат и спокойно засыпаю.",5,threads);
  threads = commitCardWork(threads,resolveCardWork(achieved,[move("finish",card,achieved.text,a.id)]));
  assert.deepEqual(threads.map(x=>x.status),["done","paused"]);
  const again=turn("Опять жду, откроет ли она чат.",6,threads);
  const recall=resolveCardWork(again,[move("recall",card,again.text,a.id)]);
  assert.ok(recall.cues[0].known.includes(achieved.text));
  assert.equal(recall.changes.length,0);
  assert.equal(threads[1].id,b.id);
  assert.ok(!forgetExchange(emptyStore(),{...emptyCompanion(),reflections:threads},5,null,first.at).state.reflections?.some(t=>t.id===a.id));
});

test("a case-only pause keeps the other case open and a new subject supersedes an earlier ending", () => {
  const first = turn("Жду ответа. Стыдно ждать.", 1);
  const a = resolveCardWork(first, [move("start",card,"Жду ответа."),move("start",shame,"Стыдно ждать.")]).changes;
  const second = turn("Переживаю из-за новой работы.", 2, a);
  const b = resolveCardWork(second, [move("start","judgment",second.text)]).changes;
  const off = turn("Пока оставим это. Давай про кота.", 3, [...a, ...b]);
  const paused = resolveCardWork(off, [move("pause_case","","Пока оставим это.","",a[0].caseId)]);
  assert.deepEqual(paused.changes.map(t => [t.id,t.status]), a.map(t => [t.id,"paused"]));
  assert.equal(commitCardWork(off.threads!, paused).find(t=>t.id===b[0].id)?.status,"active");
  assert.equal(cardTopicEnding({...paused, ending:"open"},"stop"),undefined);
  assert.equal(cardTopicEnding(undefined,"stop"),"stop");
  assert.equal(cardTopicEnding({...resolveCardWork(first,[move("start",card,"Жду ответа.")]),ending:"settled"}),undefined);
});

test("a native exercise joins one current case and pauses with that case", () => {
  const opening = turn("Перечитываю переписку.",1);
  const a = resolveCardWork(opening,[move("start",card,opening.text)]).changes[0];
  const next = turn("Хочу проверить мысль, что я больше никому не нужна.",2,[a]);
  const step = resolveCardWork(next,[move("step",card,next.text,a.id)]);
  const flow = { ...a, caseId: undefined, id: "2", flowId:"flow-thought-record", step:"situation", origin:{...a.origin,messageId:2} };
  const [linked] = attachExerciseCase([flow],step,2);
  assert.equal(linked.parentCaseId,a.caseId);
  const together=turn("Хочу оставить этот разговор.",3,[...step.changes,linked]);
  const pause=resolveCardWork(together,[move("pause_case","",together.text,"",a.caseId)]);
  assert.deepEqual(pause.changes.map(t=>t.status), ["paused","paused"]);
  assert.equal(pause.changes[1].step,"situation");
});

test("a named opt-out pauses the side issue even when the planner only addressed the native method", () => {
  const a = turn("Хочу проверить мысль.",1);
  const base = resolveCardWork(a,[move("start",card,a.text)]).changes[0];
  const native = { ...base, id:"1", caseId:undefined, flowId:"flow-thought-record", step:"thought" };
  const b = { ...base, id:"2:"+shame, caseId:"1", flowId:shame, origin:{messageId:2,quote:"стыдно за то, что мне ещё важно его внимание",step:"clarify"}, lastMessageId:2 };
  const current = turn("Про стыд пока не хочу. Хочу вернуться к мысли.",3,[native,b]);
  const plan = resolveCardWork(current,[move("step","cbt-evidence",current.text,native.id,native.id)]);
  assert.deepEqual(plan.changes.map(t=>[t.id,t.status]),[[b.id,"paused"]]);
});

test("an archived case can resolve a misplaced recall only with one unambiguous reported outcome", () => {
  const s = turn("Перечитываю переписку. Стыдно.",1);
  const [a,b] = resolveCardWork(s,[move("start",card,"Перечитываю переписку."),move("start",shame,"Стыдно.")]).changes;
  const done = turn("Третий вечер откладываю телефон и спокойно засыпаю.",2,[a,b]);
  const [archived] = resolveCardWork(done,[move("finish",card,done.text,a.id)]).changes;
  const again = turn("Хочу вспомнить, как тогда получилось.",3,[archived,b]);
  const recall = resolveCardWork(again,[move("recall","old-help",again.text,b.id,b.caseId)]);
  assert.equal(recall.cues[0]?.card, card);
  assert.ok(recall.cues[0]?.known.includes(done.text));
  assert.equal(recall.changes.length, 0);
});

test("no invented evidence, no success for a promise, no treatment thread for humour, no write on an opt-out", async () => {
  const start=turn("Проверяю уведомления.",1);
  const a=resolveCardWork(start,[move("start",card,start.text)]).changes[0];
  for (const text of ["Да","Попробую сегодня","Не записывай это"]) {
    assert.ok(!resolveCardWork(turn(text,2,[a]),[move("finish",card,text,a.id)]).changes.some(x=>x.status==="done"));
  }
  assert.equal(resolveCardWork(start,[move("start",card,"Мне плохо")]).changes.length,0);
  assert.equal(resolveCardWork(start,[move("start","toString",start.text)]).cues.length,0);
  const joy=turn("Танцую!",1);
  assert.equal(resolveCardWork(joy,[move("start","quiet-good-news",joy.text)]).changes.length,0);
  assert.deepEqual(readCompanionObject('{"moves":[{"quote":"{x}"}]} duplicate')?.moves,[{quote:"{x}"}]);
  const stop=turn("Давай сменим тему",2,[a]);
  const result=await planCardWork(stop,{apiKey:"test",base:"https://example.test",model:"gpt-6-luna",request:async()=>new Response("",{status:503})});
  assert.equal(result.changes[0]?.status,"paused");
});

test("a whole-topic stop skips review, but a quoted stop cannot mask a specific pause", async () => {
  const first = "Я переживаю за работу и боюсь осуждения начальства";
  const old = resolveCardWork(turn(first, 1), [move("start", "judgment", first)]).changes;
  const fresh = "После разговора с мамой до утра прокручиваю спор.";
  for (const [prefix, separate] of [
    ["Не хочу обсуждать.", false],
    ["Он сказал «не хочу обсуждать машину». Не хочу обсуждать работу.", true],
  ] as const) {
    let calls = 0;
    const plan = await planCardWork(turn(prefix + " " + fresh, 2, old), {
      apiKey:"test", model:"test", base:"https://example.test", request:async () => {
        const response = calls++ ? {approved:["rumination"]} : {ending:"open", moves:[move("start","rumination",fresh)]};
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(response)}}]});
      },
    });
    assert.equal(calls, separate ? 2 : 1);
    assert.deepEqual(plan.cues.map(c=>c.action), separate ? ["pause","start"] : ["pause_case"]);
  }
});

test("a personal discovery belongs only to matching evidence from the current case", async () => {
  const prior = "После выступления я весь вечер прокручиваю свои слова";
  const old = resolveCardWork(turn(prior, 1), [move("start","rumination",prior)]).changes;
  const suggestion = "Можно записать пару слов.";
  const detail = "Себе я такого не прощаю, а другим легко";
  const other = "Дома я заметила, что скучаю по маме";
  const repeated = "Я опять вспоминаю вчерашний разговор";
  const text = repeated + ". " + detail + ". " + other + ".";
  for (const [quote, sameCase, expected, stage, stake] of [
    [detail,true,true,"discount",prior], [detail,true,true,"compare",detail],
    [detail,true,true,"clarify",prior], [other,true,false,"discount",prior],
    [detail,false,false,"discount",prior],
  ] as const) {
    const input = turn(text, 2, old);
    input.recent = [{user:prior,reply:suggestion,messageId:1}];
    let calls = 0;
    const plan = await planCardWork(input,{apiKey:"test",model:"test",base:"https://example.test",request:async()=>{
      const answer = calls++ ? {approved:["cbt-double-standard"]} : {
        ending:"open",opening:{kind:"discovery",quote},dilemma:{stage,quote:stake === detail ? repeated : quote,stake},
        afterSuggestion:{state:"open",suggestion,decision:"",fresh:""},
        moves:[move("step","rumination",repeated,old[0].id,old[0].caseId),
          move("start","cbt-double-standard",detail,"",sameCase ? old[0].caseId : "new")],
      };
      return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify(answer)}}]});
    }});
    assert.equal(calls,2);
    assert.equal(plan.cues.length,2);
    assert.deepEqual(plan.dilemma,{stage,quote:stake === detail ? repeated : quote,stake});
    assert.deepEqual(plan.inquiry,expected ? {quote:detail,discovery:true} : undefined);
    assert.equal(plan.proposal?.state,"open");
    assert.equal(plan.decidedSuggestion,undefined);
    assert.equal(planConversationTurn({text,plan,previousReply:suggestion}).inquiry,plan.inquiry);
    assert.equal(planConversationTurn({text,plan,style:"no_advice"}).inquiry,undefined);
    assert.equal(planConversationTurn({text,plan,stopping:true}).inquiry,undefined);
    assert.equal(planConversationTurn({text,plan:{...plan,worsening:text}}).inquiry,undefined);
  }
});

test("a quoted memory cannot carry an invented conditional question into the thread", () => {
  const prior = "Я всё время боюсь оценок других людей";
  const old = resolveCardWork(turn(prior, 1), [move("start","judgment",prior)]).changes;
  const quote = "«да кто тебя читать будет»";
  const input = turn("В школе мне говорили " + quote, 2, old);
  const plan = resolveCardWork(input, [{...move("step","judgment",quote,old[0].id,old[0].caseId,"clarify"),
    focus:"А если бы тебе это сказали?"}]);
  assert.equal(plan.cues[0].focus, undefined);
  assert.equal(plan.changes[0].pendingFocus, undefined);
  assert.ok(plan.cues[0].known.includes(quote));
  assert.equal(plan.changes[0].status,"active");
});

test("a discovery supersedes an earlier question only in its own case", async () => {
  const first = "Я весь вечер снова и снова вспоминаю вчерашнюю встречу";
  const old = resolveCardWork(turn(first, 1), [move("start","rumination",first)]).changes;
  const detail = "Я заметил, что с друзьями я намного мягче";
  const other = "Дома я тоже заметил перемены";
  const input = turn(detail + ". " + other,2,old);
  input.recent = [{user:first,reply:"Что ты ищешь в этом разговоре?",messageId:1}];
  const focus = "Что ты пытаешься выяснить?";
  for (const quote of [detail,other]) {
    const plan = await planCardWork(input,{apiKey:"test",model:"test",base:"https://example.test",
      request:async()=>Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
        ending:"open",opening:{kind:"discovery",quote},
        moves:[{...move("step","rumination",detail,old[0].id,old[0].caseId,"clarify"),focus}],
      })}}]})});
    assert.equal(plan.inquiry?.discovery,quote===detail ? true : undefined);
    assert.equal(plan.cues[0].focus,quote===detail ? undefined : focus);
    assert.equal(plan.changes[0].pendingFocus,quote===detail ? undefined : focus);
    assert.equal(plan.changes[0].status,"active");
  }
});

test("skip only a single short reaction on a grounded departure, without approving it", async () => {
  const line = "Мне стало легче. Пойду поем.";
  for (const [departureQuote,activityBarrierQuote,action,calls] of [
    ["Пойду поем",null,"use",1],["Уже пошла",null,"use",2],
    ["Пойду поем","Мне стало легче","use",2],["Пойду поем",null,"start",2],
  ] as const) {
    let count = 0;
    const plan = await planCardWork(turn(line,2),{apiKey:"test",base:"https://example.test",model:"test",
      request:async()=>Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify(
        count++ ? {approved:[],excluded:["act-savour"]} : {ending:"settled",departureQuote,activityBarrierQuote,
          moves:[move(action,"act-savour","Мне стало легче")]})}}]})});
    assert.equal(count,calls);
    assert.ok(plan.excludedCards?.includes("act-savour"));
    assert.deepEqual(plan.cues,[]);
    assert.deepEqual(plan.changes,[]);
  }
});

test("a separate explicit question stays ahead of a discovery", async () => {
  const prior = "После встреч с семьёй прокручиваю всё до ночи";
  const old = resolveCardWork(turn(prior,1),[move("start","rumination",prior)]).changes;
  const detail = "Я заметила, что родным я прощаю больше";
  const request = "Хочу понять, почему я так боюсь завтрашней поездки";
  const focus = "Что тревожит в предстоящей поездке?";
  const input = turn(detail + ". " + request,2,old);
  const plan = await planCardWork(input,{apiKey:"test",base:"https://example.test",model:"test",
    request:async()=>Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
      ending:"open",need:{kind:"explore",quote:request},opening:{kind:"discovery",quote:detail},
      moves:[{...move("step","rumination",detail,old[0].id,old[0].caseId,"clarify"),focus}],
    })}}]})});
  assert.equal(plan.inquiry?.quote,request);
  assert.equal(plan.inquiry.discovery,false);
  assert.equal(plan.changes[0].pendingFocus,focus);
});
