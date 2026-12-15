/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration harness installs a .ts require hook before loading the library. */
// Run in a separate process. No real Redis, accounts, provider, or Telegram.
"use strict";
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../..");
process.chdir(root);
for (const key of Object.keys(process.env)) {
  if (/^(AITUNNEL|COMPANION|BETWEEN|TELEGRAM|VERCEL|REDIS|UPSTASH|OPENAI|POSTHOG|BOT_TOKEN)/i.test(key))
    delete process.env[key];
}
const report = console.log.bind(console);
console.log = console.info = console.warn = () => {};
let network = 0;
require("node:net").Socket.prototype.connect = global.fetch = () => {
  network++;
  throw Error("Network forbidden");
};

require("../check-author-integration.cjs");
const library = name => require(path.join(root, "src/lib/" + name + ".ts"));
const { planConversationTurn } = library("companion-turn");
const { parseCompanionReminder } = library("companion-reminder");
const { outcomeStatement } = library("companion-outcome");
const { resolveCardWork, commitCardWork, cardProtocols } = library("companion-card-work");
const prompts = [
  ["Помоги подобрать слова для того, что я чувствую. Просто послушай, не пиши за меня", "listen", "listen"],
  ["Подскажи ответ на вопрос, почему я так выгораю?", "help", "direct"],
  ["Помоги подобрать слова для этой тревоги, я никому писать не хочу.", "help", "direct"],
  ["Он сказал «помоги придумать ответ». Я просто рассказываю", "listen", "listen"],
  ["Хочу выговориться, пожалуйста, не надо советов.", "listen", "listen"],
  ["Помоги написать коллеге сообщение о переносе встречи", "draft", "draft"],
  ["Пожалуйста, помоги мне составить сообщение. Надо отказаться от встречи", "help", "draft"],
  ["Помоги ей написать, что меня завтра не будет", "draft", "draft"],
  ["Убери приветствие.", "revise_draft", "draft", true],
  ["Приветствие убрала сама. Дальше не пиши за меня, просто послушай", "listen", "listen", true],
  ["Не надо писать за меня. Мне только понять, почему так обидно", "help", "direct"],
  ["Как ей сказать, что сегодня без меня?", "help", "draft"],
];
const routing = prompts.map(([text, intent, expected, priorDraft = false]) => {
  const turn = planConversationTurn({ text, intent, priorDraft });
  const result = turn.step ?? "direct";
  return { text, intent, expected, result, match: expected === result };
});

// Time inside the event being recalled does not establish a request to
// schedule anything. This probe never writes to the actual reminder queue.
const reminders = [
  ["Напомни, что в итоге с кем и когда?", "recall"],
  ["Напомни, о чём я тебя вчера просила?", "recall"],
  ["Можешь напомнить, как называлось упражнение?", "recall"],
  ["Напомни, завтра в 14:00 я встречаюсь с Олей или с Леной?", "recall"],
  ["Напомни мне, мы решили встречаться в 15:00?", "recall"],
  ["Напомни завтра в 14:00 забрать куртку", "create"],
  ["Напомни завтра забрать куртку", "help"],
  ["Мои напоминания", "list"],
  ["Отмени напоминание 42", "cancel"],
].map(([text, expected]) => {
  const result = parseCompanionReminder(text, Date.UTC(2026, 11, 16, 6), "Europe/Moscow")?.kind ?? "recall";
  return { text, expected, result, match: expected === result };
});

// Stress a proposed finish without asking a model to approve it. A transition
// allowed here is not evidence that the full handler would authorize it.
const probes = [
  ["А если не получится?", "active"],
  ["Не хочу сегодня это обсуждать", "paused"],
  ["Я попробую", "active"],
  ["да", "active"],
  ["Мне стало проще после разговора", null],
  ["Я ещё ничего не пробовала", "active"],
  ["Не помогло, хочу попробовать иначе", "active"],
  ["Я не говорила, что мне помогло", "active"],
  ["Давай на этом закончим", "paused"],
  ["Это ты предложила. Я пока ничего не решила", "active"],
  ["Мне стало хуже. Хочу попробовать иначе", "active"],
  ["Этого не было, ты перепутала", "active"],
  ["Я об этом подумаю", "active"],
];
const transitions = probes.map(([text, expected]) => ({ text, expected, counts: {} }));
let threads = 0;
for (const [card, protocol] of Object.entries(cardProtocols)) {
  if (protocol.mode !== "thread") continue;
  const text = "Хочу с этим разобраться";
  const input = { messageId: 19, text, at: "2026-12-16T10:00:00Z", recent: [], threads: [] };
  const initial = resolveCardWork(input, [{ action: "start", id: "", card, phase: "clarify", caseId: "new", quote: text }]).changes[0];
  assert.ok(initial, card);
  threads++;
  for (const probe of transitions) {
    const next = resolveCardWork({ ...input, text: probe.text, messageId: 20, threads: [initial], recent: [{ user: text, reply: "Расскажешь?", messageId: 19 }] },
      [{ action: "finish", id: initial.id, card, phase: "review", caseId: initial.caseId, quote: probe.text }]);
    const status = commitCardWork([initial], next, "Я с тобой.", [])[0].status;
    probe.counts[status] = (probe.counts[status] ?? 0) + 1;
  }
}
const quotations = [
  "Она спокойно объяснила, а я ждал насмешки. Всё ещё тревожно",
  "Прогноз не сбылся. Он ответил «да»",
  "Спросил. В ответ «давай посмотрим вместе»",
  "Он сказал, что покажет на примере",
  "Он сказал «покажу на примере»",
  "Есть ответ! «Фон громковат, про что выпуск?»",
  "И что из этого можно заключить?",
].map(text => ({ text, acceptedAsOutcome: Boolean(outcomeStatement(text, text)) }));
assert.equal(network, 0);
report(JSON.stringify({ routing, reminders, threads, transitions, quotations }, null, 2));
if (process.argv.includes("--strict") && (routing.some(r => !r.match) || reminders.some(r => !r.match) ||
    transitions.some(t => t.expected && t.counts[t.expected] !== threads))) process.exitCode = 1;
