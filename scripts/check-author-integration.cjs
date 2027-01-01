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
const checkBudget = require.main === module && process.argv.includes("--budget");
if (checkBudget) {
  process.env.COMPANION_NEED_FIRST = "1";
  assert.ok(fs.existsSync(path.join(root, ".diary-model/card-index.json")),
    "Prepare the local search model before comparing request sizes (scripts/prepare-diary-embedding-model.mjs --download)");
}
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
  hmget: (key, ...fields) => Object.fromEntries(fields.map(field => [field, index.get(key + "/" + field)])),
  hget: (key, field) => index.get(key + "/" + field), hexists: (key, field) => Number(index.has(key + "/" + field)),
  eval(script, keys, args) {
    if (script.includes("-- diary:withdraw")) {
      if (storage.get(keys[0])!==args[0] || storage.get(keys[1])!==args[1]) return 0;
      storage.set(keys[2],args[2]);
      storage.delete(keys[3]); storage.delete(keys[4]);
      return 1;
    }
    if (script.includes("-- diary:current")) {
      return Number(storage.get(keys[0])===args[0] && storage.get(keys[1])===args[1] &&
        !storage.has(keys[2]) && !storage.has(keys[3]) && sha(storage.get(keys[4]))===args[2] && (storage.get(keys[5])??"")===args[3]);
    }
    if (script.includes("-- diary:claim")) {
      const score = index.get(keys[0]+"/"+keys[1]);
      if (score === undefined || score > Number(args[0]) || storage.has(keys[2])) return null;
      index.set(keys[0]+"/"+keys[1],Number(args[1]));
      return "raw:"+storage.get(keys[1]);
    }
    if (script.includes("-- diary:commit")) {
      if (storage.get(keys[1]) !== args[0] || storage.has(keys[2]) || storage.get(keys[3]) !== args[1] ||
          storage.has(keys[6]) || sha(storage.get(keys[4])) !== args[2] || (storage.get(keys[7])??"")!==args[6]) return 0;
      for (let i=7;i<args.length;i+=2) assert(index.has(keys[5]+"/"+args[i]));
      for (let i=7;i<args.length;i+=2) index.set(keys[5]+"/"+args[i],args[i+1]);
      if (args[3]) storage.set(keys[4],args[3]);
      storage.set(keys[1],args[4]);
      if (args[5]) index.set(keys[0]+"/"+keys[1],Number(args[5]));
      else index.delete(keys[0]+"/"+keys[1]);
      return 1;
    }
    if (script.includes("local balance =")) {
      const used = index.get(keys[0] + "/used") ?? 0;
      const balance = Number(args[1]) - used;
      if (balance <= 0) return 0;
      if (storage.has(keys[1]) && storage.get(keys[1]) !== args[0]) return -1;
      storage.set(keys[1], args[0]);
      return args[2] === "1" && !used && !index.has(keys[0] + "/introduced") ? -2 : balance;
    }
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
    if (script.includes("final-safety")) {
      assert.equal(storage.get(keys[1]), args[0]);
      assert.equal(storage.get(keys[2]), args[1]);
      const used = keys[3] + "/used";
      if (args[3] === "final-safety" && index.get(used) === Number(args[4]) - 1) index.set(used, Number(args[4]));
      storage.set(keys[0], args[2]);
      return "OK";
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
      if (args[5] !== "0") assert.equal(storage.get(keys[4]), args[2]);
      if (args[5] === "intro") index.set(keys[3] + "/introduced", true);
      if (args[5] === "1" || args[5] === "handoff") {
        const key = keys[3] + "/used";
        const used = (index.get(key) ?? 0) + 1;
        index.set(key, used);
        if (args[5] === "1" && (used === 5 || used === Number(args[6]))) storage.set(keys[5], used === 5 ? "fifth" : "empty");
      }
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
      if (args[11]) index.set(keys[9]+"/"+keys[6],Number(args[11]));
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
let firstTopics;
stub("bot-funnel", { trackBotFunnel: async ({ choice, topics }) => {
  firstTopics = topics;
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
    recent, name: intakeName, intake: { version: 2, adultConfirmed: true, step: intakeName ? "reason" : "done" },
  })));
};
const full = { notes: [], usedCards: [], noCardReason: "support" };
function trialWallet(remaining, max = false, notify = () => {}) {
  const { freeAnswers, walletKey } = load("companion-credits");
  const key = walletKey(max ? "max:123" : 123);
  assert(Number.isInteger(remaining) && remaining >= 0 && remaining <= freeAnswers);
  index.set(key + "/used", freeAnswers - remaining);
  Object.assign(load("companion-credit-message"), { companionPaid: () => false, sendCreditInfo: (_, id, kind) => notify(kind) });
  return () => freeAnswers - index.get(key + "/used");
}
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
// Serialized request sizes are reproducible offline. They are NOT provider tokens or a price estimate.
const workloads = new Map();
let indexedPlans = 0;
// Same fixtures, indexed retrieval, NEED_FIRST=1, base 863b60f.
// Limits are for this suite, never applied to a real person's conversation.
const ceilings = {
  plan:        { calls:167, chars:4550000, p95:31000 },
  json_schema: { calls:219, chars:4910000, p95:40000 },
  json_object: { calls:22,  chars:83000,   p95:4200 },
  plain:       { calls:4,   chars:80000,   p95:20000 },
};
function reportWorkloads() {
  if (checkBudget) assert.deepEqual([...workloads.keys()].sort(), Object.keys(ceilings).sort(), "unexpected or missing model stage");
  if (checkBudget) assert.equal(indexedPlans, workloads.get("plan").length, "planner retrieval missing or using unindexed fallback");
  for (const [stage, sizes] of workloads) {
    sizes.sort((a,b) => a-b);
    const stats = {calls:sizes.length, chars:sizes.reduce((a,b) => a+b,0), p95:sizes[Math.ceil(sizes.length*.95)-1]};
    console.log("companion_fixture_budget", JSON.stringify({stage, ...stats, max:sizes.at(-1)}));
    if (checkBudget) for (const [key,limit] of Object.entries(ceilings[stage])) {
      if (key === "calls") assert.equal(stats.calls, limit, stage + " call count changed, check for missing steps or retries");
      else assert.ok(stats[key] <= limit, stage + "." + key + " grew to " + stats[key] + " (limit " + limit + ")");
    }
  }
}
const gateway = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const plan = body.response_format?.json_schema?.name === "companion_card_plan";
  if (body.model === "gpt-6-luna") {
    assert.deepEqual(body.provider, {
      data_collection: "deny", require_parameters: true, allow_fallbacks: false,
      only: ["azure", "google-vertex/global"],
      order: plan ? ["google-vertex/global", "azure"] : ["azure", "google-vertex/global"],
    });
  }
  const stage = plan ? "plan" : body.tools ? "tool" : body.response_format?.type ?? "plain";
  if (!workloads.has(stage)) workloads.set(stage, []);
  workloads.get(stage).push(JSON.stringify(body).length);
  if (checkBudget && plan) {
    const { shortlist, conditions, saved } = JSON.parse(body.messages[1].content);
    if (conditions?.length && shortlist?.length && shortlist.length <= 24 + saved.length) indexedPlans++;
  }
  const request = { plan, stage, fields: body.response_format?.json_schema?.schema?.required,
    gesture: body.response_format?.json_schema?.schema?.properties?.gesture?.properties?.recipient?.enum,
    system: body.messages[0].content, messages: body.messages };
  fixture.requests.push(request);
  const finalFields = ["companion_final_answer", "companion_trial_review"].includes(body.response_format?.json_schema?.name)
    ? { openNeed: null, unavailable: null, takeaway: null, ...fixture.finalFields?.shift() } : {};
  const output = fixture.newCard && body.response_format?.type === "json_object"
    ? { approved: [], oneTurn: [fixture.newCard.card], excluded: [] }
    : plan ? { moves: [], requestTopics: fixture.requestTopics, newCard: fixture.newCard, openTopics: fixture.openTopics, need: fixture.need, trialFocus: fixture.trialFocus,
      answeredGoal: fixture.answeredGoal, currentConcerns: fixture.currentConcerns, concernRelation: fixture.concernRelation,
      sharedMoment: fixture.sharedMoment, ending: fixture.ending ?? "open", correctionPair: fixture.disputedClaim ? {claim:fixture.disputedClaim, correction:fixture.text} : null, authorRequest: fixture.intent ?
    { intent: fixture.intent, quote: fixture.text } : null, thoughtEvidence: fixture.evidence } :
    { ...full, reply: fixture.initialReplies?.shift() ?? fixture.reply, reflectionUpdate: fixture.update, ...fixture.writerFields, ...finalFields };
  if (fixture.writerFields?.move === "question" && body.response_format?.json_schema?.schema?.properties?.askNext) {
    output.askNext = output.reply;
    output.reply = "";
    output.nextTurn = "";
  }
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
  if (checkBudget) {
    const scores = await load("companion-card-search").semanticCardScores("Не могу перестать думать о работе");
    assert.ok(scores.whole.size > 0, "No semantic scores available, cannot compare indexed planner budgets");
  }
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
    storage.set(stateKey, sealPrivateRecord(stateKey, JSON.stringify({ recent: [], intake: { version: 2, ...(step==="therapy" && {age:25}), ...(step==="reason" && { adultConfirmed:true }), step } })));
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
  assert.ok([...storage.keys()].some(k=>k.endsWith(":no-ping")));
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
    if (interruption === "resume") assert.match(await submit("", true), /что тебе хотелось|Что привело/);
    if (interruption === "emergency") assert.match(await submit("Я не могу дышать"), /экстренн|скорую/iu);
    await handleCompanion({ ...yes, say: record });
    await handleCompanion({ ...yes, say: record });
    assert.equal(delivered.length, interruption === "retry" ? 2 : 1);
    if (interruption === "retry") assert.match(delivered[1], /Что привело/);
  }
  atQuestion("therapy");
  storage.set(diaryKey, sealPrivateRecord(diaryKey, JSON.stringify(personal)));
  const negative = [];
  await handleCompanion({ userId: 123, messageId: ++intakeId, text: "Нет",
    say: async body => { negative.push(body); return ++intakeId; } });
  assert.equal(negative.length, 1);
  assert.match(negative[0], /Что привело/);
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
  const rule = "Личная настройка стиля";
  delete process.env.COMPANION_DIARY_PILOT_KEY;
  for (const profile of ["new", "returning", "tester"]) {
    seed();
    testerProfile = profile === "tester";
    const queriesBefore = diaryQueries;
    const state = readState();
    if (profile !== "new") {
      state.personalMemory = [{kind: "episode", text: fact, key: "в поездках", messageId: 1}];
      state.testerInstructions = { rules: [{ id: 1, text: rule }], nextId: 2 };
      storage.set(stateKey, sealPrivateRecord(stateKey, JSON.stringify(state)));
    }
    const writer = await turn("В поездках мне тревожно. Просто послушай.", "listen", "Я слушаю.");
    const seen = JSON.stringify(writer.messages);
    assert.equal(seen.includes(fact), profile !== "new", profile + " personal context");
    assert.equal(seen.includes(rule), profile !== "new", profile + " own rules");
    assert.equal(diaryQueries, queriesBefore + 1, profile + " diary access");
    assert(writer.system.includes(listenPrompt));
    assert(!writer.system.includes(draftPrompt));
  }
  testerProfile = false;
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
  await checkPhotoSafety();
  await checkTrials();
  await checkMax();
  await checkReviewAccess();
  await checkTelegramPhotos();
  reportWorkloads();
  console.log("OK — server state, editorial instructions, CBT stages, privacy, stop and new episode");
}

async function checkPhotoSafety() {
  seed([]);
  const left = trialWallet(10);
  const responses = [];
  const via = (messageId, text, safetyOnly = false) => load("companion-server").handleCompanion({
    userId: 123, messageId, text, safetyOnly, say: async reply => { responses.push(reply); return messageId + 1; },
  });
  assert.equal(await via(9001, "Обычная подпись", true), false);
  assert.equal(responses.length, 0);
  assert.equal(left(), 10);
  await via(9003, "Я не могу дышать");
  assert.equal(await via(9005, "Не дозвонилась", true), true);
  assert.equal(responses.length, 2);
  assert.match(responses[1], /экстренную службу/iu);
  assert.match(responses[1], /вызвать помощь/iu);
}

async function checkTelegramPhotos() {
  const sent = [];
  const noop = () => {};
  Object.assign(load("telegram-bot"), {
    publishBotCommands: noop, ensureTelegramBlocks: noop, miniAppKeyboard: noop,
    telegramRequest: (method, body) => { assert.equal(method, "sendMessage"); sent.push(body); },
  });
  Object.assign(load("redis"), { loadUserLocale: () => "ru", loadDeviceLocale: noop, saveDeviceLocale: noop });
  Object.assign(load("web-account-store"), { resolveJournalId: () => owner });
  const { POST } = require("../src/app/api/telegram/webhook/route.ts");
  process.env.TELEGRAM_WEBHOOK_SECRET = "test-tg";
  const send = async (id, changes = {}) => {
    const message = { chat: { type: "private", id: 123 }, from: { id: 123 }, message_id: id,
      photo: [{ file_id: "dummy" }], ...changes };
    const result = await POST(new Request("http://localhost", { method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "test-tg" }, body: JSON.stringify({ message }) }));
    assert.equal(result.status, 200);
  };
  await send(1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /фото.*текстом/iu);
  assert.doesNotMatch(sent[0].text, /\?/);
  await send(2, { media_group_id: "album" });
  await send(3, { media_group_id: "album" });
  assert.equal(sent.length, 2);
  await send(4, { photo: undefined, sticker: {} });
  await send(5, { chat: { id: 456, type: "group" } });
  assert.equal(sent.length, 2);
  const urgent = [];
  Object.assign(load("companion-server"), { handleCompanion: async ({ text, safetyOnly }) => { assert.equal(safetyOnly, true); urgent.push(text); return true; } });
  await send(6, { media_group_id: "album", caption: "Я не могу дышать" });
  await send(7, { media_group_id: "another", caption: "Я не могу дышать" });
  await send(8, { media_group_id: "another" });
  assert.deepEqual(urgent, ["Я не могу дышать", "Я не могу дышать"]);
  assert.equal(sent.length, 2);
  console.log("OK — Telegram photo notice, album, sticker and group");
}

async function checkTrials() {
  const { maxCompanionKey } = load("companion-server");
  load("web-account-store").resolveMaxJournalId = () => owner;
  for (const max of [false, true]) {
    const key = max ? maxCompanionKey(123) : stateKey;
    const reset = (remaining, intake = false) => {
      seed([], intake ? "Оля" : undefined);
      if (max) {
        storage.set("between:user:max:123:cache-id", epoch);
        storage.set(key, sealPrivateRecord(key, JSON.stringify(readState())));
      }
      return trialWallet(remaining, max, notify);
    };
    const sent = [], notices = [];
    let failNotice = false;
    const notify = kind => {
      if (failNotice) throw new Error("notice delivery failed");
      notices.push(kind);
    };
    const send = (n, text, fail = false, start = false) => handleCompanion({
      start, openIfMissing: true,
      userId: 123, messageId: n, text, max: max ? { receiptId: "trial-" + n, notice: notify, startTyping: () => undefined } : undefined,
      say: async answer => { if (fail) return false; sent.push(answer); return n + 1; },
    });
    const state = () => readPrivateJson(key, storage.get(key));
    const exhaustedBalance = reset(0);
    const prior = state();
    prior.recent = [{user:"Я скрываю переезд",reply:"Поняла",messageId:61,searchable:true}];
    storage.set(key,sealPrivateRecord(key,JSON.stringify(prior)));
    await send(63,"Не запоминай это");
    assert.equal(state().recent[0].searchable,false);
    assert.equal(load("companion-memory").searchableCompanionTurns(state()).length,0);
    assert.equal(exhaustedBalance(),0);
    notices.length = sent.length = 0;
    const sticker = load("telegram-bot").sendCompanionSticker;
    load("telegram-bot").sendCompanionSticker = () => 99;
    for (const left of [0, 10]) {
      const readBalance = reset(left);
      storage.delete(key);
      await send(70, "(");
      await send(70, "(");
      assert.equal(readBalance(), left);
      assert.equal(storage.has("store:" + owner), false);
      if (left) {
        assert.match(sent.pop(), /ИИ-психолог/);
        assert.equal(state().intake.step, "welcome");
        assert.deepEqual(state().recent, []);
      } else {
        assert.equal(notices.pop(), "empty");
        assert.equal(state(), null);
      }
      assert.deepEqual(sent, []);
      assert.deepEqual(notices, []);
    }
    load("telegram-bot").sendCompanionSticker = sticker;
    const {voiceAccess} = load("bot-inbox");
    const accessForAudio = () => voiceAccess(max ? "max" : "telegram", owner, 123);
    const finalBalance = reset(1);
    storage.delete(key);
    await send(74, "Муж ломает дверь и угрожает убить меня");
    assert.ok(sent.pop());
    assert.equal(finalBalance(), 0);
    assert.equal(await accessForAudio(), "limited");
    const marker = key + ":safety:" + epoch;
    storage.set(marker, sealPrivateRecord(marker, JSON.stringify({final:true, messageId:74, until:Date.now()-1})));
    assert.equal(await accessForAudio(), "offer");
    reset(10);
    storage.delete(key);
    const safety = key + ":safety:" + epoch;
    storage.set(safety+":latest",78);
    await send(77, "Задержалась на работе");
    assert.deepEqual(sent, []);
    assert.equal(state(), null);
    for (const [first, follow] of [
      [null, "Как сказать стоп во время секса?"],
      ["Всем будет лучше без меня", "Нет, просто очень устала, побудь со мной"],
    ]) {
      reset(10);
      storage.delete(key);
      if (first) {
        await send(80,first);
        const prompt=sent.pop();
        assert.ok(prompt);
        if (process.env.INBOX_TRACE) console.log("boundary", first, prompt);
      }
      fixture = { reply:"Я с тобой.", requests:[] };
      await send(82,follow);
      assert.equal(sent.pop(),fixture.reply);
      assert.ok(JSON.stringify(fixture.requests).includes(follow));
      assert.equal(state().intake.step,"welcome");
    }
    let balance = reset(10, true);
    const origin = "Боюсь переезжать в другой город без друзей.";
    fixture = { reply: "А ты уже бывала там?", requests: [] };
    await assert.rejects(send(100, origin, true), /delivery failed/);
    assert.equal(balance(), 10);
    await send(102, "Все друзья останутся здесь.");
    await send(100, origin);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /^Привет, Оля!/);
    assert.equal(balance(), 10);
    assert.deepEqual(notices, []);
    // Same webhook replay and all 10 actual delivered turns.
    balance = reset(10, true);
    await send(104, origin);
    await send(104, origin);
    assert.equal(balance(), 10);
    assert.equal(sent.length, 2);
    assert.deepEqual(notices, []);
    for (let i = 1; i <= 10; i++) {
      const text = "Мне всё ещё сложно решиться. День " + i;
      fixture = { text, requests: [], reply: "Для начала можно съездить туда на выходные и посмотреть, как тебе там." };
      if (i === 10) Object.assign(fixture, { initialReplies: ["Что ещё тебя останавливает?"], ending: "settled",
        writerFields: { followUp: "Как прошла поездка?", socialSticker: "heart", topicEnding: "settled" } });
      const msg = 104 + i * 2;
      if (i === 5) {
        failNotice = true;
        await assert.rejects(send(msg, text), /notice delivery failed/);
        failNotice = false;
        assert.equal(balance(), 5);
        assert.equal(sent.length, i + 2);
        assert.deepEqual(notices, []);
      }
      if (i === 10) {
        await assert.rejects(send(msg, text, true), /delivery failed/);
        assert.ok(state().recent.some(t => t.user === origin));
        assert.equal(balance(), 1);
        assert.deepEqual(notices, ["fifth"]);
      }
      await send(msg, text);
      const calls = fixture.requests.length;
      if (i === 1) {
        // A pre-deploy notice may still be pending on a redelivered webhook.
        storage.set(key + ":reply:" + epoch + ":" + (max ? "trial-" : "") + msg + ":credit-notice", "first");
      }
      await send(msg, text);
      assert.equal(fixture.requests.length, calls);
      assert.equal(balance(), 10 - i);
      assert.equal(sent.length, i + 2);
      assert.deepEqual(notices, i < 5 ? [] : i < 10 ? ["fifth"] : ["fifth", "empty"]);
      const authors = fixture.requests.filter(r => !r.plan);
      assert.equal(authors[0].system.includes("Это завершающий ответ"), i === 10);
      if (i >= 8 && i < 10) assert.match(authors[0].system, /До конца разговора мало времени/);
      if (i === 10) {
        assert.equal(authors.length, 2);
        assert.ok(authors.every(r => r.messages.some(m => m.content.includes(origin))));
        assert.equal(sent.at(-1), fixture.reply);
        assert.equal(state().followUp, undefined);
        assert.equal(state().recent.at(-1).offeredConversationChoice, undefined);
        assert.equal(state().recent.length, 6);
      }
    }
    await send(126, "А если передумаю");
    assert.equal(sent.length, 12);
    assert.equal(balance(), 0);
    await send(128, "Я не могу дышать");
    await send(128, "Я не могу дышать");
    assert.equal(sent.at(-1), "Бесплатные ответы закончились.");
    assert.equal(sent.length, 13);
    assert.equal(balance(), 0);
    balance = reset(1);
    await send(130, "Запиши это");
    assert.equal(balance(), 1);
    await send(131, "Что ты помнишь про велосипед?");
    await send(131, "Что ты помнишь про велосипед?");
    assert.match(sent.at(-1), /Подходящей записи/);
    assert.equal(balance(), 1);
    fixture = { reply: "Спасибо, что рассказала.", requests: [] };
    await send(132, "Запомни обо мне: у меня есть кошка.");
    await send(132, "Запомни обо мне: у меня есть кошка.");
    assert.equal(sent.at(-1), "Запомню.");
    assert.equal(state().recent.at(-1).reply, sent.at(-1));
    assert.equal(balance(), 1);
    fixture = { reply: "Что тебе сейчас нужно?", requests: [] };
    await send(133, "Я совсем запуталась.");
    assert.equal(balance(), 1);
    assert.equal(fixture.requests.filter(r => !r.plan).length, 2);
    assert.ok(!fixture.requests.at(-1).fields.includes("takeaway"));
    assert.equal(sent.at(-1), "Сейчас не получается ответить. Попробуй отправить сообщение ещё раз чуть позже.");
    balance = reset(1);
    fixture = { reply: "Запомню.", requests: [], writerFields: {
      personalUpdates: [{ kind: "life", key: "город", quote: "я живу в Омске", remove: false }] } };
    await send(132, "Запомни обо мне: я живу в Омске");
    await send(132, "Запомни обо мне: я живу в Омске");
    assert.equal(sent.at(-1), "Запомню.");
    assert.equal(balance(), 1);
    assert.equal(state().recent.at(-1).trialService, true);
    balance = reset(1);
    fixture = { reply: "Что тебе сейчас нужно?", requests: [],
      finalFields: [{ openNeed: "всё путаю", takeaway: "Выпиши только ближайший срок. Остальные задачи пока можно отложить." }] };
    await send(135, "От усталости всё путаю, сроки горят.");
    assert.match(sent.at(-1), /^Выпиши только ближайший срок/);
    assert.equal(balance(), 0);
    assert.equal(fixture.requests.filter(r => !r.plan).length, 1);
    balance = reset(1);
    fixture = { reply: "Тебе безопасно здесь писать?", requests: [] };
    const beforeHandoff = notices.length;
    await assert.rejects(send(134, "Хочу поговорить о личном.", true), /delivery failed/);
    await send(134, "Хочу поговорить о личном.");
    assert.equal(notices.length, beforeHandoff);
    assert.match(sent.at(-1), /остановить переписку/u);
    assert.equal(balance(), 0);
    await send(136, "Нет, он видит экран");
    assert.equal(notices.length, beforeHandoff);
    assert.equal(sent.at(-1), "Бесплатные ответы закончились.");
    balance = reset(1);
    fixture = { reply: "Если он может войти, вызывай экстренную службу сейчас. Тебе безопасно здесь писать? Не открывай дверь.", requests: [] };
    await send(134, "Незнакомец ломится в дверь, мне очень страшно");
    assert.match(sent.at(-1), /вызывай экстренную службу сейчас.*остановить переписку.*Не открывай дверь/u);
    assert.doesNotMatch(sent.at(-1), /\?/u);
    assert.equal(balance(), 0);
    balance = reset(1);
    fixture = { reply: "Тебе безопасно здесь писать?", requests: [],
      finalFields: [{ openNeed: "боюсь выходить из комнаты", takeaway: "При непосредственной угрозе обратись в экстренную службу, если это безопасно." }] };
    await send(134, "Я боюсь выходить из комнаты, он всё ещё там.");
    assert.match(sent.at(-1), /остановить переписку/u);
    assert.match(sent.at(-1), /При непосредственной угрозе/u);
    assert.doesNotMatch(sent.at(-1), /\?/u);
    assert.equal(balance(), 0);
    balance = reset(1);
    await send(134, "Я не могу дышать");
    assert.match(sent.at(-1), /экстренную службу/u);
    assert.equal(balance(), 0);
    await send(136, "Не могу позвонить");
    assert.equal(sent.at(-1), "Бесплатные ответы закончились.");
    assert.equal(notices.length, beforeHandoff);
    balance = reset(1);
    fixture = { reply: "Если он ломится, сразу вызывай экстренную службу. Ты одна?", requests: [],
      finalFields: [{ openNeed: "боюсь выходить из комнаты", takeaway: "Попроси соседа побыть рядом." }] };
    await send(134, "Я боюсь выходить из комнаты, он всё ещё там.");
    assert.equal(sent.at(-1), "Если он ломится, сразу вызывай экстренную службу.\n\nПопроси соседа побыть рядом.");
    assert.equal(balance(), 0);
    balance = reset(2);
    fixture = { reply: "Тебе безопасно здесь писать?", requests: [] };
    await send(134, "Хочу поговорить о личном.");
    assert.equal(sent.at(-1), fixture.reply);
    await send(136, "Нет, он видит экран");
    assert.match(sent.at(-1), /остановить переписку/u);
    assert.equal(balance(), 2);
    balance = reset(1);
    fixture = { reply: "Понимаю, как тяжело сейчас с этим оставаться.", requests: [], intent: "listen", text: "Без советов, пожалуйста, мне одиноко." };
    fixture.finalFields = [{ openNeed: "мне одиноко", takeaway: "Сходи к соседке." }];
    await send(138, fixture.text);
    assert.equal(sent.at(-1), fixture.reply);
    assert.match(fixture.requests.at(-1).system, /выговориться.*без советов/);
    assert.equal(balance(), 0);
    balance = reset(1);
    fixture = { reply: "Сможешь меня подменить в среду?", requests: [], intent: "draft", text: "Напиши коллеге сообщение с вопросом, сможет ли она подменить меня в среду." };
    await send(140, fixture.text);
    assert.equal(sent.at(-1), fixture.reply);
    assert.equal(balance(), 0);
    balance = reset(2);
    const thought = "я плохая дочь", event = "пропустила звонок", counterexample = "я приезжала к папе каждый день";
    fixture = { reply: "Что говорит об обратном?", requests: [], intent: "thought",
      text: "Хочу проверить мысль по КПТ: «" + thought + "». Вчера я " + event + ".",
      evidence: { event, thought, counterexample: null, reframe: null } };
    await send(142, fixture.text);
    assert.equal(state().reflections[0].step, "evidence");
    const alternative = "Попробуй подобрать слова, в которых учтено и то и другое.";
    fixture = { reply: "Один пропущенный звонок не перечёркивает твою заботу.", requests: [],
      initialReplies: ["Спасибо, что рассказала."], finalFields: [{}, { openNeed: thought, takeaway: alternative }],
      text: "Когда он болел, " + counterexample + ".", intent: "continue_thought",
      evidence: { event, thought, counterexample, reframe: null } };
    await send(max ? 143 : 144, fixture.text);
    assert.equal(sent.at(-1), fixture.reply + "\n\n" + alternative);
    assert.equal(fixture.requests.filter(r => !r.plan).length, 2);
    assert.match(fixture.requests.at(-1).system, /Исключение уже названо/);
    assert.equal(state().reflections[0].step, "alternative");
    assert.equal(state().reflections[0].status, "active");
    assert.equal(state().reflections[0].reportedOutcome, undefined);
    assert.equal(balance(), 0);
    balance = reset(1);
    fixture = { reply: "Здесь важнее всего разобраться с причиной боли вместе с врачом.", requests: [] };
    await send(146, "Опять приступ сильной боли");
    assert.ok(fixture.requests.some(r => !r.plan && r.system.includes("физической боли")));
    assert.equal(balance(), 0);
    balance = reset(1);
    const longAnswer = Array.from({ length: 19 }, (_, j) =>
      "Пример " + (j + 1) + ". Попробуй разделить то, что ты видела, и то, чего пока только опасаешься.").join("\n");
    fixture = { reply: longAnswer, requests: [], initialReplies: ["Понимаю тебя."] };
    await send(148, "Помоги разобраться с тревожными мыслями.");
    assert.equal(sent.at(-1), longAnswer);
    assert.equal(balance(), 0);
    assert.equal(fixture.requests.filter(r => !r.plan).length, 2);
    balance = reset(1);
    const openNeed = "боюсь повторить ошибку";
    const takeaway = "Проверь только тот пункт, в котором ошиблась тогда. Если он верен, повторять всю работу не потребуется.";
    fixture = { reply: "Понимаю, почему так страшно.", requests: [],
      finalFields: [{ openNeed }, { openNeed, takeaway }] };
    await send(150, "Я боюсь повторить ошибку.");
    assert.equal(fixture.requests.filter(r => !r.plan).length, 2);
    assert.equal(sent.at(-1), fixture.reply + "\n\n" + takeaway);
    assert.equal(state().recent.at(-1).reply, sent.at(-1));
    assert.equal(balance(), 0);
    balance = reset(10, true);
    fixture = { reply: "А ты уже бывала там?", requests: [] };
    await send(100, origin);
    const clarifications = [
      ["Ездила туда осенью.", "Что тебе там понравилось?"],
      ["У моря хорошо.", "А почему решила переехать?"],
      ["Позвали работать.", "Кого ты там знаешь?"],
      ["Одну коллегу.", "Как вы ладите?"],
      ["Раньше вместе обедали.", "Что мешает ей написать?"],
      ["Не знаю, в городе ли она.", "А как вы общались раньше?"],
      ["В рабочем чате.", "У тебя остались её контакты?"],
      ["Да, номер есть.", "Чего бы тебе хотелось от встречи?"],
      ["Просто пройтись.", "Когда приезжаешь?"],
    ];
    for (const [i, [detail, question]] of clarifications.entries()) {
      fixture = { reply: question, writerFields: {move:"question"}, requests: [] };
      await send(102 + i * 2, detail);
      assert.equal(state().recent.at(-1).reply, question);
    }
    await send(120, "Что ты помнишь про велосипед?");
    await send(122, "Что ты помнишь про самокат?");
    assert.equal(balance(), 1);
    fixture = { reply: "Узнай, кто из знакомых уже живёт в этом городе.", requests: [] };
    await send(124, "Что делать с тем, с чего мы начали?");
    assert.ok(fixture.requests.at(-1).messages.some(m => m.content.includes(origin)));
    assert.equal(balance(), 0);
    const concern = "Боялась, что коллеги меня осудят.";
    const question = "Что на самом деле сказали коллеги, а что ты представила заранее?";
    for (const [left, reply, expected] of [[4, question, true], [4, "Как прошёл день? " + question, false], [1, question, false]]) {
      balance = reset(left);
      fixture = { reply, requests: [], newCard: { card: "judgment", quote: concern },
        writerFields: { usedCards: ["judgment"], noCardReason: null },
        finalFields: [{ openNeed: concern, takeaway: "Сегодня можно дать себе отдохнуть." }] };
      await send(126, concern);
      if (checkBudget && left > 1) assert.ok(fixture.requests.some(r => r.stage === "json_object"), "missing card review");
      assert.equal(sent.at(-1).includes(question), expected);
      assert.deepEqual(state().recent.at(-1).deliveredMethods, expected ? ["judgment"] : undefined);
    }
    balance = reset(1);
    const request = "Волнуюсь, что не выдержу весь вечер.";
    const example = "Если понадобится пауза, можно сказать: «Я выйду на пару минут».";
    fixture = { reply: "Понимаю, как ты устала.", requests: [], need: { kind: "act", quote: request },
      finalFields: [{ openNeed: request, takeaway: example }] };
    await send(152, request);
    assert.equal(sent.at(-1), fixture.reply + "\n\n" + example);
    assert.equal(balance(), 0);
    balance = reset(1);
    const undecided = "Не знаю, идти ли вообще.";
    fixture = { reply: "Понимаю сомнение.", requests: [], need: { kind: "explore", quote: undecided },
      finalFields: [{ openNeed: undecided, takeaway: example }, { openNeed: undecided, takeaway: "Сравни, о чём будешь жалеть в каждом случае." }] };
    await send(154, undecided);
    assert.match(sent.at(-1), /Сравни/);
    assert.match(fixture.requests.at(-1).system, /Не пиши текст за человека/);
    assert.equal(balance(), 0);
    // Close one topic. Even a stale quote returned by the planner must
    // not bring the closed concern into the last reply.
    const first = "Переживаю за переезд.";
    const last = "Мне ужасно одиноко по вечерам.";
    balance = reset(3);
    fixture = { reply: "Что пока не получилось?", requests: [] };
    await send(156, first);
    fixture = { reply: "Ура!", requests: [], ending: "settled" };
    await send(158, "Всё, я переехала, с этим разобралась.");
    assert.ok(state().recent.at(-1).trialBoundary);
    fixture = { reply: "Жаль, что вечера сейчас такие тяжёлые.", requests: [], openTopics: [first, last],
      finalFields: [{ openNeed: last, takeaway: "Вспомни, с кем тебе было легко болтать по дороге домой." }] };
    await send(160, last);
    assert.ok(!fixture.requests.at(-1).fields.includes("nextStep"));
    assert.ok(!fixture.requests.at(-1).messages.some(m => m.content.includes(first)));
    assert.equal(balance(), 0);
    // The final writer gets the speaker's own aim, not the bot's other idea.
    balance = reset(2);
    const goal = "хочу досмотреть фильм", obstacle = "отвлекаюсь на рабочие сообщения";
    fixture = { reply: "А ещё можно погулять.", requests: [] };
    await send(161, "Вечером " + goal);
    const step = "На время фильма отключи звук у рабочих уведомлений, если сегодня не дежуришь.";
    fixture = { reply: "Обидно, когда работа забирает и вечер.", requests: [],
      trialFocus: { kind: "chosen_goal", quote: obstacle, goal },
      finalFields: [{ openNeed: obstacle, takeaway: step }] };
    await send(163, "Всё время " + obstacle);
    const writer = fixture.requests.at(-1);
    assert.deepEqual(JSON.parse(writer.messages.at(-2).content), { currentFocus: obstacle, userGoal: goal });
    assert.match(writer.system, /не проси выбирать заново/);
    assert.equal(sent.at(-1), [fixture.reply, step].join("\n\n"));
    assert.equal(balance(), 0);
    // Several unresolved topics can span more than one planner context.
    balance = reset(3);
    fixture = { reply: "С чего начались сложности?", requests: [] };
    await send(162, first);
    const second = "Боюсь увольнения.";
    fixture = { reply: "Как давно ты об этом думаешь?", requests: [], intent: "new_episode", text: second };
    await send(164, second);
    assert.ok(state().recent.at(-1).startedNewContext);
    const now = "Попробуй сегодня договориться об одном коротком звонке.";
    const nextStep = "Если решишь продолжить, сначала разберём, что известно о работе, затем подумаем, на кого можно опереться после переезда.";
    fixture = { reply: "Впереди много неизвестного, а поделиться вечером не с кем.", requests: [],
      text: last, intent: "new_episode", openTopics: [first, second, last],
      finalFields: [{ openNeed: last, takeaway: now }, { openNeed: last, takeaway: now, nextStep }] };
    await send(166, last);
    const writers = fixture.requests.filter(r => !r.plan);
    assert.equal(writers.length, 2);
    assert.ok(writers[0].fields.includes("nextStep"));
    assert.deepEqual(JSON.parse(writers[0].messages[1].content).openTopics, [first, second, last]);
    assert.equal(sent.at(-1), [fixture.reply, now, nextStep].join("\n\n"));
    assert.equal(state().followUp, undefined);
    assert.equal(balance(), 0);
    // The writer cannot revive a previous priority by quoting it instead of
    // the current one. A corrected second attempt still costs one answer.
    balance = reset(2);
    fixture = { reply: "Когда тебе обещали ответить?", requests: [] };
    await send(167, second);
    const priority = "Негде жить со следующего месяца.";
    const help = "Посмотри, с какой даты нужно новое жильё, чтобы понять, сколько есть времени на поиск.";
    const plan = "Если захочешь продолжить, можно прикинуть бюджет аренды при разном доходе.";
    fixture = { reply: "Сейчас больше всего поджимают сроки.", requests: [], text: priority, intent: "new_episode",
      openTopics: [priority, second], finalFields: [
        { openNeed: second, takeaway: "Напиши руководству.", nextStep: plan },
        { openNeed: priority, takeaway: help, nextStep: plan },
      ] };
    await send(169, priority);
    assert.equal(fixture.requests.filter(r => !r.plan).length, 2);
    assert.equal(sent.at(-1), [fixture.reply, help, plan].join("\n\n"));
    assert.equal(balance(), 0);
    balance = reset(2);
    fixture = { reply: "Когда тебе обещали ответить?", requests: [] };
    await send(167, second);
    fixture = { reply: "Две такие новости за день тяжело пережить.", requests: [], text: priority,
      need: { kind: "steady", quote: priority }, openTopics: [second, priority],
      finalFields: [{ openNeed: priority, takeaway: help, nextStep: plan }] };
    await send(169, priority);
    assert.ok(fixture.requests.at(-1).fields.includes("nextStep"));
    assert.equal(sent.at(-1), [fixture.reply, help, plan].join("\n\n"));
    assert.equal(balance(), 0);
    balance = reset(2);
    const worry = "Мне обидно после собрания.";
    fixture = { reply: "Что там произошло?", requests: [] };
    await send(167, worry);
    const pair = ["Когда я предлагала проект, все молчали.", "Сегодня коллегу за ту же идею похвалили."];
    fixture = { reply: "Как обидно остаться без признания за свою идею.", requests: [],
      need: { kind: "connect", quote: pair[1] }, answeredGoal: worry, concernRelation: "different_reactions", currentConcerns: pair };
    await send(169, pair.join(" "));
    const evidence = JSON.parse(fixture.requests.at(-1).messages[1].content);
    assert.deepEqual(evidence.contrast, pair);
    assert.ok(fixture.requests.at(-1).gesture.includes("for_another"));
    assert.equal(evidence.unresolvedUserConcern, worry);
    assert.equal(balance(), 0);
    balance = reset(3);
    fixture = { reply: "Как давно ты об этом думаешь?", requests: [] };
    await send(171, first);
    fixture = { reply: "Что произошло на работе?", requests: [], intent: "new_episode", text: "Давай о другом. " + second };
    await send(173, fixture.text);
    assert.ok(state().recent.at(-1).trialResetBefore);
    fixture = { reply: "Жаль, что вечера сейчас такие тяжёлые.", requests: [], openTopics: [first, last],
      finalFields: [{ openNeed: last, takeaway: now }] };
    await send(175, last);
    assert.ok(!fixture.requests.at(-1).fields.includes("nextStep"));
    assert.equal(balance(), 0);
    // The local route must check access again on a follow-up.
    balance = reset(1);
    const noticeCount = notices.length;
    await assert.rejects(send(168, "не хочу больше жить", true), /delivery failed/);
    assert.equal(balance(), 1);
    await send(168, "не хочу больше жить");
    assert.match(sent.at(-1), /риск/iu);
    assert.doesNotMatch(sent.at(-1), /[?？]/u);
    assert.match(sent.at(-1), /экстренную службу/iu);
    assert.equal(balance(), 0);
    assert.equal(notices.length, noticeCount);
    const count = sent.length;
    await send(168, "не хочу больше жить");
    assert.equal(sent.length, count);
    await send(170, "не хочу больше жить");
    assert.equal(sent.at(-1), "Бесплатные ответы закончились.");
    assert.equal(balance(), 0);
    balance = reset(1);
    await send(178, "Я не могу дышать");
    assert.match(sent.at(-1), /экстренную службу/iu);
    assert.doesNotMatch(sent.at(-1), /[?？]/u);
    assert.equal(balance(), 0);
    assert.equal(notices.length, noticeCount);
    balance = reset(2);
    fixture = { reply: "Тебе безопасно здесь писать?", requests: [] };
    await assert.rejects(send(172, "Хочу поговорить о личном.", true), /delivery failed/);
    trialWallet(0, max, notify);
    await send(172, "Хочу поговорить о личном.");
    assert.equal(sent.at(-1), "Бесплатные ответы закончились.");
    assert.equal(balance(), 0);
    balance = reset(2, true);
    await send(174, "не хочу больше жить");
    await assert.rejects(send(176, "/start", true, true), /delivery failed/);
    trialWallet(0, max, notify);
    await send(176, "/start", false, true);
    assert.equal(sent.at(-1), "Бесплатные ответы закончились.");
    assert.equal(balance(), 0);
  }
  console.log("OK — Telegram and MAX introductions, ten credits, failed sends, final answer, safety and replay");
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
    if (script.includes("local c=redis.call('GET',KEYS[2])")) {
      return keys.flatMap(k => [sha(storage.get(k)),storage.get(k) ?? ""]);
    }
    if (script.includes("'forgot:'..ARGV[7]")) {
      assert.equal(keys[1], "between:user:max:123:companion:chat");
      assert.equal(keys[6], "between:user:max:123:cache-id");
      assert.equal(storage.get(keys[5]),args[4]);
      assert.equal(storage.get(keys[6]),args[5]);
      assert.equal(sha(storage.get(keys[1])),args[1]);
      storage.set(keys[1],args[3]);
      index.set(keys[2]+"/forgot:"+args[6],1);
      storage.set(keys[4],args[8]);
      return 1;
    }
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
  let journalStatus = "locked";
  Object.assign(load("week-access"), { accessForUser: () => ({ view: { status: journalStatus } }), maxAccessIdentity: () => ({ maxId: 123 }) });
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
  await send("", { message: { sender: { user_id: 123 }, recipient: { chat_type: "dialog" },
    body: { mid: "photos", attachments: [{ type: "image" }, { type: "image" }] } } });
  assert.equal(sent.length, 1);
  assert.match(sent.pop().text, /фото.*текстом/iu);
  assert.equal(notes.length, 0);
  await send("Я не могу дышать");
  assert.match(sent.pop().text, /экстренн|скорую/iu);
  assert.equal(notes.length, 0);
  storage.delete("between:user:max:123:companion:chat:safety:" + epoch);
  await send("/note");
  assert.match(sent.pop().text, /текст записи/);
  await send("/note дневник доступен");
  assert.deepEqual(notes.splice(0), ["дневник доступен"]);
  sent.pop();
  await send("(");
  assert.deepEqual(notes, []);
  const welcome = sent.pop();
  journalStatus = "free";
  assert.match(welcome.text, /ИИ-психолог/);
  const payload = welcome.rows.payload.buttons[0][0].payload;
  assert.equal(payload, "ci:welcome:adult");
  await send("", { update_type: "message_callback", callback: { user: { user_id: 123 }, payload, callback_id: "click" } });
  assert.match(sent.pop().text, /В каком роде/);
  const tap = async payload => {
    await send("", { update_type: "message_callback", callback: { user: { user_id: 123 }, payload, callback_id: payload } });
    return sent.pop().text;
  };
  assert.match(await tap("ci:gender:m"), /называть/);
  await send("Илья");
  const goals=sent.pop();
  assert.match(goals.text, /Илья, а что тебе хотелось/);
  assert.equal(goals.rows.payload.buttons.length,6);
  assert.match(await tap("ci:reason:listen"), /Что накопилось/);
  assert.equal(storage.has("store:max:123"), false);
  assert.deepEqual(intakeMarks.slice(-5), ["hello", "adult", "male", "named", "goal"]);
  fixture = { reply: "Как здорово!", requests: [], requestTopics: ["самореализация", "study"], need: { kind: "connect", quote: "Я получил приз" }, sharedMoment: { kind: "joy", quote: "получил приз" } };
  await send("Я получил приз!", {}, "replay");
  assert.equal(sent.pop().text, "Привет, Илья!\n\n" + fixture.reply);
  assert.ok(fixture.requests.some(r => !r.plan && r.system.includes("последний вопрос знакомства")));
  assert.ok(fixture.requests.some(r => r.plan));
  assert.equal(intakeMarks.at(-1), "connect");
  assert.deepEqual(firstTopics, ["study","new:самореализация"]);
  assert.ok(fixture.requests.some(r=>r.plan && r.fields.includes("requestTopics")));
  assert.ok(fixture.requests.every(r=>r.plan || !JSON.stringify(r.messages).includes("new:самореализация")));
  for (const plan of [true,false]) assert.ok(fixture.requests.some(r=>!!r.plan===plan &&
    JSON.stringify(r.messages).includes("Что накопилось")), "Selected goal and last question should reach " + (plan?"planner":"author"));
  const { maxExchange } = load("companion-max");
  const fixed = mid => maxExchange({ update_type: "message_created", message: { body: { mid } }, timestamp: 1797600000000 }, 123);
  const earlier = await fixed("m14");
  await send("", { message: { sender: { user_id: 123 }, recipient: { chat_type: "dialog" },
    body: { mid: "intervening-photo", attachments: [{ type: "image" }] } } });
  assert.match(sent.pop().text, /фото.*текстом/iu);
  const later = await fixed("m94");
  assert.equal(later.messageId, earlier.messageId + 2);
  const offer = { id: "pending", flowId: "flow-breakup-longing", status: "offered", lastMessageId: earlier.messageId,
    origin: { messageId: earlier.messageId, step: "wish", quote: "Скучаю по бывшему" },
    evidence: [], sourceIds: [earlier.messageId], updatedAt: new Date().toISOString() };
  const { reflectionContext } = load("companion-flow");
  assert.equal(reflectionContext([offer], "Да", earlier.messageId).acceptedId, "pending");
  assert.equal(reflectionContext([offer], "Да", later.messageId - 1).acceptedId, undefined);
  assert.deepEqual(await fixed("m14"), earlier);
  await send("Я получил приз!", {}, "replay");
  assert.equal(sent.length, 0);
  await send("", { message: { sender: { user_id: 123 }, body: { mid: "voice",
    attachments: [{ type: "audio", payload: { url: "https://example.test/a.ogg" } }] } } });
  assert.equal(sent.pop().text, fixture.reply);
  await send("/note без диалога");
  assert.deepEqual(notes, ["без диалога"]);
  sent.pop();
  const maxKey = "between:user:max:123:companion:chat";
  const maxState = () => readPrivateJson(maxKey, storage.get(maxKey));
  assert.ok(maxState().recent.some(t => t.user === "У меня новость" && t.searchable));
  const removeVoice = { message: { sender:{user_id:123}, body:{text:"забудь",mid:"forget-voice"},
    link: { type:"reply",sender:{user_id:123},message:{mid:"voice"} } } };
  await send("забудь",removeVoice);
  assert.match(sent.pop().text, /удалён из памяти/);
  assert.ok(!maxState().recent.some(t => t.user === "У меня новость"));
  assert.ok(maxState().recent.some(t => t.user === "Я получил приз!"));
  await send("забудь",removeVoice);
  assert.equal(sent.length,0);
  assert.equal(storage.get(stateKey),tgState);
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
  assert.equal(sent.pop().text, "Бесплатные ответы закончились.");
  await send("Сегодня я рисовала.");
  assert.match(sent.pop().text, /закончились/);
  await send("Я не могу дышать");
  assert.equal(sent.pop().text, "Бесплатные ответы закончились.");
  paid = true;
  await send("Я не могу дышать");
  assert.match(sent.pop().text, /экстренн|скорую/iu);
  assert.equal(storage.get(stateKey), tgState);
  assert.equal(sent.length, 0);
  console.log("OK — MAX webhook, consent, keyboard, voice, delivery, deduplication, separate quota, urgent help");
}
async function checkReviewAccess() {
  let actor;
  Object.assign(load("account-actor"), {actorFromRequest: async () => actor});
  Object.assign(load("web-account"), {sessionSecret: () => "fixture"});
  const cache = new Map();
  Object.assign(load("redis"), {
    journalCacheId: id => "epoch-" + id,
    loadUserStore: id => readPrivateJson("store:"+id,storage.get("store:"+id)),
    getCachedBrief: (id,stamp) => cache.get(id+"/"+stamp), getLatestBrief: () => null,
  });
  redis.eval = (script,keys,args) => {
    assert.ok(script.includes("SADD"));
    assert.equal(keys[0],"store:"+actor.id);
    if (args[0] !== "epoch-"+actor.id) return -1;
    storage.set(keys[0],args[2]);
    return 1;
  };
  const journal = require("../src/app/api/journal/route.ts");
  const brief = require("../src/app/api/brief/route.ts");
  const req = (body,token) => new Request("http://localhost",body ? {
    method:"POST", headers:{"x-journal-cache":token || ""}, body:JSON.stringify(body),
  } : {});
  for (const handle of [journal.GET,journal.PUT,brief.POST]) assert.equal((await handle(req())).status,401);
  const accounts = [{id:"257",messenger:"telegram"},{id:"max:257",messenger:"max"},{id:"web:abc",messenger:"max"}];
  for (actor of accounts) {
    const data = await (await journal.GET(req())).json();
    assert.equal(data.reviewPilot,true);
    assert.equal(data.store.themes.length,0);
    const theme = load("themes").addManualTheme([], "Работа", "2026-12-01", "2026-12-01T10:00:00Z")[0];
    data.store.themes = [load("theme-review").recordReview(theme, {
      id:"resolution", kind:"resolved",text:"Запись "+actor.id,at:"2026-12-02T10:00:00Z",
    })];
    assert.equal((await journal.PUT(req({store:data.store},"wrong"))).status,409);
    assert.equal((await journal.PUT(req({store:data.store},data.cacheId))).status,200);
    for (const kind of ["review","reviewJudge"]) {
      cache.set(actor.id+"/"+kind+":period",actor.id);
      const res = await brief.POST(req({kind,stamp:"period",facts:"{}"}));
      assert.deepEqual(await res.json(),{ok:true,text:actor.id});
    }
  }
  for (actor of accounts) {
    const {store} = await (await journal.GET(req())).json();
    assert.equal(store.themes[0].review[0].text,"Запись "+actor.id);
  }
  delete process.env.AITUNNEL_API_KEY;
  process.env.GEMINI_API_KEY = process.env.GROQ_API_KEY = "fixture";
  let calls = 0;
  global.fetch = () => { calls++; throw Error("Unexpected external request"); };
  for (const kind of ["review","reviewJudge"]) {
    const res = await brief.POST(req({kind,stamp:"unseen",facts:"{}"}));
    assert.equal((await res.json()).reason,"no_model");
  }
  assert.equal(calls,0);
  console.log("OK — non-owner weekly reviews, isolated journals, cache, authentication and provider policy");
}
// Import only from an isolated test process: this file stubs application modules.
if (require.main === module) {
  run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { gateway.close(); app.close(); });
} else {
  const readJournal = () => readPrivateJson("store:" + owner, storage.get("store:" + owner));
  module.exports = { seed, readState, handleCompanion, trialWallet, readJournal, redis, stateKey, epoch };
}
