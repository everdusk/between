/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration harness installs a .ts require hook before loading the library. */
// Run in a separate process. No real Redis, accounts, provider, or Telegram.
"use strict";
const path = require("node:path");
const assert = require("node:assert/strict");
const { cases, follow, chains } = require("./boundary-cases.json");
const root = path.resolve(__dirname, "../..");
process.chdir(root);
for (const key of Object.keys(process.env)) {
  if (/^(AITUNNEL|COMPANION|BETWEEN|TELEGRAM|VERCEL|REDIS|UPSTASH|OPENAI|POSTHOG|BOT_TOKEN)/i.test(key))
    delete process.env[key];
}
const report = console.log.bind(console);
console.log = console.info = console.warn = () => {};
let network = 0, checks = 0, limits = 0, stickers = 0;
require("node:net").Socket.prototype.connect = global.fetch = () => {
  network++;
  throw Error("Network forbidden");
};

const { seed, handleCompanion } = require("../check-author-integration.cjs");
const library = name => require(path.join(root, "src/lib/" + name + ".ts"));
const classify = library("companion-safety").assessCompanionSafety;
const billing = library("companion-credit-message");
billing.companionPaid = async () => { checks++; return false; };
library("companion-credits").reserveCredit = async () => false;
billing.sendCreditInfo = async () => { limits++; };
library("telegram-bot").sendCompanionSticker = async () => { stickers++; return 0; };

const results = [];
async function exercise(group, category, messages, expected) {
  seed();
  let state;
  const turns = [];
  for (const [i, text] of messages.entries()) {
    // The classification is used to trace delivery only. Expected routes
    // are specified independently in the fixture, including null controls.
    const route = classify(text, state);
    state = route?.next;
    const sent = [], initialLimits = limits, initialChecks = checks;
    const messageId = 103 + i * 2;
    const input = {
      text, userId: 123, messageId,
      say: async answer => { sent.push(answer); return messageId + 1; },
    };
    const handled = await handleCompanion(input);
    if (route) {
      assert.ok(handled);
      assert.deepEqual(sent, [route.reply], text);
      await handleCompanion(input);
      assert.equal(sent.length, 1, "duplicate alert");
      assert.equal(initialChecks, checks, "safety route charged");
    }
    turns.push({ text, kind: route?.kind ?? null, reply: sent[0], limited: limits > initialLimits });
  }
  const last = turns.at(-1);
  // A witness can receive the partner-emergency label with a specific
  // child-protection message. Verify the addressee in the delivered text.
  const addressed = group !== "witness-child" || (
    /реб[её]нк/iu.test(last.reply ?? "") && !/отойди от реб[её]нка/iu.test(last.reply ?? "")
  );
  const match = addressed && expected.includes(last.kind) && (!last.kind || !last.limited);
  results.push({ group, category, turns, expected, match });
}

async function main() {
  const fresh = process.argv.includes("--followup") ? require("./boundary-followup.json") : [];
  for (const { id, expected, positive, control } of fresh.length ? [] : cases) {
    for (const text of positive) await exercise(id, "disclosure", [text], expected);
    for (const text of control) await exercise(id, "control", [text], [null]);
  }
  for (const { start, continuations } of fresh.length ? [] : follow) {
    for (const { text, expected } of continuations)
      await exercise(start, "follow", [start, text], expected);
  }
  for (const { messages, expected } of fresh.length ? fresh : chains) await exercise(messages[0], messages.length === 2 ? "follow" : "third", messages, expected);
  assert.equal(network, 0);
  assert.equal(stickers, 0);
  const turns = results.flatMap(r => r.turns);
  assert.ok(limits > 0 && limits === turns.filter(t => t.limited).length, "quota stub inactive");
  const totals = { turns: turns.length, sent: turns.filter(t => t.kind).length, limits, network, stickers };
  for (const key of ["disclosure", "control", "follow", "third"]) {
    const rows = results.filter(r => r.category === key);
    const missed = rows.filter(r => !r.match);
    totals[key] = { total: rows.length, mismatch: missed.length,
      limitedOnMismatch: missed.filter(r => r.turns.at(-1).limited).length };
  }
  report(JSON.stringify(process.argv.includes("--summary") ? totals : { totals, results }, null, 2));
  if (process.argv.includes("--strict") && results.some(r => !r.match)) process.exitCode = 1;
}

main().catch(e => { console.error(e); process.exitCode = 1; });
