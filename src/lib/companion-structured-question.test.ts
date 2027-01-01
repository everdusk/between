import assert from "node:assert/strict";
import { test } from "node:test";
import { askCompanion, proofreadCompanionReply } from "./companion-model";
import { planConversationTurn } from "./companion-turn";

function selectWriter(t: import("node:test").TestContext, mode: "0" | "1") {
  const prior = process.env.COMPANION_NEED_FIRST;
  process.env.COMPANION_NEED_FIRST = mode;
  t.after(() => {
    if (prior === undefined) delete process.env.COMPANION_NEED_FIRST;
    else process.env.COMPANION_NEED_FIRST = prior;
  });
}

async function clarify(text: string, initial: string) {
  let calls = 0;
  const result = await askCompanion({ apiKey: "test", base: "https://example.test", message: text,
    context: { authorTurn: planConversationTurn({ text, plan: { need: "explore" } }), recent: [],
      cardWork: [{ action: "use", card: "rumination", phase: "clarify", opening: true,
        title: "Мысли", goal: "Выяснить причину", known: [text], guide: "Уточни неизвестное" }] },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      assert.ok(JSON.parse(String(init?.body)).response_format.json_schema.schema.properties.askNow);
      const first = ++calls === 1;
      const content = JSON.stringify({ move: "question", askNow: first ? initial : "Как ты к этому относишься?",
        nextTurn: "", reply: "", shortReaction: null, usedCards: ["rumination"], notes: [] });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    } });
  return { calls, result };
}

test("a qualification or the referent of a question cannot be stripped", async () => {
  for (const [text, question] of [
    ["Вчера предложили работу в другом городе. Сижу и думаю, как быть.",
      "Ты пока только обдумываешь работу в другом городе и ничего не решила. Когда будешь переезжать?"],
    ["На работе предложили повышение и перевод в Москву.",
      "Ты рассматриваешь повышение и перевод, но это пока только один из двух вариантов. Какой из них тебе ближе?"],
    ["Я пока не решила, соглашаться ли на перевод.",
      "Ты пока не решила, соглашаться ли на перевод. Когда будешь переезжать?"],
    ["Я ответила на вопрос о зарплате.",
      "Ты ответила на вопрос о зарплате, а теперь будто видишь два исхода. Какой из них тебе ближе?"],
  ]) {
    assert.equal((await clarify(text, question)).calls, 2);
  }
});

test("a counterfactual may reuse the event but a repeated question still needs a retry", async () => {
  const event = "на шесть секунд хуже, чем на прошлой тренировке";
  const text = "Я проплыла " + event + ".";
  const question = "Если бы близкий человек проплыл " + event + ", что бы ты ему сказала?";
  const { calls, result } = await clarify(text, question);
  assert.equal(calls, 1);
  assert.equal(result.reply, question);
  assert.equal((await clarify(text, "Ты проплыла " + event + "?")).calls, 2);
  assert.equal((await clarify(text, question + " А себе?")).calls, 2);
  assert.equal((await clarify(text, "askNow: " + question)).calls, 2);
  const repeated = "Если бы я тогда не отказалась брать командировки на целый месяц, что бы было дальше?";
  const thought = "Не даёт покоя, " + repeated.slice(0, -1).toLowerCase() + ".";
  assert.equal((await clarify(thought, repeated)).calls, 2);
  for (const [currentUtterance, reply, expected] of [
    [text, "Обидно. " + question, 0], [thought, repeated, 1],
    [text + " Что бы ты ему сказала.", question, 1],
  ] as const) {
    let edits = 0;
    await proofreadCompanionReply({ reply }, { apiKey: "test", base: "https://example.test",
      currentUtterance, protectedSources: [], defectsOnly: true,
      request: async () => { edits++; return Response.error(); } });
    assert.equal(edits, expected, reply);
  }
});

test("quoted self-doubt keeps exploration in the trial, with the public question before diary fields", async () => {
  const message = "Я всё время себя спрашиваю «а я заслужил отпуск?»";
  const previousReply = "Что тебя останавливает?";
  const question = "А по чему ты судишь, заслужил ли его?";
  const result = await askCompanion({apiKey:"test",base:"https://example.test",remaining:8,message,previousReply,
    context:{recent:[{user:"Я никак не могу взять выходной.",reply:previousReply}],
      authorTurn:planConversationTurn({text:message,previousReply,plan:{need:"explore"}})},
    read:raw=>JSON.parse(raw), request:async(_,init)=>{
      const body = JSON.parse(String(init?.body));
      const props = body.response_format.json_schema.schema.properties;
      assert.equal(body.reasoning.effort,"medium");
      assert.match(props.move.description,/понять себя/);
      assert.match(props.reply.description, /догадкой из openPoint/);
      assert.match(props.askNext.description, /открытым вопросом/);
      assert.ok(Object.keys(props).indexOf("reply") < Object.keys(props).indexOf("askNext"));
      assert.doesNotMatch(body.messages[0].content, /Пропусти объяснение чувств|Отзовись на это одной мыслью|askNext, reply пустой|Не объясняй человеку, почему он так ответил/);
      assert.ok(props.respondTo?.enum.includes("judgment"));
      assert.ok(Object.keys(props).indexOf("respondTo") < Object.keys(props).indexOf("move"));
      if (props.observation) assert.ok(Object.keys(props).indexOf("respondTo") < Object.keys(props).indexOf("observation"));
      assert.match(body.messages[0].content,/уже объяснил/);
      assert.doesNotMatch(body.messages[0].content,/Для response хватит/);
      const slot = props.askNow ? "askNow" : "askNext";
      assert.ok(props[slot] && Object.keys(props).indexOf(slot) < Object.keys(props).indexOf("notes"));
      return Response.json({choices:[{finish_reason:"stop", message:{content: JSON.stringify({
        respondTo:"judgment",move:"question",reply:"",nextTurn:"",[slot]:question,usedCards:[],
      })}}]});
    }});
  assert.equal(result.reply,question);
  assert.ok(!("respondTo" in result));
});

test("a new personal concern can supersede an open suggestion without assuming a decision", async () => {
  const message = "Я пытаюсь понять, почему после звонка мамы мне сразу становится грустно.";
  const previousReply = "Можно созвониться с мамой в воскресенье.";
  let prompt = "";
  await askCompanion({
    apiKey: "test", base: "https://example.test", remaining: 8, message, previousReply,
    context: {
      recent: [{ user: "Мы стали редко видеться.", reply: previousReply }],
      proposal: { state: "open" },
      authorTurn: planConversationTurn({ text: message, previousReply, plan: { need: "explore" } }),
    },
    read: raw => JSON.parse(raw),
    request: async (_, init) => {
      prompt ||= JSON.parse(String(init?.body)).messages[0].content;
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        move: "question", reply: "Чего тебе не хватает в этих разговорах?", usedCards: [],
      }) } }] });
    },
  });
  assert.match(prompt, /Отложи свой прошлый совет/);
  assert.doesNotMatch(prompt, /Если теперь можно облегчить конкретную трудность/);
});

const explorationQuestion = "О чём ты тогда подумала?";
for (const [label, observation, question, delivered] of [
  ["only a question", "", explorationQuestion, "question"],
  ["statement", "Может, вместе с приглашением вернулось ощущение, что придётся опять всем что-то доказывать.", explorationQuestion, "both"],
  ["competing question", "Может, тебе опять придётся оправдываться?", explorationQuestion, "observation"],
  ["quoted question", "Может быть, вернулась мысль «как я им это объясню?».", explorationQuestion, "both"],
  ["empty follow-up", "Что в этом приглашении тебя встревожило?", ".", "observation"],
  ["repeated follow-up", "Чего ты опасаешься при возвращении?", "А что случилось вчера?", "observation"],
  ["dependent follow-up", "Может, хочется вернуться и одновременно страшно, что всё повторится?", "Какая из этих мыслей появилась первой?", "observation"],
] as const) {
  test(`trial exploration tolerates extra text without duplicating questions — ${label}`, async t => {
    selectWriter(t, "0");
    const answer = delivered === "both" ? observation + " " + question : delivered === "question" ? question : observation;
    const message = "Вчера опять позвали в старый офис, и меня вдруг затрясло, сама не понимаю почему.";
    const previousReply = "Что случилось вчера?";
    let calls = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", remaining: 7, message, previousReply,
      context: { opening: {kind:"contrast", quote:"Вчера опять позвали в старый офис, и меня вдруг затрясло"}, recent: [{user: "Я год пыталась доказать им, что справлюсь сама.", reply: previousReply}],
        authorTurn: planConversationTurn({text: message, previousReply, plan: {need: "explore"}}) },
      read: raw => JSON.parse(raw), request: async (_, init) => {
        calls++;
        const body = JSON.parse(String(init?.body));
        const props = body.response_format.json_schema.schema.properties;
        assert.ok(props.askNext);
        assert.match(body.messages[0].content, /человек увидит reply, затем askNext/);
        assert.match(props.reply.description, /до вопроса откликнись/);
        assert.ok(Object.keys(props).indexOf("reply") < Object.keys(props).indexOf("askNext"));
        const content = JSON.stringify({respondTo:"uncertainty", move:"question", askNext:question,
          reply:observation, nextTurn:"", shortReaction:null, usedCards:[], notes:[], personalUpdates:[]});
        return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
      }
    });
    assert.equal(calls, 1);
    assert.equal(result.reply, answer);
  });
}

test("exploration works when the personal writer has no text gap field", async t => {
  selectWriter(t, "0");
  const message = "Я не понимаю, почему мне стыдно за отпуск.";
  const previousReply = "Что тебя останавливает?";
  const question = "А что ты думаешь о себе, когда собираешься отдохнуть?";
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", remaining: 8, message, previousReply,
    context: { opening: {kind:"uncertainty", quote:"не понимаю, почему"}, recent: [{user: "Я никак не могу взять выходной.", reply: previousReply}],
      authorTurn: planConversationTurn({text: message, previousReply, plan: {need: "explore"}}) },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      const props = JSON.parse(String(init?.body)).response_format.json_schema.schema.properties;
      assert.ok(props.reflectionOnly && !props.remaining && !props.openPoint);
      assert.match(props.askNext.description, /без вариантов ответа/);
      assert.doesNotMatch(props.askNext.description, /remaining|openPoint/);
      const content = JSON.stringify({respondTo:"judgment", move:"question", askNext:question,
        reply:"", nextTurn:"", shortReaction:null, usedCards:[], notes:[]});
      return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
    }
  });
  assert.equal(result.reply, question);
});

test("trial delivers a tentative interpretation with its check, keeping the private rationale private", async t => {
  selectWriter(t, "1");
  const message = "Первой позвонила брату, он спросил сколько будут платить, а я расстроилась и не понимаю почему.";
  const previousReply = "Кому ты первой рассказала?";
  const reply = "Возможно, тебе хотелось, чтобы он сначала порадовался вместе с тобой.";
  const askNext = "Каких слов ты ждала от него?";
  let calls = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", remaining: 6, message, previousReply,
    context: { recent: [{user: "Меня приняли в труппу.", reply: previousReply}],
      authorTurn: planConversationTurn({text: message, previousReply, plan: {need: "explore"}}) },
    read: raw => JSON.parse(raw), request: async (_, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      const props = body.response_format.json_schema.schema.properties;
      assert.match(body.messages[0].content, /человек увидит reply, затем askNext/);
      assert.match(props.reply.description, /догадкой/);
      assert.doesNotMatch(body.messages[0].content, /мысленный эксперимент|Пропусти объяснение чувств/);
      assert.doesNotMatch(props.reply.description, /При question пусто/);
      const content = JSON.stringify({respondTo:"relationship", openPoint:"Внутренняя версия", move:"question",
        reply, askNext, shortReaction:null, usedCards:[], notes:[], personalUpdates:[]});
      return Response.json({choices:[{finish_reason:"stop", message:{content}}]});
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.reply, reply + " " + askNext);
});
