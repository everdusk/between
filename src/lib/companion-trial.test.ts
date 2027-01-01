import assert from "node:assert/strict";
import { test } from "node:test";
import { assembleFinalAnswer, contrastAnswerFormat, finalAnswerDefect, finalAnswerFormat, finalAnswerGuide, trialPace, trialReviewFormat, trialStoryFormat, withTrialFocus } from "./companion-trial";
import { openTrialTopics, readTrialFocus, readTrialReturn, trialSources } from "./companion-trial-topics";
import { appendCompanionTurn, type CompanionState } from "./companion-memory";
import { safetyHandoff } from "./companion-safety";
import { companionConflictOpeningFormat } from "./companion-reply-format";
import { askCompanion } from "./companion-model";
import { planConversationTurn } from "./companion-turn";
import { planCardWork, type CardWorkInput } from "./companion-card-work";

test("trial goal is a user statement in the current exchange, never a suggestion or quoted speech", () => {
  const quote = "никак не переключусь", goal = "хочу поиграть";
  const raw = { kind: "chosen_goal", quote, goal };
  assert.deepEqual(readTrialFocus(raw, quote, [{ user: goal }]), raw);
  assert.deepEqual(readTrialFocus(raw, goal + ", но " + quote, []), raw);
  for (const user of ["не знаю", "Сын говорит «" + goal + "»", "", "Я не хочу поиграть", "Может, хочу поиграть?",
    "хочу поиграть. нет, передумала", "не знаю, хочу поиграть или нет", "хочу поиграть?",
    "хочу поиграть. уже не хочется", "Брат сказал: хочу поиграть", "Мама думает, что я хочу поиграть",
    "Я хочу поиграть. Я решила отказаться от этой идеи"]) {
    assert.equal(readTrialFocus(raw, quote, [{ user }]), undefined);
  }
  assert.equal(readTrialFocus(raw, "Брат сказал «" + quote + "»", [{ user: goal }]), undefined);
  const other = { ...raw, goal: "решила переехать" };
  assert.equal(readTrialFocus(other, quote, [{ user: "мама решила переехать" }]), undefined);
  const twoPeople = "Я хочу остаться, а мама решила переехать";
  assert.equal(readTrialFocus(other, quote, [{ user: twoPeople }]), undefined);
  assert.equal(readTrialFocus({ ...other, goal: twoPeople }, quote, [{ user: twoPeople }]), undefined);
  const mine = { ...raw, goal: "хочу остаться" };
  assert.deepEqual(readTrialFocus(mine, quote, [{ user: twoPeople }]), mine);
  assert.deepEqual(readTrialFocus(other, quote, [{ user: "я решила переехать" }]), other);
  assert.equal(readTrialFocus(raw, "передумала, " + quote, [{ user: goal }]), undefined);
  assert.equal(readTrialFocus(raw, quote, [{ user: goal }, { user: "я больше не хочу" }]), undefined);
  assert.equal(readTrialFocus({ ...raw, goal: "хочу менять работу" }, quote, [{ user: "я не хочу менять работу" }]), undefined);
  assert.equal(readTrialFocus(raw, quote, [goal,"а","б","в"].map(user => ({ user }))), undefined);
  assert.equal(readTrialFocus({ ...raw, kind: "anything" }, quote, []), undefined);
  assert.deepEqual(readTrialFocus({ ...raw, kind: "feared_outcome" }, quote, []), { kind: "feared_outcome", quote });
});

test("trial return keeps real conditions, excludes a retracted task and does not invent a result", async () => {
  const task = "Хочу выступить на конкурсе", current = "А на конкурсе как быть?";
  const trialHistory = [task + ", но пугает жюри", "Я попробовал дома. Брат сказал «получилось»."];
  const trialReturn = { task, now:"на конкурсе", obstacle:"пугает жюри", tried:"попробовал дома", result:"получилось" };
  const context = readTrialReturn(trialReturn, trialHistory, current);
  assert.equal(context?.task, trialHistory[0]);
  assert.equal(context?.tried, trialHistory[1]);
  assert.equal(context?.result, undefined);
  assert.equal(readTrialReturn(trialReturn, [...trialHistory, "Я передумал"], current), undefined);
  assert.equal(readTrialReturn(trialReturn, [task + ". Нет, передумал."], current), undefined);
  assert.equal(readTrialReturn({...trialReturn, task:"хочу выступить"}, ["Не хочу выступить, меня заставляют."], current), undefined);
  assert.equal(readTrialReturn(trialReturn, trialHistory, "Что делать завтра?"), undefined);
  assert.equal(readTrialReturn(trialReturn, [`Друг сказал «${task}»`], current), undefined);
  const plan = await planCardWork({ text:current, recent:trialHistory.map(user=>({user,reply:"Поняла.",trialTurn:true})),
    messageId:7, at:"2026-12-29", trial:true, trialHistory }, {
    apiKey:"test", base:"https://example.test", model:"test",
    request:async()=>Response.json({choices:[{finish_reason:"stop", message:{content:
      JSON.stringify({ending:"open",moves:[],trialReturn})}}]}),
  });
  assert.equal(plan.trialReturn?.task, trialHistory[0]);
});

test("intake can invite a story without changing a listening boundary or the next episode", () => {
  const first = { text:"Просто устал.", plan:{need:"witness" as const} };
  assert.equal(planConversationTurn(first).step, "listen");
  const opened = planConversationTurn({...first, fromIntake:true});
  assert.equal(opened.need, "witness");
  assert.equal(opened.step, undefined);
  assert.equal(opened.noQuestions, false);
  for (const boundary of [{style:"no_advice" as const}, {intent:"listen" as const}, {text:"Не задавай вопросов."}]) {
    assert.equal(planConversationTurn({...first, fromIntake:true, ...boundary}).step, "listen");
  }
});

test("final writer only sees a return without a competing user goal, even during repair", async () => {
  const message = "Я хочу остаться, но разговор о переезде меня пугает.";
  const authorTurn = planConversationTurn({text:message, plan:{need:"explore"}});
  for (const chosen of [false,true]) {
    const calls: string[] = [];
    const task = "Я хочу переехать.";
    const goal = "хочу остаться";
    await askCompanion({apiKey:"test",base:"https://example.test",remaining:1,message,
      trialReturn:{task, obstacle:undefined, tried:undefined, result:undefined},
      trialFocus:chosen ? {kind:"chosen_goal", quote:"меня пугает", goal} : undefined,
      context:{authorTurn,cardWork:[]}, read:raw=>JSON.parse(raw), request:async(_,init)=>{
        calls.push(JSON.stringify(JSON.parse(String(init?.body)).messages));
        const reply = calls.length === 1 ? "А ты уверена?" : "Сначала запиши, что тебе самой важно сохранить.";
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          reply,openNeed:null,takeaway:null,usedCards:[],notes:[],
        })}}]});
      }});
    assert.ok(calls.length >= 2);
    for (const content of calls) {
      assert.equal(content.includes(task), !chosen);
      assert.equal(content.includes("userGoal"), chosen);
    }
  }
});

test("the trial planner only accepts a choice still open in this episode", async () => {
  const text = "Опять отвлекаюсь на звонки", goal = "хочу заняться учёбой";
  const trialFocus = { kind: "chosen_goal", quote: text, goal };
  const first = { user: "Пока не буду переезжать. " + goal, reply: "Успехов!", trialTurn: true as const };
  const classify = (extra: object) => planCardWork({ text, recent: [first, {
    user: "Сейчас про работу", reply: "Слушаю", trialTurn: true, ...extra,
  }], messageId: 5, at: "2026-12-19", trial: true }, {
    apiKey: "test", base: "https://example.test", model: "test",
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content:
      JSON.stringify({ ending: "open", moves: [], trialFocus }) } }] }),
  });
  assert.deepEqual((await classify({})).trialFocus, trialFocus);
  for (const boundary of [{ trialBoundary: true }, { trialResetBefore: true }, { stoppedExploring: true },
    { offeredConversationChoice: true }, { user: "Оставим учёбу" }]) {
    assert.equal((await classify(boundary)).trialFocus, undefined);
  }
});

test("trial guidance preserves the normal contract and only adapts simple planning fields", () => {
  for (const field of ["remaining", "openPoint"]) {
    const format = { json_schema: { schema: { required: [field, "reply"], properties: {
      [field]: { type: ["string", "null"], description: "original" }, reply: { type: "string", description: "visible" },
    } } } };
    const before = structuredClone(format);
    const adapted = withTrialFocus(format, "missing_information");
    const updated = adapted.json_schema.schema;
    assert.match(Reflect.get(updated.properties, field).description, /факта/);
    assert.deepEqual(updated.required, before.json_schema.schema.required);
    assert.deepEqual(updated.properties.reply, before.json_schema.schema.properties.reply);
    assert.equal(withTrialFocus(format, undefined), format);
    assert.deepEqual(format, before);
  }
  const nested = { json_schema: { schema: { properties: { remaining: { type: "object" } } } } };
  assert.equal(withTrialFocus(nested, "chosen_goal"), nested);
});

test("trial focus is opt-in and does not override listening, closure, new topics or ongoing exercises", async () => {
  const text = "Не знаю, нужна ли им моя помощь.";
  const recent = [{ user: "Про волонтёрство", reply: "Что пока неясно?" }];
  const focus = { kind: "missing_information", quote: text, goal: null };
  const classify = (extra: Partial<CardWorkInput>, ending = "open", intent?: string) =>
    planCardWork({ text, recent, messageId: 3, at: "2026-12-19", trial: true, ...extra }, {
      apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content:
        JSON.stringify({ ending, moves: [], trialFocus: focus, authorRequest: intent && { intent, quote: text } }) } }] }),
    });
  assert.deepEqual((await classify({})).trialFocus, { kind: focus.kind, quote: text });
  for (const args of [{ trial: false }, { recent: [] }, { episodeStyle: "no_advice" as const },
    { guidedMethod: "flow-thought-record" }, { linkedFlow: "1" }]) assert.equal((await classify(args)).trialFocus, undefined);
  assert.equal((await classify({}, "stop")).trialFocus, undefined);
  assert.equal((await classify({}, "open", "new_episode")).trialFocus, undefined);
});

test("service lookups and undelivered turns do not evict the first trial disclosure", () => {
  const state: CompanionState = { recent: [] };
  for (let i = 0; i < 10; i++) appendCompanionTurn(state, {
    user: i ? "переезд " + i : "Боюсь переезда", reply: "ответ", trialTurn: true,
  }, false, 11);
  for (let i = 0; i < 6; i++) appendCompanionTurn(state, {
    user: "поиск", reply: i % 2 ? "" : "записи нет", trialService: i % 2 ? undefined : true,
  }, false, 11);
  assert.equal(state.recent.length, 11);
  assert.equal(trialSources(state.recent)[0], "Боюсь переезда");
  appendCompanionTurn(state, { user: "оставим это", reply: "", trialBoundary: true }, false, 11);
  appendCompanionTurn(state, { user: "другое", reply: "ответ", trialTurn: true }, false, 11);
  assert.deepEqual(trialSources(state.recent), ["другое"]);
});

test("a last safety question never erases a separate instruction or a quotation", () => {
  const before = "Попроси соседа «Вызовешь помощь?» Не открывай дверь.";
  const after = "Оставайся на связи с диспетчером.";
  const result = safetyHandoff("chat-safe", before + " Тебе безопасно здесь писать? " + after);
  assert.ok(result.startsWith(before) && result.endsWith(after));
  assert.doesNotMatch(result, /безопасно здесь писать/u);
  const question = "Тебе безопасно здесь писать?";
  assert.equal(assembleFinalAnswer({reply:question,takeaway:"Ты сейчас одна? Если да, позвони близкому. Если нет, отложи телефон."}),question);
  const standalone = "Если нет возможности говорить, попроси соседа вызвать помощь.";
  const branches = "Если рядом есть надёжный взрослый, попроси его вызвать помощь. Иначе вызови помощь сама.";
  assert.equal(assembleFinalAnswer({reply:question,takeaway:"Ты одна? "+branches}),question+"\n\n"+branches);
  for (const short of ["да","нет"]) {
    assert.equal(assembleFinalAnswer({reply:question,takeaway:"Ты одна? Если "+short+" позвони близкому. "+standalone}),question+"\n\n"+standalone);
  }
  assert.equal(assembleFinalAnswer({reply:question,takeaway:"Ты одна? Тогда позвони близкому. "+standalone}),question+"\n\n"+standalone);
  assert.equal(assembleFinalAnswer({reply:question,takeaway:after+" Можешь говорить вслух? Если нет, отложи телефон."}),question+"\n\n"+after);
  assert.doesNotMatch(safetyHandoff("chat-safe",question+" Тогда позвони близкому."),/позвони близкому/u);
  assert.equal(assembleFinalAnswer({ reply: question, takeaway: after }, { requestedText: true }), question);
  assert.equal(assembleFinalAnswer({ reply: question, takeaway: after + " Напиши мне, как получится." }), question + "\n\n" + after);
  for (const help of [after+" Сможешь написать позже?", "Ты одна? "+after+" Ты сможешь ответить？"]) {
    assert.equal(assembleFinalAnswer({reply:question,takeaway:help}), question+"\n\n"+after);
  }
  assert.equal(assembleFinalAnswer({reply:question,takeaway:before+" Ты одна?"}),question+"\n\n"+before);
  const safe = safetyHandoff("chat-safe", before + " " + question + " Тогда напиши мне свой адрес. " + after);
  assert.ok(safe.startsWith(before) && safe.endsWith(after));
  assert.doesNotMatch(safe, /адрес/u);
  assert.equal(assembleFinalAnswer({ reply: question, openNeed: "страшно", takeaway: after }), question + "\n\n" + after);
  for (const takeaway of ["Напиши мне, как получится.", "Напиши мне свой адрес.", "Ты сейчас в безопасности?", "Понимаю тебя."]) {
    assert.equal(assembleFinalAnswer({ reply: question, takeaway }), question);
  }
});

test("a local explanation without advice remains an explanation on the last credit", async () => {
  const message="Без советов. Можешь объяснить, почему трудно начать?";
  const authorTurn=planConversationTurn({text:message});
  assert.equal(authorTurn.need,"explain");
  assert.equal(authorTurn.episodeStyle,"no_advice");
  const reply="Если от первого варианта ждёшь совершенства, даже черновик может казаться экзаменом.";
  const result=await askCompanion({apiKey:"test",base:"https://example.test",remaining:1,message,
    context:{authorTurn,cardWork:[]},read:(raw,_cards,_status,_only,removed)=>({...JSON.parse(raw), removed}),request:async(_,init)=>{
      const body=JSON.parse(String(init?.body));
      assert.match(body.messages[0].content,/Без заданий/u);
      assert.doesNotMatch(body.messages[0].content,/способ самостоятельно проверить/u);
      assert.equal(body.response_format.json_schema.schema.properties.contextGap,undefined);
      return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
        reply,openNeed:"трудно начать",takeaway:"Составь план.",usedCards:["task-follow-through"],notes:[],
        recallTags:{assistant:["план"]},reflectionUpdate:{action:"step"}})}}]});
    }});
  assert.equal(result.reply,reply);
  assert.equal(result.removed,true);
  assert.deepEqual(result.usedCards,[]);
  assert.equal(result.recallTags,undefined);
  assert.equal(result.reflectionUpdate,undefined);
});

test("the trial story asks for a contribution before private notes and never requires a narrative comparison", () => {
  const schema = trialStoryFormat.json_schema.schema;
  assert.deepEqual(Object.keys(schema.properties), schema.required);
  assert.ok(schema.required.indexOf("reply") < schema.required.indexOf("alreadySaid"));
  assert.ok(!Object.hasOwn(schema.properties, "alreadyHeard"));
  const roles = contrastAnswerFormat.json_schema.schema.properties.gesture;
  assert.deepEqual(roles.required, ["recipient", "response"]);
  assert.ok(roles.properties.recipient.enum.includes("for_another"));
});

test("the trial summary only includes independent user quotes after the most recent boundary", () => {
  const first = "боюсь перемен", second = "и тоскую по дому";
  const trialTurn = { reply: "слова бота", trialTurn: true as const };
  const history = trialSources([
    { ...trialTurn, user: "давняя тревога" }, { ...trialTurn, user: "закончим", trialBoundary: true },
    { ...trialTurn, user: "чужие слова", rehearsal: true }, { ...trialTurn, user: first },
    { ...trialTurn, user: "текст сообщения", authorTask: "draft" },
  ]);
  assert.deepEqual(history, [first]);
  const thirdParty = "Мне не хватает денег";
  const withQuote = "Это мой брат написал: «" + thirdParty + "». Я за него волнуюсь";
  assert.equal(openTrialTopics([first, thirdParty], history, withQuote), undefined);
  assert.deepEqual(openTrialTopics([first, thirdParty, "Я за него волнуюсь"], history, withQuote), [first, "Я за него волнуюсь"]);
  assert.equal(openTrialTopics([first, thirdParty], [...history, thirdParty], withQuote), undefined);
  assert.equal(openTrialTopics([first, "боюсь", "слова бота", "давняя тревога"], history, second), undefined);
  assert.deepEqual(openTrialTopics([first, second], history, second), [first, second]);
  assert.deepEqual(openTrialTopics([second, first], history, second), [first, second]);
  assert.deepEqual(trialSources([{ ...trialTurn, user: first }, { user: second, reply: "" }]), [first]);
  assert.deepEqual(trialSources([{ ...trialTurn, user: first }, { user: second, reply: "Тебе безопасно здесь писать?" }]), []);
  assert.deepEqual(trialSources([{ ...trialTurn, user: first }, { ...trialTurn, user: "не сохраняй это" }]), []);
  assert.deepEqual(trialSources([
    { ...trialTurn, user: first, at: "2026-12-19T13:00:00Z" },
    { ...trialTurn, user: second, at: "2026-12-20T13:00:00Z", startedNewContext: true, trialResetBefore: true },
  ]), [second]);
  assert.equal(openTrialTopics([first, second], [first, second], "а важнее всего учёба"), undefined);
  assert.deepEqual(openTrialTopics([first, second], [first, second], "да", second), [first, second]);
  const schema = trialReviewFormat.json_schema.schema;
  assert.deepEqual(Object.keys(schema.properties), schema.required);
  const response = { openNeed: second, reply: "Итог", takeaway: "Шаг" };
  const options = { topics: [first, second], current: second + ". С чего начать?" };
  assert.equal(assembleFinalAnswer(response, options), "");
  const complete = { ...response, nextStep: "План" };
  assert.equal(assembleFinalAnswer(complete, options), "Итог\n\nШаг\n\nПлан");
  assert.equal(assembleFinalAnswer({ ...complete, openNeed: options.current }, options), "Итог\n\nШаг\n\nПлан");
  assert.equal(assembleFinalAnswer({ ...complete, openNeed: second + " и ухожу" }, options), "");
  assert.equal(assembleFinalAnswer({ ...complete, openNeed: "старая проблема" }, options), "");
  assert.equal(assembleFinalAnswer({ ...complete, openNeed: first }, options), "");
  assert.equal(assembleFinalAnswer(complete, { replyOnly: true }), response.reply);
  assert.equal(assembleFinalAnswer({ ...complete, openNeed: null }), response.reply);
  assert.equal(assembleFinalAnswer({ ...response, nextStep: "План" }), "Итог\n\nШаг");
});

test("an unresolved concern needs its own contribution even after a warm aside", () => {
  const schema = finalAnswerFormat.json_schema.schema;
  assert.deepEqual(Object.keys(schema.properties), schema.required);
  const response = { openNeed: "не знаю, с чего начать", unavailable: "разобрать всё", reply: "Очень за тебя рада!" };
  assert.equal(assembleFinalAnswer(response), "");
  assert.equal(assembleFinalAnswer({ ...response, takeaway: "Понимаю тебя." }), "");
  assert.equal(assembleFinalAnswer({ ...response, takeaway: "очень за тебя рада." }), "");
  const takeaway = "Сначала выбери одну вещь, которую захочется оставить.";
  assert.equal(assembleFinalAnswer({ ...response, takeaway }), response.reply + "\n\n" + takeaway);
  assert.equal(assembleFinalAnswer({ ...response, openNeed: null }), response.reply);
});

test("trial pacing does not turn a paid or completed conversation into a countdown", () => {
  for (const balance of [undefined, 0, 1]) assert.equal(trialPace(balance), "");
  assert.notEqual(trialPace(4), trialPace(3));
  assert.equal(trialPace(3), trialPace(2));
  const turn = { episodeStyle: "no_advice" as const, noQuestions: true };
  const connection = { episodeStyle: "default" as const, noQuestions: false, need: "connect" as const };
  assert.match(trialPace(9, connection, true), /недостающего факта/u);
  for (const prompt of [trialPace(8, connection, true, false), trialPace(9, {...connection, noQuestions:true}, true)]) {
    assert.match(prompt, /без вопросов/u);
    assert.doesNotMatch(prompt, /уточни/u);
  }
  assert.match(finalAnswerGuide(connection, false, false), /При relief/);
  for (const moment of ["joy", "enjoy_together"] as const) {
    const shared = trialPace(2, { ...connection, moment });
    assert.doesNotMatch(shared, /мало времени/);
    assert.match(shared, /развязку/);
    assert.doesNotMatch(shared, /Обыграй|Не повторяй существительные/);
    const after = trialPace(8, { ...connection, moment }, true);
    assert.match(after, /прежнем переживании/u);
    assert.doesNotMatch(after, /Обыграй|Прояви интерес, спроси/u);
    assert.match(after, /развязку/u);
    for (const quiet of [trialPace(8,{...connection,moment,noQuestions:true},true),trialPace(8,{...connection,moment},true,false)]) {
      assert.match(quiet,/без вопросов/u);
      assert.doesNotMatch(quiet,/спроси/iu);
    }
  }
  assert.doesNotMatch(finalAnswerGuide(connection, true, false), /При relief/);
  const contrast = finalAnswerGuide(connection, false, false, "", false, true);
  assert.match(contrast, /к кому как отнеслись/);
  assert.match(contrast, /При разном отношении/);
  assert.match(finalAnswerGuide(connection, false, false, "", true), /несколько незаконченных/);
  assert.match(finalAnswerGuide({ ...connection, need: "steady" }, false, false, "", true), /nextStep/);
  assert.doesNotMatch(finalAnswerGuide({ ...connection, worsening: true }, false, false), /При relief/);
  assert.match(finalAnswerGuide(turn, true, false), /без советов/);
  assert.match(finalAnswerGuide({ ...turn, acceptsBoundary: true }, true, false), /Прими границу/);
  assert.match(finalAnswerGuide(turn, false, true), /Выполни сам запрос/);
  assert.match(finalAnswerGuide({ ...turn, need: "steady" }, false, false), /одно доступное действие/);
  assert.match(finalAnswerGuide({ ...turn, worsening: true }, false, false), /без следующего задания/);
  const why = "Ну почему я так делаю";
  assert.match(finalAnswerGuide({ ...turn, need: "act" }, false, false, why), /проверить догадку/);
  assert.match(finalAnswerGuide(turn, true, false, why), /без советов/);
  assert.match(finalAnswerGuide(turn, false, true, why), /Выполни сам запрос/);
});

test("final delivery rejects a dangling prompt, an empty acknowledgment and a truncated exercise", () => {
  for (const reply of ["", "Понимаю тебя.", "Я рядом 🤍", "Что в этом сложнее всего?",
    "Попробуй. Напиши, что получилось.", "Если хочешь, можем продолжить завтра.",
    "Расскажи, как всё прошло", "unavailable: заговорить", "переписка ".repeat(330)]) {
    assert.ok(finalAnswerDefect(reply, "не знаю", false, false), reply.slice(0, 60));
  }
  assert.equal(finalAnswerDefect("Я рядом 🤍", "просто побудь молча", false, true), undefined);
});

test("the recipient of a question matters, including safety follow-ups", () => {
  const step = "Представь, что завтра свободно. Что выберешь? Сравни с первым вариантом.";
  const check = (task: string) => finalAnswerDefect("Это трудный выбор.\n\n" + task, "сложно выбрать", false, false, task);
  assert.equal(check(step), undefined);
  assert.equal(check("Представь на минуту, что срока нет. Что изменится? Сравнение подскажет, насколько мешает именно спешка."), undefined);
  assert.equal(check("На минуту представь другой график. Сравни оба варианта. Хватит ли времени на дорогу? Это поможет учесть задержки."), undefined);
  assert.ok(check("Представь другой график. Хочешь вместе обсудить? Это поможет учесть задержки."));
  assert.ok(check("Мысленно сравни оба варианта. Что скажешь мне? Запиши пару слов."));
  assert.ok(check("Представь встречу. Можешь написать сюда? Это поможет разобраться."));
  assert.ok(check("Представь встречу. Можешь рассказать подробнее? Это поможет разобраться."));
  assert.ok(check(step.split("?")[0] + "?"));
  assert.ok(check(step + " Напиши, что получилось."));
  assert.ok(check(step + " Хочешь вместе обсудить?"));
  const draft = "Сможешь подойти на пять минут раньше?";
  assert.equal(finalAnswerDefect(draft, "составь сообщение", true, false), undefined);
  assert.ok(finalAnswerDefect("«" + draft + "» Напиши, что получилось.", "составь сообщение", true, false));
  assert.equal(finalAnswerDefect("Можно написать так. «" + draft + "»", "как попросить", false, false), undefined);
  assert.equal(finalAnswerDefect("Тебе безопасно здесь писать?", "мне страшно", false, false), undefined);
});

test("feared outcomes link the private obstacle to the delivered field without changing action contracts", () => {
  assert.equal(withTrialFocus(companionConflictOpeningFormat, "feared_outcome"), companionConflictOpeningFormat);
  for (const [gap, line] of [["openPoint", "reply"], ["remaining", "nextTurn"]]) {
    const properties = {
      [gap]: { type: ["string", "null"], description: "private" },
      move: {type:"string", enum:["question", "help"]},
      [line]: { type: "string", description: "delivery rules", minLength: 1 },
    };
    const schema = {properties, required:Object.keys(properties)};
    const source = {json_schema:{schema}};
    const before = structuredClone(source);
    const final = withTrialFocus(source, "feared_outcome").json_schema.schema;
    assert.deepEqual(source, before);
    assert.deepEqual(final.required, schema.required);
    assert.deepEqual(final.properties.move, properties.move);
    assert.match(Reflect.get(final.properties, gap).description ?? "", /названной им помехой/);
    const output = Reflect.get(final.properties, line);
    assert.ok(output.description);
    assert.doesNotMatch(output.description, /explain/);
    assert.ok(output.description.startsWith("delivery rules") && output.description.includes(gap));
    assert.equal(output.minLength, 1);
    const typed = {json_schema:{schema:{properties:{...properties,[gap]:{type:"string",enum:["stop"]}}}}};
    assert.equal(withTrialFocus(typed, "feared_outcome"), typed);
  }
});

test("fear of an outcome survives composition without forcing action or overriding listening", async () => {
  const message = "Вдруг я собьюсь на первой строчке. Будет стыдно перед ребятами.";
  const previousReply = "А чего ты опасаешься?";
  for (const mode of ["normal", "listen", "retry"]) {
    const listening = mode === "listen";
    let calls = 0;
    const authorTurn = planConversationTurn({text:message, previousReply, style:listening ? "no_advice" : "default"});
    await askCompanion({apiKey:"test",base:"https://example.test",remaining:8,message,previousReply,
      trialFocus:{kind:"feared_outcome",quote:"Вдруг я собьюсь на первой строчке"},
      context:{recent:[{user:"Завтра выступление.",reply:previousReply}],authorTurn},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        calls++;
        const {messages,response_format} = JSON.parse(String(init?.body));
        const props = response_format.json_schema.schema.properties;
        if (calls === 2) {
          assert.ok(messages.some((m: {content:string}) => m.content.includes('"currentFocus":"Вдруг я собьюсь на первой строчке"')));
        } else if (listening) {
          assert.doesNotMatch(JSON.stringify(props),/названной им помехой/);
        } else {
          assert.doesNotMatch(JSON.stringify(messages), /"currentFocus"/);
          assert.ok(props.reflectionOnly);
          assert.match(props.observation.description, /названной им помехой/);
          assert.match(props.reply.description, /из observation/);
          assert.doesNotMatch(props.reply.description, /начни с действия/);
          assert.doesNotMatch(messages[0].content, /предложи свой вариант/);
        }
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          move:"response",reply:mode === "retry" && calls === 1 ? "" : "Я за тебя болею.",usedCards:[],
        })}}]});
      }});
    assert.equal(calls,mode === "retry" ? 2 : 1);
  }
});
