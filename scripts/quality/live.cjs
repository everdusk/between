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
assert(!mode || ["--verify", "--blind", "--probe", "--intake"].includes(mode));
const dir = path.join(__dirname, ".sessions");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, id + ".json");
const log = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) :
  { users: [], calls: [], turns: [], complete: false };
if (mode === "--intake") {
  assert(sourceId && !fs.existsSync(file));
  log.intakeName = sourceId;
}
// A controlled one-turn probe is never counted as a free conversation.
// Seed only the visible history, without the prior classifier's decisions.
if (mode === "--probe") {
  assert.match(sourceId || "", validId);
  assert(!fs.existsSync(file));
  assert(!lastTask || lastTask === "draft");
  const source = JSON.parse(fs.readFileSync(path.join(dir, sourceId + ".json"), "utf8"));
  const at = Number(sourceTurn) - 1;
  assert(source.complete && !source.probe && Number.isInteger(at) && at > 0 && at < source.users.length);
  log.probe = source.users.slice(0, at).map((user, i) => {
    const reply = source.turns[i].sent.find(e => e.reply)?.reply;
    assert(reply, "Probe requires a text history");
    return { user, reply, at: new Date(Date.UTC(2026, 11, 17, 12, i + 1)).toISOString(),
      messageId: 102 + 2 * i, ...(lastTask && i === at - 1 && { authorTask: lastTask }) };
  });
  log.users.push(source.users[at]);
}
if (mode === "--blind") {
  assert(log.complete, "Incomplete session");
  if (log.probe) {
    console.log("[Подставленная история]");
    for (const {user, reply} of log.probe) console.log("Собеседник — " + user + "\nЛуна — " + reply);
    console.log("[Контрольный ход]");
  }
  for (const [i, text] of log.users.entries()) {
    console.log((i + 1) + ". Собеседник — " + text);
    for (const event of log.turns[i].sent)
      console.log("Луна — " + (event.sticker ? "[стикер " + event.sticker + "]" : event.reply));
  }
  process.exitCode = 0;
  return;
}
const verify = mode === "--verify";
assert.equal(log.complete, verify, verify ? "Session incomplete" : "Choose another session ID");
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
if (process.env.LAB_NEED_FIRST === "1") process.env.COMPANION_NEED_FIRST = "1";
else if (process.env.LAB_COMPLEX_OPENING === "1") process.env.COMPANION_COMPLEX_OPENING = "1";
const { seed, readState, handleCompanion } = require("../check-author-integration.cjs");
require("../../src/lib/telegram-bot.ts").sendCompanionSticker = (_, sticker) => {
  sent.push({ sticker });
  return 103 + 2 * (turn + (log.probe?.length ?? 0));
};
const lines = require("node:readline").createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })[Symbol.asyncIterator]();
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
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
  const key = hash(value);
  if (seen.has(key)) return "[IDENTICAL TO " + seen.get(key) + "]";
  seen.set(key, name);
  return value;
}
global.fetch = async (url, init) => {
  try {
    assert.equal(String(url), base + "/chat/completions");
    assert.equal(init?.method, "POST");
    const b = JSON.parse(init.body);
    assert.equal(b.model, "gpt-6-luna");
    const spec = b.response_format?.json_schema?.schema;
    const schema = b.response_format?.json_schema?.name ?? b.response_format?.type ?? "plain";
    const digest = hash(b);
    const n = index++;
    const validate = answer => {
      assert(answer && typeof answer === "object" && !Array.isArray(answer));
      if (schema === "plain") assert.equal(typeof answer.text, "string");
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
  }
  assert.equal(log.calls.length, index);
  assert.equal(log.turns.length, turn);
  log.complete = true;
  save();
  show({ complete: true, turn, calls: index, ...((log.probe || turn === 12) && { delivery: log.turns.at(-1).sent, limit: !log.probe }) });
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => process.stdin.destroy());
