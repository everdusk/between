import assert from "node:assert/strict";
import { test } from "node:test";
import { joinCompanionParts, trimRepeatedOpening, trimUnsupportedAddress, appraisesByRepeating, assumesTopicLink, trimChatOpening, asksToBeHeard, brokenCompanionReply, confirmsPreviousRemark, copiesConversation, companionProductFeedback, companionQuestionPlan, declinesCompanionSuggestion, leavesTaskReminderInDraft, limitCompanionQuestions, repeatsSettledClause, retryContext, telegramReplyTarget, trimAgreementEcho, trimListeningRecap } from "./companion-reply";
import { omitNarratedQuestion } from "./companion-prose";
import { planCardWork } from "./companion-card-work";
import { proposalEvidence } from "./companion-agency";
import { askCompanion } from "./companion-model";
import { companionCardTurnFormat, companionClarificationFormat, companionQuestionAnswerFormat,
  companionSupportFormat, followThroughFormat, mixedMomentFormat, withConversationFocus, withConversationProgress, withTrialInquiry } from "./companion-reply-format";
import { planConversationTurn } from "./companion-turn";
import { reflectionContext } from "./companion-flow";
import { companionChatRegister } from "./companion-prompt";
import { companionContext, readCompanionReply } from "./companion-memory";
import { emptyStore } from "./types";

const chat = { id: 17 };

test("a private safety clarification never becomes input to a draft or an unrelated topic", async () => {
  for (const [message, continuity, expected] of [
    ["Составь сообщение коллеге о переносе встречи", "linked", false],
    ["Напиши подруге: «Сходишь со мной в кино?»", "linked", false],
    ["У меня появился новый проект", "new", false],
    ["Мне трудно объяснить", "linked", true],
  ] as const) {
    const prompts: string[] = [];
    await askCompanion({ apiKey: "test", base: "https://example.test", message, remaining: 9,
      context: { priorIntentDenied:true, capacityFocus:message, continuity, authorTurn:message.startsWith("Напиши") ? undefined : planConversationTurn({text:message,
        plan:expected || continuity === "new" ? {need:"connect"} : {need:"write"}}) },
      read: raw => JSON.parse(raw), request:async (_,init) => {
        prompts.push(String(init?.body));
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(
          {reply:"Я с тобой.", usedCards:[]},
        )}}]});
      } });
    assert.ok(prompts.length);
    assert.ok(prompts.every(p => !/priorIntentDenied|capacityFocus/.test(p)),message);
    assert.equal(prompts.some(p => p.includes("отрицал намерение")),expected,message);
  }
});

test("the private contribution precedes the continuation in each conversational format without changing its contract", () => {
  for (const format of [companionCardTurnFormat, companionClarificationFormat, companionQuestionAnswerFormat,
      companionSupportFormat, followThroughFormat, mixedMomentFormat]) {
    const original = format.json_schema.schema;
    const { properties, required } = withConversationProgress(format, false, false).json_schema.schema;
    const keys = Object.keys(properties);
    assert.deepEqual(required, keys);
    assert.deepEqual(keys.filter(k => k !== "nextFocus"), Object.keys(original.properties));
    assert.ok(!("nextFocus" in original.properties));
    const plan = keys.indexOf("nextFocus");
    assert.ok(plan >= 0 && plan < keys.indexOf("reply"), format.json_schema.name);
    for (const publicKey of ["nextTurn", "acknowledgment", "supportLine", "directLine"]) {
      if (keys.includes(publicKey)) assert.ok(plan < keys.indexOf(publicKey));
    }
    if (keys.includes("previousClaim")) assert.ok(plan > keys.indexOf("previousClaim"));
    for (const [key, spec] of Object.entries(original.properties)) {
      assert.deepEqual(Reflect.get(properties, key), spec, key);
    }
  }
});

test("a resolved correction can move on and a brief agreement needs no new task", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  for (const [previousMessage, previousReply, message, need, name] of [
    ["Ты перепутала, я уехала одна.", "Извини, перепутала. А как тебе одной на новом месте?", "Скучаю по друзьям.", "connect", "companion_clarification"],
    ["Скучаю по друзьям.", "Как же их не хватает.", "Точно.", "connect", "companion_acknowledgment"],
    ["Мне трудно.", "Хочешь обсудить?", "Уехал мой лучший друг.", "chat", "companion_support_reply"],
  ] as const) {
    let checked = false;
    const reply = "Сочувствую тебе.";
    await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply, previousMessage, remaining: 9,
      context: { recent: [{user: previousMessage, reply: previousReply}],
        authorTurn: planConversationTurn({text: message, previousReply, plan: {need}}) },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const {messages,response_format} = JSON.parse(String(init?.body));
        const format = response_format.json_schema;
        const props = format.schema.properties;
        assert.equal(format.name, name);
        assert.equal(messages[0].content.includes("nextFocus"), !!props.nextFocus);
        assert.equal(!!props.nextFocus, name !== "companion_acknowledgment");
        if (props.previousClaim) assert.match(props.nextFocus.description, /При null/);
        if (props.supportLine) assert.ok(format.schema.required.indexOf("nextFocus") < format.schema.required.indexOf("supportLine"));
        checked = true;
        return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(
          props.reaction ? {reaction:"Понимаю."} : {previousClaim:null, acknowledgment:null, reply, usedCards:[]},
        )}}]});
      } });
    assert.ok(checked, name);
  }
});

test("a repeated phrase cannot justify cutting a warning or a question's premise", () => {
  const warning = "Похоже, встретиться вечером наедине с ним небезопасно. Ты раньше оставалась с ним одна?";
  const premise = "Возможно, просьба забрать посылку напоминает тебе о старом долге. Когда ты о нём узнала?";
  assert.equal(omitNarratedQuestion(warning, "Он просит встретиться вечером."), warning);
  assert.equal(omitNarratedQuestion(premise, "Она попросила забрать посылку."), premise);
});

test("one new quote cannot establish a past goal and a constraint at once", async t => {
  const old = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (old === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = old;
  });
  const quote = "он мог решить это сам";
  const user = "Хочу закончить отчёт.";
  for (const [answeredGoal, prior, retained] of [
    [quote, user, false], [quote + ".", user, false], [quote + "…", user, false],
    [quote + ".", "я ".repeat(235) + quote, false], [null, user, true],
    [quote + ".", quote, true], [user, user, true], ["он мог решить это", user, true],
  ] as const) {
    const plan = await planCardWork({ text: quote + ".", recent: [{user: prior, reply: "Что произошло?"}], threads: [],
      messageId: 2, at: "2026-12-25" }, {apiKey: "test", base: "https://example.test", model: "test",
      request: async () => Response.json({choices: [{finish_reason:"stop", message: {content: JSON.stringify({
        blockedGoal: {kind:"constraint",quote}, need:{kind:"explore",quote}, answeredGoal, ending:"open", moves: [],
      })}}]}) });
    assert.equal(plan.blockedGoal, retained ? "constraint" : undefined);
    assert.equal(plan.obstacleQuote, quote);
    const turn = planConversationTurn({text: quote + ".", previousReply: "Что произошло?", plan});
    assert.equal(turn.constraintContext, retained ? undefined : quote);
  }
});

test("an uncertain goal still supplies its current constraint to the writer", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const previousReply = "А что мешает?", previousMessage = "Хочу в бассейн.", message = "нет свободных мест.";
  const authorTurn = planConversationTurn({text:message, previousReply, plan:{need:"explore", obstacleQuote: "нет свободных мест"}});
  assert.equal(authorTurn.blockedGoal, undefined);
  assert.ok(brokenCompanionReply("constraintContext: нет свободных мест", message));
  const reply = "Спросить про лист ожидания бывает полезно, места иногда освобождаются.";
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply, previousMessage, remaining: 9,
    context: { recent:[{user:previousMessage,reply:previousReply}], authorTurn },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      const {messages,response_format} = JSON.parse(String(init?.body));
      assert.ok(messages.some((m: {content:string}) => m.content === JSON.stringify({constraintContext: "нет свободных мест"})));
      const props = response_format.json_schema.schema.properties;
      assert.equal(props.nextFocus.enum, undefined);
      assert.ok(props.move.enum.includes("help"));
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({nextFocus:"Проверить лист ожидания",move:"help", reply, usedCards:[]})}}]});
    } });
  assert.equal(result.reply, reply);
});

test("answering a question while listening does not cancel an earlier request for help", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const previousMessage = "Помоги выбрать вечерние занятия.", previousReply = "Что мешает записаться?";
  const message = "Группа собирается только утром.";
  const reply = "Я бы уточнила у организаторов, есть ли лист ожидания на вечер.";
  const result = await askCompanion({ apiKey:"test", base:"https://example.test", previousMessage, previousReply, message,
    remaining:9, context:{
      recent:[{user:previousMessage,reply:previousReply}], answeredGoal:previousMessage,
      authorTurn:planConversationTurn({text:message, previousReply, plan:{need:"connect",answeredGoal:previousMessage}}),
      cardWork:[{action:"use",card:"listen",opening:true,phase:"work",title:"Выслушать",known:[],guide:"Откликнись.",goal:"Выслушать."}],
    }, read:raw => JSON.parse(raw), request:async (_,init) => {
      const {messages,response_format} = JSON.parse(String(init?.body));
      assert.match(JSON.stringify(messages), /unresolvedUserConcern/);
      assert.doesNotMatch(messages[0].content, /Он не просит менять ситуацию|Считай ответ на прошлый вопрос полученным/);
      const props = response_format.json_schema.schema.properties;
      assert.equal(props.nextFocus?.enum, undefined);
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        move:"help", nextTurn:reply, reply:"", usedCards:[],
      })}}]});
    } });
  assert.equal(result.reply, reply);
});

test("a clarification advances a personal exchange without leaking its private plan or changing delivery", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const privateReply = "Оставим пока прошлое.";
  const priorQuestion = "Из-за чего поссорились?";
  const refusal = "Про прошлое не хочу. Сейчас мы с братом не общаемся.";
  let attempts = 0;
  const paused = await askCompanion({ apiKey: "test", base: "https://example.test", message: refusal,
    previousReply: priorQuestion, remaining: 9, context: {
      recent: [{user: "Поссорились с братом.", reply: priorQuestion}],
      authorTurn: planConversationTurn({text:refusal, previousReply:priorQuestion, plan:{need:"explore"}}),
      cardWork: [{action: "use", card: "conflict-repair", opening: true, phase: "clarify",
        title: "После ссоры", known: [], guide: "Уточни, что ещё важно.", goal: "Разобраться."}],
    }, read: raw => JSON.parse(raw), request: async (_, init) => {
      const schema = JSON.parse(String(init?.body)).response_format?.json_schema;
      if (!schema) return new Response(null, {status: 422});
      attempts++;
      assert.ok(schema.schema.properties.move.enum.includes("stop"));
      return Response.json({ choices: [{finish_reason: "stop", message: {content: JSON.stringify({
        focusQuote: "", contactRequest: "", openPoint: null, move: "stop", nextTurn: privateReply, reply: "", usedCards: [],
      })}}] });
    } });
  assert.equal(attempts, 1);
  assert.equal(paused.reply, privateReply);
  const history = [{ user: "Устаю, когда за всеми присматриваю.", reply: "А вчера что случилось?" }];
  const background = "У брата был выходной. Я разозлилась, что он не остался.";
  const support = await askCompanion({ apiKey: "test", base: "https://example.test", message: background,
    previousReply: history[0].reply, context: {
      recent: history, authorTurn: planConversationTurn({text:background, previousReply:history[0].reply, plan:{need:"explore"}}),
      cardWork: [{action: "start", card: "care-load", opening: true, phase: "clarify",
        title: "Забота", known: [], guide: "Уточни, что ещё важно.", goal: "Разобраться."}],
    }, read: raw => JSON.parse(raw), request: async (_, init) => {
      const schema = JSON.parse(String(init?.body)).response_format?.json_schema;
      if (!schema) return new Response(null, {status: 422});
      const {properties, required} = schema.schema;
      assert.ok(!properties.respondTo);
      assert.ok(properties.nextFocus.enum.includes("pause"));
      assert.ok(properties.move.enum.includes("response"));
      assert.ok(properties.askNow && required.indexOf("nextTurn") < required.indexOf("notes"));
      return Response.json({ choices: [{finish_reason: "stop", message: {content: JSON.stringify({
        nextFocus: "pause", move: "response", askNow: null, nextTurn: "Я бы тоже расстроилась.", reply: "", usedCards: [],
      })}}] });
    } });
  assert.equal(support.reply, "Я бы тоже расстроилась.");
  const previousMessage = "Я так и не вернулась в бассейн.";
  const previousReply = "Не хотелось или не получалось?";
  const answer = "Я бы тоже растерялась.";
  assert.ok(brokenCompanionReply("respondTo: pattern", "Не вышло."));
  assert.ok(brokenCompanionReply("nextFocus: background\nА до этого?", "Не вышло."));
  for (const [message, remaining, expected] of [
    ["Хотелось. Смутилась, что там новая группа.", undefined, true],
    ["Хотелось. Смутилась, что там новая группа.", 1, false],
    ["Не хочу это обсуждать. У меня завтра собеседование.", 9, false],
    ["Хотелось. Просто выслушай, без вопросов.", 9, false],
    ["Помоги написать сообщение тренеру.", 9, false],
  ] as const) {
    const calls: boolean[] = [];
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message, previousReply, previousMessage, remaining,
      context: { recent: [{user: previousMessage, reply: previousReply}],
        authorTurn: planConversationTurn({ text: message, previousReply, plan: {need:"explore"} }) },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const {messages,response_format} = JSON.parse(String(init?.body));
        const props = response_format?.json_schema?.schema?.properties;
        calls.push(!!props?.nextFocus);
        if (!expected) assert.ok(!props?.respondTo, message);
        assert.equal(!!props?.nextFocus, messages[0].content.includes("Личная переписка."));
        if (expected) {
          assert.ok(props.notes && props.usedCards);
          assert.equal(response_format.json_schema.name, "companion_follow_through");
          assert.deepEqual(props.move.enum, ["question", "response", "help"]);
          assert.ok(!props.nextFocus.enum.includes("direct_request"));
          assert.ok(props.nextFocus.enum.includes("background"));
          assert.doesNotMatch(messages[0].content, /Начни сразу с вопроса без своей догадки|Спроси о том, чего действительно не знаешь/);
          assert.match(messages[0].content, /в pause предложи/);
        }
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          reply: answer, nextFocus: "pause", move: "response", usedCards: [],
        }) } }] });
      } });
    assert.equal(calls[0], expected, message);
    if (expected) {
      assert.equal(calls.length, 1);
      assert.equal(result.reply, answer);
    }
  }
});

test("trial discovery keeps asking after successive clarifications, without a narrated preamble", async () => {
  const recent = [
    {user:"Хочу вернуться на работу.",reply:"А что тебя останавливает?"},
    {user:"Мы переехали за город.",reply:"Как ты раньше добиралась?"},
  ];
  const previousReply = recent[1].reply;
  const question = "А какой у тебя теперь график?";
  const warning = "Не отвечай, если кто-то смотрит в экран. Он сейчас рядом?";
  const suggestion = "Попроси начальницу о гибком графике. Сколько теперь ехать?";
  for (const [remaining, reply, expected] of [
    [10, "Ты ездила на электричке. " + question, question],
    [8, warning, warning],
    [5, suggestion, suggestion],
    [4, ".", question],
    [3, "/**/", question],
    [2, "", question],
  ] as const) {
    const message = "Ездила на электричке.";
    let calls = 0;
    const result = await askCompanion({ apiKey:"test", base:"https://example.test", message, previousReply, remaining,
      context: { recent, authorTurn:planConversationTurn({text:message, previousReply, plan:{need:"explore"}}) },
      read: raw => JSON.parse(raw), request: async (_,init) => {
        calls++;
        const {messages,response_format} = JSON.parse(String(init?.body));
        const format = response_format.json_schema;
        assert.equal(format.name,"companion_trial_inquiry");
        assert.ok(!format.schema.properties.reply.minLength);
        assert.doesNotMatch(messages[0].content,/Сейчас без третьего/);
        assert.deepEqual(format.schema.properties.move.enum,["question","help","direct_request","danger","stop"]);
        assert.ok(format.schema.properties.notes);
        return Response.json({choices:[{finish_reason:"stop", message:{content: JSON.stringify({
          move:"question",reply,askNext:reply.includes("?") ? "" : question,usedCards:[],
        })}}]});
      } });
    assert.equal(result.reply,expected);
    assert.equal(calls,1);
  }
});

test("trial discovery preserves direct help, urgent warnings and an explicit end", async () => {
  const message = "Мы договорились, но до сих пор не по себе.";
  const previousReply = "А вы уже поговорили?";
  for (const [move, reply] of [
    ["help", "Договорённость можно проверить при следующей встрече."],
    ["direct_request", "Скажи ему, что хочешь обсудить это завтра."],
    ["danger", "Не отвечай, если кто-то смотрит в экран."],
    ["stop", "Хорошо, остановимся."],
  ]) {
    let calls = 0;
    const result = await askCompanion({apiKey:"test",base:"https://example.test",remaining:6,message,previousReply,
      context:{recent:[{user:"Поссорились.",reply:previousReply}],
        authorTurn:planConversationTurn({text:message,previousReply,plan:{need:"explore"}})},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        calls++;
        const format = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.equal(format.name,"companion_trial_inquiry");
        return Response.json({choices:[{finish_reason:"stop", message:{content: JSON.stringify({
          move,reply,askNext:"",usedCards:[],
        })}}]});
      }});
    assert.equal(result.reply,reply);
    assert.equal(calls,1);
  }
});

test("a question quoted inside the trial story is not a request for advice", async () => {
  const message = "Я ляпнула «а вы меня хоть раз звали?» и поняла, что прозвучало это совсем не весело.";
  const previousReply = "А ты хочешь ходить с ними?";
  const question = "А что они тебе ответили?";
  const result = await askCompanion({apiKey:"test",base:"https://example.test",remaining:10,message,previousReply,
    context:{recent:[{user:"Коллеги обедают без меня.",reply:previousReply}],
      authorTurn:planConversationTurn({text:message,previousReply,plan:{need:"witness"}})},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const schema = JSON.parse(String(init?.body)).response_format.json_schema.schema;
      assert.ok(schema.properties.askNext);
      return Response.json({choices:[{finish_reason:"stop", message:{content: JSON.stringify({
        move:"question",reply:"",askNext:question,usedCards:[],
      })}}]});
    }});
  assert.equal(result.reply,question);
});

test("an intake clarification stays in user context and cannot suppress immediate help", async () => {
  const part = "ушла посреди встречи";
  for (const [message, gap, expected] of [
    ["Не знаю почему я " + part + ".", part, true],
    ["Я " + part + ". Почему так бывает?", part, false],
    ["Я " + part + ". Просто выслушай, без вопросов.", part, false],
    ["Я " + part + ".", "чужие слова", false],
    ["Я " + part + ".", undefined, false],
  ] as const) {
    let calls = 0;
    const support = "Если можешь, отойди в людное место и позови на помощь.";
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      fromIntake: true, remaining: 10, context: { recent: [], intakeGap: gap,
        authorTurn: planConversationTurn({text: message, plan: {need:"explore"}}) },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        calls++;
        const {messages,response_format} = JSON.parse(String(init?.body));
        const props = response_format.json_schema.schema.properties;
        assert.equal(props.move?.enum?.join() === "question,help", expected, message);
        if (expected) {
          assert.equal(JSON.parse(messages[1].content).intakeGap, part);
          assert.ok(!messages[0].content.includes(part));
        }
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          reply: support, add: "private", move: expected ? "help" : "response", usedCards: [],
        }) } }] });
      } });
    assert.equal(calls, 1);
    assert.equal(result.reply, support);
    if (expected) assert.ok(!("add" in result));
  }
});

test("ordinary support keeps the diary contract and available flow entries in a small request", async () => {
  const message = "Весь вечер думаю о завтрашней смене, хотя всё уже подготовила.";
  let checked = false;
  await askCompanion({ apiKey: "test", base: "https://example.test", message, recordRecall: true,
    context: { diary: companionContext(emptyStore(), message), reflection: reflectionContext([], message, undefined) },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      const { messages, response_format } = JSON.parse(String(init?.body));
      const system = messages[0].content;
      assert.match(system, /БЕЗОПАСНОСТЬ/);
      assert.match(system, /flow-reassurance/);
      assert.ok(system.length + JSON.stringify(response_format).length < 25000);
      const fields = response_format.json_schema.schema.properties;
      assert.deepEqual(Object.keys(fields).slice(0, 2), ["alreadyHeard", "reply"]);
      assert.equal(fields.nextMove.enum.includes("enjoy_meal"), false);
      assert.equal(fields.supportLine, undefined);
      assert.equal(fields.directLine, undefined);
      for (const key of ["notes", "usedCards", "recallTags", "personalUpdates", "reflectionUpdate", "topicEnding"]) {
        assert.ok(fields[key], key);
      }
      checked = true;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Что тебя сейчас тревожит?" }) } }] });
    } });
  assert.ok(checked);
});

test("a departure keeps journal notes and lets the writer return to regular help", async () => {
  const note = { kind: "situation", title: "Вечер" };
  for (const [message, short, expectedSchemas] of [
    ["Уже ушла к друзьям.", "Хорошего вечера!", ["companion_parting"]],
    ["Пошла отдыхать.", "Я очень рада, что тебе стало хоть немного легче!", ["companion_parting"]],
    ["Хочу к друзьям, но пока никак.", "", ["companion_parting", "regular"]],
    ["Уже ушла к друзьям. Помоги найти слова.", "", ["regular"]],
  ] as const) {
    const schemas: string[] = [];
    const result = await askCompanion({ apiKey: "test", base: "https://example.test", message,
      context: { departureQuote: message.split(".")[0] }, read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const parting = JSON.parse(String(init?.body)).response_format?.json_schema.name === "companion_parting";
        schemas.push(parting ? "companion_parting" : "regular");
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          reply: parting ? short : "Что мешает больше всего?", notes: [note],
        }) } }] });
      } });
    assert.deepEqual(schemas, expectedSchemas);
    assert.deepEqual(result.notes, [note]);
    assert.equal(result.reply, short || "Что мешает больше всего?");
  }
});

test("a blocked activity uses an ordinary support turn to clarify what switching would cost", async () => {
  const message = "Книга открыта, а я всё ещё слежу за сообщениями.";
  await askCompanion({ apiKey: "test", base: "https://example.test", message,
    context: { activityBarrierQuote: "всё ещё слежу за сообщениями", diary: companionContext(emptyStore(), message),
      reflection: reflectionContext([], message, undefined) }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const schema = JSON.parse(String(init?.body)).response_format.json_schema;
      assert.equal(schema.name, "companion_activity_barrier");
      assert.ok(schema.schema.properties.notes);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        possibleLoss: null, reply: "Ты ждёшь какого-то определённого ответа?",
      }) } }] });
    } });
});

test("casual vocabulary follows the user's register and recent replies", () => {
  assert.match(companionChatRegister([], false, 38), /38/u);
  assert.match(companionChatRegister([], false), /не угадывай возраст/u);
  assert.match(companionChatRegister([{ reply: "Кайф!" }], false, 22), /обычными словами/u);
  assert.match(companionChatRegister([], true, 22), /Сохрани «вы»/u);
  for (const formal of [false, true]) {
    const recent = [{ reply: "Ох, обнимаю." }, { reply: "Кайф!" }];
    assert.match(companionChatRegister(recent, formal), /недавно начала ответ со вздоха/u);
    assert.doesNotMatch(companionChatRegister([{ reply: "Охота уже домой?" }], formal), /недавно начала ответ со вздоха/u);
  }
});

test("the visible reply rejects obscene wording and preserves everyday colloquialisms", () => {
  for (const phrase of ["Блядь.", "Охуенно!", "Ну и нахуя?", "Какого хуя?", "Заебало.", "Это «пиздец»."]) {
    assert.ok(brokenCompanionReply(phrase, phrase), phrase);
  }
  for (const phrase of ["Фух, пронесло!", "Обидно, блин.", "Кайф!", "Подстрахуй меня.", "Два рубля.", "Бляшка на ремне."]) {
    assert.equal(brokenCompanionReply(phrase, ""), false, phrase);
  }
});

test("a short answer carries the actual last question separately from a preceding suggestion", async () => {
  const recent = [{ user: "Я сомневаюсь, идти ли туда.", reply: "Можно позвать кого-нибудь с собой. Что тебя смущает?" }];
  const message = "Там будет коллега.";
  await askCompanion({ apiKey: "test", base: "https://example.test", message,
    previousReply: recent[0].reply, context: { recent }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const facts = messages.filter((m: { role: string }) => m.role === "user").map((m: { content: string }) => {
        try { return JSON.parse(m.content); } catch { return {}; }
      });
      assert.ok(facts.some((f: { previousQuestion?: string }) => f.previousQuestion === "Что тебя смущает?"));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Что тебя смущает в этой встрече?" }) } }] });
    } });
});

test("a search tool suggestion cannot reintroduce a card excluded by the planner", async () => {
  let toolUsed = false;
  const ids = await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test",
    message: "Сегодня объявили результаты конкурса.", context: { excludedCards: ["quiet-good-news"] },
    read: (_, cards) => cards.map(c => c.id), request: async (url, init) => {
      if (String(url).endsWith("/search")) return new Response(null, {status: 503});
      const body = JSON.parse(String(init?.body));
      if (body.tools) {
        toolUsed = true;
        return Response.json({ choices: [{ message: { tool_calls: [{ function: {
          name: "search_practices", arguments: JSON.stringify({ dialogueCard: "quiet-good-news", query: "результаты" }),
        } }] } }] });
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Как ты?", usedCards: [] }) } }] });
    },
  });
  assert.ok(toolUsed);
  assert.ok(!ids.includes("quiet-good-news"));
});

test("breakup chat delivers Luna's own words across moves, retaining diary actions and topic changes", async () => {
  const prior = { user: "Мы расстались осенью.", reply: "Как ты сейчас?" };
  for (const [user, move, reply] of [
    ["Хотела, чтобы он увидел меня. Стыдно признаться.", "recognize_feeling", "Спасибо, что решилась это сказать."],
    ["Мне не хватает наших вечеров.", "clarify", "Что в них для тебя было самым приятным?"],
    ["Я не про телефон. Хочется быть ей нужным.", "clarify", "Что помогало тебе это почувствовать, когда вы были вместе?"],
    ["Надоело ходить в обход.", "offer_help", "Может, сегодня кто-нибудь составит тебе компанию по дороге домой?"],
    ["Он попросил больше не писать. Но я считаю, что он должен мне ответить.", "offer_help", "Сейчас лучше уважить его просьбу. Можно сначала записать для себя, что хотелось сказать."],
    ["Пока просто слушай музыку со мной.", "follow_change", "Я здесь."],
  ]) {
    const note = { quote: user };
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message: user, context: { recent: [prior] },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        const format = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.equal(format.name, move === "follow_change" ? "companion_support_reply" : "companion_breakup_reply");
        assert.ok(!("relationshipTurn" in format.schema.properties));
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          move, reply, notes: [note], usedCards: [], noCardReason: "support",
        }) } }] });
      },
    });
    assert.equal(result.reply, reply);
    assert.deepEqual(result.notes, [note]);
  }
});

test("brief breakup continuations avoid a paid lookup and keep the normal journal and safety contract", async () => {
  const paths: string[] = [];
  const text = "Вечером особенно.";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test-kb", message: text,
    context: { diary: { discussionTopicId: "t", topics: [{ id: "t", title: "Расставание" }] },
      recent: [{ user: "Теперь дома тихо.", reply: "Когда тяжелее?" }] },
    read: raw => JSON.parse(raw), request: async (url, init) => {
      paths.push(String(url));
      const body = JSON.parse(String(init?.body));
      assert.ok(body.messages[0].content.includes("БЕЗОПАСНОСТЬ"));
      assert.equal(body.response_format.json_schema.name, "companion_breakup_reply");
      assert.equal(body.reasoning.effort, "low");
      assert.ok(body.response_format.json_schema.schema.properties.notes);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        move: "keep_company", reply: "Хочется немного посидеть с кем-то рядом?", usedCards: [], noCardReason: "support",
      }) } }] });
    },
  });
  assert.equal(result.reply, "Хочется немного посидеть с кем-то рядом?");
  assert.deepEqual(paths, ["https://example.test/chat/completions"]);
});

test("the model can carry a breakup conversation across a short history and release it on a topic change", async () => {
  for (const ongoing of [true, false]) {
    const message = "К вечеру легче.";
    const context = companionContext(emptyStore(), message);
    const previous = readCompanionReply(JSON.stringify({ reply: "А утром?", breakupConversation: ongoing }), "Утром тяжело.", context);
    assert.equal(previous.breakupConversation, ongoing);
    const recent = [{ user: "Утром тяжело.", reply: previous.reply, breakupConversation: previous.breakupConversation }];
    await askCompanion({
      apiKey: "test", base: "https://example.test", message, context: { recent }, read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const format = JSON.parse(String(init?.body)).response_format.json_schema;
        assert.equal(format.name === "companion_breakup_reply", ongoing);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Рада за тебя.", notes: [] }) } }] });
      },
    });
  }
});

test("after a person explains their hurt, sends the new conversational move and preserves journal actions", async () => {
  const recent = [{ user: "Мы спорили на собрании.", reply: "Что тебя задело?" }];
  const message = "Мне надоело каждый раз за всех говорить.";
  const note = { quote: message };
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { recent }, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      tone: "tender", nextMove: "other", reply: "Ты устала быть общей представительницей.", notes: [note],
      supportLine: { move: "recurring_burden", warmth: "Это непросто.", next: "Тебе приходится выступать за других.",
        continuation: { form: "invite", unasked: "А про своё ты успела сказать?", words: "Эх. Я рада, что здесь ты об этом сказала." } },
    }) } }] }),
  });
  assert.equal(result.reply, "А про своё ты успела сказать?");
  assert.deepEqual(result.notes, [note]);
});

test("after two questions ordinary support delivers the authored reaction and keeps the journal", async () => {
  const recent = [{ user: "Мы ждали до ночи.", reply: "Новости были?" }, { user: "Пока нет.", reply: "Ты дома?" }];
  const message = "У сестры сижу.";
  const words = "Хорошо, что она рядом 🤍";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { recent }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const format = JSON.parse(String(init?.body)).response_format.json_schema;
      assert.equal(format.name, "companion_chat_reaction");
      assert.equal(format.schema.properties.supportLine, undefined);
      assert.equal(format.schema.properties.listenerWords, undefined);
      assert.equal(format.schema.properties.clarification, undefined);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        listenerWords: message, reply: words, clarification: null, notes: [{ quote: message }],
      }) } }] });
    },
  });
  assert.equal(result.reply, words);
  assert.deepEqual(result.notes, [{ quote: message }]);
});

test("no secondary field can overwrite an authored clarification or reaction", async () => {
  const recent = [{ user: "В среду встречались.", reply: "Как всё прошло?" }];
  const message = "Я боялась, что откажут.";
  for (const quote of ["боялась", "отказали"]) {
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message, context: { recent, cardWork: [] }, read: raw => JSON.parse(raw),
      request: async (_, init) => {
        assert.equal(JSON.parse(String(init?.body)).response_format.json_schema.name, "companion_chat_reaction");
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          listenerWords: message, reply: quote === "боялась" ? "А как вышло?" : "Ох, это волнительно.",
          clarification: { quote, consequence: "Исход неизвестен.", question: "Тебе отказали?" },
        }) } }] });
      },
    });
    assert.equal(result.reply, quote === "боялась" ? "А как вышло?" : "Ох, это волнительно.");
  }
});

test("a one-turn affirmation writes its own reply before extracting journal details", async () => {
  const message = "Я всё-таки пришла.";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, read: raw => JSON.parse(raw),
    context: { cardWork: [{ action: "use", phase: "work", card: "mi-affirm", title: "Признать усилие",
      goal: "Вклад замечен", guide: "Известно, что человеку было трудно.", known: [message] }] },
    request: async (_, init) => {
      const schema = JSON.parse(String(init?.body)).response_format.json_schema;
      assert.equal(schema.name, "companion_affirmation");
      assert.equal(Object.keys(schema.schema.properties)[0], "reply");
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Я рада за тебя.", usedCards: ["mi-affirm"] }) } }] });
    },
  });
  assert.deepEqual(result.usedCards, ["mi-affirm"]);
  assert.equal(result.reply, "Я рада за тебя.");
});

test("a tender turn keeps the next conversational step and drops an incongruous joke", async () => {
  const supportLine = { alreadyUnderstood: "Ты боялась звонить.", priorUserWords: "боюсь разговора", next: "Как ты провела этот вечер?" };
  const recent = [{ user: "Тяну со звонком, боюсь разговора.", reply: "Что кажется самым трудным?" }];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Сегодня всё-таки позвонила. Герой дня, ага.",
    context: { recent }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      assert.deepEqual(messages.slice(-3, -1), [
        { role: "user", content: recent[0].user }, { role: "assistant", content: recent[0].reply },
      ]);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        tone: "tender", nextMove: "light_reaction", supportLine, reply: "А вот и герой!",
        directLine: "Медаль уже едет.", socialSticker: "giggle", notes: [{ quote: "Сегодня всё-таки позвонила" }],
      }) } }] });
    },
  });
  assert.equal(result.reply, supportLine.next);
  assert.equal(result.socialSticker, null);
  assert.deepEqual(result.notes, [{ quote: "Сегодня всё-таки позвонила" }]);
});
test("the supporter sends words addressed to the person when they decline questions", async () => {
  const message = "Нашу выставку отменили. Я пока не хочу никаких вопросов.";
  assert.equal(companionQuestionPlan(message).max, 0);
  assert.equal(companionQuestionPlan("Она сказала «не хочу никаких вопросов». Что ей ответить?").max, 1);
  const reply = "Мне жаль. Столько сил туда ушло.";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: {}, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      tone: "tender", nextMove: "other", reply, supportLine: { next: "Не задавать вопросов, просто поддержать словами." },
    }) } }] }),
  });
  assert.equal(result.reply, reply);
});

test("a bittersweet moment can keep a heart without turning into a celebration", async () => {
  for (const sticker of ["hooray", "heart"]) {
    const directLine = "Какая у вас тёплая дружба.";
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message: "Подруга пошутила, и я разревелась. Смешно и очень трогательно.",
      context: {}, read: raw => JSON.parse(raw),
      request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        nextMove: "mixed_affection", reply: "Можно смеяться и плакать.", directLine, socialSticker: sticker,
      }) } }] }),
    });
    assert.equal(result.reply, directLine);
    assert.equal(result.socialSticker, sticker === "heart" ? "heart" : null);
  }
});
test("reconsiders a joke made at the speaker's expense", async () => {
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Коллеги прозвали меня ночным сторожем. Только я и остаюсь после закрытия.",
    context: {}, read: raw => JSON.parse(raw),
    request: async () => {
      const envelope = calls++ === 0
        ? { humorContext: "at_user_expense", tone: "playful", nextMove: "light_reaction", reply: "Сторож на посту!", socialSticker: "giggle" }
        : { humorContext: "at_user_expense", tone: "tender", nextMove: "other", reply: "Тебя задело, что они так сказали?", socialSticker: null };
      return Response.json({ choices: [{ message: { content: JSON.stringify(envelope) } }] });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, "Тебя задело, что они так сказали?");
  assert.equal(result.socialSticker, null);
});
test("the first disclosure can follow up on a known concern without sending the model's recap", async () => {
  const recent = [{ user: "Тяну со звонком, боюсь разговора.", reply: "Что кажется самым трудным?" }];
  const question = "Как прошёл сам разговор?";
  const reply = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Сегодня наконец позвонила. Голос потом дрожал.",
    context: { recent }, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      tone: "tender", nextMove: "other", reply: "Голос потом дрожал.",
      supportLine: { firstDisclosure: { meaning: "Позвонила", invitation: "Ты боялась звонить. " + question },
        priorUserWords: "боюсь разговора", move: "follow_anticipated_change", warmth: "Ох.", next: "Что с голосом?" },
    }) } }] }),
  });
  assert.equal(reply.reply, "Ох. " + question);
});
test("an invitation to tell a story survives a retrieved support card without claiming it was used", async () => {
  const directLine = "Рассказывай, что там случилось?";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Столько всего хотела ей сегодня рассказать, пришла домой, а её нет.",
    context: {}, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      nextMove: "invite_story", reply: "Ты столько хотела рассказать, а дома никого.", directLine, usedCards: ["lonely-company"],
    }) } }] }),
  });
  assert.equal(result.reply, directLine);
  assert.deepEqual(result.usedCards, []);
});
test("a question quoted inside a story still gets the conversational response path", async () => {
  const directLine = "Что именно в этом вопросе тебя задело?";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Слышу на записи своё «Я попала в ноты?». От этих слов меня коробит.",
    context: {}, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name, "companion_support_reply");
      return Response.json({ choices: [{ message: { content: JSON.stringify({ nextMove: "explore_reaction", directLine, reply: "Похоже, прозвучал вопрос." }) } }] });
    },
  });
  assert.equal(result.reply, directLine);
});

test("a quoted incoming question is part of the story unless the user asks a question too", async () => {
  for (const [message, format] of [
    ["Из редакции пишут: «Когда пришлёте текст?»", "companion_support_reply"],
    ["Из редакции пишут: «Когда пришлёте текст?» Как мне ответить?", "companion_reply"],
    ["Мой вопрос: «Почему я злюсь?»", "companion_reply"],
  ] as const) {
    let seen = "";
    await askCompanion({ apiKey: "test", base: "https://example.test", message, context: {}, read: raw => JSON.parse(raw),
      request: async (_, init) => {
        seen = JSON.parse(String(init?.body)).response_format.json_schema.name;
        return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Расскажи подробнее." }) } }] });
      } });
    assert.equal(seen, format);
  }
});

test("a shared joke can exceed ten words without a length-only rewrite", async () => {
  let calls = 0;
  const reply = "С такими зрителями я бы уже на второй день продавала билеты на балкон))";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Под окном танцую для воробьёв, мы с мужем хохочем))",
    context: {}, read: raw => JSON.parse(raw),
    request: async () => {
      calls++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        tone: "playful", humorContext: "shared", nextMove: "light_reaction", reply,
      }) } }] });
    },
  });
  assert.equal(result.reply,reply);
  assert.equal(calls,1);
});

test("clarifies ambiguous reported teasing even when the model twice reads it as shared", async () => {
  for (const [ending, clarify] of [["Очень смешно.", true], ["Мы оба хохотали до слёз 😂", false]] as const) {
    let calls = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message: "Брат шутит, что я теперь их личный таксист. " + ending,
      context: {}, read: raw => JSON.parse(raw),
      request: async () => {
        calls++;
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          tone: "playful", humorContext: "shared", nextMove: "light_reaction", reply: "Счётчик включён 😄", socialSticker: "giggle",
        }) } }] });
      },
    });
    assert.equal(result.reply, clarify ? "А тебе как эта шутка?" : "Счётчик включён 😄");
    assert.equal(result.socialSticker, clarify ? null : "giggle");
    assert.equal(calls, clarify ? 2 : 1);
  }
});

test("sitting quietly with someone sends a single acknowledgment", async () => {
  const next = "Побуду с тобой эти пять минут. Можем просто помолчать.";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Просто посиди со мной. У меня до автобуса ещё пять минут.",
    context: {}, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      tone: "tender", nextMove: "other", reply: "Я рядом.", supportLine: { move: "respond", warmth: "Я побуду с тобой.", next },
    }) } }] }),
  });
  assert.equal(result.reply, next);
});

test("revises a tender reply that only repeats its private summary", async () => {
  const recap = "При каждом переезде вся организация ложится на одного человека.";
  const fresh = "Есть что-то, что на этот раз ты бы с радостью передала кому-то ещё?";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Мы снова переезжаем. Коробки, грузчики, уборка. Угадай, кто опять за главного.",
    context: {}, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      if (calls++) {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.response_format.json_schema.name, "companion_continuation");
        return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: fresh }) } }] });
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        tone: "tender", nextMove: "other", reply: recap, notes: [{ quote: "Мы снова переезжаем" }],
        supportLine: { move: "recurring_burden", alreadyUnderstood: recap, next: recap },
      }) } }] });
    },
  });
  assert.equal(result.reply, fresh);
  assert.equal(calls, 2);
  assert.deepEqual(result.notes, [{ quote: "Мы снова переезжаем" }]);
});

test("after reassuring someone, responds to what they disclose next", async () => {
  const recent = [{ user: "Мне неловко в этом признаться.", reply: "В этом нет ничего постыдного." }];
  const fresh = "А что тебе хотелось бы услышать от неё самой?";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Хотела, чтобы именно она заметила.", context: { recent }, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify(++calls === 1
      ? { tone: "tender", nextMove: "other", reply: "Не стыдно хотеть её внимания." }
      : { reply: fresh }) } }] }),
  });
  assert.equal(result.reply, fresh);
  assert.equal(calls, 2);
});

test("a conversational repair can keep warmth before a useful question after declarative replies", async () => {
  const recap = "При каждом переезде вся организация ложится на одного человека.";
  const fresh = "За бронь машины уже можно выдохнуть. А с коробками кто-нибудь может подхватить?";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Мы снова переезжаем. Машину я уже забронировала.",
    context: { recent: [{ user: "Всё тащу сама.", reply: "Эх, это тяжело." }] }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      if (calls++) {
        assert.equal(body.response_format.json_schema.name, "companion_continuation");
        assert.doesNotMatch(body.messages[0].content, /ровно один вопрос/u);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: fresh }) } }] });
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        tone: "tender", nextMove: "other", reply: recap,
        supportLine: { move: "recurring_burden", alreadyUnderstood: recap, next: recap }
      }) } }] });
    }
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, fresh);
});

test("keeps the journal answer when the optional continuation writer is unavailable", async () => {
  const recent = [{ user: "Надо выступить перед всеми.", reply: "Ты столько готовилась." }];
  const message = "Я взяла микрофон, а потом пришлось представить каждого из нашей команды.";
  const recap = "Тебе пришлось представлять всю команду.";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { recent }, read: raw => JSON.parse(raw),
    request: async () => ++calls === 1
      ? Response.json({ choices: [{ message: { content: JSON.stringify({
          reply: recap, tone: "tender", nextMove: "other", notes: [{ quote: message }],
          supportLine: { move: "recurring_burden", alreadyUnderstood: recap, next: recap },
        }) } }] })
      : new Response(null, { status: 503 }),
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.notes, [{ quote: message }]);
  assert.equal(result.reply, recap);
});

test("keeps the next move when removing a recap of a contrast", () => {
  assert.equal(trimChatOpening("И сумку оставила дома. Как прошла прогулка?", null, "Сумку оставила дома."), "Как прошла прогулка?");
  assert.equal(trimChatOpening("Сумку не оставила дома. Как прошла прогулка?", null, "Сумку оставила дома."), "Сумку не оставила дома. Как прошла прогулка?");
  assert.equal(trimChatOpening("Полуночные гренки с чесноком звучат как маленькая свобода. Приятного!", null, "Готовлю гренки с чесноком, давно их хотела."), "Приятного!");
  const message = "Я обычно выключаю запись, а сегодня мне понравился свой голос.";
  const recap = "Обычно ты выключаешь запись, а сегодня тебе понравился свой голос.";
  assert.equal(trimChatOpening(recap + " Что в этот раз прозвучало иначе?", null, message), "Что в этот раз прозвучало иначе?");
  const prefix = "Пересматривать пение приятно, а слушать вопрос неловко.";
  assert.equal(trimChatOpening(prefix + " Но он не отменяет того, что петь понравилось. Что именно коробит?", prefix, message),
    "Это не отменяет того, что петь понравилось. Что именно коробит?");
});

test("a sensitive memory invitation waits for an answer before exploring it", async () => {
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Тут вспомнила, как в детстве ждала маму у двери.",
    context: { preferences: { address: "вы" } }, read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      nextMove: "ask_memory_permission", reply: "Хотите обсудить? Вы тогда испугались?",
      reflectionUpdate: { action: "begin" }, socialSticker: "heart", topicEnding: "settled",
    }) } }] }),
  });
  assert.equal(result.reply, "Хотите немного поговорить об этом воспоминании?");
  assert.equal(result.reflectionUpdate, null);
  assert.equal(result.topicEnding, null);
});

test("keeps a playful response and distinguishes an ungrounded link from a named cause", () => {
  const food = "Устроила вечер без подсчётов, ем вафли";
  assert.ok(appraisesByRepeating("Класс, вечер с вафлями и без подсчётов звучит приятно.", food));
  assert.ok(!appraisesByRepeating("Приятного хруста 🍪", food));
  const recap = "Сегодня печеньки – просто печеньки, без подсчётов.";
  assert.equal(trimChatOpening(recap + " Приятного хруста 🍪", recap, food), "Приятного хруста 🍪");
  assert.equal(trimChatOpening("Приятного хруста 🍪", null, food), "Приятного хруста 🍪");
  assert.equal(trimChatOpening("Печеньки сегодня просто печеньки, без подсчётов 🍪 Какие у тебя?", null, "Сегодня не считаю калории и жру печеньки"), "Какие у тебя?");
  const game = "Собираю пазл с маяком";
  assert.equal(trimChatOpening("Тревожно. Это из-за пазла или дело в другом?", null, "Но вообще мне тревожно"), "Это из-за пазла или дело в другом?");
  assert.equal(trimChatOpening("Я рядом. Это из-за пазла или дело в другом?", null, "Но вообще мне тревожно"), "Я рядом. Это из-за пазла или дело в другом?");
  assert.ok(assumesTopicLink("Даже за пазлом тревога не отпускает.", "А если честно, мне тревожно", game));
  assert.ok(assumesTopicLink("За шуткой правда есть тревога.", "Но вообще мне тревожно", food));
  assert.ok(!assumesTopicLink("Когда ты впервые это заметила?", "Но вообще мне тревожно", game));
  assert.ok(!assumesTopicLink("Это как-то связано с пазлом или дело в другом? Я рядом.", "Но вообще мне тревожно", game));
  assert.ok(assumesTopicLink("Даже за пазлом тревога не отпускает. Это из-за пазла или что-то другое?", "Но вообще мне тревожно", game));
  assert.ok(!assumesTopicLink("Из-за пазла?", "Да, именно из-за него я переживаю.", game));
});

test("rewrites an assumed link as a clarification using the user's own context and keeps diary notes", async () => {
  const turn = { user: "Разбираю вечером коробку с пазлом", reply: "А что на картинке?" };
  const detail = { kind: "situation", quote: "мне тревожно" };
  const message = "Но вообще мне тревожно";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { recent: [turn] },
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const retry = calls++ > 0;
      if (retry) {
        assert.equal(JSON.parse(messages[1].content).previousUserMessage, turn.user);
        assert.ok(!JSON.stringify(messages).includes("Даже за пазлом"));
        assert.equal(messages.at(-1).content, message);
      }
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(retry
        ? { reply: "Это связано с пазлом или дело в другом?", notes: [] }
        : { reply: "Даже за пазлом тревога не отпускает. Что тебя тревожит?", notes: [detail] }) } }] });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, "Это связано с пазлом или дело в другом?");
  assert.deepEqual(result.notes, [detail]);
});
const original = { chat, message_id: 23, from: { id: 18, is_bot: true },
  text: "Хочешь поговорить о работе? Или о переезде?\n\nКарточки · из базы получено 2, ответ без карточек" };
const message = { chat, from: { id: 17 }, reply_to_message: original };

test("a rejected suggestion is treated as a constraint even without cards", async () => {
  const previousReply = "Можно попросить напарника выйти с созвона и помочь.";
  for (const [user, expectsAlternative] of [
    ["Я не буду отрывать его от созвона. Сама веду такие встречи.", true],
    ["Я не буду его отрывать. Сейчас просто выслушай, без советов.", false],
    ["У него пока идёт созвон.", false],
  ] as const) {
    let checked = false;
    await askCompanion({
      apiKey: "test", base: "https://example.test", message: user, previousReply, context: {}, read: raw => JSON.parse(raw),
      request: async (_url, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.equal(messages[0].content.includes("Прими это как условие"), expectsAlternative);
        checked = true;
        return Response.json({choices: [{finish_reason: "stop", message: {content: '{"reply":"Я рядом.","notes":[]}'}}]});
      },
    });
    assert.ok(checked);
  }
});

test("an echoed ending gets one rewrite and a short acknowledgement if it still repeats the update", async () => {
  const message = "Ну в итоге он сам поменял.";
  let replies = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message,
    previousMessage: "Он всё ещё на звонке, пелёнка промокла. Я не могу удержать кота одна.",
    context: {}, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      if (++replies > 1) assert.match(messages[0].content, /пересказала финальное действие/iu);
      return Response.json({choices: [{finish_reason: "stop", message: {content: '{"reply":"Хорошо, что он сам поменял.","notes":[]}'}}]});
    },
  });
  assert.equal(replies, 2);
  assert.equal(result.reply, "Хорошо.");
  assert.doesNotMatch(result.reply, /поменял/iu);
});

test("short confirmations leave space for a changed feeling, a question or a request", () => {
  const disclosure = ["Я закрылась в ванной и плачу, дома никто даже не знает."];
  assert.equal(trimListeningRecap("Мне очень жаль: ты закрылась в ванной и плачешь, дома никто даже не знает.", disclosure), "Мне очень жаль.");
  assert.equal(trimListeningRecap("Мне жаль: хочется, чтобы тебя хоть раз сами позвали на кухню.", disclosure),
    "Мне жаль: хочется, чтобы тебя хоть раз сами позвали на кухню.");
  assert.equal(trimAgreementEcho("Ох, да, ждать пришлось.", "Ну да, пришлось подождать."), "Ох.");
  assert.equal(trimAgreementEcho("Да, пришлось.", "Ну да, пришлось подождать."), "Да.");
  assert.equal(trimAgreementEcho("Да, ждать всё равно пришлось.", "Ну да, пришлось подождать."), "Да.");
  assert.equal(trimAgreementEcho("Ох, да, ждать пришлось долго.", "Ну да, пришлось подождать."), "Ох, да, ждать пришлось долго.");
  const previous = "Ты осталась дома, хотя хотелось на прогулку.";
  assert.ok(confirmsPreviousRemark("Ну да, осталась дома.", previous));
  assert.ok(confirmsPreviousRemark("Ну да, пришлось подождать.", "Ты не стала его торопить, хотя ждать пришлось."));
  assert.ok(!confirmsPreviousRemark("Ну да, пришлось подождать до полуночи.", "Ты не стала его торопить, хотя ждать пришлось."));
  for (const text of ["Да, но я не осталась дома.", "Да, мне обидно.", "Да, а теперь что делать?", "Да, я хочу."]) {
    assert.ok(!confirmsPreviousRemark(text, previous));
  }
  assert.ok(!confirmsPreviousRemark("Да", "Хочешь поговорить?"));
  assert.ok(asksToBeHeard("Только не надо советов. Как-то пусто."));
  assert.ok(!asksToBeHeard("Не надо советов на будущее, но помоги сейчас."));
  assert.ok(declinesCompanionSuggestion("Не хочу отвлекать.", "Может, попросить его прерваться?"));
  assert.ok(!declinesCompanionSuggestion("Не хочу отвлекать.", "Может, ему тоже неловко?"));
});

test("venting follows the person's request even when the feeling is the same", () => {
  assert.ok(asksToBeHeard("Бесит. Просто хочу поворчать."));
  assert.equal(companionQuestionPlan("Хочу просто поворчать, не отвлекай меня.").max, 0);
  for (const text of [
    "Очень досадно.",
    "До сих пор злюсь. Отвлеки меня чем-нибудь смешным.",
    "Хотела просто поворчать, но теперь давай переключимся.",
    "Я просто хочу поворчать, но помоги сейчас с ответом.",
  ]) assert.equal(asksToBeHeard(text), false);
});

test("a closing reaction keeps its tone and only drops a fully repeated clause", () => {
  const message = "Ну да, пришлось подождать.";
  assert.equal(trimAgreementEcho("Да уж, ждать пришлось.", message), "Да уж.");
  assert.equal(trimAgreementEcho("Эх! Пришлось подождать 😮‍💨", message), "Эх! 😮‍💨");
  assert.equal(trimAgreementEcho("Эх, жаль.", "Ну да, жаль."), "Эх, жаль.");
  for (const reply of ["Да уж, времени жалко.", "Уф, пришлось подождать ещё час.", "Да, но ждать больше не надо.", "Рада за тебя!"]) {
    assert.equal(trimAgreementEcho(reply, message), reply);
  }
});

test("a resolved event can be relevant again when the person brings it back", () => {
  const context = "Долго выбирал себе часы, в итоге закрыл вкладку. А сыну купил велосипед.";
  assert.ok(!repeatsSettledClause("Что задело, что ты не купил часы, или разница с покупкой сыну?", "Старые ещё работают.", context));
  assert.ok(repeatsSettledClause("Ты в итоге закрыл вкладку. Что дальше?", "Старые ещё работают.", context));
  const previous = "В итоге курьер приехал.";
  const reply = "Планы сорвались, хотя курьер в итоге приехал. Что дальше?";
  assert.ok(repeatsSettledClause(reply, "Я собиралась посмотреть старую комедию.", previous));
  assert.ok(!repeatsSettledClause(reply, "Курьер приехал и оставил чужой пакет.", previous));
  assert.ok(!repeatsSettledClause("Какой фильм ты хотела пересмотреть?", "Хочу отвлечься.", previous));
});

test("a copied passage gets a fresh reply without changing the last user message", async () => {
  const message = "Я по привычке зашла в тот маленький магазин возле маминого дома.";
  const copied = "По привычке зашла в тот маленький магазин возле маминого дома. Мне очень жаль.";
  const fresh = "До чего неожиданно может нахлынуть тоска по маме.";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: {}, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      assert.equal(messages.at(-1).content, message);
      assert.equal(JSON.parse(messages[1].content).discardedDraft, calls ? copied : undefined);
      return Response.json({choices: [{finish_reason: "stop", message: {content: JSON.stringify({reply: ++calls === 1 ? copied : fresh})}}]});
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, fresh);
  assert.ok(!copiesConversation("Ты написала: «" + message + "»", [message]));
  assert.ok(copiesConversation("Ты дошла до почтового ящика и вернулась обратно.", [
    "Сегодня дошла до почтового ящика и обратно. При моей усталости это было трудно.",
  ]));
  assert.ok(!copiesConversation("Жаль, что за весь вечер никто даже не предложил тебя сфотографировать.", [
    "Весь вечер фотографировала я, а на общих снимках меня нет.",
  ]));
});

test("a reply cannot recycle an earlier exchange just because another turn intervened", async () => {
  const recap = "Выбирая подарок, ты всё ещё машинально ищешь его любимый сорт чая.";
  const fresh = "Очень жаль. Особенно когда это застаёт врасплох.";
  const recent = [
    { user: "Я полезла за его любимым чаем.", reply: recap },
    { user: "В магазине и вспомнила.", reply: "Ох." },
  ];
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Там вдруг так пусто стало.", context: { recent },
    read: raw => JSON.parse(raw),
    request: async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ reply: calls++ === 0 ? recap : fresh }),
    } }] }),
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, fresh);
});

test("venting retries a recap stitched from earlier turns, keeping the request to speak", async () => {
  const recent = [
    {user: "Я отменила обед с сестрой.", reply: "Очень жаль."},
    {user: "Курьер уже приехал.", reply: "Уф."},
  ];
  const message = "Просто хочу поворчать.";
  const drafts = ["Курьер приехал, а обед с сестрой пропал. Я слушаю.", "Ворчи, я слушаю."];
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { recent }, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      if (calls === 1) assert.match(messages[0].content, /опять появилась старая история/u);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: drafts[calls++] }) } }] });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, drafts[1]);
});

test("a second conversational cue still triggers a recap retry without dropping the current concern", async () => {
  const recent = [{ user: "Отмечали выпускной в ресторане.", reply: "Весь вечер там играла громкая музыка." }];
  const message = "Я всё думаю об этой ссоре, хотя хотела почитать.";
  const drafts = ["Музыка играла в ресторане на выпускном. Что читаешь?", "Можно и с открытой книгой договорить об этой ссоре. Какой момент никак не отпускает?"];
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, context: { recent }, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages, response_format } = JSON.parse(String(init?.body));
      assert.equal(response_format.json_schema.schema.properties.conversationCues.type, "array");
      if (calls === 1) assert.match(messages[0].content, /опять появилась старая история/u);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        conversationCues: ["share", "take_a_break"], reply: drafts[calls++],
      }) } }] });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.reply, drafts[1]);
});

test("legacy two-part replies still reach the reader as one message with their journal data", async () => {
  const opening = "Какое слово из разговора снова всплывает?";
  const notes = [{ quote: "Хочу послушать музыку" }];
  for (const continuation of ["Можно поставить песню, пока мы об этом говорим.", ""]) {
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message: "Хочу послушать музыку, а сама вспоминаю вчерашнюю ссору.",
      context: {}, read: raw => JSON.parse(raw),
      request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        reply: opening, continuation, notes,
      }) } }] }),
    });
    assert.equal(result.reply, continuation ? opening + " " + continuation : opening);
    assert.deepEqual(result.notes, notes);
  }
});

test("review decides which response reaches the diary and the user", async () => {
  const message = "Мне хотелось ещё немного побыть одной.";
  const proposed = "Иногда так нужны пять минут тишины.";
  const revised = "Тишины может хотеться и дома, среди любимых людей.";
  for (const accept of [true, false]) {
    let drafts = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", conversationModel: "writer", message,
      context: { diary: { privateNote: "private diary entry" }, preferences: { address: "вы" } },
      read: raw => JSON.parse(raw),
      request: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.model === "writer") {
          drafts++;
          assert.doesNotMatch(JSON.stringify(body.messages), /private diary entry/);
          assert.match(body.messages[0].content, /на «вы»/);
          return Response.json({ choices: [{ finish_reason: "stop", message: { content: proposed } }] });
        }
        assert.equal(body.response_format.json_schema.name, "companion_reviewed_reply");
        assert.equal(JSON.parse(body.messages[1].content).proposedReply, proposed);
        const envelope = { useProposedReply: accept, reply: accept ? "" : revised, notes: [{ quote: message }] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(envelope) } }] });
      },
    });
    assert.equal(drafts, 1);
    assert.equal(result.reply, accept ? proposed : revised);
    assert.deepEqual(result.notes, [{ quote: message }]);
  }
});

test("a continuation that is already in the visible reply is delivered only once", () => {
  assert.equal(joinCompanionParts("Ох. Может, он задумался?", "Может, он задумался?"), "Ох. Может, он задумался?");
  assert.equal(joinCompanionParts("Ох.", "Ох. Как ты?"), "Ох. Как ты?");
  assert.equal(joinCompanionParts("Поздравляю!", "Что случилось?"), "Поздравляю! Что случилось?");
});

test("personal thanks can close an offer but never hide a second concern", async () => {
  const previousReply = "Можно попросить расписание.";
  const quote = "Попрошу расписание";
  for (const [thanks, worry, state] of [
    ["Спасибо тебе)", null, "open"],
    ["Благодарю вас!", null, "open"],
    ["спасибо тебе", "Выступать всё равно страшно", "open"],
    ["спасибо тебе", "Выступать пока стесняюсь", "chosen"],
  ] as const) {
    const message = worry ? quote + ". " + worry + ", " + thanks : thanks;
    const calls: string[] = [];
    const proposal = proposalEvidence(previousReply, message, quote, "chosen");
    assert.equal(proposal.state, state);
    await askCompanion({
      apiKey: "test", base: "https://example.test", message, previousReply,
      context: { proposal, ...(worry && { currentConcerns: [quote, worry] }), cardWork: [] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        calls.push(JSON.parse(String(init?.body)).response_format.json_schema.name);
        const answer = worry ? { reply: "", secondPart: "Что пугает в выступлении?" } : { reply: "Пожалуйста!" };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          ...answer, notes: [], usedCards: [], noCardReason: "support"
        }) } }] });
      }
    });
    assert.deepEqual(calls, [worry ? "companion_two_concerns" : "companion_parting"]);
  }
});

test("a partial choice with two concerns checks feasibility without saving an extra fact", async () => {
  const previousReply = "Можно скачать материалы и разобрать их вместе с коллегой.";
  const quote = "Скачаю материалы";
  const replyFocus = "показывать свои ошибки коллеге мне стыдно";
  const fatigue = "К вечеру я уже совсем без сил.";
  const reply = "Можно разобрать один пример самостоятельно.";
  const secondPart = "А утром сил побольше?";
  const calls: string[] = [];
  const message = quote + ", а " + replyFocus + ". " + fatigue;
  const proposal = proposalEvidence(previousReply, message, quote, "chosen");
  assert.equal(proposal.state, "chosen");
  for (const opening of [false, true]) {
    calls.length = 0;
    const result: { reply: string } = await askCompanion({
      apiKey: "test", base: "https://example.test", message, previousReply,
      context: { currentConcerns: [replyFocus, fatigue], proposal, replyFocus,
        recent: [{ user: "Трудно освоить программу", reply: previousReply }], cardWork: opening ? [{
          card:"fatigue-recent-load",action:"start",phase:"clarify",opening:true,
          title:"Усталость",goal:"Разобраться",known:[fatigue],guide:"Уточни, как со сном"
        }] : [] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const { name, schema } = JSON.parse(String(init?.body)).response_format.json_schema;
        calls.push(name);
        assert.deepEqual(Object.keys(schema.properties).slice(0, 3), opening
          ? ["practicalConstraint", "secondPart", "reply"]
          : ["practicalConstraint", "reply", "secondPart"]);
        assert.deepEqual(schema.required, Object.keys(schema.properties));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          practicalConstraint: "не показывать ошибки", reply, secondPart, notes: [], usedCards: [], noCardReason: "support"
        }) } }] });
      }
    });
    assert.deepEqual(calls, ["companion_two_concerns"]);
    assert.equal(result.reply, reply + " " + secondPart);
    assert.ok(!("practicalConstraint" in result));
  }
});

test("two independently expressed concerns reach the same delivered message without a third writer", async () => {
  const calls: string[] = [];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Первый заказ! А мне с утра тревожно.",
    context: { currentConcerns: ["Первый заказ!", "А мне с утра тревожно."], cardWork: [
      { action: "use", card: "quiet-good-news", phase: "work", title: "Радость", guide: "Разделить радость", goal: "Радость", known: [] },
    ] }, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body.response_format.json_schema.name);
      const { properties, required } = body.response_format.json_schema.schema;
      assert.deepEqual(Object.keys(properties).slice(0, 2), ["reply", "secondPart"]);
      assert.deepEqual(required, Object.keys(properties));
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "Поздравляю!", secondPart: "Что тебя сегодня тревожит?", notes: [], usedCards: ["quiet-good-news"],
      }) } }] });
    },
  });
  assert.deepEqual(calls, ["companion_two_concerns"]);
  assert.equal(result.reply, "Поздравляю! Что тебя сегодня тревожит?");
  assert.equal(result.secondPart, undefined);
});

test("an unsupported gendered preface can be removed without inventing a reply", () => {
  const line = "Ты права, альбом ещё можно спасти.";
  assert.equal(trimUnsupportedAddress(line), "Альбом ещё можно спасти.");
  assert.equal(trimUnsupportedAddress(line, "masculine"), "Альбом ещё можно спасти.");
  assert.equal(trimUnsupportedAddress(line, "feminine"), line);
  assert.equal(trimUnsupportedAddress("«Ты права, альбом ещё можно спасти»"), "«Ты права, альбом ещё можно спасти»");
});

test("a repeated opening can be removed only when another complete response remains", () => {
  const previous = "Поздравляю с дипломом! Как прошло вручение?";
  assert.equal(trimRepeatedOpening("Поздравляю с дипломом! Как жаль, что мама опоздала.", previous), "Как жаль, что мама опоздала.");
  assert.equal(trimRepeatedOpening("Поздравляю с дипломом!", previous), "Поздравляю с дипломом!");
});

test("one Luna card turn keeps the accepted text with its own notes", async () => {
  const message = "Первый заказ! И стало грустно.";
  const proposed = "Ого, первый заказ! А грусть с ним связана?";
  const notes = [{ quote: "Первый заказ!" }];
  const formats: string[] = [];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", conversationModel: "gpt-6.2-astra", message,
    context: { diary:{ privateNote:"private diary entry" }, cardWork:[
      {action:"use", card:"listen", phase:"work", title:"Выслушать", guide:"Откликнись на новость", goal:"Разделить радость", known:[]},
    ] },
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "gpt-6-luna");
      const format = body.response_format.json_schema.name;
      formats.push(format);
      assert.equal(JSON.parse(body.messages[1].content).proposedReply, undefined);
      const envelope={nextTurn: proposed, reply:"", notes, usedCards:["listen"]};
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify(envelope)}}]});
    },
  });
  assert.deepEqual(formats,["companion_card_turn"]);
  assert.equal(result.reply,proposed);
  assert.deepEqual(result.notes,notes);
});

test("a new unlinked feeling sees no prior diary explanation and keeps the address preference", async () => {
  const recent = [{ user: "В электричке пахло краской.", reply: "Ты открыла окно?", at: "2026-12-05T12:05:00Z" }];
  const actual = await askCompanion({
    base: "https://example.test", apiKey: "test", knowledgeBaseId: "test", message: "Тоскливо как-то.",
    previousMessage: recent[0].user, previousReply: recent[0].reply,
    context: { recent, receivedAt: "2026-12-06T12:15:00Z", continuity: "unclear", preferences: { address: "вы", about: "краской" },
      diary: { subject: "электричка" }, personalMemory: { facts: ["краской"], rules: ["обращаться на вы"] } },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name, "companion_reply");
      assert.doesNotMatch(JSON.stringify(body.messages), /электричк|краской|открыла окно/u);
      assert.match(JSON.stringify(body.messages), /обращаться на вы/u);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ reply: "Хотите рассказать, что вас огорчило?", usedCards: [], noCardReason: "support" }) } }] });
    }
  });
  assert.match(actual.reply, /Хотите/u);
});

test("sharing a welcome moment can produce a brief reply while retaining the full diary entry", async () => {
  const message = "Первый заказ приехал, я прыгала от радости!";
  const notes = [{ quote: message }];
  let calls = 0;
  const actual = await askCompanion({
    base: "https://example.test", apiKey: "test", message, context: { cardWork: [
      { action: "use", card: "quiet-good-news", phase: "work", title: "Радость", guide: "Раздели радость",
        goal: "Разделить радость", known: [message], focus: "Повтори подробности про посылку" }
    ] }, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format.json_schema.name, "companion_social_reaction");
      assert.doesNotMatch(JSON.stringify(body.messages), /Повтори подробности про посылку/u);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ reply: "Ух, поздравляю! 🎉", notes, usedCards: ["quiet-good-news"] }) } }] });
    }
  });
  assert.equal(calls, 1);
  assert.deepEqual(actual.notes, notes);
  assert.equal(actual.reply, "Ух, поздравляю! 🎉");
});

test("rejecting an echo rejects its notes and allows one structured retry", async () => {
  const calls: string[] = [];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Мы расстались. Сегодня наконец забрала свою книгу.",
    context: { cardWork: [{ action: "use", card: "listen", phase: "work", title: "Выслушать",
      guide: "Дай рассказать", goal: "Разговор", known: [] }] },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const format = JSON.parse(String(init?.body)).response_format.json_schema.name;
      calls.push(format);
      const envelope = calls.length === 1 ? { nextTurn: "Мы расстались. Сегодня наконец забрала свою книгу.", reply: "",
        notes: [{ quote: "чужая догадка" }] } :
        { reply: "", nextTurn: "Как ты после встречи?", notes: [], usedCards: [], noCardReason: "support" };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(envelope) } }] });
    },
  });
  assert.deepEqual(calls, ["companion_card_turn", "companion_card_turn"]);
  assert.equal(result.reply, "Как ты после встречи?");
  assert.deepEqual(result.notes, []);
});

test("the first conflict response clarifies an unknown concern and accepts a concern already named", async () => {
  for (const focus of ["", "Стыдно, что это слышали дети"]) {
    const message = "Я сорвался на сестру. " + (focus || "Неловко теперь.");
    const question = "Какой момент тебе вспоминается?";
    const position = "Разговор с детьми тоже может быть важен.";
    const formats: string[] = [];
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message, context: { cardWork: [{
        action: "use", card: "conflict-repair", opening: true, phase: "clarify", title: "После ссоры",
        known: [message], guide: "Узнай, что задело.", goal: "Понять заботу человека.",
      }] }, read: raw => JSON.parse(raw), request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        formats.push(body.response_format.json_schema.name);
        const nextTurn = focus ? position : formats.length === 1 ? "Можно помириться." : question;
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          reply: "", focusQuote: focus || "несуществующая цитата", nextTurn,
          usedCards: ["conflict-repair"],
        }) } }] });
      } });
    assert.deepEqual(formats, Array(focus ? 1 : 2).fill("companion_conflict_opening"));
    assert.equal(result.reply, focus ? position : question);
  }
});

test("a new concern after two questions has one visible field even with no focus quote", async t => {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
  const recent = [{ user: "Поссорились из-за работы", reply: "Что произошло?" },
    { user: "Я ответил резко", reply: "Вы поговорили?" }];
  const question = "А что до сих пор беспокоит?";
  const safety = ["Ты сейчас в безопасности?", "Тебе безопасно сейчас писать?"];
  for (const [nextTurn, expected] of [
    [question, question], [question + " Или дело в другом?", question],
    ...safety.flatMap(q => [[question + " " + q, q], [q + " " + question, q]]),
  ]) {
    let calls = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message: "Мы договорились, но до сих пор не по себе.",
      previousReply: recent[1].reply, remaining: 9, context: { recent, continuity: "answer", concernAfterAnswer:true,
        authorTurn: planConversationTurn({text:"Мы договорились, но до сих пор не по себе.",previousReply:recent[1].reply,plan:{need:"explore"}}), cardWork: [{
        action: "use", card: "conflict-repair", opening: true, phase: "clarify", title: "После ссоры",
        known: [], guide: "Уточни, что ещё важно.", goal: "Разобраться.",
      }] }, read: raw => JSON.parse(raw), request: async (_, init) => {
        calls++;
        const {properties} = JSON.parse(String(init?.body)).response_format.json_schema.schema;
        assert.ok(properties.nextTurn);
        assert.ok(properties.openPoint);
        assert.deepEqual(properties.move.enum, ["question", "help", "direct_request", "danger", "stop"]);
        assert.match(properties.openPoint.description, /без версий ответа/);
        assert.match(properties.askNext.description, /без вариантов ответа/);
        assert.ok(!properties.nextTurn.minLength);
        assert.doesNotMatch(JSON.parse(String(init?.body)).messages[0].content, /Сейчас без третьего/);
        for (const field of ["focusQuestion","contactReply","meaningQuestion"]) assert.ok(!(field in properties));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          focusQuote: "", contactRequest: "", openPoint: "private hypotheses", move:"question", nextTurn, reply: "", usedCards: ["conflict-repair"],
        }) } }] });
      },
    });
    assert.equal(result.reply, expected);
    assert.equal(calls, 1);
    assert.ok(!("openPoint" in result));
    if (nextTurn !== expected) assert.deepEqual(result.usedCards, []);
  }
});

test("a closed question stays closed in both fallback and conflict writing", async () => {
  const prior = "Что случилось потом?";
  const recent = [{user:"Мы поспорили",reply:"О чём?"},{user:"О деньгах",reply:prior}];
  const message = "Он признал ошибку.";
  const contribution = "Мне приятно, что он смог это признать.";
  for (const fallback of [false,true]) {
    let calls = 0;
    const result = await askCompanion({
      apiKey:"test", base:"https://example.test", message, previousReply:prior,
      context:{recent,authorTurn:planConversationTurn({text:message,previousReply:prior,plan:{need:"connect"}}),
        cardWork:[{action:"use",card:"conflict-repair",opening:true,phase:"clarify",title:"После ссоры",known:[],guide:"Отзовись.",goal:"Понять."}]},
      read:raw=>JSON.parse(raw), request:async(_,init)=>{
        calls++;
        const structured=JSON.parse(String(init?.body)).response_format;
        const content=structured?JSON.stringify({reply:"",nextTurn:fallback?"":calls===1?prior:contribution,focusQuote:"",contactRequest:"",notes:[],usedCards:["conflict-repair"]}):contribution+" "+prior;
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      },
    });
    assert.equal(result.reply,contribution);
    assert.equal(calls,fallback?3:2);
  }
});

test("a named conflict concern gets a fresh contribution even when the planner calls it work", async () => {
  const message = "Задело, что он сразу спрятал рисунок.";
  const recap = "Тебя задело, что рисунок исчез из виду.";
  const contribution = "Ты успела разглядеть, что он хотел тебе показать?";
  const formats: string[] = [];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message,
    previousReply: "А что задело?", context: { cardWork: [{ action: "use", card: "conflict-repair",
      phase: "work", title: "После ссоры", known: [message], guide: "Развить разговор.", goal: "Разобраться." }] },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      formats.push(JSON.parse(String(init?.body)).response_format.json_schema.name);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "", focusQuote: "он сразу спрятал рисунок", nextTurn: formats.length === 1 ? recap : recap + " " + contribution,
        recapOpening: recap, usedCards: ["conflict-repair"],
      }) } }] });
    },
  });
  assert.deepEqual(formats, ["companion_conflict_opening", "companion_conflict_opening"]);
  assert.equal(result.reply, contribution);
});

test("a named event with an open personal meaning can continue without another recap", async () => {
  const message = "Он сразу спрятал рисунок. Вот что задело.";
  const question = "Что ты тогда подумала?";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message,
    previousReply: "Какой момент тебя задел?", context: { cardWork: [{ action: "use", card: "conflict-repair",
      phase: "work", title: "После ссоры", known: [message], guide: "Развить разговор.", goal: "Разобраться." }] },
    read: raw => JSON.parse(raw), request: async () => Response.json({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "", focusQuote: "Он сразу спрятал рисунок", nextTurn: question, usedCards: ["conflict-repair"],
      }) } }],
    }),
  });
  assert.equal(result.reply, question);
});

test("conflict clarification retries an unsolicited apology script when the concern is already known", async () => {
  const focus = "Обидно, что это слышали стажёры";
  const message = "Мы уже поговорили. " + focus + ".";
  const reply = "Да, при свидетелях это особенно неприятно.";
  const formats: string[] = [];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message,
    context: { cardWork: [{ action: "use", card: "conflict-repair", opening: true,
      phase: "clarify", title: "После ссоры", known: [message], guide: "Узнай, что задело.", goal: "Разобраться." }] },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      formats.push(JSON.parse(String(init?.body)).response_format.json_schema.name);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        reply: "", focusQuote: focus, contactRequest: "",
        nextTurn: formats.length === 1 ? "Можно сказать: «Прости меня»." : reply, usedCards: ["conflict-repair"],
      }) } }] });
    },
  });
  assert.deepEqual(formats, ["companion_conflict_opening", "companion_conflict_opening"]);
  assert.equal(result.reply, reply);
});

test("a one-turn clarification after a question composes the continuation and journal in a single call", async () => {
  const message = "Мне нравились долгие прогулки.";
  const previousReply = "Чего тебе теперь не хватает?";
  const formats: string[] = [];
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message, previousReply,
    context: { recent: [{ user: "Я переехала.", reply: previousReply }], cardWork: [{
      action: "use", card: "changed-life", opening: true, phase: "clarify", title: "Перемена", known: [message],
      guide: "Уточнить перемену", goal: "Разговор",
    }] }, read: raw => JSON.parse(raw), request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      formats.push(body.response_format.json_schema.name);
      assert.ok(JSON.parse(body.messages[1].content).cardWork[0].afterClarification);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        answered: message, remaining: "Есть ли время уединиться", reply: "",
        nextTurn: "Ты скучаешь по долгим прогулкам. Теперь удаётся хоть изредка выбраться одной?",
        recapOpening: "Ты скучаешь по долгим прогулкам.",
        notes: [{quote: message}], usedCards: ["changed-life"],
      }) } }] });
    } });
  assert.deepEqual(formats, ["companion_card_turn"]);
  assert.equal(result.reply, "Теперь удаётся хоть изредка выбраться одной?");
  assert.deepEqual(result.notes, [{quote: message}]);
});

test("a card opening can be removed only as a whole sentence and never by a partial quote", async () => {
  const message = "Ключи отдала. Всё.";
  const echo = "Ты отдала ключи.";
  const addition = "Как тебе сейчас в пустой квартире?";
  const replacement = echo + " " + addition;
  for (const [prefix, expected] of [[echo, addition], ["Ты отдала", replacement], ["", replacement]] as const) {
    const formats: string[] = [];
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", message,
      context: { cardWork: [{ action: "use", card: "changed-life", phase: "clarify", title: "Перемена",
        known: [message], guide: "Что изменилось?", focus: "Повтори сообщение про ключи", goal: "Разговор" }] },
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const format = body.response_format.json_schema.name;
        formats.push(format);
        const guidance = JSON.parse(body.messages[1].content).cardWork[0];
        assert.ok(guidance.afterClarification);
        assert.equal(guidance.focus, undefined);
        const data = { reply: "", nextTurn: replacement, recapOpening: prefix, notes: [{quote: message}], usedCards:["changed-life"] };
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) } }] });
      } });
    assert.deepEqual(formats, ["companion_card_turn"]);
    assert.equal(result.reply, expected);
    assert.deepEqual(result.notes, [{quote:message}]);
  }
});

test("a breakup disclosure alone never supplies a card about the former partner's response", async () => {
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message: "После развода катаюсь на работу на метро.",
    context: {}, read: (_, cards) => cards.map(c => c.id),
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: {
      content: JSON.stringify({ reply: "Как тебе новый маршрут?", usedCards: [], noCardReason: "support" }),
    } }] }),
  });
  assert.ok(!result.includes("breakup-imagined-response"));
});

test("an unavailable writer leaves a normal reply and urgent turns bypass it", async () => {
  for (const urgent of [false, true]) {
    let drafts = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", conversationModel: "writer", urgent,
      message: "Сегодня мне было очень одиноко.", context: {}, read: raw => JSON.parse(raw),
      request: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.model === "writer") {
          drafts++;
          return new Response(null, { status: 503 });
        }
        assert.notEqual(body.response_format.json_schema.name, "companion_reviewed_reply");
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"reply":"Я слушаю."}' } }] });
      },
    });
    assert.equal(drafts, urgent ? 0 : 1);
    assert.equal(result.reply, "Я слушаю.");
  }
});

test("expensive writers stay excluded even if explicitly configured", async () => {
  for (const conversationModel of ["gpt-6.2-astra", "gpt-6.2-sol", "openai/gpt-6.2-astra"]) {
    const models: string[] = [];
    const result = await askCompanion({
      conversationModel, apiKey: "test", base: "https://example.test", message: "Сегодня мне было одиноко.",
      context: {}, read: raw => JSON.parse(raw),
      request: async (_url, init) => {
        models.push(JSON.parse(String(init?.body)).model);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"reply":"Я слушаю."}' } }] });
      },
    });
    assert.equal(result.reply, "Я слушаю.");
    assert.deepEqual(models, ["gpt-6-luna"]);
  }
});

test("emoji pacing follows the companion's recent replies and stays out of safety instructions", async () => {
  const withEmoji = { user: "У меня новость!", reply: "Слушаю 😊" };
  const plain = { user: "Мы выступали.", reply: "Как всё прошло?" };
  for (const [recent, urgent, rule] of [
    [[plain], false, "можно поставить один эмодзи"],
    [[withEmoji, plain], false, "Оставь свою реплику без эмодзи"],
    [[withEmoji, plain, plain], false, "можно поставить один эмодзи"],
    [[plain], true, "Оставь свою реплику без эмодзи"],
  ] as const) {
    await askCompanion({
      apiKey: "test", base: "https://example.test", message: "Мы выиграли!", urgent,
      context: { recent: [...recent] }, read: raw => JSON.parse(raw),
      request: async (_url, init) => {
        const prompt = JSON.parse(String(init?.body)).messages[0].content as string;
        assert.ok(prompt.includes(rule));
        return Response.json({choices: [{message: {content: '{"reply":"Ура!"}'}}]});
      },
    });
  }
});

test("a social acknowledgment retains safety and cannot turn the recap into a diary action", async () => {
  const turn = { user: "В итоге посылку забрали.", reply: "Жаль, что пришлось подождать." };
  const text = "Ну да, пришлось подождать.";
  const answer = await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test",
    context: { recent: [turn] }, message: text, previousMessage: turn.user, previousReply: turn.reply,
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages, response_format, tools } = JSON.parse(String(init?.body));
      assert.equal(tools, undefined);
      assert.equal(response_format.json_schema.name, "companion_acknowledgment");
      assert.match(messages[0].content, /БЕЗОПАСНОСТЬ/);
      assert.equal(JSON.parse(messages[1].content).conversation.at(-1).content, turn.reply);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        alreadySaid: text, reaction: "Эх, этого времени жалко.", notes: [{quote: text}], followUp: "Лишний вопрос",
      }) } }] });
    },
  });
  assert.deepEqual(answer, { reply: "Эх, этого времени жалко.", usedCards: [], noCardReason: "support" });
});

test("a new feeling after an outcome retains the journal schema and takes priority over the settled event", async () => {
  const turn = { user: "В итоге встречу перенесли.", reply: "Хорошо, что удалось договориться." };
  const message = "Ну да, мне всё равно обидно.";
  await askCompanion({
    apiKey: "test", base: "https://example.test", context: { recent: [turn] },
    previousMessage: turn.user, previousReply: turn.reply, message, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages, response_format } = JSON.parse(String(init?.body));
      assert.equal(response_format.json_schema.name, "companion_support_reply");
      assert.ok(response_format.json_schema.schema.properties.notes);
      assert.match(messages[0].content, /Вы уже обсудили, чем закончилась история/);
      return Response.json({ choices: [{ message: { content: '{"reply":"Эх, обида по расписанию не проходит."}' } }] });
    },
  });
});

test("retains practical advice after discarding an extra question, including after a decimal or clock time", () => {
  const plan = companionQuestionPlan("Дай один вопрос.");
  assert.equal(limitCompanionQuestions("Что помешало? Например, в 7.30 было уже поздно? На завтра хватит одного будильника.", plan),
    "Что помешало? На завтра хватит одного будильника.");
  assert.equal(companionQuestionPlan("Дай две короткие формулировки вопроса").max, 2);
  assert.equal(companionQuestionPlan("Дай два вопроса").max, 2);
  const draft = companionQuestionPlan("Напиши одну фразу, чтобы попросить всё прислать письменно.");
  assert.equal(limitCompanionQuestions("«Можете прислать условия письменно?» Как тебе такое?", draft), "«Можете прислать условия письменно?»");
  assert.ok(leavesTaskReminderInDraft("Фраза: «Привет! Напомню про заказ»"));
  assert.ok(leavesTaskReminderInDraft("«Если не успеешь, я не жду, а сразу звоню.»"));
  assert.ok(!leavesTaskReminderInDraft("«Если не успеешь, позвони мне заранее, пожалуйста»"));
  const quoted = limitCompanionQuestions("«Чего я хочу?» Потом спроси: «Почему?»", plan);
  assert.equal(quoted, "«Чего я хочу?»");
});

test("broken generated language is regenerated before the reply or diary actions can escape", async () => {
  for (const reply of ["Хороший叠加 результат.", "Тогда это feels как оценка.", "Всё упирается в став¬ку.",
    "Мне кажется, что это feels.", "Мне кажется, это feels like an evaluation.",
    "Ставки, ставки, ставки уже другие.", "Ставки, стоп, это я запуталась.", "Ты сам(а) уже понял(а).", "Ты ничего не должен(на)."]) {
    assert.ok(brokenCompanionReply(reply, ""), reply);
  }
  assert.ok(brokenCompanionReply("This feels like an evaluation.", "Как быть?"));
  for (const [reply, text] of [["С VPN всё понятно.", ""], ["С тобой не происходит ничего странного.", ""],
    ["Это просто feels как знакомая фраза.", "Могу сказать feels как?"], ["Еле-еле успела.", ""]]) {
    assert.ok(!brokenCompanionReply(reply, text), reply);
  }
  let count = 0;
  const reply = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Твои ответы стали кривыми.", context: {},
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      count++;
      const { messages, response_format } = JSON.parse(String(init?.body));
      assert.equal(response_format.type, "json_schema");
      assert.match(messages[0].content, /говорит о качестве твоих ответов/);
      if (count === 2) assert.match(messages[0].content, /содержал сбой языка/);
      return Response.json({ choices: [{ message: { content: count === 1
        ? '{"reply":"Хороший叠加 пример.","notes":[{"title":"Несохранённый черновик"}]}'
        : '{"reply":"Я перепутала, в каком разговоре тебе было спокойно.","notes":[]}' } }] });
    },
  });
  assert.equal(count, 2);
  assert.deepEqual(reply.notes, []);
  assert.equal(reply.reply, "Я перепутала, в каком разговоре тебе было спокойно.");
  assert.ok(companionProductFeedback("Ты так криво отвечаешь, как я тебя могу показать?"));
  assert.ok(companionProductFeedback("Ты опять перепутал, где мне было спокойно. Твои ответы стали хуже."));
  assert.ok(!companionProductFeedback("Я боюсь показать свою работу знакомой."));
});

test("a second attempt without Reply stays on the selected original, including old history", async () => {
  const source = "Умом понимаю, что письмо ещё не прочитали, но всё равно";
  const target = { author: "user" as const, messageId: 8, text: source };
  const first = retryContext("попробуй еще раз на этот вопрос ответить", target);
  assert.equal(first?.original, source);
  const previous = { user: "попробуй еще раз на этот вопрос ответить", reply: "Ты поверила, что всё плохо.",
    replyTo: { author: "user" as const, text: source } };
  const retry = retryContext("и еще раз попробуй", undefined, previous);
  assert.deepEqual(retry, { original: source, previousAnswer: previous.reply });
  assert.equal(retryContext("ответь заново", undefined,
    { user: "и еще раз попробуй", reply: "Какой-то другой ответ", retryOf: source })?.original, source);
  assert.equal(retryContext("Я хочу еще раз попробовать написать письмо", undefined, previous), undefined);
  assert.equal(retryContext("Попробуй еще раз найти письмо", undefined, previous), undefined);
  await askCompanion({
    apiKey: "test", base: "https://example.test", context: {}, message: "и еще раз попробуй", retry,
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      assert.deepEqual(JSON.parse(messages[1].content).retry, retry);
      assert.ok(messages[0].content.includes("cbt-head-and-heart"));
      assert.ok(!messages[0].content.includes(previous.reply));
      assert.equal(messages[2].content, "и еще раз попробуй");
      return Response.json({choices: [{message: {content: '{"reply":"А что дальше?","usedCards":["cbt-head-and-heart"]}'}}]});
    },
  });
});

test("both search and generation receive the selected old message and exact excerpt", async () => {
  const replyTo = telegramReplyTarget({ ...message, quote: { text: "о переезде?", is_manual: true } });
  assert.deepEqual(replyTo, { author: "assistant", messageId: 23,
    text: "Хочешь поговорить о работе? Или о переезде?", quote: "о переезде?" });
  let requests = 0;
  await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test",
    message: "Вот про это", context: { recent: [{user: "Как прошёл экзамен?", reply: "Уже есть оценки?"}] },
    replyTo, previousReply: replyTo?.quote, read: raw => JSON.parse(raw),
    request: async (url, init) => {
      if (String(url).endsWith("/search")) return Response.json({data: [{results: []}]});
      ++requests;
      const { messages } = JSON.parse(String(init?.body));
      assert.equal(JSON.parse(messages[1].content).quotedMessageContext, replyTo?.text);
      assert.deepEqual(messages.slice(2), [
        { role: "user", content: "Как прошёл экзамен?" },
        { role: "assistant", content: "Уже есть оценки?" },
        { role: "user", content: JSON.stringify({ replyTo: { author: "assistant", selectedQuote: "о переезде?" }, text: "Вот про это" }) },
      ]);
      assert.ok(!messages[0].content.includes("о переезде?"));
      return Response.json({ choices: [{message: {content: '{"reply":"Хорошо"}'}}] });
    },
  });
  assert.equal(requests, 2);
});

test("reads the user's own caption and ignores automatic or ungrounded excerpts", () => {
  const own = { chat, message_id: 9, from: { id: 17 }, caption: "Здесь стало спокойнее" };
  const expected = { author: "user", messageId: 9, text: own.caption };
  assert.deepEqual(telegramReplyTarget({...message, reply_to_message: own}), expected);
  assert.deepEqual(telegramReplyTarget({...message, reply_to_message: own, quote: {text: "Здесь"}}), expected);
  assert.deepEqual(telegramReplyTarget({...message, reply_to_message: own, quote: {text: "придумано", is_manual: true}}), expected);
  assert.equal(telegramReplyTarget({...message, reply_to_message: {...own, chat: {id: 99}}}), undefined);
  assert.equal(telegramReplyTarget({...message, reply_to_message: {...own, forward_origin: {type: "user"}}}), undefined);
  assert.equal(telegramReplyTarget({chat, from: chat}), undefined);
});

test("offer and selected hypothesis remain distinct turns, even without remote retrieval", async () => {
  const question = "Что тебе сложно обсуждать?";
  const offer = "Может, хочется самой решать. Или вера в успех пока хрупкая. Или хочется сделать идеально.";
  const recent = [{ user: "Думаю про свой замысел", reply: question }];
  const replyTo = telegramReplyTarget({ ...message, reply_to_message: { ...original, text: offer },
    quote: { text: "Или вера в успех пока хрупкая.", is_manual: true } });
  for (const [index, id] of ["offer-hypotheses", "follow-selected-thought"].entries()) {
    const messageText = index ? "вот это откликается" : "не знаю, подскажи";
    const parsed = await askCompanion({
      apiKey: "test", base: "https://example.test", context: { recent }, message: messageText,
      previousMessage: recent.at(-1)?.user, previousReply: recent.at(-1)?.reply, replyTo: index ? replyTo : undefined,
      read: (raw, cards) => ({ reply: JSON.parse(raw).reply, ids: cards.map(c => c.id) }),
      request: async (_, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.match(messages[0].content, /двух последних ответов/);
        if (index) {
          assert.deepEqual(JSON.parse(messages.at(-1).content), {
            replyTo: { author: "assistant", selectedQuote: replyTo?.quote }, text: messageText,
          });
        }
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          reply: index ? "Иногда хочется подольше побыть с новым замыслом, прежде чем обсуждать его." : offer,
          usedCards: [id],
        }) } }] });
      },
    });
    assert.deepEqual(parsed.ids, [id]);
    recent.push({ user: messageText, reply: parsed.reply });
  }
});

test("ordinary Reply does not imply selection; question pacing yields to urgent turns", async () => {
  const target = telegramReplyTarget(message)!;
  const recent = [{ user: "Привет", reply: "Как ты?" }];
  for (const urgent of [false, true]) {
    await askCompanion({ apiKey: "test", base: "https://example.test", context: { recent },
      message: "да", replyTo: target, urgent, read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.deepEqual(JSON.parse(messages.at(-1).content).replyTo, { author: "assistant", text: target.text });
        assert.equal(messages[0].content.includes("двух последних ответов"), !urgent);
        assert.ok(!messages[0].content.includes("(follow-selected-thought)"));
        return Response.json({ choices: [{ message: { content: "{}" } }] });
      },
    });
  }
});

test("the question pause still lets the companion continue an accepted invitation", async () => {
  const invitation = "Похоже, больше всего тяготит ожидание оценки. Хочешь, предложу пару вопросов для себя?";
  const recent = [{ user: "Пока жду оценку, не могу переключиться", reply: invitation }];
  let attempts = 0;
  await askCompanion({
    apiKey: "test", base: "https://example.test", context: { recent },
    message: "да", previousReply: invitation, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const system = messages[0].content;
      assert.match(system, /Приглашение само считается вопросом/);
      assert.match(system, /отказался или сменил тему/);
      assert.match(system, /дай два-три на выбор/);
      assert.match(system, /двух последних ответов[^\n]*ясное согласие на твоё приглашение/);
      assert.deepEqual(messages.slice(-2), [
        { role: "assistant", content: invitation },
        { role: "user", content: "да" },
      ]);
      attempts++;
      return attempts === 1 ? new Response(null, { status: 422 })
        : Response.json({ choices: [{ message: { content: "{}" } }] });
    },
  });
  assert.equal(attempts, 2);
});

test("the base reply answers a practical request in short paragraphs even when card search fails", async () => {
  const recent = [{ user: "У меня две срочные задачи и к вечеру успею только одну.", reply: "Что для тебя сейчас важнее?" }];
  const text = "Сроки расставляет руководитель. Что мне сделать?";
  const context = companionContext(emptyStore(), text);
  const draft = [
    "Тебе нужно получить решение о сроках. Ты уже знаешь, сколько реально успеешь.",
    "Можно написать «К вечеру я успею либо закончить отчёт, либо сделать новую задачу. Какую поставить первой?»",
    "Если обе задачи остаются срочными, попроси уточнить, какую часть можно сдать позже или передать коллеге.",
  ].join("\n\n");
  let answerAttempts = 0;
  const parsed = await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", message: text, context: { recent },
    read: (raw, cards, status) => ({ ...readCompanionReply(raw, text, context), cards, status }),
    request: async (url, init) => {
      if (String(url).endsWith("/search")) return new Response(null, { status: 503 });
      const { messages, tools } = JSON.parse(String(init?.body));
      if (tools) return new Response(null, { status: 400 });
      const system = messages[0].content;
      assert.match(system, /Если он делится или уточняет деталь, одной полезной мысли может хватить/);
      assert.match(system, /Не заполняй ответ догадками о том, что он чувствует/);
      assert.match(system, /«что делать\?» предложи шаг, который имеет смысл при уже известных условиях/);
      assert.match(system, /дай готовую фразу с честной целью просьбы/);
      assert.match(system, /Это работает и без карточки/);
      assert.match(system, /Если просят выслушать, побудь рядом/);
      assert.match(system, /В одном из двух последних ответов/);
      return ++answerAttempts === 1 ? new Response(null, { status: 422 })
        : Response.json({ choices: [{ message: { content: JSON.stringify({ reply: draft, notes: [], usedCards: [], noCardReason: "support" }) } }] });
    },
  });
  assert.equal(parsed.reply, draft);
  assert.deepEqual(parsed.cards, []);
  assert.equal(parsed.status, "failed");
  assert.equal(answerAttempts, 2);
});

test("shared concern is chosen before delivery without replacing a typed transition or card fields", () => {
  for (const source of [companionCardTurnFormat, followThroughFormat, mixedMomentFormat]) {
    const initial = withConversationProgress(source, true, false);
    const before = initial.json_schema.schema.properties;
    const updated = withConversationFocus(initial, true).json_schema.schema;
    assert.deepEqual(updated.required, Object.keys(updated.properties));
    assert.deepEqual(Object.keys(updated.properties).filter(k => k !== "respondTo"), Object.keys(before));
    assert.ok(!("respondTo" in before));
    assert.ok(updated.required.indexOf("respondTo") >= 0);
    for (const key of ["nextFocus", "move", "reply", "nextTurn", "askNow", "gesture", "usedCards"]) {
      if (!(key in before)) continue;
      assert.ok(updated.required.indexOf("respondTo") < updated.required.indexOf(key), key);
      assert.deepEqual(Reflect.get(updated.properties, key), Reflect.get(before, key));
    }
  }
});

test("a request for empathy keeps the trial question and stop contracts without prompting a practical fix", () => {
  const ordinary = withTrialInquiry(followThroughFormat);
  const witness = withTrialInquiry(followThroughFormat, undefined, false, "witness");
  const schema = withConversationFocus(witness, true, true).json_schema.schema;
  const props = schema.properties as Record<string, {description: string; enum?: string[]}>;
  assert.deepEqual(props.move.enum, (ordinary.json_schema.schema.properties as typeof props).move.enum);
  assert.ok(!props.respondTo.enum?.includes("action"));
  assert.ok(props.move.enum?.includes("direct_request"));
  assert.match(props.move.description, /переживанием/);
  assert.match(props.reply.description, /без разбора техники/);
  assert.doesNotMatch(props.reply.description, /для конкретной помощи/);
  assert.ok(props.askNext && props.move.enum?.includes("stop") && props.move.enum.includes("danger"));
  assert.ok(schema.required.indexOf("respondTo") < schema.required.indexOf("move"));
});

test("trial focus uses the existing gap for a contribution instead of a second summary", () => {
  const base = withTrialInquiry(companionCardTurnFormat);
  const next = withConversationFocus(base, true);
  const props = next.json_schema.schema.properties as Record<string, {description: string}>;
  assert.match(props.remaining.description, /Одна новая мысль/);
  assert.notDeepEqual(next.json_schema.schema.properties, base.json_schema.schema.properties);
});

test("inferred empathy at intake does not simultaneously prompt a practical fix", async () => {
  const message = "Мне отказали после последнего собеседования. Я ужасно расстроена.";
  const reply = "Как обидно. Очень тебе сочувствую.";
  let system = "";
  await askCompanion({ apiKey: "test", base: "https://example.test", message,
    fromIntake: true, remaining: 8, context: { recent: [],
      authorTurn: planConversationTurn({text: message, fromIntake: true, plan: {need:"witness"}}) },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      system = JSON.parse(String(init?.body)).messages[0].content;
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({
        move:"response", reply, usedCards:[],
      })}}]});
    } });
  assert.match(system, /без советов/i);
  assert.doesNotMatch(system, /предложи свой вариант/);
});
