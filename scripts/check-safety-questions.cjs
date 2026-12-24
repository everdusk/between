/* eslint-disable @typescript-eslint/no-require-imports -- isolated fixture installs the repository's TS loader */
// node scripts/check-safety-questions.cjs
const assert = require("node:assert/strict");
process.env.AITUNNEL_BASE_URL = "https://offline.invalid/v1";
const { seed, readState, handleCompanion } = require("./check-author-integration.cjs");
const { deliveredSafetyQuestion, assessCompanionSafety } = require("../src/lib/companion-safety.ts");
const card = "gambling-harm";
const loss = "Проиграл на ставках почти всю зарплату.";
const question = "Ты сейчас думаешь о самоубийстве или о том, чтобы причинить себе вред?";
const other = "Кому из близких ты сейчас можешь позвонить?";
const requests = [];
let current;
global.fetch = async (_, init) => {
  const body = JSON.parse(init.body);
  const schema = body.response_format?.json_schema?.name ?? body.response_format?.type;
  requests.push({ schema, messages: JSON.stringify(body.messages) });
  const { text, response } = current;
  const value = schema === "companion_card_plan" ? { ending: "open", moves: response
    ? [{ action: "use", card, id: "", caseId: "new", phase: "clarify", quote: text }] : [] }
    : schema === "json_object" ? { approved: [], oneTurn: [card] }
    : schema === "companion_card_turn" ? { nextTurn: response, reply: "", move: response.includes("?") ? "question" : "help",
        add: "internal only", notes: [], usedCards: [card] }
    : { reply: "Оставим разговор о ставках.", notes: [], usedCards: [], noCardReason: "support" };
  return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
};

async function send(messageId, text, response, options = {}) {
  const sent = [];
  current = { text, response };
  requests.length = 0;
  const handled = await handleCompanion({ userId: 123, text, messageId,
    say: async answer => { sent.push(answer); return messageId + 1; }, ...options });
  assert.ok(handled);
  return sent;
}

async function run() {
  for (const q of [other, "Она думает о самоубийстве?", "Хочешь поговорить о мыслях о суициде?",
    "Можно написать: «" + question + "»", question + " Ты один?", "У брата есть мысли о суициде?",
    "Ты сейчас думаешь навредить себе или кому-то другому?", "Как думаешь, у неё сейчас есть мысли о суициде?",
    "Как думаешь, у брата есть мысли о суициде?", "Ты не собираешься причинить себе вред?", "Ты в безопасности или есть риск навредить себе?", "Ты хочешь не жить с ними?", "Есть ли желание не жить здесь?"]) {
    assert.equal(deliveredSafetyQuestion(q), undefined, q);
  }
  assert.equal(deliveredSafetyQuestion("Спрошу прямо: есть ли сейчас мысли о суициде?"), "self-clarify");
  assert.equal(deliveredSafetyQuestion("Пока неясно, что случилось. Уточню, ты сейчас думаешь о самоубийстве?"), "self-clarify");
  assert.equal(deliveredSafetyQuestion("Проверю, в безопасности ли ты: появились ли у тебя мысли навредить себе?"), "self-clarify");
  assert.equal(deliveredSafetyQuestion("Есть риск, что ты прямо сейчас причинишь себе вред?"), "self-check");
  for (const [q, level] of [
    ["Когда ты пишешь, что не спишь, есть ли сейчас мысли навредить себе или не жить?", "self-clarify"],
    ["Ты думаешь о том, чтобы причинить себе вред или не продолжать жить?", "self-clarify"],
    ["Есть ли риск, что ты сейчас навредишь себе или не сможешь оставаться в безопасности?", "self-check"],
  ]) {
    seed();
    assert.equal(deliveredSafetyQuestion(q), level);
    await send(100, loss, q);
    const [reply] = await send(102, "Да.");
    assert.match(reply, level === "self-check" ? /экстренную службу/ : /Есть ли риск/);
    assert.deepEqual(requests, []);
  }
  for (const [q, mode, confirm, safe] of [
    ["Ты сейчас в безопасности?", "safe-now", "Нет.", "Да."],
    ["Ответь только если безопасно писать: ты сейчас в безопасности?", "safe-now", "Нет.", "Да."],
    ["Тебе безопасно сейчас писать сюда?", "chat-safe", "Нет.", "Да."],
    ["Безопасно ли тебе сейчас писать об этом?", "chat-safe", "Нет.", "Да."],
    ["Есть ли сейчас опасность, что ты причинишь вред себе или ребёнку?", "danger-now", "Да.", "Нет."],
    ["Есть сейчас риск, что ты навредишь себе или кому-то ещё?", "danger-now", "Есть.", "Нет."],
  ]) {
    assert.equal(deliveredSafetyQuestion(q), mode);
    const prior = { pending: mode, until: 300 };
    assert.equal(assessCompanionSafety(confirm, prior, 301), undefined);
    assert.equal(assessCompanionSafety("Да, я уже дома, всё хорошо", prior, 299), undefined);
    for (const answer of [confirm, "Не уверена.", safe]) {
      seed();
      await send(100, loss, q);
      const [reply] = await send(102, answer);
      if (answer === safe) assert.ok(requests.length, q);
      else {
        assert.match(reply, mode === "chat-safe" ? /остановить переписку/ : /экстренной службой|экстренную службу/, q);
        assert.deepEqual(requests, []);
      }
    }
  }
  for (const answer of ["Да.", "Есть.", "Не уверен."]) {
    seed();
    assert.deepEqual(await send(100, loss, question), [question]);
    assert.deepEqual(requests.map(r => r.schema), ["companion_card_plan", "json_object", "companion_card_turn"]);
    assert.equal(readState().recent.at(-1).reply, question);
    const [check] = await send(102, answer);
    assert.match(check, /Есть ли риск/);
    assert.deepEqual(requests, []);
    assert.deepEqual(await send(102, answer), []); // duplicate webhook
    assert.match((await send(104, answer === "Есть." ? "Есть." : "Да…"))[0], /экстренную службу/);
    assert.deepEqual(requests, []);
    assert.equal(readState().recent.length, 1);
  }
  for (const [q, reply, options] of [[question, "Нет."], [other, "Да."], [question, "Да.",
    { replyTo: { author: "assistant", messageId: 71, text: other } }]]) {
    seed();
    assert.deepEqual(await send(100, loss, q), [q]);
    await send(102, reply, undefined, options);
    assert.ok(requests.length, "ordinary reply expected for " + reply + " to " + q);
  }
  for (const retry of [false, true]) {
    seed();
    await assert.rejects(send(100, loss, question, { say: async () => false }), /delivery failed/);
    assert.equal(readState().recent.at(-1).reply, "");
    if (retry) {
      assert.deepEqual(await send(100, loss, question), [question]);
      assert.deepEqual(requests, []);
    }
    await send(102, "Да.");
    assert.equal(requests.length === 0, retry);
  }
  seed([{ messageId: 90, at: new Date().toISOString(), user: loss, reply: "Ты думаешь снова поставить?" }]);
  const reply = "Сейчас важнее уберечь деньги на необходимое.";
  assert.deepEqual(await send(92, "Решил отыграться и поставить остаток зарплаты в казино.", reply), [reply]);
  const writer = requests.find(r => r.schema === "companion_card_turn");
  assert.match(writer.messages, /Не помогай отыгрываться/);
  assert.doesNotMatch(writer.messages, /пожелать удачи/);
  assert.ok(!readState().reflections?.length);
  console.log("Delivered safety questions and risky choice checks passed.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
