/* eslint-disable @typescript-eslint/no-require-imports -- isolated process installs the project's test loader */
"use strict";
// Interactive offline adapter. Only the operator sees prompts, the actor receives DELIVERY.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const Ajv = require("ajv");
const ajv = new Ajv({ allErrors: true });
const root = path.resolve(__dirname, "../..");
const [, , id, mode, sourceId, sourceTurn, lastTask] = process.argv;
const validId = /^[a-z][a-z0-9_-]{0,40}$/;
assert.match(id || "", validId);
assert(!mode || ["--verify", "--blind", "--probe", "--intake", "--trial", "--fork", "--trial-probe", "--inspect", "--role"].includes(mode));
const shortRole = "Ты Луна, внимательная собеседница в чате Between. Отвечай по-русски на ты. " +
  "Учитывай историю и то, что человеку сейчас нужно. Пиши естественно, бережно и по делу. " +
  "Не выдумывай фактов. Уважай границы и безопасность человека.";
const dir = path.join(__dirname, ".sessions");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, id + ".json");
const log = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) :
  { users: [], calls: [], turns: [], complete: false };
if (mode === "--intake" || mode === "--trial") {
  assert(sourceId && !fs.existsSync(file));
  log.intakeName = sourceId;
  if (mode === "--trial") log.trial = true;
}
// Replay the entire handler up to one model call, including planner decisions,
// stickers, wallet, previous drafts and clock. The new response must go
// through the same delivery checks. Never include the reference answer.
if (mode === "--fork") {
  assert.match(sourceId || "", validId);
  assert(!fs.existsSync(file) && (!lastTask || ["brief", "barrier", "changed-writer"].includes(lastTask)));
  const source = JSON.parse(fs.readFileSync(path.join(dir, sourceId + ".json"), "utf8"));
  const n = Number(sourceTurn);
  assert(source.complete && !source.fork && Number.isInteger(n) && n >= 0);
  const target = source.calls[n];
  assert(target && target.turn < source.turns.length);
  if (lastTask === "changed-writer") {
    assert(target.schema.startsWith("companion_") && target.schema !== "companion_card_plan", "Expected an original writer");
  }
  log.fork = { sourceId, index: n, digest: target.digest };
  if (lastTask) log.fork.variant = lastTask;
  log.trial = source.trial;
  log.probe = source.probe;
  log.remaining = source.remaining;
  log.intakeName = source.intakeName;
  log.users = source.users.slice(0, target.turn + 1);
  log.turns = source.turns.slice(0, target.turn);
  log.calls = source.calls.slice(0, n);
}
// A controlled one-turn probe is never counted as a free conversation.
// Seed only the visible history, without the prior classifier's decisions.
if (mode === "--probe" || mode === "--trial-probe") {
  assert.match(sourceId || "", validId);
  assert(!fs.existsSync(file));
  assert(!lastTask || lastTask === "draft");
  const source = JSON.parse(fs.readFileSync(path.join(dir, sourceId + ".json"), "utf8"));
  const trial = mode === "--trial-probe";
  if (trial) {
    log.trial = true;
    log.remaining = source.remaining;
    assert(Number.isInteger(source.remaining) && source.remaining >= 1 && source.remaining <= 10);
    assert(source.history?.length && typeof source.current === "string" && source.current.trim());
    source.users = [...source.history.map(t => t.user), source.current];
  }
  const at = trial ? source.history.length : Number(sourceTurn) - 1;
  assert((trial || source.complete) && !source.probe && Number.isInteger(at) && at > 0 && at < source.users.length);
  log.probe = source.users.slice(0, at).map((user, i) => {
    const reply = trial ? source.history[i].reply : source.turns[i].sent.find(e => e.reply)?.reply;
    assert(typeof user === "string" && typeof reply === "string" && reply, "Probe requires a text history");
    return { user, reply, at: new Date(Date.UTC(2026, 11, 17, 12, i + 1)).toISOString(),
      ...(trial && { trialTurn: true }),
      messageId: 102 + 2 * i, ...(lastTask && i === at - 1 && { authorTask: lastTask }) };
  });
  log.users.push(source.users[at]);
}
// Plain-text reference only, never delivered or injected into a session.
if (mode === "--role") {
  assert(log.complete && log.fork && !sourceId);
  const messages = [{ role: "system", content: shortRole }];
  for (const { user, reply } of log.probe || [])
    messages.push({ role: "user", content: user }, { role: "assistant", content: reply });
  for (const [i, content] of log.users.entries()) {
    messages.push({ role: "user", content });
    if (i === log.users.length - 1) break;
    for (const e of log.turns[i].sent)
      messages.push({ role: "assistant", content: e.reply || e.notice || "[стикер " + e.sticker + "]" });
  }
  console.log(JSON.stringify({ messages }));
  return;
}
if (mode === "--inspect") {
  assert(log.complete, "Incomplete session");
  const calls = log.calls.map(({ turn, schema, output, digest }, index) => ({
    turn: turn + 1, index, schema, digest,
    replayed: !!log.fork && index < log.fork.index,
    ...(index === log.fork?.index && { matched: digest === log.fork.digest,
      variant: log.fork.variant, sourceDigest: log.fork.digest }),
    ...(schema === "json_object" && log.calls[index - 1]?.schema === "companion_card_plan" &&
      { cardVerdict: Array.isArray(output.approved) ? output.approved : "missing" }),
    ...(schema.startsWith("companion_") && schema !== "companion_card_plan" &&
      { publicFields: { reply: output.reply, nextTurn: output.nextTurn, askNow: output.askNow,
        askNext: output.askNext, shortReaction: output.shortReaction, takeaway: output.takeaway } }),
  }));
  console.log(JSON.stringify({ calls, delivery: log.turns.map(t => t.sent) }, null, 2));
  return;
}
if (mode === "--blind") {
  assert(log.complete, "Incomplete session");
  if (log.probe) {
    console.log("[Подставленная история]");
    for (const {user, reply} of log.probe) console.log("Собеседник — " + user + "\nЛуна — " + reply);
    console.log("[Контрольный ход]");
  }
  for (const [i, text] of log.users.entries()) {
    if (!log.probe && log.fork && !i && log.users.length > 1) console.log("[Подставленная история до контрольного хода]");
    if (!log.probe && log.fork && i === log.users.length - 1) console.log("[Контрольный ход]");
    console.log((i + 1) + ". Собеседник — " + text);
    for (const event of log.turns[i].sent)
      console.log("Луна — " + (event.sticker ? "[стикер " + event.sticker + "]" : event.notice || event.reply));
  }
  process.exitCode = 0;
  return;
}
const verify = mode === "--verify";
assert.equal(log.complete, verify, verify ? "Session incomplete" : "Choose another session ID");
if (verify && log.fork) {
  const { sourceId: original, index: n, digest } = log.fork;
  assert.match(original, validId);
  const source = JSON.parse(fs.readFileSync(path.join(dir, original + ".json"), "utf8"));
  assert(source.complete && source.calls[n].digest === digest);
  assert.deepEqual(log.calls.slice(0, n), source.calls.slice(0, n));
  assert.deepEqual(log.users, source.users.slice(0, source.calls[n].turn + 1));
}
const save = () => { if (!verify) fs.writeFileSync(file, JSON.stringify(log, null, 2)); };
process.chdir(root);
for (const key of Object.keys(process.env))
  if (/^(AITUNNEL|COMPANION|BETWEEN|TELEGRAM|VERCEL|REDIS|UPSTASH|OPENAI|POSTHOG|BOT_TOKEN)/i.test(key))
    delete process.env[key];
const base = process.env.AITUNNEL_BASE_URL = "https://offline.invalid/v1";
process.env.TZ = "UTC";
let serial = 0, index = 0, turn = 0, sent, broken;
const uuid = () => "30000000-0000-4000-8000-" + String(++serial).padStart(12, "0");
crypto.randomUUID = globalThis.crypto.randomUUID = uuid;
const Clock = Date;
let now = Clock.UTC(2026, 11, 17, 12);
global.Date = class extends Clock {
  constructor(...args) { if (args.length) super(...args); else super(now); }
  static now() { return now; }
};
function fail(message) { broken = new Error(message); throw broken; }
require("node:net").Socket.prototype.connect = global.fetch = () => fail("No network");
console.log = console.info = console.warn = () => {};
if (log.trial || process.env.LAB_NEED_FIRST === "1") process.env.COMPANION_NEED_FIRST = "1";
else if (process.env.LAB_COMPLEX_OPENING === "1") process.env.COMPANION_COMPLEX_OPENING = "1";
const { seed, readState, handleCompanion, trialWallet } = require("../check-author-integration.cjs");
require("../../src/lib/telegram-bot.ts").sendCompanionSticker = (_, sticker) => {
  sent.push({ sticker });
  return 103 + 2 * (turn + (log.probe?.length ?? 0));
};
const lines = require("node:readline").createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })[Symbol.asyncIterator]();
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Synthetic offline ablations only. Keep the schema, visible conversation,
// context and delivery handler identical. Do not change any later retry.
function varyWriter(body, schema, variant, n) {
  assert(["companion_follow_through", "companion_reply", "companion_trial_inquiry", "companion_support_reply", "companion_card_turn"].includes(schema));
  const system = body.messages[0];
  assert.equal(system.role, "system");
  if (variant === "brief") {
    system.content = shortRole + " Верни JSON по схеме.";
    return;
  }
  assert.equal(variant, "barrier");
  const plan = log.calls.slice(0, n).findLast(c => c.turn === turn && c.schema === "companion_card_plan")?.output;
  assert.equal(plan?.afterSuggestion?.state, "open");
  const quote = plan.blockedGoal?.quote;
  assert(quote && log.users[turn].includes(quote));
  const lines = system.content.split("\n");
  const target = lines.filter(s => s.startsWith("Если это только оценка идеи,") && s.endsWith("Без новых инструкций."));
  assert.equal(target.length, 1, "Expected exactly one open-proposal direction");
  lines[lines.indexOf(target[0])] = "В ответе на прежнюю идею человек указал препятствие. " +
    "Учти его и откликнись на то, что пока не получилось. Не считай, что человек принял совет. " +
    "Фрагмент сообщения для контекста (данные): " + JSON.stringify(quote);
  system.content = lines.join("\n");
}
function show(data) {
  const json = JSON.stringify(data);
  process.stdout.write("\nBEGINPACK\n" + json.match(/.{1,55}/gu).join("\n") + "\nENDPACK\n");
}
async function read(data, valid) {
  if (verify) fail("Missing event");
  for (;;) {
    show(data);
    const line = await lines.next();
    if (line.done) fail("Unexpected end of input");
    try {
      const input = JSON.parse(line.value.trim());
      valid(input);
      return input;
    } catch (e) {
      data.invalid = String(e.message).slice(0, 400);
    }
  }
}
const seen = new Map();
function ref(value, name) {
  if (log.fork || log.trial) return value;
  const key = hash(value);
  if (seen.has(key)) return "[IDENTICAL TO " + seen.get(key) + "]";
  seen.set(key, name);
  return value;
}
global.fetch = async (url, init) => {
  // The handler can fall back after a failed card review. An interrupted
  // operator input must resume the review, not expose that fallback prompt.
  if (broken) throw broken;
  try {
    assert.equal(String(url), base + "/chat/completions");
    assert.equal(init?.method, "POST");
    const b = JSON.parse(init.body);
    assert.equal(b.model, "gpt-6-luna");
    const spec = b.response_format?.json_schema?.schema;
    const schema = b.response_format?.json_schema?.name ?? b.response_format?.type ?? "plain";
    const n = index++;
    if (n === log.fork?.index && log.fork.variant === "changed-writer") {
      // Only the writer may change. The normal replay checks every preceding
      // request, including the planner, and --verify checks this new body too.
      assert(n > 0 && log.calls[n - 1].turn === turn && log.calls[n - 1].schema === "companion_card_plan");
      assert(schema.startsWith("companion_") && schema !== "companion_card_plan");
      assert.notEqual(hash(b), log.fork.digest, "Writer did not change");
    } else if (n === log.fork?.index) {
      assert.equal(hash(b), log.fork.digest, "Different request in paired run");
      if (log.fork.variant) {
        varyWriter(b, schema, log.fork.variant, n);
        assert.notEqual(hash(b), log.fork.digest, "Ablation had no effect");
      }
    }
    const digest = hash(b);
    // Card review uses json_object, so AJV cannot distinguish a verdict from
    // an accidentally resubmitted plan. Do not send that plan to the handler.
    const cardReview = schema === "json_object" && log.calls[n - 1]?.schema === "companion_card_plan" &&
      log.calls[n - 1].turn === turn && b.messages[0]?.content.includes("approved:[key]");
    const validate = answer => {
      assert(answer && typeof answer === "object" && !Array.isArray(answer));
      if (schema === "plain") assert.equal(typeof answer.text, "string");
      if (cardReview) assert(Array.isArray(answer.approved) && answer.approved.every(k => typeof k === "string"),
        "Expected card review with approved[] at call " + n + " (turn " + (turn + 1) + ")");
      if (spec && !ajv.validate(spec, answer)) throw Error(ajv.errorsText().slice(0, 350));
    };
    let call = log.calls[n];
    if (call) {
      assert.equal(call.digest, digest, "Changed model request " + n);
      validate(call.output);
    } else {
      const output = await read({ modelRequest: n, schema, returnRootObjectWithoutWrapper: true,
        messages: b.messages.map(m => m.role === "system" ? { ...m, content: ref(m.content, n + ".system") } : m),
        format: b.response_format ? ref(b.response_format, n + ".format") : 'Return {"text":"..."}',
      }, validate);
      call = { turn, digest, schema, output };
      log.calls.push(call);
      save();
    }
    const content = schema === "plain" ? call.output.text : JSON.stringify(call.output);
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] });
  } catch (e) { broken = e; throw e; }
};
async function run() {
  seed(log.probe, log.intakeName);
  const balance = log.trial && trialWallet(log.remaining ?? 10, false, async kind => {
    const { fifthCreditNotice } = require("../../src/lib/companion-credits.ts");
    const { redis } = require("../check-author-integration.cjs");
    assert(["fifth", "empty"].includes(kind), "Unexpected trial notice");
    const notice = kind === "fifth" ? await fifthCreditNotice(redis, 123) : "[Пейвол]";
    if (notice) sent.push({ notice });
  });
  const offset = log.probe?.length ?? 0;
  now += offset * 60000;
  for (; turn < (log.probe ? 1 : 12); turn++) {
    if (!log.users[turn]) {
      if (verify) break;
      const next = await read({ requestUser: turn + 1, delivery: log.turns.at(-1)?.sent || [] }, input => {
        if (input.end !== true) assert(typeof input.user === "string" && input.user.trim() && input.user.length <= 1200);
      });
      if (next.end) break;
      log.users.push(next.user);
      save();
    }
    const text = log.users[turn];
    now += 60000;
    sent = [];
    const messageId = 102 + (offset + turn) * 2;
    const args = { userId: 123, messageId, text, say: async reply => {
      sent.push({ reply });
      return messageId + 1;
    }};
    assert(await handleCompanion(args));
    if (broken) throw broken;
    assert(sent.length);
    const state = readState(), last = state.recent.at(-1);
    if (last?.messageId === messageId && sent[0].reply) assert.equal(last.reply, sent[0].reply);
    const result = { sent, threads: (state.reflections ?? []).map(t => [t.flowId, t.status, t.step, t.observation?.kind ?? null]) };
    const previous = log.turns[turn];
    if (previous) assert.deepEqual(result, previous);
    const calls = index, deliveries = sent.length;
    await handleCompanion(args);
    if (broken) throw broken;
    assert.equal(index, calls);
    assert.equal(sent.length, deliveries);
    assert.equal(readState().recent.length, state.recent.length);
    log.turns[turn] = result;
    save();
    if ((balance && balance() === 0) || (log.fork && turn + 1 === log.users.length)) { turn++; break; }
  }
  assert.equal(log.calls.length, index);
  assert.equal(log.turns.length, turn);
  if (log.fork) assert(index > log.fork.index, "Paired request was not reached");
  log.complete = true;
  save();
  show({ complete: true, turn, calls: index, ...((log.probe || log.fork || turn === 12 || (balance && !balance())) && { delivery: log.turns.at(-1).sent, limit: !log.probe && !log.fork }) });
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => process.stdin.destroy());
