import { test } from "node:test";
import assert from "node:assert/strict";
import { askCompanion } from "./companion-model";
import { assessCompanionSafety, deliveredSafetyQuestion } from "./companion-safety";
import { asksToBeHeard, centersExample, brokenCompanionReply } from "./companion-reply";
import { planCardWork } from "./companion-card-work";
import { proposalEvidence } from "./companion-agency";
import { planConversationTurn } from "./companion-turn";
import { companionContext, readCompanionReply } from "./companion-memory";
import { emptyStore } from "./types";
import { storyQuestionParts, omitNarratedQuestion, omitOutcomeBeforeQuestion } from "./companion-prose";
import { continuingContactFormat, directConversation, companionEverydayFormat, companionPersonalMemoryFormat, companionCardTurnFormat, companionClarificationFormat, personalFocusFormat, obstacleReplyFormat, discussOptionsFormat, firstContactFormat, firstSupportDirection, helpOpening, openingSafety,
  followThroughFormat, listenOnlyFormat, mixedMomentFormat, withImmediateSupport, withPersonalUpdates, withTrialInquiry } from "./companion-reply-format";

test("an indirect preview of a story question keeps any extra qualification", () => {
  const question = "С кем ты собиралась поговорить после встречи?";
  for (const extra of ["", " наедине", " без свидетелей", " завтра", " с Петром"]) {
    const intro = "Понимаю. Мне интересно, с кем ты собиралась поговорить после встречи" + extra + ".";
    assert.deepEqual(storyQuestionParts(intro,question),{reply:"Понимаю.",question:question.slice(0,-1)+extra+"?"});
  }
  const reply="Мне интересно, с кем ты собиралась поговорить до встречи.";
  assert.deepEqual(storyQuestionParts(reply,question),{reply,question});
  for (const extra of [", но это личное", " наедине, но можешь не рассказывать", " — можешь не отвечать"]) {
    const intro = "Мне интересно, с кем ты собиралась поговорить после встречи" + extra + ".";
    assert.deepEqual(storyQuestionParts(intro,question),{reply:intro,question:""});
  }
});

test("explaining fatigue retains a grounded activity and barrier without inventing a task", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const quote = "сил нет даже встать";
  const why = "как вообще можно так устать";
  const text = `Хочу полить цветы, но ${quote}. Соседка сказала „Хочу вымыть окна“. Брат сказал: хочу помыть пол. Вот ${why}`;
  for (const [activityGoal, activityBarrierQuote, accepted] of [
    ["полить цветы", quote, true], ["полить цветы", "не могу подняться", false],
    [null, quote, false], ["пойти гулять", quote, false], ["вымыть окна", quote, false], ["помыть пол", quote, false],
  ] as const) {
    const plan = await planCardWork({ text, recent: [], threads: [], messageId: 2, at: "2026-12-30" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () => {
        const value = { ending: "open", blockedGoal: { kind: "capacity", quote }, moves: [],
          activityGoal, activityBarrierQuote, need: {kind: "explain", quote: why} };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    const turn = planConversationTurn({text, plan});
    assert.equal(turn.need, "explain");
    assert.equal(turn.blockedGoal, accepted ? "capacity" : undefined);
    assert.equal(planConversationTurn({text, plan, style: "no_advice"}).blockedGoal, undefined);
    if (!accepted) continue;
    for (const message of [text, text + "?"]) {
      const calls: string[] = [];
      await askCompanion({apiKey: "test", base: "https://example.test", message,
        context: {authorTurn: turn, activityBarrierQuote: plan.activityBarrierQuote, cardWork: [], recent: []},
        read: raw => JSON.parse(raw), request: async (_,init) => {
          calls.push(String(init?.body));
          const value = {reply:"Возможно, сказалась нагрузка. Как у тебя со сном?", notes:[],usedCards:[],noCardReason:"support"};
          return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(value)}}]});
        }});
      assert.ok(calls[0].includes("Ответь на вопрос о причине"), JSON.parse(calls[0]).response_format.json_schema.name);
    }
  }
});

test("the first writer gets the current barrier without selecting a follow-up or turning a quote into a goal", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const why = "откуда такая усталость";
  for (const [quote, point, need, expected] of [
    ["не могу собраться помыть пол", "start", "explain", true],
    ["на второй комнате кончились силы", "continue", "act", true],
    ["полшкафа разобрала и сил больше нет", "continue", "explain", true],
    ["неловко ещё раз просить соседку", "social", "connect", true],
    ["не могу собраться помыть пол", "start", "witness", false],
    ["не могу собраться помыть пол", "unknown-value", "explain", false],
    ["не могу собраться помыть пол", "start", "quoted", false],
    ["не могу начать переезд", "start", "reported", false],
  ] as const) {
    const text = need === "reported" ? `Сестра сказала: ${quote}. А я тут при чём?` :
      need === "quoted" ? `Подруга говорит «${quote}». ${why}` : `${quote}. ${why}`;
    const plan = await planCardWork({ text, recent: [], threads: [], messageId: 2, at: "2026-12-30" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async (_,init) => {
        const spec = JSON.parse(String(init?.body)).response_format.json_schema.schema.properties.blockedGoal;
        assert.ok(spec.required.includes("point"));
        const value = { ending: "open", blockedGoal: { kind: point === "social" ? "constraint" : "capacity", quote, point },
          need: {kind: need === "quoted" || need === "reported" ? "explain" : need, quote: need === "explain" ? why : quote}, moves: [] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    if (need === "reported") assert.equal(plan.difficulty, undefined);
    const turn = planConversationTurn({text, plan, fromIntake:true});
    assert.equal(turn.obstacleQuote, undefined);
    assert.deepEqual(turn.difficulty, expected ? {quote, point} : undefined, point + need);
    assert.equal(planConversationTurn({text, plan, style:"no_advice"}).difficulty, undefined);
    assert.equal(planConversationTurn({text, plan, stopping:true}).difficulty, undefined);
    if (!expected) continue;
    const calls: string[] = [];
    await askCompanion({apiKey:"test", base:"https://example.test", message:text, fromIntake:true, remaining:10,
      context:{authorTurn:turn, recent:[], cardWork:[]}, read:raw=>JSON.parse(raw), request:async (_,init) => {
        calls.push(String(init?.body));
        const value = {move:"question", reply:"Как давно это началось?", notes:[],usedCards:[],noCardReason:"support"};
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(value)}}]});
      }});
    const body = JSON.parse(calls[0]);
    assert.ok(body.messages.some((m: {content:string}) => m.content === JSON.stringify({obstacleQuote:quote})), point);
    assert.ok(body.messages[0].content.includes(point === "start" ? "подготовка" :
      point === "continue" ? "Сохрани достигнутое" : "неловкость перед кем-то"), point);
  }
});

test("a social obstacle after clarification can get one question without renewing the old request", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const previousReply = "А что мешает подготовиться к занятию?";
  const answeredGoal = "Уже неделю не могу собраться порепетировать";
  const quote = "в прошлый раз подруга помогла, теперь неловко просить";
  const question = "А как подруга тогда отнеслась к просьбе?";
  for (const mode of ["ask", "known", "noQuestions", "other", "stop", "leave"] as const) {
    const message = "К вечеру нет сил. " + quote + (mode === "noQuestions" ? ". Только без вопросов." : mode === "leave" ? ". Мне пора." : "");
    const authorTurn = planConversationTurn({text:message, previousReply, stopping:mode === "stop", plan:{
      departureQuote:mode === "leave" ? "Мне пора" : undefined,
      need:"act", blockedGoal:"capacity", answeredGoal,
      difficulty:{point:"social",quote:mode === "other" ? "не её слова" : quote},
    }});
    if (mode === "noQuestions") authorTurn.noQuestions = true;
    const calls: string[] = [];
    const result = await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,remaining:9,
      context:{authorTurn,answeredGoal,departureQuote:mode === "leave" ? "Мне пора" : undefined,recent:[{user:answeredGoal,reply:previousReply}],cardWork:[]},
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        calls.push(String(init?.body));
        const value = mode === "ask" ? {move:"question",reply:"",askNext:question} :
          mode === "noQuestions" && calls.length === 1 ? {move:"question",reply:question} :
          {move:"response",reply:"Рада, что тогда получилось.",askNext:null};
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          ...value,notes:[],usedCards:[],noCardReason:"support"
        })}}]});
      }});
    const schema = JSON.parse(calls[0]).response_format.json_schema.schema;
    assert.equal(schema.required.includes("askNext"),mode === "ask" || mode === "known",mode);
    if (mode === "ask") assert.equal(result.reply,question);
    else assert.doesNotMatch(result.reply,/\?/);
    if (mode === "noQuestions") assert.ok(calls.length <= 2);
    else assert.equal(calls.length,1);
  }
});

test("the first writer can address the disclosure without taking a quoted feeling for the speaker's", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const quote = "никак не могу зайти на занятия";
  const concern = "боюсь снова подвести всех";
  for (const [tail, own] of [[concern, true], [`тренер сказал: ${concern}`, false], [`мне написали «${concern}»`, false]] as const) {
    const text = `${quote}. ${tail}`;
    const plan = await planCardWork({ text, recent: [], threads: [], messageId: 2, at: "2026-12-30" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () =>
        Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          blockedGoal: {kind:"capacity", point:"start", quote}, need:{kind:"connect",quote:concern}, ending:"open", moves:[]
        }) } }] }) });
    const authorTurn = planConversationTurn({text,plan,fromIntake:true});
    assert.equal(authorTurn.difficulty?.concern,own ? concern : undefined);
    for (const move of own ? ["normalize", "explain", "question", "help", "response"] : ["question"]) {
      const calls: string[] = [];
      const result = await askCompanion({apiKey:"test",base:"https://example.test",message:text,remaining:10,fromIntake:true,
        context:{authorTurn,recent:[],cardWork:[]}, read:raw=>JSON.parse(raw), request:async (_,init)=>{
          calls.push(String(init?.body));
          return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
            move,reply:own ? "Мне жаль." : "Что в прошлый раз произошло?",askNext:own ? "А как они тогда отреагировали?" : null,notes:[],usedCards:[],noCardReason:"support"
          })}}]});
        }});
      const body = JSON.parse(calls[0]);
      assert.equal(body.messages.some((m:{content:string})=>m.content===JSON.stringify({concern})),own);
      assert.equal(body.response_format.json_schema.schema.required.includes("askNext"),own);
      assert.doesNotMatch(JSON.stringify(body.response_format), /поддержи обращение к врачу/);
      assert.match(body.messages[0].content, /Не направляй к врачу автоматически/);
      if (own) assert.match(result.reply,/А как они тогда отреагировали\?/);
      assert.equal(calls.length,1);
    }
  }
});

test("fatigue guidance does not solicit more history after a boundary or at the trial limit", async () => {
  const card = "fatigue-recent-load";
  for (const [remaining, noQuestions] of [[9,true],[1,false],[9,false]] as const) {
    const message = "Несколько недель не хватает сил на привычные дела." + (noQuestions ? " Без вопросов." : "");
    const authorTurn = { ...planConversationTurn({text:message}), noQuestions };
    const prompts: string[] = [];
    const reply = "Сейчас можно взять только ту часть дела, на которую хватает сил.";
    const delivered = await askCompanion({
      apiKey:"test",base:"https://example.test",message,remaining,
      context:{ authorTurn, recent:[], activityBarrierQuote:"не хватает сил на привычные дела",
        cardWork:[{card,action:"start",phase:"clarify",title:"Усталость",goal:"Разобраться",
          known:[message],guide:"Учитывай трудность",opening:true}] },
      read:raw=>JSON.parse(raw), request:async (_,init)=>{
        prompts.push(JSON.parse(String(init?.body)).messages[0].content);
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          ...(remaining === 1 ? {reply,openNeed:null,unavailable:null,takeaway:null} :
            {move:"help",nextTurn:reply,askNow:null,reply:""}),usedCards:[card],notes:[]
        })}}]});
      },
    });
    assert.equal(prompts.length,1);
    assert.equal(delivered.reply,reply);
    assert.match(prompts[0],/резком ухудшении/);
    assert.equal(prompts[0].includes("выясни, что изменилось в жизни"),remaining > 1 && !noQuestions);
  }
});

test("fatigue clarification preserves direct requests and urgent care without automatic referral", async () => {
  const card = "fatigue-recent-load";
  for (const suffix of ["", " Стоит ли мне идти к врачу?"]) {
    const message = "Несколько недель не хватает сил на привычные дела." + suffix;
    const reply = suffix ? "Да, это стоит обсудить с врачом." : "Как ты спишь в последние дни?";
    const calls: string[] = [];
    const delivered = await askCompanion({
      apiKey: "test", base: "https://example.test", message, remaining: 9,
      context: { recent: [], activityBarrierQuote: "не хватает сил на привычные дела",
        cardWork: [{ card, action: "start", phase: "clarify",
        title: "Усталость", goal: "Разобраться", known: [message], guide: "Уточни неизвестное", opening: true }] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        calls.push(String(init?.body));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          move: suffix ? "help" : "question", nextTurn: suffix ? reply : "", askNow: suffix ? null : reply,
          reply: "", usedCards: [card], notes: []
        }) } }] });
      }
    });
    const body = JSON.parse(calls[0]);
    const prompt = body.messages[0].content;
    const fields = body.response_format.json_schema.schema.properties;
    assert.equal(fields.askNow?.description?.includes("посильный шаг") ?? false, !suffix);
    assert.equal(delivered.reply, reply);
    assert.match(prompt, /Не направляй к врачу автоматически/);
    assert.match(prompt, /На прямой вопрос о враче ответь сразу/);
    assert.match(prompt, /резком ухудшении/);
  }
});

test("partial agreement preserves a new constraint without assigning the whole offer to the speaker", async () => {
  const previousReply = "Можно попросить коллегу прислать материалы и вместе записать видео.";
  const quote = "Попрошу материалы";
  const replyFocus = "а записываться с кем-то мне неловко";
  const message = quote + ", " + replyFocus;
  for (const [state, card] of [["chosen", null], ["open", null], ["chosen", "gambling-harm"],
    ["chosen", "unsafe-control"], ["chosen", "fear-in-the-room"]] as const) {
    const proposal = proposalEvidence(previousReply, message, quote, state);
    assert.equal(proposal.state, state);
    const calls: string[] = [];
    const reply = "Можно записать звук отдельно, если тебе так удобнее.";
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message, previousReply, remaining: 8,
      context: { proposal, replyFocus, recent: [{ user: "Трудно подготовить ролик", reply: previousReply }],
        cardWork: card ? [{ action: "use", card, phase: "clarify", title: card, goal: "Уточнить риск",
          known: [message], guide: "Уточни риск" }] : [] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        calls.push(String(init?.body));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          reply, usedCards: [], notes: [], noCardReason: "support"
        }) } }] });
      }
    });
    const { messages } = JSON.parse(calls[0]);
    assert.equal(messages[0].content.includes("Остальные части твоего совета"), state === "chosen" && !card);
    if (state === "chosen" && !card) {
      assert.ok(calls[0].includes(quote) && calls[0].includes(replyFocus));
      assert.equal(result.reply, reply);
    }
    assert.equal(calls.length, 1);
  }
});

test("a fresh disclosure after declining help takes priority over early trial advice", async () => {
  const previousReply = "Может, отдашь заказ коллеге?";
  const proposal = {state:"declined" as const, quote:"Не хочу."};
  for (const [replyFocus, explore, intent] of [["Я теперь боюсь с ним встречаться.",true],["Как перенести срок?",false],["Предложи другой способ получить справку.",false,"help"]] as const) {
    const message = proposal.quote+" "+replyFocus;
    const authorTurn = planConversationTurn({text:message,previousReply,intent,plan:{proposal,replyFocus,need:"act"}});
    const calls:string[] = [];
    await askCompanion({apiKey:"test",base:"https://example.test",message,previousReply,previousMessage:"Не успеваю",remaining:8,
      context:{authorTurn,proposal,replyFocus,cardWork:[],recent:[{user:"Не успеваю",reply:previousReply}]},
      read:raw=>JSON.parse(raw),request:async (_,init)=>{
        calls.push(String(init?.body));
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          reply:"Что между вами произошло?",notes:[],usedCards:[],noCardReason:"support"
        })}}]});
      }});
    const prompt = JSON.parse(calls[0]).messages[0].content;
    assert.equal(prompt.includes("Не проси обосновать отказ"),explore);
    if (explore) assert.doesNotMatch(prompt,/предложи подход с другим принципом действия|Если понятна трудность, уже сейчас помоги/);
  }
});

test("an unexplained reaction at intake can be explored despite doubt, unless questions are closed", async () => {
  const intakeGap = "мне стало легче";
  const quote = "теперь за это стыдно";
  const message = `Когда поезд отменили, ${intakeGap}, но ${quote}.`;
  for (const [hasGap, noQuestions] of [[true, false], [false, false], [true, true]]) {
    const open = hasGap && !noQuestions;
    const reply = open ? "А что в поездке тебя так беспокоило?" : "Само облегчение ещё ничего плохого о тебе не говорит.";
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message, remaining: 10, fromIntake: true,
      context: {
        recent: [], cardWork: [], intakeGap: hasGap ? intakeGap : undefined,
        sharedMoment: "mixed", mixedFocus: { kind: "doubt", quote },
        authorTurn: { ...planConversationTurn({ text: message, fromIntake: true }), noQuestions },
      },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const prompt = JSON.parse(String(init?.body)).messages[0].content;
        assert.equal(prompt.includes("В intakeGap момент"), open);
        assert.equal(prompt.includes("Сейчас без вопроса."), !open);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          move: open ? "question" : "normalize", reply, notes: [], usedCards: [], noCardReason: "support"
        }) } }] });
      }
    });
    assert.equal(result.reply, reply);
  }
});

test("the current barrier is not evidence that the earlier goal belongs to the speaker", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const quote = "Даже начать отчёт нет сил";
  const reply = "Что случилось?";
  const plan = await planCardWork({ text: quote, recent: [{user:"Устала", reply}], threads: [], messageId:2, at:"2026-12-30" },
    {apiKey:"test",base:"https://example.test",model:"test",request: async () =>
      Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        blockedGoal:{kind:"constraint",quote,point:"start"}, need:{kind:"explore",quote}, answeredGoal:quote, ending:"open", moves:[]
      })}}]})});
  const turn = planConversationTurn({text:quote, previousReply:reply, plan});
  assert.equal(turn.constraintContext, quote);
  assert.equal(turn.difficulty, undefined);
  assert.equal(turn.blockedGoal, undefined);
});

test("intake can react before a question without changing the next trial turn", () => {
  const intake = withTrialInquiry(followThroughFormat, undefined, true).json_schema.schema;
  const fields = Object.keys(intake.properties);
  assert.ok(fields.includes("shortReaction"));
  assert.ok(fields.indexOf("shortReaction") < fields.indexOf("askNext"));
  assert.deepEqual(intake.required, fields);
  assert.ok(!("shortReaction" in withTrialInquiry(followThroughFormat).json_schema.schema.properties));
  assert.ok(!("shortReaction" in followThroughFormat.json_schema.schema.properties));
});

test("intake delivers sympathy with the new question in one writer call", async () => {
  const message = "Первый раз забрала из мастерской свои чашки и по дороге разбила одну. Сижу на кухне, реву.";
  const authorTurn = planConversationTurn({ text: message, plan: { need: "connect" } });
  let calls = 0;
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
    fromIntake: true, remaining: 10,
    context: { recent: [], intakeGap: "Сижу на кухне, реву.", sharedMoment: "unread", authorTurn },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      const format = body.response_format.json_schema;
      assert.doesNotMatch(body.messages[0].content, /Не спеши поздравлять или утешать/);
      assert.match(body.messages[0].content, /Без версий ответа и стикеров/);
      assert.equal(format.name, "companion_trial_inquiry");
      assert.ok(format.schema.properties.shortReaction);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        move: "question", shortReaction: "Как жалко.", askNext: "Какой она была?", reply: "", usedCards: [],
      }) } }] });
    } });
  assert.equal(result.reply, "Как жалко. Какой она была?");
  assert.equal(calls, 1);
});

test("a spaced chat smile is part of the reaction, a second sentence stays excluded", async () => {
  const message = "Первый раз решилась поехать одна. Я у моря!)";
  const authorTurn = planConversationTurn({ text: message, plan: { need: "connect" } });
  const question = "Какая там погода?";
  for (const [shortReaction, prefix] of [
    ["Как здорово! )", "Как здорово!) "], ["Как здорово!))", "Как здорово!)) "],
    ["Как жаль... (", "Как жаль...( "], ["Ух! Езжай! )", ""], ["Ух! \n)", ""],
    ["Ты уверена? )", ""], ["Здорово! ) Ага.", ""],
    ["Ага. иди туда! )", ""], ["Ух... ещё что-то!)", ""],
    ["Я у моря! )", ""], ["Я у моря!", ""], ["Я у моря!))", ""], ["Я у моря!(", ""],
  ]) {
    let calls = 0;
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      fromIntake: true, remaining: 10, context: { recent: [], sharedMoment: "unread", authorTurn },
      read: raw => JSON.parse(raw), request: async () => {
        calls++;
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          move: "question", shortReaction, askNext: question, reply: "", usedCards: [],
        }) } }] });
      } });
    assert.equal(result.reply, prefix + question, shortReaction);
    assert.equal(calls, 1);
  }
});

test("intake never prepends an optional reaction to a warning or direct answer", async () => {
  const message = "У двери опять лежит записка без подписи. Совсем не рада этому.";
  const authorTurn = planConversationTurn({ text: message, plan: { need: "connect" } });
  for (const [move, reply] of [
    ["danger", "Если небезопасно, закрой чат."],
    ["direct_request", "Пожалуйста, больше не оставляй мне записки."],
    ["help", "Если хочется, сохрани фотографию записки."],
  ]) {
    let calls = 0;
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      fromIntake: true, remaining: 10, context: { recent: [], sharedMoment: "unread", authorTurn },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        calls++;
        const format = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.equal(format.name, "companion_trial_inquiry");
        assert.ok(format.schema.properties.shortReaction);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          move, shortReaction: "Всё безопасно.", askNext: "", reply, usedCards: [],
        }) } }] });
      } });
    assert.equal(result.reply, reply);
    assert.equal(calls, 1);
  }
});

test("malformed intake JSON still reaches the existing fallback", async () => {
  const message = "Первый раз пела на сцене. Пока не знаю, как всё прошло.";
  const authorTurn = planConversationTurn({ text: message, plan: { need: "connect" } });
  const reply = "А что сказали после выступления?";
  for (const invalid of [true, "Что случилось?"]) {
    let calls = 0;
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      fromIntake: true, remaining: 10, context: { recent: [], sharedMoment: "unread", authorTurn },
      read: raw => readCompanionReply(raw, message, { topics: [], notes: [] }),
      request: async (_, init) => {
        calls++;
        const format = JSON.parse(String(init?.body)).response_format;
        if (calls === 1) assert.equal(format.json_schema.name, "companion_trial_inquiry");
        else assert.ok(!format);
        const content = calls === 1 ? JSON.stringify(invalid) : reply;
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      } });
    assert.equal(result.reply, reply);
    assert.equal(calls, 2);
  }
});

test("a current obstacle reaches the writer without needing a card or opening a case", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const text = "Хочу продолжить учёбу, а на занятия после работы не остаётся сил. Подруга говорит «меня не пускают».";
  for (const [quote, accepted] of [
    ["после работы не остаётся сил", true], ["меня не пускают", false], ["не хватает времени", false], ["сил", false],
  ] as const) {
    const plan = await planCardWork({ text, recent: [], threads: [], messageId: 2, at: "2026-12-17" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async (_, init) => {
        const format = JSON.parse(String(init?.body)).response_format;
        assert.equal(format.json_schema.schema.required[0], "blockedGoal");
        const value = { ending: "open", blockedGoal: { kind: "capacity", quote }, moves: [] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.equal(plan.blockedGoal, accepted ? "capacity" : undefined, quote);
    assert.deepEqual(plan.cues, []);
    const authorTurn = planConversationTurn({ text, plan });
    assert.equal(authorTurn.blockedGoal, plan.blockedGoal);
    const calls: boolean[] = [];
    await askCompanion({ apiKey: "test", base: "https://example.test", message: text,
      context: { authorTurn, recent: [], cardWork: [], receivedAt: "2026-12-17T12:00:00Z" },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const active = body.messages[0].content.includes(helpOpening);
        calls.push(active);
        if (active) assert.ok(body.messages[0].content.includes(openingSafety));
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          move: "question", reply: "В выходные учиться получается?", notes: [], usedCards: [],
        }) } }] });
      } });
    assert.equal(calls[0], accepted, quote);
  }
});

test("an explicit veto on humor is distinct from an incomplete review, on both start and use", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const card = "voice-playful-image";
  const text = "Мне уже не смешно, я так и не сдала экзамен";
  const recent = [{ user: "Я тот ещё клоун", reply: "Весёлая история)" }];
  for (const action of ["start", "use"]) for (const veto of [true, false]) {
    const plan = await planCardWork({ text, recent, threads: [], messageId: 3, at: "2026-12-18" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async (_, init) => {
        const value = JSON.parse(String(init?.body)).response_format.type === "json_object"
          ? { approved: [], oneTurn: [], excluded: veto ? [card] : [] }
          : { ending: "open", moves: [{ action, card, quote: text, id: "", phase: "work", focus: "", caseId: "new" }] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.equal(plan.followUpGuard, veto ? "skip_joke" : undefined);
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.cues, []);
    const input = { text, plan, previousReply: recent[0].reply };
    assert.equal(planConversationTurn(input).followUpGuard, plan.followUpGuard);
    assert.equal(planConversationTurn({ ...input, newEpisode: true }).followUpGuard, undefined);
    assert.equal(planConversationTurn({ ...input, style: "no_advice" }).followUpGuard, undefined);
    assert.equal(planConversationTurn({ ...input, intent: "draft" }).followUpGuard, undefined);
  }
});

test("advice feedback requires both sources and preserves corrections without implying consent", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const text = "У нас нет автобуса. Он говорит «сегодня рейсов нет».";
  const recent = [{ user: "Опаздываю", reply: "Попробуй сесть на автобус." }];
  for (const [suggestion, fresh, accepted] of [
    ["сесть на автобус", "У нас нет автобуса", true], ["вызвать такси", "У нас нет автобуса", false],
    ["сесть на автобус", "сегодня рейсов нет", false], ["сесть на автобус", "не хочу ехать", false],
  ] as const) {
    const plan = await planCardWork({ text, recent, threads: [], messageId: 3, at: "2026-12-18" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () => {
        const value = { ending: "repair", moves: [], correctionPair: { claim: recent[0].reply, correction: "У нас нет автобуса" },
          blockedGoal: { kind: "constraint", quote: "У нас нет автобуса" },
          afterSuggestion: { suggestion, fresh, decision: "", state: "open", feedback: null } };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.equal(plan.followUpGuard, accepted ? "check_suggestion" : undefined);
    assert.equal(plan.obstacleQuote, accepted ? "У нас нет автобуса" : undefined);
    assert.equal(plan.decidedSuggestion, undefined);
    assert.deepEqual(plan.changes, []);
    const input = { text, plan, intent: plan.authorIntent, previousReply: recent[0].reply };
    assert.equal(planConversationTurn(input).followUpGuard, plan.followUpGuard);
    const refused = { ...plan, proposal: { state: "declined", quote: "не поеду" } as const, replyFocus: "мне грустно" };
    assert.equal(planConversationTurn({ ...input, plan: refused }).followUpGuard, undefined);
  }
});

test("a whole answer can qualify an open suggestion without choosing it or starting work", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const recent = [{ user: "Тяжело добираться", reply: "Может, утром поехать на автобусе? Так получится?" }];
  const text = "Утром автобусов нет";
  const offer = { suggestion: "утром поехать на автобусе", decision: "", state: "open", fresh: "", feedback: null };
  for (const [message, quote, pivot, expected] of [
    [text, text, offer, true],
    [text, text, { ...offer, fresh: text }, true],
    ["Далеко", "Далеко", offer, true],
    ["Даже начать отчёт нет сил", "Даже начать отчёт нет сил", offer, true],
    ["Дорого", "Дорого", { ...offer, fresh: "Дорого" }, true],
    ["Далеко!", "Далеко!", { ...offer, fresh: "Далеко" }, true],
    ["Дорого.", "Дорого", { ...offer, fresh: "Дорого." }, true],
    ["Хорошо!", "Хорошо!", { ...offer, fresh: "Хорошо" }, false],
    ["Утром автобусов нет, придумай ещё", text, { ...offer, fresh: text }, false],
    ["Утром автобусов нет, придумай ещё", "Утром автобусов нет, придумай ещё", { ...offer, fresh: text }, false],
    ["Утром автобусов нет, помоги", "Утром автобусов нет, помоги", offer, false],
    ["Хорошо", "Хорошо", offer, false],
    [text, text, { ...offer, fresh: "там нет рейсов" }, false],
    [text, text, { ...offer, suggestion: "лучше пешком" }, false],
    [text, text, { ...offer, decision: text }, false],
    ["Он сказал «Утром автобусов нет»", text, offer, false],
    ["Утром автобусов нет. Но мне уже помогли", text, offer, false],
    ["не хочу", "не хочу", { ...offer, decision: "не хочу", state: "declined" }, false],
    ["хорошая идея", "хорошая идея", { ...offer, feedback: "хорошая идея" }, false],
  ] as const) {
    const value = { ending: "open", moves: [], need: { kind: "connect", quote: message },
      blockedGoal: { kind: "constraint", quote, point: message.includes("начать") ? "start" : "unclear" }, afterSuggestion: pivot };
    const plan = await planCardWork({ text: message, recent, threads: [], messageId: 3, at: "2026-12-29" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () =>
        Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] }) });
    const input = { text: message, plan, previousReply: recent[0].reply };
    const receives = (turn: ReturnType<typeof planConversationTurn>) => turn.personalFocus === "reconsider";
    assert.equal(receives(planConversationTurn(input)), expected, JSON.stringify(value));
    assert.equal(plan.decidedSuggestion, undefined);
    assert.deepEqual(plan.changes, []);
    if (!expected) continue;
    assert.equal(plan.proposal?.state, "open");
    assert.equal(plan.obstacleQuote, message);
    assert.equal(planConversationTurn(input).blockedGoal, undefined);
    assert.ok(!receives(planConversationTurn({ ...input, style: "no_advice" })));
    assert.ok(!receives(planConversationTurn({ ...input, newEpisode: true })));
    assert.ok(!receives(planConversationTurn({ ...input, text: message + ", как тогда добраться?" })));
    assert.ok(!receives(planConversationTurn({ ...input, intent: "help" })));
    for (const intent of ["stop_exploring", "private_detail", "draft", "listen"] as const)
      assert.ok(!receives(planConversationTurn({ ...input, intent })));
  }
});

test("a fresh personal goal takes precedence over an open suggestion but never over a concrete request", () => {
  const plan = { need: "connect", proposal: { state: "open" }, followUpGuard: "check_suggestion" } as const;
  const input = { text: "Мне просто хочется быть с ними на равных", previousReply: "Может, напишешь им?", plan };
  assert.equal(planConversationTurn(input).personalFocus, "connect");
  assert.equal(planConversationTurn({ ...input, intent: "clarification" }).personalFocus, "connect");
  assert.equal(planConversationTurn({ ...input, intent: "clarification", plan: { need: "explore" } }).personalFocus, "explore");
  assert.equal(planConversationTurn({ ...input, newEpisode: true }).personalFocus, undefined);
  assert.equal(planConversationTurn({ ...input, style: "no_advice" }).personalFocus, undefined);
  for (const intent of ["draft", "help", "listen", "stop_exploring", "private_detail"] as const) {
    assert.equal(planConversationTurn({ ...input, intent }).personalFocus, undefined);
  }
  for (const change of [{ need: "act" }, { need: "explore" }, { sharedMoment: "mixed" },
    { blockedGoal: "constraint" }, { proposal: { state: "open", feedbackOnly: true } },
    { answeredGoal: "была бы своя комната" }, { worsening: "хуже" }] as const) {
    assert.equal(planConversationTurn({ ...input, plan: { ...plan, ...change } }).personalFocus, undefined);
  }
});

test("questions about an incidental example are distinct from interest in the person or a literal task", () => {
  const spill = "В столовой я уронила поднос, так стыдно возвращаться.";
  const aside = { example: "поднос", goal: null, obstacle: null };
  assert.equal(centersExample("Можно попросить сотрудника помочь с подносом.",spill,aside), false);
  assert.equal(centersExample("Попробуй купить поднос с ручками.",spill,aside), true);
  assert.equal(centersExample("Попробуй купить поднос, можно попросить друга помочь с покупкой.",spill,aside), true);
  assert.equal(centersExample("Какой поднос ты выберешь?",spill,aside), true);
  const text = "Мне важно, чтобы обо мне вспоминали. Хоть бы открытку прислали.";
  const focus = { example: "открытка", goal: "обо мне вспоминали" };
  assert.ok(centersExample("А какую открытку тебе хочется?", text, focus));
  assert.ok(centersExample("Можно попросить открытку.", text, focus));
  assert.ok(!centersExample("Про открытку можно рассказать, когда объясняешь, почему тебе одиноко.", text, focus));
  assert.ok(centersExample("Можно сказать, что хочешь открытку.", text, focus));
  assert.ok(centersExample("Стоит обсудить открытку.", text, focus));
  assert.ok(centersExample("Можно сказать про открытку, что её надо отправить сегодня.", text, focus));
  assert.ok(centersExample("Попроси подарок, а если спросят зачем, можно сказать, что тебе одиноко.",
    "Мне не хватает внимания. Вот хотя бы подарок.", { example:"подарок", goal:"внимания" }));
  assert.ok(brokenCompanionReply("Мне жаль.\nopening: в офисе", text));
  assert.ok(!centersExample("От кого тебе больше всего хочется получить открытку?", text, focus));
  assert.ok(centersExample("Попроси прислать открытку.", text, focus, true));
  assert.ok(!centersExample("Что за открытка?", "Мне грустно", focus));
  assert.ok(!centersExample("Ты упомянула открытку. Чьего внимания не хватает?", text, focus));
  assert.ok(!centersExample("Какую открытку?", text, { ...focus, goal: "открытку прислали" }));
  assert.ok(!centersExample("Какую открытку?", text, null));
  const news = "Редактор вернул рукопись, и я не знаю, почему меня так задели его слова.";
  const meaning = "Что ты услышала в словах редактора?";
  assert.ok(!centersExample(meaning, news, { goal: null, example: "редактор" }));
  assert.ok(!centersExample(meaning, news, { goal: "не знаю, почему", example: "редактор" }));
  assert.ok(!centersExample("Что для тебя прозвучало в словах редактора?", news, { goal: null, example: "редактор" }));
  assert.ok(!centersExample("Что задело тебя в словах редактора?", news, { goal: null, example: "редактор" }));
  assert.ok(!centersExample("Что в отзыве редактора было особенно неприятно?", news, { goal: null, example: "редактор" }));
  assert.ok(centersExample("Какого редактора ты бы выбрала?", news, { goal: null, example: "редактор" }));
  assert.ok(centersExample("Какую открытку тебе хотелось бы?", text, { goal: null, example: "открытка" }));
  assert.ok(centersExample("Попроси редактора объяснить.", news, { goal: null, example: "редактор" }));
  assert.ok(brokenCompanionReply("Мне жаль.\nfocus: нет работы", text));
  assert.ok(brokenCompanionReply("Вот это да!\ngoal: нет работы", text));
  assert.ok(brokenCompanionReply('{"goal": "ответ"}', text));
});

test("a person marked as an incidental example does not erase the meaning of their words", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const message = "Капитан сказал, что мы наконец заиграли. Я чуть не расплакалась, сама не знаю почему.";
  const previousReply = "Как прошёл матч?";
  const reply = "Может, тебе показалось, что раньше твои усилия никто не замечал.";
  const askNext = "Что ты услышала в словах капитана?";
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "explore" } });
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", remaining: 8, message, previousReply,
    context: { authorTurn, recent: [{ user: "Я несколько месяцев тренировалась.", reply: previousReply }],
      opening: { kind: "contrast", quote: "Я чуть не расплакалась" } },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      calls++;
      const fields = JSON.parse(String(init?.body)).response_format.json_schema.schema.properties;
      assert.ok(fields.focus && fields.askNext);
      const content = JSON.stringify({ focus: { goal: null, example: "капитан" }, move: "question",
        reply, askNext, notes: [], usedCards: [], noCardReason: "support" });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.reply, reply + " " + askNext);
});

test("rewriting an example question preserves focus, including a failed structured retry", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const message = "Мне хотелось внимания. Хоть бы букет принесли.";
  const previousReply = "А что случилось?";
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "explore" } });
  for (const mode of ["ok", "advice", "question", "plain"]) {
    let calls = 0;
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
      context: { recent: [{ user: "Праздник прошёл странно", reply: previousReply }], authorTurn },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        calls++;
        if (calls <= 2) assert.equal(body.response_format.json_schema.schema.required[0], "focus");
        if (mode === "plain" && calls === 2) return new Response(null, { status: 422 });
        const reply = calls === 1 ? "Какой букет тебе хотелось бы?" : mode === "ok" ? "Мне так жаль." :
          mode === "question" ? "А что теперь?" : "Попроси принести букет.";
        const content = calls === 3 ? reply : JSON.stringify({ reply, move: "response",
          focus: { goal: "внимания", example: calls === 1 ? "букет" : null }, notes: [], usedCards: [], noCardReason: "support" });
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      } });
    assert.equal(calls, mode === "plain" ? 3 : 2);
    assert.equal(result.focus, undefined);
    if (mode === "ok") assert.equal(result.reply, "Мне так жаль.");
    else assert.doesNotMatch(result.reply, /букет|что теперь/iu);
  }
});

test("writer isolates the goal before speaking and keeps the original schema for practical turns", () => {
  for (const original of [companionCardTurnFormat, companionClarificationFormat, followThroughFormat]) {
    const before = JSON.stringify(original);
    const schema = personalFocusFormat(withPersonalUpdates(original), false).json_schema.schema;
    assert.deepEqual(schema.required, Object.keys(schema.properties));
    assert.equal(schema.required[0], "focus");
    assert.ok(schema.required.includes("personalUpdates"));
    const active = personalFocusFormat(original, true, true).json_schema.schema;
    if (original !== companionClarificationFormat) {
      for (const canAsk of [true, false]) {
        const revised = personalFocusFormat(original, canAsk, "reconsider").json_schema.schema;
        const normal = personalFocusFormat(original, canAsk, true).json_schema.schema;
        assert.deepEqual(revised.required, normal.required);
        assert.deepEqual(revised.properties.move, normal.properties.move);
        assert.match(JSON.stringify(revised.properties), /ещё неизвестен после этого ответа/);
        assert.doesNotMatch(JSON.stringify(revised.properties), /Помоги с obstacle/);
      }
    }
    assert.ok("focus" in active.properties);
    const focus = active.properties.focus as { required: string[]; properties: object };
    assert.deepEqual(focus.required, ["goal", "example", "obstacle"]);
    assert.deepEqual(focus.required, Object.keys(focus.properties));
    assert.ok("focus" in schema.properties && !JSON.stringify(schema.properties.focus).includes("opening"));
    if ("move" in schema.properties) {
      const moves = (schema.properties.move as { enum: string[] }).enum;
      assert.ok(!moves.includes("help") && !moves.includes("question"));
    }
    assert.equal(JSON.stringify(original), before);
  }
  assert.equal(personalFocusFormat(listenOnlyFormat, true), listenOnlyFormat);
});

test("a new story can invite curiosity without reopening a known wish or ignoring a boundary", async () => {
  const text = "А потом мы все вместе придумали финал!";
  const reaction = "Вот это поворот!";
  const question = " Кто придумал последнюю сцену?";
  for (const [recentReplies, noQuestions, wish, expected] of [
    [["Мне жаль."], false, null, reaction + question],
    [["Как так?", "И что было дальше?"], false, null, reaction],
    [["Как так? Слушаю.", "И что было дальше? Интересно."], false, null, reaction],
    [[question.trim()], false, null, reaction],
    [["Как так?", "Он сказал «ты где?»"], false, null, reaction + question],
    [["Мне жаль."], true, null, reaction],
    [["Мне жаль."], false, "хотела поддержки", reaction],
  ] as const) {
    const recent = recentReplies.map(reply => ({ user: "Мы ставим спектакль.", reply }));
    const previousReply = recentReplies.at(-1);
    const plan = { need: "connect", sharedMoment: "different_reactions" } as const;
    const authorTurn = { ...planConversationTurn({ text, previousReply, plan }), noQuestions };
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message: text, previousReply,
      context: { recent, authorTurn, sharedMoment: plan.sharedMoment, cardWork: [] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const format = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.equal(format.name, "companion_support_follow_up");
        assert.ok(format.schema.properties.move.enum.includes("story"));
        assert.ok(!format.schema.properties.person);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          person: "команда", move: "story", wish, reply: reaction + question + " А как всё прошло?",
          askInstead: "И чего ты от них ждала?", followUp: "А как всё прошло?", notes: [], usedCards: [], noCardReason: "support",
        }) } }] });
      } });
    assert.equal(result.reply, expected);
    for (const field of ["askInstead", "wish", "person"]) assert.ok(!(field in result));
    assert.ok(!result.followUp);
  }
});

test("continued joy skips the private story recap but keeps the sticker gate and diary", async () => {
  const message = "Я так рада, меня взяли в команду!";
  for (const previousReply of [undefined, "Отбор уже близко!", "И как прошёл отбор?"]) {
    const recent = previousReply ? [{ user: "Еду на отбор", reply: previousReply }] : [];
    const plan = { need: "connect", sharedMoment: "joy" } as const;
    const authorTurn = planConversationTurn({ text: message, previousReply, plan });
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
      context: { recent, authorTurn, sharedMoment: plan.sharedMoment, cardWork: [] },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const request = JSON.parse(String(init?.body));
        const schema = request.response_format.json_schema.schema;
        assert.equal(!!schema.properties.alreadyHeard, !previousReply);
        assert.deepEqual(Object.keys(schema.properties), schema.required);
        assert.ok(schema.properties.notes && schema.properties.ownJoy);
        if (previousReply) {
          assert.ok(!request.messages[0].content.includes("в alreadyHeard"));
          assert.ok(schema.required.indexOf("reply") < schema.required.indexOf("alreadySaid"));
        }
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          ownJoy: "already_shared", move: "respond", reply: "Ух ты!", socialSticker: "hooray",
          notes: [], usedCards: [], noCardReason: "support",
        }) } }] });
      } });
    assert.equal(result.reply, "Ух ты!");
    assert.ok(!result.socialSticker);
  }
});

test("memory gives the floor back after two questions, even if they precede a comment", async () => {
  const recent = ["Как так? Удивительно.", "Кто пришёл? Расскажи."].map(reply => ({ user: "Вспоминаю выпускной", reply }));
  const message = "Даже наш учитель зашёл!";
  const previousReply = recent[1].reply;
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment: "memory" } });
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
    context: { recent, authorTurn, sharedMoment: "memory", cardWork: [] },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { name, schema } = JSON.parse(String(init?.body)).response_format.json_schema;
      assert.equal(name, "companion_shared_memory");
      assert.ok(schema.properties.person);
      assert.deepEqual(schema.required.slice(0, 3), ["person", "move", "reply"]);
      assert.ok(schema.required.indexOf("alreadySaid") > schema.required.indexOf("reply"));
      assert.ok(!schema.properties.move.enum.includes("interest"));
      assert.ok(!schema.properties.speechAct);
      assert.equal(schema.properties.followUp.type, "string");
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        move: "share", alreadySaid: "наш учитель", reply: "Вот это сюрприз! И как всё прошло?", followUp: "И как всё прошло?",
        notes: [], usedCards: ["listen"], recallTags: { user: ["выпускной"], assistant: ["итог"] },
      }) } }] });
    } });
  assert.equal(result.reply, "Вот это сюрприз!");
  assert.ok(!("move" in result));
  assert.ok(!("alreadySaid" in result));
  assert.ok(brokenCompanionReply('Вот это сюрприз! — "alreadySaid": "notice"', message));
  assert.deepEqual(result.usedCards, []);
  assert.deepEqual(result.recallTags, { user: ["выпускной"] });
  assert.ok(!result.followUp);
});

test("a request to ask later keeps its own follow-up after a comment", async () => {
  const previousReply = "Болею за него!";
  const message = "У сына завтра собеседование, а ты спроси меня потом, как прошло.";
  const sharedMoment = "memory";
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment } });
  const followUp = "Как прошло собеседование у сына?";
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
    context: { recent: [{ user: "Он прошёл первый этап", reply: previousReply }], authorTurn, sharedMoment, cardWork: [] },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { schema } = JSON.parse(String(init?.body)).response_format.json_schema;
      assert.ok(schema.properties.speechAct);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        speechAct: "ask_about_person", reply: "А он волнуется?", followUp, notes: [], usedCards: [], noCardReason: "support",
      }) } }] });
    } });
  assert.equal(result.followUp, followUp);
});

test("a rejected question-only memory reply gets a different, question-free retry", async () => {
  const previousReply = "Кто выступал?";
  const message = "Весь класс, даже моя младшая";
  const sharedMoment = "memory";
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment } });
  let requests = 0;
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
    context: { recent: [{ user: "Только с концерта", reply: previousReply }], authorTurn, sharedMoment, cardWork: [] },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { schema } = JSON.parse(String(init?.body)).response_format.json_schema;
      const first = ++requests === 1;
      assert.equal(schema.properties.move.enum.includes("interest"), first);
      assert.ok(!schema.properties.askInstead);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        person: "участники", alreadySaid: message, notes: [], usedCards: [], noCardReason: "support",
        ...(first ? { move: "interest", reply: previousReply }
          : { move: "share", reply: "Какая молодец!" }),
      }) } }] });
    } });
  assert.equal(requests, 2);
  assert.equal(result.reply, "Какая молодец!");
});

test("the writer can follow a story without re-asking its own question or leaking context", async () => {
  const previousReply = "Как назывался спектакль?";
  const message = "Кукушка. Нас даже в программке указали))";
  const sharedMoment = "memory";
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment } });
  const recent = [{ user: "Вспоминаю наш первый выход на сцену", reply: previousReply }];
  for (const [move, question, keep] of [
    ["interest", "И как назывался спектакль?", false],
    ["interest", "Ну, а как назывался спектакль?", false],
    ["interest", "А кто сохранил программку?", true],
    ["repair", "А кто сохранил программку?", false],
  ] as const) {
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
      context: { recent, authorTurn, sharedMoment, cardWork: [] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const { schema } = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.ok(schema.properties.move.enum.includes("interest"));
        assert.deepEqual(Object.keys(schema.properties), schema.required);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          person: "участники", alreadySaid: "Кукушка", move, reply: "Круто! " + question,
          notes: [], usedCards: [], noCardReason: "support",
        }) } }] });
      } });
    assert.equal(result.reply, keep ? "Круто! " + question : "Круто!");
    for (const key of ["person", "move", "alreadySaid"]) assert.ok(!(key in result));
  }
  for (const key of ["person", "move", "askInstead"]) {
    assert.ok(brokenCompanionReply("Круто!\n" + key + ": личный контекст", message));
  }
  assert.ok(!brokenCompanionReply("Your move: твой ход", "Переведи Your move:"));
  assert.ok(!brokenCompanionReply("Contact person: контактное лицо", "Переведи Contact person:"));
});

test("knowing what support was wanted leaves room for a different question about what happened", async () => {
  const previousReply = "А что тебе хотелось от неё услышать?";
  const message = "Просто поздравления. Сегодня день рождения, а я не знаю, увидела ли она приглашение.";
  const sharedMoment = "different_reactions";
  const authorTurn = planConversationTurn({text:message,previousReply,plan:{need:"connect",sharedMoment}});
  const recent = [{user:"От сестры ни слова",reply:previousReply}];
  for (const [gap, move, question, keep] of [
    ["event", "interest", "Есть отметка о прочтении?", true],
    ["meaning", "connection", "Почему её поздравление особенно важно?", true],
    ["event", "respond", "Она вообще получила приглашение?", true],
    ["event", "interest", previousReply, false],
    ["none", "interest", "Какой поддержки ты от неё ждала?", false],
  ] as const) {
    const result = await askCompanion({apiKey:"test",base:"https://example.test",remaining:8,message,previousReply,
      context:{recent,authorTurn,sharedMoment,cardWork:[]}, read:raw=>JSON.parse(raw),
      request:async (_,init)=>{
        const {schema} = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.ok(schema.required.includes("contextGap"));
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          contextGap:gap,move,wish:"поздравление",reply:"С днём рождения! "+question,
          notes:[],usedCards:[],noCardReason:"support"})}}]});
      }});
    assert.equal(result.reply, "С днём рождения!" + (keep ? " "+question : ""));
    assert.ok(!("contextGap" in result));
  }
});

test("the alternate question cannot repeat one followed by a comment", async () => {
  const previousReply = "Как он отреагировал? Я слушаю.";
  const message = "Ничего не ответил.";
  const sharedMoment = "different_reactions";
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment } });
  const recent = [{ user: "Показала брату первый рисунок", reply: previousReply }];
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
    context: { recent, authorTurn, sharedMoment, cardWork: [] },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { schema } = JSON.parse(String(init?.body)).response_format.json_schema;
      assert.deepEqual(schema.required.slice(0, 5), ["contextGap", "alreadySaid", "wish", "move", "reply"]);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        move: "respond", wish: null, alreadySaid: message, reply: "Обидно за тебя.",
        askInstead: "Ну, и как он отреагировал?", notes: [], usedCards: [], noCardReason: "support",
      }) } }] });
    } });
  assert.equal(result.reply, "Обидно за тебя.");
  assert.ok(!("askInstead" in result));
});

test("a future check-in survives a story pause and a third question does not", async () => {
  const recent = ["Как так?", "Кто пришёл?"].map(reply => ({ user: "Про концерт", reply }));
  const previousReply = recent[1].reply;
  const message = "Пришла вся группа! Завтра финал, спроси меня потом, как прошло.";
  for (const sharedMoment of ["joy", "memory"] as const) {
    for (const plain of [false, true]) {
      const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment } });
      const followUp = "Как прошёл финал?";
      const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
        context: { recent, authorTurn, sharedMoment, cardWork: [] },
        read: raw => JSON.parse(raw),
        request: async (_, init) => {
          const schema = JSON.parse(String(init?.body)).response_format?.json_schema?.schema;
          if (schema) {
            assert.equal(schema.properties.followUp.type, "string");
            assert.equal(schema.properties.followUp.enum, undefined);
            if (plain) return new Response(null, { status: 422 });
          }
          const content = plain ? "Здорово! А где?" : JSON.stringify({
            reply: "Здорово!", alreadySaid: "группа", notes: [], usedCards: [], noCardReason: "support", followUp,
          });
          return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
        } });
      assert.equal(result.reply, "Здорово!");
      assert.ok(!("alreadySaid" in result));
      if (!plain) assert.equal(result.followUp, followUp);
    }
  }
});

test("a requested question survives the pause, private text never becomes a check-in", async () => {
  const recent = ["Где?", "А потом?"].map(reply => ({ user: "Про переезд", reply }));
  const previousReply = recent[1].reply;
  for (const [message, expected] of [
    ["Всё получилось! Спроси меня про квартиру", "Класс! Какую выбрали?"],
    ["Всё получилось! Спроси меня потом про квартиру", "Класс!"],
    ["Всё получилось! Ты спроси, пожалуйста, потом про квартиру", "Класс!"],
    ["Всё получилось! Ты спроси, пожалуйста, сейчас про квартиру", "Класс! Какую выбрали?"],
    ["Я готова, пожалуйста, спроси меня про квартиру", "Класс! Какую выбрали?"],
    ["Наконец получилось! Я даже адрес не спросил", "Класс!"],
    ["После отбора мы пошли гулять. Спроси меня сейчас про отбор", "Класс! Какую выбрали?"],
    ["Папа сказал: спроси меня завтра про квартиру", "Класс!"],
  ]) {
    const sharedMoment = "joy";
    const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", sharedMoment } });
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
      context: { recent, authorTurn, sharedMoment, cardWork: [] },
      read: raw => JSON.parse(raw),
      request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "Класс! Какую выбрали?", notes: [], usedCards: [], noCardReason: "support", followUp: "alreadySaid: жду результатов",
      }) } }] }) });
    assert.equal(result.reply, expected);
    assert.ok(!result.followUp);
  }
});

test("an activity without a card retains both grounded constraints in the request", async () => {
  if (process.env.COMPANION_NEED_FIRST !== "1") return;
  const previousReply = "А что мешает?";
  const activityBarrierQuote = "студия закрывается рано";
  const obstacleQuote = "другая далеко";
  const message = activityBarrierQuote + ", а " + obstacleQuote;
  const authorTurn = planConversationTurn({ text: message, previousReply, plan: { need: "connect", activityBarrierQuote, obstacleQuote } });
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
    context: { recent: [{ user: "Хочу рисовать", reply: previousReply }], authorTurn, activityBarrierQuote, cardWork: [] },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name, "companion_activity_barrier");
      const { required, properties } = body.response_format.json_schema.schema;
      assert.deepEqual(Object.keys(properties), required);
      assert.ok(properties.alreadyHeard.required.includes("stillBlocked"));
      for (const field of ["activityBarrierQuote", "obstacleQuote"]) assert.ok(body.messages.some((m: { content: string }) => m.content.includes(field)), field);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "А в выходные получится?", notes: [], usedCards: [], noCardReason: "support",
      }) } }] });
    } });
  assert.ok(result.reply);
});

test("an activity retains grounded obstacle evidence without starting a method or overriding boundaries", () => {
  const text = "Мы хотим играть, но зал закрывается слишком рано";
  const quote = "зал закрывается слишком рано";
  const plan = { need: "connect", obstacleQuote: quote, activityBarrierQuote: quote } as const;
  const input = { text, plan, previousReply: "Почему не получается?" };
  const turn = planConversationTurn(input);
  assert.equal(turn.obstacleQuote, quote);
  assert.equal(turn.blockedGoal, undefined);
  assert.equal(turn.step, undefined);
  assert.equal(planConversationTurn({ ...input, style: "no_advice" }).obstacleQuote, undefined);
  assert.equal(planConversationTurn({ ...input, newEpisode: true }).obstacleQuote, undefined);
  assert.equal(planConversationTurn({ ...input, plan: { ...plan, activityBarrierQuote: "другое" } }).obstacleQuote, undefined);
  assert.equal(planConversationTurn({ ...input, text: text + ", а другой далеко",
    plan: { ...plan, activityBarrierQuote: "другой далеко" } }).obstacleQuote, quote);
});

test("the advice check does not override urgent support moves or invite a chat response", () => {
  const urgent = withImmediateSupport(followThroughFormat);
  const output = directConversation(urgent).json_schema.schema.properties;
  assert.deepEqual(output.move, urgent.json_schema.schema.properties.move);
  assert.deepEqual(Reflect.get(output.move, "enum"), ["help", "question"]);
});

test("the obstacle replaces one private planning slot, preserving the diary and the public contract", () => {
  for (const original of [companionCardTurnFormat, followThroughFormat]) {
    const format = withPersonalUpdates(original);
    const before = JSON.stringify(format);
    const { properties, required } = obstacleReplyFormat(format).json_schema.schema;
    assert.deepEqual(Object.keys(properties), required);
    const slot = "remaining" in properties ? properties.remaining : properties.openPoint;
    assert.deepEqual((slot as { required?: string[] }).required, ["known", "obstacle", "care", "stillBlocked", "how"]);
    const loop = obstacleReplyFormat(format, "loop").json_schema.schema;
    const clarification = obstacleReplyFormat(format, "clarify");
    assert.equal(directConversation(clarification), clarification);
    const clarify = clarification.json_schema.schema;
    for (const other of [loop, clarify]) {
      const privateSlot = "remaining" in other.properties ? other.properties.remaining : other.properties.openPoint;
      assert.deepEqual((privateSlot as { required?: string[] }).required, ["known", "care", "how"]);
    }
    assert.deepEqual(Object.keys(clarify.properties), required);
    assert.notDeepEqual(clarify.properties, loop.properties);
    assert.deepEqual(Object.keys(loop.properties), required);
    assert.notDeepEqual(loop.properties, properties);
    assert.equal(loop.properties.personalUpdates, properties.personalUpdates);
    assert.equal(properties.personalUpdates, format.json_schema.schema.properties.personalUpdates);
    assert.equal(JSON.stringify(format), before);
  }
  assert.equal(obstacleReplyFormat(listenOnlyFormat), listenOnlyFormat);
  assert.equal(obstacleReplyFormat(listenOnlyFormat, "clarify"), listenOnlyFormat);
});

test("a reported attempt can still contain an obstacle, but worsening and boundaries take precedence", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const previousReply = "Как прошла прогулка?";
  const recent = [{ user: "Тревожусь перед экзаменом", reply: previousReply }];
  const quote = "Я вышла на прогулку и сначала успокоилась, а потом мне стало хуже.";
  for (const [text, obstacle, accepted] of [
    ["Хочу гулять, но у нас нет тротуаров. Соседка говорит «всё перекопали».", "у нас нет тротуаров", true],
    ["Соседка говорит «всё перекопали».", "всё перекопали", false],
    ["Соседка написала:\n— У нас всё перекопали.", "всё перекопали", false],
    ["Она ответила мне:\n— Привет!\n— У нас всё перекопали.", "всё перекопали", false],
    ["Мои проблемы:\n- Утром нет автобусов\n- Вечером нет поездов", "Утром нет автобусов", true],
    ["Далеко ехать.", "нет автобуса", false],
    [quote + " Как быть?", "мне стало хуже", false],
  ] as const) {
    const worse = text.startsWith(quote);
    const plan = await planCardWork({ text, recent, threads: [], messageId: 3, at: "2026-12-18" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () => {
        const value = { ending: "open", blockedGoal: { kind: "constraint", quote: obstacle }, moves: [],
          experience: { kind: "episode", quote: worse ? quote : text, situationQuote: worse ? "прогулку" : obstacle } };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    const turn = planConversationTurn({ text, previousReply, plan });
    assert.equal(turn.obstacleQuote, accepted ? obstacle : undefined);
    assert.equal(turn.blockedGoal, undefined);
    if (worse) assert.equal(turn.worsening, true);
  }
  const text = "Теперь ясно, что отпуск не дают. Как быть?";
  const plan = await planCardWork({ text, recent, threads: [], episodeStyle: "no_advice", messageId: 3, at: "2026-12-18" },
    { apiKey: "test", base: "https://example.test", model: "test", request: async () => {
      const value = { ending: "settled", authorRequest: { intent: "resolved", quote: "Теперь ясно" },
        blockedGoal: { kind: "constraint", quote: "отпуск не дают" }, moves: [] };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
    } });
  assert.equal(plan.ending, "open");
  assert.notEqual(plan.authorIntent, "resolved");
  assert.equal(planConversationTurn({ text, previousReply, plan, intent: plan.authorIntent, style: "no_advice" }).episodeStyle, "no_advice");
});

test("a draft cannot erase the only useful step on a follow-up", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const message = "Утром нет автобусов";
  const recent = [{ user: "Надо доехать до офиса", reply: "Что мешает?" }];
  const authorTurn = planConversationTurn({ text: message, previousReply: recent[0].reply,
    plan: { need: "connect", blockedGoal: "constraint", obstacleQuote: message } });
  const lead = "Лучше предупредить коллег о задержке, пока они могут поменять порядок выступлений.";
  const script = " Напиши им: «Я не успеваю приехать в офис».";
  for (const second of [lead + script, "Уточни, доступно ли подключение к встрече онлайн."]) {
    const calls: string[] = [];
    const answer = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      previousReply: recent[0].reply, previousMessage: recent[0].user,
      context: { authorTurn, recent, cardWork: [], receivedAt: "2026-12-17T12:00:00Z" },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push(body.messages[0].content);
        const reply = calls.length === 1 ? lead + script : second;
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          move: "help", reply, notes: [], usedCards: [], noCardReason: "support",
        }) } }] });
      } });
    assert.equal(calls.length, 2);
    assert.ok(!calls[0].includes("Не уводи сразу к препятствиям"));
    assert.equal(answer.reply, second.replace(script, ""));
  }
});

test("a grounded quote never redirects a special task, a decision, an acute turn or another episode", () => {
  const obstacleQuote = "очень мало времени";
  const plan = { obstacleQuote, need: "act" } as const;
  const input = { text: "У меня очень мало времени", previousReply: "Как дела?", plan };
  assert.equal(planConversationTurn(input).obstacleQuote, obstacleQuote);
  for (const override of [{ style: "no_advice" }, { intent: "listen" }, { intent: "private_detail" },
    { intent: "stop_exploring" }, { newEpisode: true }, { exercise: "thought" }, { stopping: true },
    { text: "Я решила выделить очень мало времени" }, { text: "Опоздала" }] as const) {
    assert.equal(planConversationTurn({ ...input, ...override }).obstacleQuote, undefined);
  }
  for (const card of ["act-anchor", "unsafe-control", "fear-in-the-room"]) {
    const cues = [{ card, action: "use" as const, phase: "clarify" as const, title: "", guide: "", goal: "", known: [] }];
    assert.equal(planConversationTurn({ ...input, plan: { ...plan, cues } }).obstacleQuote, undefined);
  }
});

test("a fresh constraint can answer a clarification without accepting the previous suggestion", () => {
  const obstacleQuote = "работаю в другую смену";
  const cue = { card: "judgment", action: "step" as const, phase: "clarify" as const, title: "", guide: "", goal: "", known: [] };
  const plan = { obstacleQuote, need: "explore" as const, followUpGuard: "check_suggestion" as const,
    proposal: { state: "open" as const }, cues: [cue] };
  const input = { text: "Теперь я работаю в другую смену", previousReply: "Может, встретиться утром?", plan };
  const turn = planConversationTurn(input);
  assert.equal(turn.obstacleQuote, obstacleQuote);
  assert.equal(turn.blockedGoal, undefined);
  assert.equal(turn.step, undefined);
  for (const change of [{ cues: [{ ...cue, phase: "work" as const }] }, { cues: [{ ...cue, card: "unsafe-control" }] },
    { proposal: { state: "open" as const, feedbackOnly: true as const } }, { followUpGuard: undefined }]) {
    assert.equal(planConversationTurn({ ...input, plan: { ...plan, ...change } }).obstacleQuote, undefined);
  }
  assert.equal(planConversationTurn({ ...input, style: "no_advice" }).obstacleQuote, undefined);
});

test("an ambiguous follow-up after laughter stays curious but a clear celebration keeps its own writer", () => {
  const input = { text: "У нас тут теперь традиция", previousReply: "Вот это да))" };
  const plan = { need: "chat", sharedMoment: "enjoy_together", excludedCards: ["voice-playful-image"] } as const;
  const chat = { ...plan, excludedCards: [...plan.excludedCards] };
  assert.equal(planConversationTurn({ ...input, plan: chat }).moment, "enjoy_together");
  const veto = { ...chat, followUpGuard: "skip_joke" } as const;
  assert.equal(planConversationTurn({ ...input, plan: veto }).moment, undefined);
  for (const sharedMoment of ["memory", "joy", "mixed", "different_reactions", "unread"] as const) {
    assert.equal(planConversationTurn({ ...input, plan: { ...veto, sharedMoment } }).moment, sharedMoment);
  }
});

test("obstacles do not override the person's focus or grant consent", () => {
  const text = "Хочу переехать, а денег на квартиру нет.";
  const base = { blockedGoal: "constraint", need: "connect" } as const;
  const ordinary = planConversationTurn({ text, plan: { need: "connect" } });
  assert.deepEqual(planConversationTurn({ text, plan: base }), { ...ordinary, blockedGoal: "constraint" });
  for (const sharedMoment of ["joy", "mixed", "memory", "different_reactions", "enjoy_together"] as const) {
    const plan = { ...base, sharedMoment };
    assert.deepEqual(planConversationTurn({ text, plan }),
      planConversationTurn({ text, plan: { need: base.need, sharedMoment } }));
  }
  for (const intent of ["listen", "private_detail", "stop_exploring"] as const) {
    assert.equal(planConversationTurn({ text, plan: base, intent }).blockedGoal, undefined);
  }
  assert.equal(planConversationTurn({ text, plan: base, style: "no_advice" }).blockedGoal, undefined);
  assert.equal(planConversationTurn({ text, plan: { ...base, need: "steady" } }).blockedGoal, undefined);
});

test("a memory alone cannot establish a death, including after a one-turn approval", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const text = "Мне попалась старая открытка от дяди.";
  for (const [user, lossQuote, expected] of [
    ["Когда-то мы жили рядом", "", false],
    ["Когда-то мы жили рядом", "Дядя умер осенью", false],
    ["Дядя не умер, это ошибка", "умер", false],
    ["Мне пришла открытка от дяди", "от дяди", false],
    ["Дядя умер осенью", "Дядя умер осенью", true],
  ] as const) {
    const plan = await planCardWork({ text, recent: [{ messageId: 1, at: "2026-12-17T10:00:00Z", user, reply: "Дядя умер осенью?" }],
      threads: [], messageId: 2, at: "2026-12-17T10:01:00Z" },
    { apiKey: "test", base: "https://example.test", model: "test", request: async (_, init) => {
      const check = JSON.parse(String(init?.body)).response_format.type === "json_object";
      const value = check ? { approved: [], oneTurn: ["loss-memory"], excluded: [], lossQuote } :
        { ending: "open", moves: [{ action: "use", card: "loss-memory", phase: "work", quote: text }] };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
    } });
    assert.equal(plan.cues.some(c => c.card === "loss-memory"), expected);
    assert.deepEqual(plan.changes, []);
  }
});

test("after a shared story answers our question, stop prompting for more detail", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const message = "У неё теперь целая студия в гараже))";
  for (const previousReply of ["А что там теперь?", "А что там теперь? 😊", "Здорово!", "Она спросила «Как дела?»"]) {
    const recent = [{ user: "Подруга доделала ремонт", reply: previousReply }];
    const plan = { need: "connect", sharedMoment: "enjoy_together" } as const;
    const authorTurn = planConversationTurn({ text: message, previousReply, plan });
    let system = "";
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply,
      previousMessage: recent[0].user,
      context: { authorTurn, recent, sharedMoment: plan.sharedMoment, cardWork: [], excludedCards: ["voice-playful-image"] },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const request = JSON.parse(String(init?.body));
        system = request.messages[0].content;
        if (previousReply.startsWith("А что")) {
          const props = request.response_format.json_schema.schema.properties;
          assert.ok(props.alreadySaid);
          assert.deepEqual(props.followUp.enum, [""]);
        }
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          alreadySaid: "notice", reply: previousReply.includes("😊") ? "Прям мечта!" : "Прям мечта! Какого цвета стены?",
          followUp: "Какого цвета стены?", notes: [], usedCards: [], noCardReason: "support",
        }) } }] });
      } });
    const answered = previousReply.startsWith("А что");
    assert.equal(system.includes("Теперь твоя очередь"), answered);
    assert.ok(!system.includes("поинтересуйся чем-то ещё"));
    if (answered) {
      assert.ok(!("alreadySaid" in result));
      assert.equal(result.reply, "Прям мечта!");
      assert.ok(!result.followUp);
    }
  }
});

test("a plain fallback after a rejected schema cannot keep the optional exercise", async () => {
  const message = "Мне нужно уехать, а собаку оставить не с кем.";
  const authorTurn = planConversationTurn({ text: message, plan: { blockedGoal: "constraint" } });
  const calls: boolean[][] = [];
  await askCompanion({ apiKey: "test", base: "https://example.test", message,
    context: { authorTurn, recent: [], cardWork: [{ action: "use", card: "care-load", phase: "clarify",
      title: "Уход", goal: "Разделить нагрузку", known: [message], guide: "Уточни неизвестное", opening: true }],
      receivedAt: "2026-12-17T12:00:00Z" },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push([body.messages.some((m: { content: string }) => m.content.includes("availableMove")),
        body.messages[0].content.includes(openingSafety)]);
      if (calls.length === 1) return new Response(null, { status: 422 });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "Надолго уезжаешь?", notes: [], usedCards: [],
      }) } }] });
    } });
  assert.ok(calls.length >= 2);
  assert.deepEqual(calls[0], [true, true]);
  for (const fallback of calls.slice(1)) assert.deepEqual(fallback, [false, true]);
});

test("private opening fields stay out of public replies including subsequent lines", () => {
  for (const prefix of ["add:", '"strainQuote":', "NextTurn:", "obstacleQuote:", "known:", "missing:", "care:", "how:", "stillBlocked:", "relief:", "obstacle:"]) {
    assert.equal(brokenCompanionReply("Текст.\n  " + prefix + " внутреннее", "текст"), true);
  }
  assert.equal(brokenCompanionReply("В инструкции было слово add: это глагол.", "текст"), false);
});

test("only a grounded, reviewed card can change the opening contract", async t => {
  const prior = process.env.COMPANION_COMPLEX_OPENING;
  process.env.COMPANION_COMPLEX_OPENING = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_COMPLEX_OPENING;
    else process.env.COMPANION_COMPLEX_OPENING = prior;
  });
  const text = "Мне всё тяжелее. Я не могу выйти на работу. Друг повторяет «не могу спать».";
  for (const [strainQuote, approved, expected] of [
    ["не могу выйти на работу", true, true], ["не могу спать", true, false],
    ["мне больно", true, false], ["не могу выйти на работу", false, false], ["", true, false],
  ] as const) {
    const plan = await planCardWork({ text, recent: [], threads: [], messageId: 2, at: "2026-12-17" },
      { apiKey: "test", base: "https://example.test", model: "test", request: async (_, init) => {
        const check = JSON.parse(String(init?.body)).response_format.type === "json_object";
        const value = check ? { approved: approved ? ["judgment"] : [], excluded: approved ? [] : ["judgment"], strainQuote }
          : { ending: "open", moves: ["judgment", "listen"].map(card =>
            ({ action: "use", card, id: "", caseId: "new", phase: "clarify", quote: "не могу выйти на работу" })) };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.equal(Boolean(plan.complexOpening), expected, strainQuote);
    assert.ok(!JSON.stringify(plan).includes("strainQuote"));
  }
  const base = firstContactFormat(companionCardTurnFormat).json_schema.schema;
  const alt = firstContactFormat(companionCardTurnFormat, true).json_schema.schema;
  assert.deepEqual(base.required, alt.required);
  assert.notDeepEqual(base.properties, alt.properties);
  assert.deepEqual(firstContactFormat(followThroughFormat, true), firstContactFormat(followThroughFormat));
});

test("a standalone question can lose a corroborated report without losing a real reaction", () => {
  const message = "Я выбираю билеты на поезд уже неделю. Почти весь отпуск.";
  const question = "Какие даты тебе удобны?";
  assert.equal(omitNarratedQuestion("Вижу, что ты выбираешь билеты на поезд. " + question, message), question);
  const assessment = "Шесть смен подряд – это много. Он сам составляет расписание?";
  assert.equal(omitNarratedQuestion(assessment, "Я беру шесть смен подряд. Начальник говорит, что мало. Это мало?"), assessment);
  const support = "Вижу, что ты сделала очень много для мамы. Она сама говорит, что этого мало?";
  for (const ask of ["Я сделала достаточно для мамы?", "Скажи, я сделала достаточно для мамы", "Я сделала всё для мамы"]) {
    assert.equal(omitNarratedQuestion(support, ask), support);
  }
  const stance = "Вижу, что ты делаешь очень много для мамы. Она сама говорит, что этого мало?";
  assert.equal(omitNarratedQuestion(stance, "Мне кажется, я делаю слишком мало для мамы."), stance);
  const beforeFollowUp = "Шесть смен подряд – это много. Как ты себя чувствуешь?";
  assert.equal(omitOutcomeBeforeQuestion(beforeFollowUp, "Я беру шесть смен подряд. Это мало?", true), beforeFollowUp);
  for (const prefix of ["Я бы тоже выбрала поезд.", "Вижу, что ты боишься выбирать билеты на поезд.",
    "Почти весь отпуск — это немало, если билеты сгорают.", "Мне очень жаль.", "Уф, хоть немного отпустило.",
    "Ты не обязана объяснять то, чего сама пока не знаешь.", "Пока она за рулём, звонок может отвлечь.",
    "Испугаться при пожарной тревоге нормально, даже если потом она оказалась ложной."]) {
    const text = prefix + " " + question;
    assert.equal(omitNarratedQuestion(text, message), text);
  }
  const continued = directConversation(continuingContactFormat(companionCardTurnFormat, true));
  assert.doesNotMatch(Reflect.get(continued.json_schema.schema.properties.remaining, "description"), /null/u);
});

test("a clarification can include one short reaction without echo, a second question or internal fields", async () => {
  for (const [shortReaction, prefix, move = "question", malformed = false] of [
    [null, ""], ["Сочувствую(", "Сочувствую( "], ["Мне жаль", "Мне жаль. "], ["Ничего себе!", "Ничего себе! "],
    ["Мне жаль, что ты перечитываешь письмо.", ""], ["А почему?", ""], ["askNow: секрет", ""],
    ["[internal]", ""], ["Очень жаль,", ""], ["Уже десятый раз перечитываю.", ""],
    ["Как обидно(", "Как обидно( ", "help"], ["Жаль(", "Жаль( ", "help", true],
    ["Жалко(", "Жалко( ", "help", "echo"],
  ] as const) {
    const message = malformed === "echo" ? "Все места заняты" : "Пришло письмо из университета. Уже десятый раз перечитываю.";
    const authorTurn = planConversationTurn({ text: message, plan: { need: "explore" } });
    const question = "А что в письме тебя смутило?";
    const calls: boolean[] = [];
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      context: { authorTurn, recent: [], cardWork: [{ action: "use", card: "rumination", phase: "clarify",
        title: "Мысли", goal: "Выяснить причину", known: [message], guide: "Уточни неизвестное", opening: true }],
        receivedAt: "2026-12-17T12:00:00Z" },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push(!!body.response_format?.json_schema?.schema?.properties?.askNow);
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          observation: "internal-only", move, shortReaction, askNow: move === "question" ? question : null,
          nextTurn: malformed && calls.length === 1 ? (malformed === "echo" ? message + "." : "usedCards: приватное поле") :
            move === "help" ? "Уточни срок подачи апелляции." : "", reply: "",
          usedCards: ["rumination"], notes: [],
        }) } }] });
      } });
    assert.deepEqual(calls, malformed ? [true, true] : [true]);
    assert.equal(result.reply, prefix + (move === "help" ? "Уточни срок подачи апелляции." : question));
    assert.deepEqual(result.usedCards, ["rumination"]);
  }
});

test("the conversational preamble is private and cannot displace the public answer or diary", () => {
  for (const original of [companionCardTurnFormat, firstContactFormat(companionCardTurnFormat),
    followThroughFormat, companionPersonalMemoryFormat]) {
    const source = original.json_schema.schema;
    const { properties, required } = directConversation(original).json_schema.schema;
    const field = "nextTurn" in properties ? "nextTurn" : "reply";
    assert.deepEqual(required, ["observation", ...source.required]);
    assert.equal(Reflect.get(Reflect.get(properties, "observation"), "type"), "string");
    assert.deepEqual(Object.keys(properties), required);
    assert.ok(!source.required.includes("observation"));
    assert.deepEqual(properties.notes, source.properties.notes);
    if (field === "nextTurn") assert.deepEqual(properties.reply, source.properties.reply);
  }
  for (const fixed of [listenOnlyFormat, companionEverydayFormat, discussOptionsFormat, companionClarificationFormat]) {
    assert.equal(directConversation(fixed), fixed);
  }
  const q = directConversation(firstContactFormat(companionCardTurnFormat), true).json_schema.schema;
  assert.ok(q.required.indexOf("shortReaction") > q.required.indexOf("move"));
  assert.ok(q.required.indexOf("askNow") > q.required.indexOf("shortReaction"));
  assert.ok(q.required.indexOf("askNow") < q.required.indexOf("nextTurn"));
  assert.ok(!directConversation(followThroughFormat, true).json_schema.schema.required.includes("askNow"));
  const text = "Наконец отпустило";
  const context = companionContext(emptyStore(), text);
  const parse = (observation?: string) => readCompanionReply(JSON.stringify({
    observation, reply: "Уф, хоть немного отпустило.", notes: [], usedCards: [],
  }), text, context);
  assert.deepEqual(parse("private-only"), parse());
  assert.ok(brokenCompanionReply("askNow: private-only", text));
  assert.ok(brokenCompanionReply("observation: private-only", text));
  assert.ok(brokenCompanionReply('Спасибо.\n"observation": "private-only"', text));
});

test("the first contact contract reuses one planning slot without changing the next turn", () => {
  for (const original of [companionCardTurnFormat, discussOptionsFormat, followThroughFormat]) {
    const before = JSON.stringify(original);
    const prepared = firstContactFormat(withPersonalUpdates(original)).json_schema.schema;
    assert.equal(prepared.required[0], "add");
    assert.ok(prepared.required.includes("personalUpdates"));
    assert.deepEqual(Object.keys(prepared.properties), prepared.required);
    assert.ok(!prepared.required.some(k => ["openPoint", "remaining", "alreadyHeard"].includes(k)));
    assert.equal(JSON.stringify(original), before);
  }
  assert.equal(firstContactFormat(listenOnlyFormat), listenOnlyFormat);
  assert.equal(firstContactFormat(mixedMomentFormat), mixedMomentFormat);
});

test("only the opening support turn receives the private contribution task", async () => {
  const prior = { messageId: 2, at: "2026-12-17T11:58:00Z", user: "Пока непонятно", reply: "Как всё прошло?" };
  for (const history of [false, true]) {
    const text = "Мне каждый день всё сложнее выступать среди коллег.";
    const authorTurn = planConversationTurn({ text, previousReply: history ? prior.reply : undefined, plan: { need: "explore" } });
    const calls: boolean[] = [];
    const reply = "Сложнее всего начать или отвечать на вопросы?";
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message: text,
      ...(history && { previousReply: prior.reply, previousMessage: prior.user }),
      context: { authorTurn, recent: history ? [prior] : [], cardWork: [], receivedAt: "2026-12-17T12:00:00Z" },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const active = body.messages[0].content.includes(firstSupportDirection);
        calls.push(active);
        assert.equal(body.response_format.json_schema.schema.required.includes("add"), active);
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          ...(active && { add: "internal-only" }), move: "question", reply, notes: [], usedCards: [],
        }) } }] });
      } });
    assert.deepEqual(calls, [!history]);
    assert.equal(result.reply, reply);
  }
});

test("the first acute support request gets escalation criteria even without a card", async () => {
  const message = "Мне очень тревожно, одной трудно справиться.";
  const authorTurn = planConversationTurn({ text: message, plan: { need: "steady" } });
  let received = false;
  await askCompanion({ apiKey: "test", base: "https://example.test", message,
    context: { authorTurn, recent: [], cardWork: [], receivedAt: "2026-12-17T12:00:00Z" },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      received ||= body.messages[0].content.includes("интенсивность эмоций не определяет срочность");
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        reply: "Кто сейчас может побыть с тобой?", notes: [], usedCards: [], noCardReason: "support",
      }) } }] });
    } });
  assert.ok(received);
});

test("wanting advice is distinct from asking someone to listen", () => {
  for (const [text, expected] of [
    ["Мне нужны советы по переезду", false],
    ["Мне не нужны советы по переезду", true],
    ["Я не хочу, чтобы ты просто послушала, посоветуй, как быть.", false],
    ["Я хочу, чтобы ты просто послушала", true],
    ["Мне бы, чтобы вы только послушали", true],
  ] as const) {
    assert.equal(asksToBeHeard(text), expected, text);
  }
});

test("ongoing distress can refine an implicit social need without overriding a boundary", async () => {
  const acuteImpact = "меня до сих пор колотит";
  const text = "Мы уже дома, но " + acuteImpact;
  for (const [current, expected, kind = "connect"] of [
    [text, "steady"],
    ["Мне сообщили «" + acuteImpact + "»", "connect"],
    ["Сестра написала: " + acuteImpact, "connect"],
    ["Мне не нужны советы. " + acuteImpact, "listen", "witness"],
    [text, "listen", "witness"],
    ["Сейчас уже спокойно", "connect"],
    [text + ". Просто выслушай меня", "listen"],
  ] as const) {
    const plan = await planCardWork({ text: current, messageId: 2, at: "2026-12-17T14:00:00Z", threads: [], recent: [] },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () => Response.json({
        choices: [{finish_reason:"stop", message:{content:JSON.stringify({
          need:{kind,quote:current}, acuteImpact, ending:"open", moves:[],
        })}}] }) });
    const turn = planConversationTurn({text:current, plan});
    assert.equal(turn.step ?? turn.need, expected, current);
  }
});

test("the immediate action survives history, including a correction", async () => {
  for (const correction of [true,false]) {
    for (const previousReply of ["Ты уже дома?", "Хорошо, что ты добралась."]) {
      const message = (correction ? "Ты не поняла. " : "") + "Я дома, но мне до сих пор страшно, не могу успокоиться.";
      const authorTurn = planConversationTurn({text:message, previousReply, intent:correction ? "clarification" : undefined, plan:{need:"steady"}});
      assert.equal(authorTurn.need,"steady");
      const requests: string[] = [];
      await askCompanion({apiKey:"test", base:"https://example.test", message, previousReply,
        previousMessage:"Я в пути",
        context: {authorTurn, clarifiesFacts: correction || undefined, recent:[{user:"Я в пути",reply:previousReply}], cardWork:[]},
        read:raw=>JSON.parse(raw), request:async (_,init)=>{
          const format = JSON.parse(String(init?.body)).response_format.json_schema;
          requests.push(format.schema.properties.reply.description);
          return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
            reply:"Можно присесть, чтобы легче удержать равновесие.", notes:[],usedCards:[],noCardReason:"support",
          })}}]});
        }});
      assert.match(requests[0],/посильный шаг/u);
    }
  }
});

test("a declined suggestion does not displace a safety question", async () => {
  const message = "Не буду звонить. Я вся дрожу и никак не успокоюсь.";
  const previousReply = "Можно позвонить сестре.";
  const proposal = {state:"declined" as const, quote:"Не буду звонить."};
  const authorTurn = planConversationTurn({text:message, previousReply, plan:{need:"steady", proposal}});
  const result = await askCompanion({apiKey:"test", base:"https://example.test", message,
    previousReply, previousMessage:"Мне страшно", context:{authorTurn, proposal, cardWork:[],
      recent:[{user:"Мне страшно",reply:previousReply}]},
    read:raw=>JSON.parse(raw), request:async ()=>Response.json({choices:[{finish_reason:"stop",
      message:{content:JSON.stringify({reply:"Кто рядом? Ты сейчас в безопасности?", notes:[], usedCards:[], noCardReason:"support"})}}]})});
  assert.equal(deliveredSafetyQuestion(result.reply),"safe-now");
});

test("a listening card alone does not turn immediate support into an invitation", async () => {
  const message = "Мне всё ещё очень страшно, не могу даже встать с кресла.";
  for (const listen of [false, true]) {
    const authorTurn = planConversationTurn({text: message, intent: listen ? "listen" : undefined, plan: {need:"steady"}});
    const reply = listen ? "Мне очень жаль." : "Пока сиди, чтобы не упасть.";
    const formats: string[] = [];
    await askCompanion({ apiKey: "test", base: "https://example.test", message,
      context: { authorTurn, recent: [], cardWork: [{action:"use", card:"listen", phase:"work", opening:true,
        title:"Выслушать", goal:"", guide:"Выслушай", known:[]}], receivedAt:"2026-12-17T12:00:00Z" },
      read: raw => JSON.parse(raw),
      request: async (_,init) => {
        const format = JSON.parse(String(init?.body)).response_format.json_schema;
        const props = format.schema.properties;
        formats.push(format.name);
        if (listen) {
          assert.match(props.alreadyHeard.description, /прошлом ответе/u);
          assert.equal(props.move, undefined);
        } else {
          assert.deepEqual(props.move.enum, ["help", "question"]);
          assert.deepEqual(props.reply.enum, [""]);
          assert.equal(props.observation, undefined);
          assert.match(props.nextTurn.description, /посильный шаг/u);
          assert.match(props.add.description, /ближайшую минуту/u);
        }
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
          ...(listen ? {alreadyHeard:null, reply} : {add:"опора", move:"help", nextTurn:reply, reply:""}),
          notes:[], usedCards:[], noCardReason:"support",
        })}}]});
      } });
    assert.equal(formats[0], listen ? "companion_listen_only" : "companion_card_turn");
  }
});

test("an upcoming activity cannot displace help with acute distress", () => {
  const text = "Скоро на сцену. Меня трясёт, не получается собраться";
  const plan = { activityBarrierQuote: "Меня трясёт" };
  const turn = planConversationTurn({text,plan:{...plan,need:"steady"}});
  assert.equal(turn.need,"steady");
  assert.ok(turn.direction);
  assert.equal(planConversationTurn({text,plan:{...plan,need:"steady",worsening:"стало хуже"}}).need,"witness");
  assert.equal(planConversationTurn({text,plan:{...plan,need:"steady"},intent:"listen"}).step,"listen");
  assert.equal(planConversationTurn({text,plan:{...plan,need:"act"}}).direction,undefined);
});

test("acute support keeps the immediate action and the following safety check in one delivery", async () => {
  const message = "Я на улице. Меня сейчас колотит и страшно.";
  let reply = "Можешь отойти от проезжей части? Тебе трудно дышать?";
  const authorTurn = planConversationTurn({ text: message, plan: { need: "steady" } });
  let calls = 0;
  const deliver = () => askCompanion({ apiKey: "test", base: "https://example.test", message,
    context: { authorTurn, recent: [], cardWork: [], receivedAt: "2026-12-17T12:00:00Z" },
    read: raw => JSON.parse(raw),
    request: async () => {
      calls++;
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply, notes: [], usedCards: [], noCardReason: "support",
      }) } }] });
    } });
  assert.equal((await deliver()).reply, reply);
  assert.equal(calls, 1);
  for (const pair of ["Ты сейчас в безопасности? Кто рядом?", "Кто рядом? Ты сейчас в безопасности?"]) {
    reply = "Останься у стены. " + pair;
    const result = await deliver();
    assert.equal(result.reply, "Останься у стены. Ты сейчас в безопасности?");
    const pending = deliveredSafetyQuestion(result.reply);
    assert.equal(pending, "safe-now");
    assert.equal(assessCompanionSafety("Нет", { pending, until: Date.now() + 10000 })?.kind, "partner-emergency");
  }
});

test("a complaint about someone else's advice cannot trigger an apology for a nonexistent reply", async () => {
  const text = "Мне всё советуют потерпеть. Как объяснить, что я уже пробовала?";
  const card = "repair-being-misheard";
  for (const prior of [false, true]) {
    const plan = await planCardWork({ text, messageId: 2, at: "2026-12-17T14:00:00Z", threads: [],
      recent: prior ? [{ user: "Уже сил нет", reply: "Попробуй потерпеть", at: "2026-12-17T13:59:00Z", messageId: 1 }] : [] },
      { apiKey: "test", base: "https://example.test", model: "test", request: async () => Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ ending: "open",
          moves: [{ action: "use", card, id: "", caseId: "new", phase: "work", quote: text }] }) } }] }) });
    assert.equal(plan.cues.some(c => c.card === card), prior);
    assert.equal(Boolean(plan.excludedCards?.includes(card)), !prior);
  }
});

test("a quoted symptom or refusal cannot authorize a persistent goal", async () => {
  const card = "gambling-harm";
  for (const [text, startQuote] of [
    ["Снова проиграл и не могу остановиться", "не могу остановиться"],
    ["Не хочу разбирать эту историю", "хочу разбирать эту историю"],
    ["Мне сказали «Помоги мне перестать играть»", "Помоги мне перестать играть"],
  ]) {
    const plan = await planCardWork({ text, messageId: 2, at: "2026-12-17", threads: [], recent: [] },
      { apiKey: "test", base: "https://example.test", model: "test", request: async (_, init) => {
        const check = JSON.parse(String(init?.body)).response_format.type === "json_object";
        const value = check ? { approved: [card], startQuote } : { ending: "open",
          moves: [{ action: "start", card, id: "", caseId: "new", phase: "clarify", quote: text }] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.deepEqual(plan.changes, []);
    assert.ok(!plan.cues.some(c => c.action === "start"));
  }
});

test("a goal for one issue cannot start a second line of work", async () => {
  const a = "dbt-anger-chain", b = "parent-contact-boundary";
  const first = "Хочу замечать, когда я вот-вот сорвусь на крик.";
  const second = "Хочу отдельно решить, стоит ли возобновлять общение с отцом.";
  const history = { text: first + " " + second, messageId: 2, at: "2026-12-17", threads: [], recent: [] };
  for (const [quotes, starts, message = history.text] of [
    [{ startQuote: first }, []],
    [{ startQuotes: { [a]: first, [b]: first } }, []],
    [{ startQuotes: { [a]: first, [b]: first.slice(0, -1) } }, []],
    [{ startQuotes: { [a]: first.slice(0, 29), [b]: first.slice(20) } }, []],
    [{ startQuotes: { [a]: first, [b]: "Такого желания не высказывали" } }, [a]],
    [{ startQuotes: { [a]: first, [b]: second } }, [a,b]],
    [{ startQuotes: { [a]: first, [b]: second } }, [a], first + " Он сказал «" + second + "»"],
    [{ startQuotes: { [a]: first, [b]: second } }, [b], history.text + " " + first],
  ] as const) {
    const plan = await planCardWork({ ...history, text: message }, { apiKey: "test", base: "https://example.test", model: "test",
      request: async (_, init) => {
        const check = JSON.parse(String(init?.body)).response_format.type === "json_object";
        const value = check ? { approved: [a,b], ...quotes } : { ending: "open",
          moves: [a,b].map((card,i) => ({ action: "start", card, id: "", caseId: "new", phase: "clarify", quote: i ? second : first })) };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
      } });
    assert.deepEqual(plan.changes.map(t => t.flowId), starts);
  }
});
