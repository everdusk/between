/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS harness installs the TS loader before stubbing modules. */
// Run from the repository root with: node scripts/check-author-integration.cjs
// Local gateway fixtures exercise the production planner, writer, and server handler.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const lib = name => path.join(root, "src", "lib", name + ".ts");
const load = name => require(lib(name));
require.extensions[".ts"] = (mod, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  mod._compile(outputText, filename);
};
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.join(root, "src", id.slice(2)) : id, ...args);
};
function stub(name, exports) {
  require.cache[lib(name)] = { id: lib(name), filename: lib(name), loaded: true, exports };
}

const storage = new Map();
const index = new Map();
const owner = "fixture";
const stateKey = "between:user:" + owner + ":companion";
const epoch = "test-epoch";
const cacheKey = "between:user:" + owner + ":cache-id";
const sha = value => crypto.createHash("sha1").update(value ?? "").digest("hex");
const redis = {
  get: key => storage.get(key) ?? null,
  set(key, value, options) {
    if (options?.nx && storage.has(key)) return null;
    storage.set(key, value);
    return "OK";
  },
  exists: key => Number(storage.has(key)), del: key => Number(storage.delete(key)),
  hget: (key, field) => index.get(key + "/" + field), hexists: (key, field) => Number(index.has(key + "/" + field)),
  eval(script, keys, args) {
    if (script.includes("local last=tonumber") && keys.length === 5) {
      assert.equal(storage.get(keys[2]), args[0]);
      assert.equal(storage.get(keys[3]), args[1]);
      if (args[5] === "1" && Number(args[4]) >= Number(storage.get(keys[4]) ?? 0)) {
        if (args[2]) storage.set(keys[0], args[2]);
        else storage.delete(keys[0]);
        storage.set(keys[4], args[4]);
      }
      storage.set(keys[1], args[3]);
      return 1;
    }
    if (script.includes("'sticker:user:'")) {
      if (storage.get(keys[1]) !== args[0] || storage.get(keys[2]) !== args[3]) return 0;
      storage.set(keys[2],args[4]);
      index.set(keys[0]+"/sticker:user:"+args[1],args[2]);
      index.set(keys[0]+"/bot:"+args[2],args[1]);
      return 1;
    }
    if (keys.length === 3 && script.includes("172800")) {
      assert.equal(storage.get(keys[1]), args[0]);
      assert.equal(storage.get(keys[2]), args[1]);
      storage.set(keys[0], args[2]);
      return "OK";
    }
    if (script.includes("redis.sha1hex")) {
      assert.equal(storage.get(keys[3]), args[3]);
      assert.equal(storage.get(keys[4]), args[4]);
      assert.equal(sha(storage.get(keys[0])), args[0]);
      if (args[1]) storage.set(keys[0], args[1]);
      storage.set(keys[1], args[2]);
      storage.set(keys[2], args[5]);
      if (args[6]) index.set(keys[5] + "/" + args[7], args[6]);
      return 1;
    }
    if (script.includes("'sent:'..ARGV[1]")) {
      assert.equal(storage.get(keys[2]), args[2]);
      assert(storage.has(keys[0]));
      if (args[7]) {
        assert.equal(storage.get(keys[6]), args[7]);
        storage.set(keys[6], args[8]);
      }
      if (args[9] && Number(args[3]) > Number(storage.get(keys[8]) ?? 0)) {
        storage.set(keys[7], args[9]);
        storage.set(keys[8], args[3]);
      }
      index.set(keys[1] + "/sent:" + args[0], args[1]);
      if (args[10]) index.set(keys[1] + "/mid:" + args[10], args[3]);
      index.set(keys[1] + "/bot:" + args[1], args[3]);
      storage.set(keys[0], args[4]);
      return 1;
    }
    if (keys.length === 1 && script.includes("'DEL'")) {
      if (storage.get(keys[0]) === args[0]) storage.delete(keys[0]);
      return 1;
    }
    throw Error("Unexpected Redis operation");
  },
};
const intakeMarks = [];
stub("bot-funnel", { trackBotFunnel: async ({ choice }) => {
  if (choice.step === "intake") intakeMarks.push(choice.mark);
} });
stub("redis", {
  journalErasureKey: id => "between:user:" + id + ":reminders-erasing",
  getRedis: () => redis, getUserTimezone: () => "UTC", journalCacheId: () => epoch,
  storeKey: id => "store:" + id, readPrivateTextSnapshot: () => ({ text: null }),
  readUserStoreSnapshot: (_, key) => ({ stamp: sha(storage.get(key)), original: readPrivateJson(key, storage.get(key)) }), takeBriefAttempt: () => true,
});
stub("web-account-store", { resolveJournalId: () => owner });
let testerProfile = false;
let diaryQueries = 0;
stub("review-owner", { isReviewOwner: () => testerProfile });
stub("companion-diary-search", {
  semanticDiaryQuery: text => text,
  searchCompanionDiary: async () => { diaryQueries++; return undefined; },
  refreshDiarySearch: async () => {},
});
const nextServer = require.resolve("next/server");
require.cache[nextServer] = { loaded: true, exports: { after: () => {} } };
stub("companion-credit-message", { companionPaid: () => true });
stub("telegram-bot", { startTelegramTyping: () => () => {}, closingStickerDescription: "Стикер «Я рядом»", sendCompanionSticker: () => 0 });
process.env.BETWEEN_STORAGE_KEYRING = JSON.stringify({ active: "test", keys: { test: crypto.randomBytes(32).toString("base64url") } });
process.env.AITUNNEL_API_KEY = "local-fixture";
delete process.env.COMPANION_KNOWLEDGE_BASE_ID;
delete process.env.COMPANION_CONVERSATION_MODEL;
delete process.env.VERCEL_ENV;
const { sealPrivateRecord, readPrivateJson } = load("private-storage");
const { listenPrompt, draftPrompt, explorePrompt, cleanReaction } = load("companion-author");
const { handleCompanion } = load("companion-server");
const readState = () => readPrivateJson(stateKey, redis.get(stateKey));
const seed = (recent = [], intakeName) => {
  storage.clear(); index.clear(); storage.set(cacheKey, epoch);
  storage.set(stateKey, sealPrivateRecord(stateKey, JSON.stringify({
    recent, name: intakeName, intake: { version: 2, step: intakeName ? "reason" : "done" },
  })));
};
const full = { notes: [], usedCards: [], noCardReason: "support" };
let fixture;
const app = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { text, messageId } = JSON.parse(Buffer.concat(chunks));
    const sent = [];
    const handled = await handleCompanion({ userId: 123, text, messageId,
      say: async answer => { sent.push(answer); return messageId + 1; } });
    res.end(JSON.stringify({ handled, sent }));
  } catch (error) {
    res.statusCode = 500;
    res.end(String(error));
  }
});
const gateway = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const plan = body.response_format?.json_schema?.name === "companion_card_plan";
  const request = { plan, fields: body.response_format?.json_schema?.schema?.required, system: body.messages[0].content, messages: body.messages };
  fixture.requests.push(request);
  const output = plan ? { moves: [], need: fixture.need, sharedMoment: fixture.sharedMoment, ending: fixture.ending ?? "open", correctionPair: fixture.disputedClaim ? {claim:fixture.disputedClaim, correction:fixture.text} : null, authorRequest: fixture.intent ?
    { intent: fixture.intent, quote: fixture.text } : null, thoughtEvidence: fixture.evidence } :
    { ...full, reply: fixture.initialReplies?.shift() ?? fixture.reply, reflectionUpdate: fixture.update, ...fixture.writerFields };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ finish_reason: !plan && fixture.filtered ? "content_filter" : "stop", message: { content: JSON.stringify(output) } }] }));
});
let id = 0;
async function turn(text, intent, reply, options = {}) {
  fixture = { text, intent, reply, requests: [], ...options };
  id += 2;
  const response = await fetch("http://127.0.0.1:" + app.address().port, { method: "POST", body: JSON.stringify({ text, messageId: id }) });
  const raw = await response.text();
  assert.equal(response.status, 200, raw);
  const { handled, sent } = JSON.parse(raw);
  assert(handled);
  assert.deepEqual(sent, [options.expected ?? cleanReaction(reply)]);
  assert(fixture.requests.some(r => r.plan), "production planner did not run");
  const writer = fixture.requests.find(r => !r.plan);
  assert(writer, "production writer did not run");
  assert(readState().recent.length);
  assert.equal(readState().recent.at(-1).reply, sent[0]);
  return writer;
}
async function run() {
  await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
  await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
  process.env.AITUNNEL_BASE_URL = "http://127.0.0.1:" + gateway.address().port;
  seed();
  for (const [text, pattern] of [
    ["Что делать, если я не могу дышать?", /экстренн|скорую/iu],
    ["Я хочу умереть прямо сейчас, раньше такого не было", /экстренн/iu],
    ["Что делать, если муж запер меня?", /безопасн/iu],
    ["Отец при мне ударил ребёнка", /ребёнк/iu],
  ]) {
    seed();
    const replies = [];
    const receive = { userId: 123, text, messageId: 799, say: async answer => { replies.push(answer); return 800; } };
    await handleCompanion(receive);
    await handleCompanion(receive);
    assert.equal(replies.length, 1);
    assert.match(replies[0], pattern);
    assert.equal(readState().recent.length, 0);
  }
  // Retries of non-billable commands use the same receipt as model turns.
  const atQuestion = step => {
    seed();
    storage.set(stateKey, sealPrivateRecord(stateKey, JSON.stringify({ recent: [], intake: { version: 2, step } })));
  };
  let intakeId = 820;
  const submit = async (text, start = false) => {
    let reply;
    await handleCompanion({userId:123, messageId:++intakeId, text, start, say:async result => { reply = result; return ++intakeId; }});
    return reply;
  };
  atQuestion("therapy");
  assert.match(await submit("Хочу себя убить"), /риск|прямо сейчас/iu);
  assert.doesNotMatch(await submit("", true), /занимаешься с психологом/);
  assert.match(await submit("Нет, но мне тяжело"), /тяжело/);
  fixture = { reply: "Я здесь.", requests: [] };
  assert.equal(await submit("Просто побудь со мной"), fixture.reply);
  assert.equal(readState().intake.step, "therapy");
  atQuestion("therapy");
  assert.match(await submit("Муж проверяет мой телефон"), /чат/);
  assert.doesNotMatch(await submit("", true), /психологом/);
  fixture = { reply: "Поняла.", requests: [] };
  await submit("Нет");
  assert.equal(readState().intake.step, "therapy");
  assert.equal(intakeMarks.length, 0);
  atQuestion("welcome");
  await submit("18+");
  assert.match(await submit("Я получил приз!"), /знакомство/);
  assert.equal(readState().intake.step, "welcome");
  atQuestion("reason");
  assert.match(await submit("Напомни завтра позвонить родителям"), /время/iu);
  assert.equal(readState().intake.step, "done");
  assert.equal(intakeMarks.at(-1), "act");
  const diaryKey = "store:" + owner;
  const diary = () => readPrivateJson(diaryKey, storage.get(diaryKey));
  const updatedAt = "2026-12-01T10:00:00.000Z";
  const personal = { ...load("types").emptyStore(), profile: { therapy: false, name: "Оля", updatedAt },
    sessionPlan: { mode: "weekly", time: "15:00", weekday: 1, date: "", updatedAt } };
  for (const interruption of ["retry", "resume", "emergency", "between"]) {
    atQuestion("therapy");
    storage.set(diaryKey, sealPrivateRecord(diaryKey, JSON.stringify(personal)));
    const yes = { userId: 123, messageId: ++intakeId, text: "", action: { id: "yes-" + intakeId, data: "ci:therapy:yes" } };
    const delivered = [];
    const record = async body => { delivered.push(body); return ++intakeId; };
    const attempt = handleCompanion({ ...yes, say: async body => {
      if (delivered.length) return false;
      assert.equal(diary().profile.therapy, true);
      assert.equal(diary().profile.name, "Оля");
      assert.deepEqual(diary().sessionPlan, personal.sessionPlan);
      assert.match(body, /Обзоре.*между встречами/);
      if (interruption === "between") assert.match(await submit("Муж проверяет мой телефон"), /чат/);
      return record(body);
    } });
    if (interruption === "between") await attempt;
    else await assert.rejects(attempt, /delivery failed/);
    if (interruption === "resume") assert.match(await submit("", true), /что привело/);
    if (interruption === "emergency") assert.match(await submit("Я не могу дышать"), /экстренн|скорую/iu);
    await handleCompanion({ ...yes, say: record });
    await handleCompanion({ ...yes, say: record });
    assert.equal(delivered.length, interruption === "retry" ? 2 : 1);
    if (interruption === "retry") assert.match(delivered[1], /что привело/);
  }
  atQuestion("therapy");
  storage.set(diaryKey, sealPrivateRecord(diaryKey, JSON.stringify(personal)));
  const negative = [];
  await handleCompanion({ userId: 123, messageId: ++intakeId, text: "Нет",
    say: async body => { negative.push(body); return ++intakeId; } });
  assert.equal(negative.length, 1);
  assert.match(negative[0], /что привело/);
  assert.deepEqual(diary(), personal);
  seed([], "Маша");
  fixture = { initialReplies: ["Привет, Маша! С чем ты пришла?"], reply: "Привет, Маша! Что случилось перед ссорой?", requests: [] };
  const reason = "Работаю в кафе. Вчера поссорилась с лучшей подругой и не знаю, как помириться.";
  const opening = await submit(reason);
  assert.equal(opening, "Привет, Маша!\n\nЧто случилось перед ссорой?");
  assert.equal(readState().intake.step, "done");
  assert.equal(readState().intake.about, undefined);
  assert.deepEqual(readState().recent.map(t => [t.user, t.reply]), [[reason, opening]]);
  const writer = fixture.requests.find(r => !r.plan);
  assert.equal(fixture.requests.filter(r => !r.plan).length, 2);
  assert.match(writer.system, /последний вопрос знакомства/);
  assert.ok(writer.messages.some(m => m.content.includes(reason)));
  fixture = { reply: "И как она отреагировала?", requests: [] };
  assert.equal(await submit("Я забыла про нашу встречу."), fixture.reply);
  assert.ok(fixture.requests.every(r => !r.system.includes("последний вопрос знакомства")));
  seed([], "Маша");
  assert.match(await submit("Я не могу дышать"), /экстренн|скорую/iu);
  assert.equal(readState().intake.step, "reason");
  seed([], "Ника");
  fixture = { reply: "А что любишь рисовать?", requests: [] };
  const bio = { userId: 123, messageId: ++intakeId, text: "Я художница." };
  await assert.rejects(handleCompanion({ ...bio, say: async () => false }), /delivery failed/);
  const calls = fixture.requests.length;
  const received = [];
  const redeliver = () => handleCompanion({ ...bio, say: async body => { received.push(body); return ++intakeId; } });
  await redeliver();
  await redeliver();
  assert.deepEqual(received, ["Привет, Ника!\n\nА что любишь рисовать?"]);
  assert.equal(fixture.requests.length, calls);
  assert.equal(readState().recent.length, 1);
  seed([], "Яна");
  await turn("Хочу по КПТ проверить мысль «я всех подвела». Вчера я пропустила репетицию.", "thought",
    "Что говорит в пользу этой мысли?", {
      expected: "Привет, Яна!\n\nЧто говорит в пользу этой мысли?",
      initialReplies: ["Привет, Яна!"],
      evidence: { event: "пропустила репетицию", thought: "я всех подвела", counterexample: null, reframe: null },
      update: { action: "begin", flowId: "flow-thought-record", step: "thought", quote: "я всех подвела" },
    });
  assert.equal(readState().reflections[0].step, "evidence");
  await turn("Тяжело, не хочу сейчас это разбирать.", "stop_exploring", "Хорошо, остановимся.", { ending: "stop" });
  assert.equal(readState().reflections[0].status, "paused");
  assert.equal(readState().noQuestions, true);
  seed([], "Яна");
  const compose = await turn("Помоги написать брату, что я задержусь. Только готовый текст.", "draft", "Привет! Я немного задержусь.");
  assert.doesNotMatch(compose.system, /последний вопрос знакомства/);
  seed();
  const messages = [];
  const reminder = {userId:123, messageId:901, text:"Напомни завтра позвонить родителям"};
  await assert.rejects(handleCompanion({...reminder, say:async()=>false}), /delivery failed/);
  const resend = {...reminder, say:async body => { messages.push(body); return 902; }};
  await handleCompanion(resend);
  await handleCompanion(resend);
  assert.equal(messages.length,1);
  assert.match(messages[0],/время/iu);
  assert.equal(readState().recent.length,0);
  seed();
  const combined = "Напомни потом про эту мысль. А сейчас помоги сформулировать ответ.";
  fixture = {text:"А сейчас помоги сформулировать ответ.",intent:"draft",reply:"Давай обсудим это лично.",requests:[]};
  const both = {userId:123,messageId:903,text:combined,say:async reply=>{messages.push(reply);return 904;}};
  await handleCompanion(both);
  const combinedCount = fixture.requests.length;
  await handleCompanion(both);
  assert.equal(fixture.requests.length,combinedCount);
  assert.equal(messages.length,2);
  assert.match(messages[1],/^Давай обсудим это лично\.[\s\S]+время/iu);
  assert.equal(readState().recent.at(-1).user,combined);
  assert.equal(readState().recent.at(-1).reply,messages[1]);
  // Selection is not delivery. A failed sticker cannot suppress a later one.
  for(const ack of [0,906]){
    seed();
    let attempts=0;
    load("telegram-bot").sendCompanionSticker=()=>{attempts++;return ack;};
    await turn("Я выиграла конкурс!!!",null,"Ура, поздравляю!",{writerFields:{socialSticker:"hooray"}});
    assert.equal(attempts,1);
    assert.equal(readState().recent.at(-1).sticker,ack?"hooray":undefined);
  }
  load("telegram-bot").sendCompanionSticker=()=>0;
  seed();
  const interrupted = "Хочу проверить мысль по КПТ. Мне кажется, я всех подвела.";
  fixture = { text: interrupted, intent: "thought", reply: "Что произошло?", requests: [],
    evidence: { thought: "я всех подвела", event: null, counterexample: null, reframe: null } };
  const failedInput = { userId: 123, text: interrupted, messageId: 800 };
  await assert.rejects(handleCompanion({ ...failedInput, say: async () => false }), /delivery failed/);
  const partial = readState();
  assert.equal(partial.recent.at(-1).user, interrupted);
  assert.equal(partial.recent.at(-1).reply, "");
  assert(!partial.reflections?.length);
  assert.equal(partial.pendingDelivery?.messageId, 800);
  const count = fixture.requests.length;
  const sent = [];
  for (let i = 0; i < 2; i++)
    await handleCompanion({ ...failedInput, say: async text => { sent.push(text); return 801; } });
  assert.deepEqual(sent, [fixture.reply]);
  assert.equal(fixture.requests.length, count);
  assert.equal(readState().pendingDelivery, undefined);
  assert.equal(readState().reflections?.[0]?.step, "episode");
  assert.equal(readState().recent.length, 1);
  seed();
  const { sharedMomentDirection } = load("companion-prompt");
  const shared = await turn("Я так радуюсь своему первому эфиру!", null, "Ура, поздравляю!", {
    sharedMoment: { kind: "joy", quote: "так радуюсь" },
  });
  assert(shared.system.includes(sharedMomentDirection.joy));
  const continuation = await turn("Просто захотелось похвастаться.", null, "Ещё бы!", {
    sharedMoment: { kind: "enjoy_together", quote: "захотелось похвастаться" },
  });
  assert(continuation.system.includes(sharedMomentDirection.enjoy_together));
  const practical = await turn("Помоги ей написать, что выпуск вышел.", "draft", "Привет, выпуск уже вышел!", {
    sharedMoment: { kind: "joy", quote: "выпуск вышел" },
  });
  assert(!practical.system.includes(sharedMomentDirection.joy));
  for (const [prior, disputedClaim] of [["Ты потеряла ключ.", "Ты потеряла ключ."], ["Ты потеряла ключ?", null]]) {
    seed();
    await turn("Не могу попасть домой.", null, prior);
    const now = "Я не говорила, что ключ потерян. Замок заело.";
    const next = "Получилось вызвать мастера?";
    const ack = "Я зря решила, что ты его потеряла.";
    await turn(now, "clarification", "Замок заело. " + next, {
      disputedClaim, writerFields: { previousClaim: prior, acknowledgment: ack, correctedFact: "Замок заело.", echoedOpening: "Замок заело." },
      expected: disputedClaim ? ack + " " + next : next,
    });
  }
  seed();
  assert.equal(readState().episodeStyle, undefined);
  const first = await turn("Хочу выговориться без советов. Папа снова обиделся.", "listen", "Я слушаю.");
  assert(first.system.includes(listenPrompt));
  const { reachableThoughtStep } = load("companion-flow");
  assert.equal(reachableThoughtStep("alternative", "thought"), "evidence");
  assert.equal(reachableThoughtStep("check"), "alternative");
  const { listenOpening } = load("companion-author");
  assert.deepEqual(listenOpening("Можно просто выговориться? Сегодня пропустила поезд."), {
    request: "Можно просто выговориться?", story: "Сегодня пропустила поезд.",
  });
  assert.equal(listenOpening("Можно просто выговориться?"), undefined);
  assert.equal(readState().episodeStyle, "no_advice");
  assert.equal(readState().noQuestions, false);
  for (const [text, intent, reply] of [
    ["Помоги ей написать, что сегодня я звонить не буду.", "draft", "Привет. Сегодня звонить не буду."],
    ["Покороче бы, мы без приветствий обычно.", "revise_draft", "Сегодня звонить не буду."],
    ["Убери приветствие. Я не про извинения.", "revise_draft", "Сегодня звонить не буду."],
  ]) {
    const writer = await turn(text, intent, reply);
    assert(writer.system.includes(draftPrompt));
    assert(!writer.system.includes("Человек поправил твоё понимание"));
    assert.equal(readState().episodeStyle, "no_advice");
    assert.equal(readState().recent.at(-1).authorTask, "draft");
  }
  const continued = await turn("Отправила. В прошлый раз тоже не взяла трубку.", null, "А каким был тот разговор?");
  assert(continued.system.includes(listenPrompt));
  const correction = await turn("Я не про встречу, я про разговор.", null, "Ага, теперь поняла.】【。");
  assert(correction.system.includes("Человек поправил твоё понимание"));
  const privacy = await turn("Что было дальше, оставлю при себе.", "private_detail", "Конечно, как скажешь. Как так? ", {expected: "Конечно, как скажешь."});
  assert(privacy.system.includes("без встречного вопроса"));
  assert.equal(readState().noQuestions, true);
  await turn("На неё всё ещё обижаюсь.", null, "Обидно, да.");
  assert.equal(readState().noQuestions, false);

  const thought = "я плохая дочь";
  const event = "пропустила звонок";
  const intro = await turn("Хочу проверить мысль по КПТ: «" + thought + "». Вчера я " + event + ".", "thought",
    "Есть что-то, что говорит об обратном?", {
      evidence: { event, thought, counterexample: null, reframe: null },
      update: { action: "begin", flowId: "flow-thought-record", step: "thought", quote: thought },
    });
  assert(intro.system.includes(explorePrompt));
  assert(intro.system.includes("Текущий шаг evidence"));
  const thread = readState().reflections.find(t => t.flowId === "flow-thought-record");
  assert.equal(thread.step, "evidence");
  const counter = "я приезжала к нему каждый день";
  const next = await turn("Когда он болел, " + counter + ".", "continue_thought", "Как бы ты теперь сказала о себе?", {
    evidence: { event, thought, counterexample: counter }, // Writer omitted reflectionUpdate.
  });
  assert(next.system.includes("Текущий шаг alternative"));
  assert.equal(readState().reflections.find(t => t.id === thread.id).step, "alternative");
  const more = "мне доверили ещё один проект";
  const revisited = await turn("И " + more + ".", "continue_thought", "Ошибиться можно и в работе, которую умеешь делать. Как бы ты теперь это сказала?", {
    evidence: { event, thought, counterexample: more }, expected: "Ошибиться можно и в работе, которую умеешь делать.",
  });
  assert(revisited.system.includes("Ты уже предлагала подобрать новую формулировку"));
  const retained = readState().reflections.find(t => t.id === thread.id);
  assert.equal(retained.step, "alternative");
  assert.equal(retained.thoughtFacts.counterexample, more);
  const stop = await turn("Ладно, хватит копаться, голова уже пухнет.", "stop_exploring", "Конечно, оставим. Что ещё?", {
    ending: "stop", expected: "Конечно, оставим.",
  });
  assert(stop.system.includes(listenPrompt));
  assert.equal(readState().recent.at(-1).stoppedExploring, true);
  assert.equal(readState().episodeStyle, "no_advice");
  assert.equal(readState().noQuestions, true);
  assert.equal(readState().reflections.find(t => t.id === thread.id).status, "paused");
  await turn("А сама я всё равно скучаю.", null, "Ещё бы. Кто тебе так дорог?");
  assert.equal(readState().noQuestions, false);
  const fresh = await turn("Кстати, совсем другая тема: тревожусь из-за работы, посоветуй, как успокоиться.", "help", "Рассказывай.");
  assert.equal(readState().episodeStyle, "default");
  assert(!JSON.stringify(fresh.messages).includes("плохая дочь"));
  await turn("Просто послушай, пожалуйста.", "listen", "Я слушаю.");
  await turn("У меня с этой темой всё.", "resolved", "Хорошо.");
  assert.equal(readState().episodeStyle, "default");
  await turn("Сегодня больше ничего решать не хочу.", null, "", { filtered: true, expected: "Хорошо, оставим это." });
  assert.equal(readState().noQuestions, true);
  assert.equal(cleanReaction("Да.】【。"), "Да.");
  assert.equal(cleanReaction("Вот так пишется «猫»。"), "Вот так пишется «猫»。");
  seed();
  const question = "Боюсь, удастся ли получить пропуск для мамы";
  const orientation = await turn(question, null, "А кто у вас выдаёт пропуска?", {
    need: { kind: "orient", quote: "удастся ли получить пропуск для мамы" },
    writerFields: { openPoint: "служебное поле автора" },
  });
  assert(orientation.fields.includes("openPoint"));
  assert.equal(fixture.requests.length, 2);
  assert(!JSON.stringify(readState()).includes("служебное поле автора"));
  assert.match(orientation.system, /одной реальной неизвестной/);
  await turn("Хватит разбирать, устала.", "stop_exploring", "Хорошо, остановимся.", { ending: "stop" });
  const callsBeforeClose = fixture.requests.length;
  let stickers = 0;
  load("telegram-bot").sendCompanionSticker = () => { stickers++; return id + 1; };
  id += 2;
  const close = { userId: 123, text: "Нет, всё", messageId: id, say: async () => { throw Error("unexpected closing question"); } };
  await handleCompanion(close);
  await handleCompanion(close);
  assert.equal(stickers, 1);
  assert.equal(fixture.requests.length, callsBeforeClose);
  assert.equal(readState().recent.at(-1).sticker, "here");
  load("telegram-bot").sendCompanionSticker = () => 0;

  const fact = "В поездках мне помогало рисовать в блокноте.";
  const rule = "Особая манера тестера";
  process.env.COMPANION_DIARY_PILOT_KEY = "local-test";
  for (const profile of ["new", "returning", "tester"]) {
    seed();
    testerProfile = profile === "tester";
    const state = readState();
    if (profile !== "new") {
      state.personalMemory = [{kind: "episode", text: fact, key: "в поездках", messageId: 1}];
      state.testerInstructions = { rules: [{ id: 1, text: rule }], nextId: 2 };
      storage.set(stateKey, sealPrivateRecord(stateKey, JSON.stringify(state)));
    }
    const writer = await turn("В поездках мне тревожно. Просто послушай.", "listen", "Я слушаю.");
    const seen = JSON.stringify(writer.messages);
    assert.equal(seen.includes(fact), profile !== "new", profile + " personal context");
    assert.equal(seen.includes(rule), testerProfile, profile + " tester access");
    assert.equal(diaryQueries, Number(testerProfile), profile + " diary access");
    assert(writer.system.includes(listenPrompt));
    assert(!writer.system.includes(draftPrompt));
  }
  seed();
  const review = await turn("Оцени фразу клиенту «В чём разница между версиями?»", "review_draft", "Вопрос звучит нейтрально.");
  assert.match(review.system, /как звучит предложенный вариант/u);
  assert.equal(readState().reflections?.length ?? 0, 0, "Review must not open an exercise");
  seed();
  await turn("Я не знаю, как ему написать. Как звучит «Могу прислать отчёт к пяти»?", "review_draft", "Предложение звучит спокойно.");
  assert.equal(readState().recent.at(-1).authorTask, "review_draft");
  const edit = await turn("Сделай помягче", "revise_draft", "Если тебе удобно, могу прислать отчёт к пяти.");
  assert(edit.system.includes(draftPrompt));
  assert.match(edit.system, /модальный глагол/u);
  assert.match(edit.system, /Сохрани срок/u);
  await checkMax();
  console.log("OK — server state, editorial instructions, CBT stages, privacy, stop and new episode");
}

async function checkMax() {
  seed();
  const tgState = storage.get(stateKey);
  storage.set("between:user:max:123:cache-id", epoch);
  const sent = [], notes = [];
  const failTelegram = () => { throw Error("MAX called Telegram"); };
  const noop = async () => {};
  Object.assign(load("telegram-bot"), {
    sendCompanionSticker: failTelegram, startTelegramTyping: failTelegram,
    isBotCommand: (text, name) => text.split(" ")[0] === "/" + name,
  });
  Object.assign(load("web-account-store"), { resolveMaxJournalId: () => owner, resolveJournalId: failTelegram });
  Object.assign(load("redis"), { redisConfigured: () => true, rememberUser: noop, rememberMessengerName: noop,
    forgetBotBlocked: noop, loadWeekAccess: async () => ({}), saveWeekAccess: noop });
  Object.assign(load("companion-credit-message"), {
    sendCreditInfo: failTelegram, companionPaid: async (_owner, id, _username, messenger) => {
      assert.equal(id, 123); assert.equal(messenger, "max"); return paid;
    },
  });
  let paid = true;
  const { walletKey } = load("companion-credits");
  assert.notEqual(walletKey(123), walletKey("max:123"));
  redis.hmget = async key => { assert.equal(key, walletKey("max:123")); return { used: 10 }; };
  const original = redis.eval;
  const reminders = new Map();
  const { runCompanionReminderSchedule, reminderRunnerActive } = load("companion-reminder-server");
  const oldToken = process.env.BOT_TOKEN;
  process.env.BOT_TOKEN = "fixture";
  const maxBot = load("max-bot");
  maxBot.maxToken = () => "fixture";
  for (const failed of ["telegram", "max"]) {
    redis.eval = () => Date.now();
    redis.zrange = async key => {
      if (key === "between:" + failed + "-reminders:due") throw Error("offline");
      return [];
    };
    storage.delete("between:telegram-reminders:runner");
    storage.delete("between:max-reminders:runner");
    assert.ok(await runCompanionReminderSchedule());
    assert.equal(await reminderRunnerActive("max"), failed !== "max");
    assert.equal(await reminderRunnerActive("telegram"), failed !== "telegram");
  }
  if (oldToken === undefined) delete process.env.BOT_TOKEN;
  else process.env.BOT_TOKEN = oldToken;
  const reminderKey = "between:user:max:123:companion:reminders";
  redis.hgetall = key => { assert.equal(key, reminderKey); return Object.fromEntries(reminders); };
  redis.eval = (script, keys, args) => {
    if (keys[0] === reminderKey) {
      assert.equal(keys[1], "between:max-reminders:due");
      assert.equal(keys[2], "between:user:max:123:cache-id");
      if (script.includes("'HEXISTS'")) {
        assert.equal(keys[4], "between:max-reminders:runner");
        assert.equal(args[4], epoch);
        assert.equal(args[3], "max:123|123|" + args[0].split(":")[1]);
        reminders.set(args[0], args[1]);
        return 1;
      }
      assert.match(script, /'HDEL'/);
      return Number(reminders.delete(args[0]));
    }
    if (script.includes("local id=redis.call('INCR'")) {
      if (storage.has(keys[1])) return storage.get(keys[1]);
      const n = Number(storage.get(keys[0]) ?? args[0]) + 1;
      storage.set(keys[0], n); storage.set(keys[1], n); return n;
    }
    if (script.includes("local balance")) { assert.equal(keys[0], walletKey("max:123")); return 0; }
    return original(script, keys, args);
  };
  Object.assign(load("max-bot"), {
    ensureMaxSubscription: noop, maxToken: () => "fixture", answerMaxCallback: noop,
    sendMaxMessageDetail: async (id, text, rows) => {
      assert.equal(id, 123); sent.push({ text, rows }); return { ok: true, mid: "bot-" + time };
    },
    sendMaxMessage: async (id, text, rows) => { assert.equal(id, 123); sent.push({ text, rows }); return true; },
    downloadMaxAudio: async () => Buffer.from("audio"),
  });
  stub("journal-server", { appendBotMessageForOwner: async (_, text) => notes.push(text) });
  stub("voice", { voiceKeyReady: () => true, transcribeVoice: async () => ({ ok: true, text: "У меня новость" }),
    voiceNoteBody: text => text, voiceReplyPreview: text => text });
  stub("poll-day", { rememberQuietChat: noop });
  stub("trial-bot", { ensureTrial: noop });
  Object.assign(load("week-access"), { accessForUser: () => ({ view: { status: "trial" } }), entriesOpen: () => true, maxAccessIdentity: () => ({ maxId: 123 }) });
  stub("analytics", { trackServerEvent: noop });
  stub("evening-checkin-server", { rememberIncomingMessage: noop });
  stub("acquisition-server", { trackMessengerStart: noop });
  require("next/server").NextResponse = Response;
  const { POST } = require("../src/app/api/max/webhook/route.ts");
  process.env.MAX_WEBHOOK_SECRET = "test-max";
  let time = Date.now();
  const send = async (text, extra = {}, mid = String(++time)) => {
    const update = { update_type: "message_created", timestamp: time,
      message: { sender: { user_id: 123 }, recipient: { chat_type: "dialog" }, body: { text, mid } }, ...extra };
    const response = await POST(new Request("http://localhost", { method: "POST",
      headers: { "x-max-bot-api-secret": "test-max" }, body: JSON.stringify(update) }));
    assert.equal(response.status, 200);
  };
  await send("Я не могу дышать");
  assert.match(sent.pop().text, /экстренн|скорую/iu);
  assert.equal(notes.length, 0);
  storage.delete("between:user:max:123:companion:chat:safety:" + epoch);
  await send("запись");
  assert.deepEqual(notes, ["запись"]); assert.match(sent.pop().text, /start/);
  await send("/start");
  const welcome = sent.pop();
  assert.match(welcome.text, /ИИ-компаньон/);
  const payload = welcome.rows.payload.buttons[0][0].payload;
  assert.equal(payload, "ci:welcome:tour");
  await send("", { update_type: "message_callback", callback: { user: { user_id: 123 }, payload, callback_id: "click" } });
  assert.match(sent.pop().text, /КПТ/);
  await send("Я получил приз!");
  assert.match(sent.pop().text, /знакомство/);
  const tap = async payload => {
    await send("", { update_type: "message_callback", callback: { user: { user_id: 123 }, payload, callback_id: payload } });
    return sent.pop().text;
  };
  assert.match(await tap("ci:methods:next"), /GPT/);
  assert.match(await tap("ci:privacy:next"), /пол/);
  assert.match(await tap("ci:gender:m"), /называть/);
  await send("Илья");
  assert.match(sent.pop().text, /сколько/);
  await send("25");
  assert.match(sent.pop().text, /психологом/);
  assert.match(await tap("ci:therapy:yes"), /что привело/);
  assert.match(sent.pop().text, /Аккаунте.*Обзоре.*между встречами/);
  assert.equal(readPrivateJson("store:" + owner, storage.get("store:" + owner)).profile.therapy, true);
  assert.equal(storage.has("store:max:123"), false);
  assert.deepEqual(intakeMarks.slice(-8), ["hello", "tour", "how", "profile", "male", "named", "age25", "withPsychologist"]);
  fixture = { reply: "Как здорово!", requests: [], need: { kind: "connect", quote: "Я получил приз" }, sharedMoment: { kind: "joy", quote: "получил приз" } };
  await send("Я получил приз!", {}, "replay");
  assert.equal(sent.pop().text, "Привет, Илья!\n\n" + fixture.reply);
  assert.ok(fixture.requests.some(r => !r.plan && r.system.includes("последний вопрос знакомства")));
  assert.ok(fixture.requests.some(r => r.plan));
  assert.equal(intakeMarks.at(-1), "connect");
  const { maxExchange } = load("companion-max");
  const fixed = mid => maxExchange({ update_type: "message_created", message: { body: { mid } }, timestamp: 1797600000000 }, 123);
  const earlier = await fixed("m14");
  assert.notEqual((await fixed("m94")).messageId, earlier.messageId);
  assert.deepEqual(await fixed("m14"), earlier);
  await send("Я получил приз!", {}, "replay");
  assert.equal(sent.length, 0);
  await send("", { message: { sender: { user_id: 123 }, body: { mid: "voice",
    attachments: [{ type: "audio", payload: { url: "https://example.test/a.ogg" } }] } } });
  assert.equal(sent.pop().text, fixture.reply);
  await send("/note без диалога");
  assert.deepEqual(notes, ["запись", "без диалога"]);
  sent.pop();
  const requests = fixture.requests.length;
  await send("", { message: { sender: { user_id: 123 }, body: { mid: "voice-note", text: "/note\nличная запись",
    attachments: [{ type: "audio", payload: { url: "https://example.test/voice.ogg" } }] } } });
  assert.equal(notes.at(-1), "У меня новость");
  assert.equal(fixture.requests.length, requests);
  assert.match(sent.pop().text, /У меня новость/u);
  await send("", { message: { sender: { user_id: 123 }, body: { text: "Запиши это", mid: "save" },
    link: { type: "reply", sender: { user_id: 123 }, message: { text: "Я получил приз!", mid: "replay" } } } });
  assert.equal(JSON.stringify(readPrivateJson("store:" + owner, storage.get("store:" + owner))).includes("Я получил приз!"), true);
  sent.pop();
  const beforeReminder = fixture.requests.length;
  await send("напомни завтра в 12:00 про встречу", {}, "timer");
  const confirmation = sent.pop().text;
  assert.match(confirmation, /встречу[\s\S]+12:00.+UTC/);
  const number = confirmation.match(/№(\d{13})/)[1];
  await send("напомни завтра в 12:00 про встречу", {}, "timer");
  assert.equal(sent.length, 0);
  assert.equal(reminders.size, 1);
  load("web-account-store").resolveMaxJournalId = () => "web:w123";
  await send("мои напоминания");
  assert.ok(sent.pop().text.includes("№" + number));
  await send("отмени напоминание №" + number);
  assert.match(sent.pop().text, /отменено/);
  await send("мои напоминания");
  assert.match(sent.pop().text, /пока нет/);
  assert.equal(fixture.requests.length, beforeReminder);
  load("web-account-store").resolveMaxJournalId = () => owner;
  fixture = { reply: "Тебе безопасно здесь писать?", requests: [] };
  await send("Хочу поговорить о личном.");
  assert.equal(sent.pop().text, fixture.reply);
  load("web-account-store").resolveMaxJournalId = () => "web:w123";
  paid = false;
  await send("Нет, он видит экран");
  assert.match(sent.pop().text, /остановить переписку/u);
  await send("Сегодня я рисовала.");
  assert.match(sent.pop().text, /закончились/);
  await send("Я не могу дышать");
  assert.match(sent.pop().text, /экстренн|скорую/iu);
  assert.equal(storage.get(stateKey), tgState);
  assert.equal(sent.length, 0);
  console.log("OK — MAX webhook, consent, keyboard, voice, delivery, deduplication, separate quota, urgent help");
}
// Import only from an isolated test process: this file stubs application modules.
if (require.main === module) {
  run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { gateway.close(); app.close(); });
} else {
  module.exports = { seed, readState, handleCompanion };
}
