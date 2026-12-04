import assert from "node:assert/strict";
import { test } from "node:test";
import { proofreadCompanionReply } from "./companion-model";
import { applyCompanionProofreading } from "./companion-proofread";

const fixes = [
  { span: "Иногда кровата с утра", from: "кровата", to: "кровать" },
  { span: "утро было приятный", from: "приятный", to: "приятным" },
];

test("proofreads spelling and agreement without changing the saved note or card", async () => {
  const draft = { reply: "Иногда кровата с утра выигрывает. Здорово, что утро было приятный.",
    recallTags: { hypothesis: { quote: "Иногда кровата с утра выигрывает", tag: "утро" } },
    notes: [{ kind: "situation", quote: "Мне было уютно", detail: "Приятное утро" }], usedCards: ["small-change"] };
  await assert.doesNotReject(async () => {
    const result = await proofreadCompanionReply(draft, {
      apiKey: "test", base: "https://example.test", protectedSources: ["Мне было уютно"],
      request: async (_url, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.deepEqual(JSON.parse(messages[1].content), { draft: draft.reply });
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ fixes }) } }] });
      },
    });
    assert.equal(result.reply, "Иногда кровать с утра выигрывает. Здорово, что утро было приятным.");
    assert.deepEqual(result.recallTags.hypothesis, { quote: "Иногда кровать с утра выигрывает", tag: "утро" });
    assert.equal(result.notes, draft.notes);
    assert.equal(result.usedCards, draft.usedCards);
  });
});

test("ignores rewrites, uncertain matches and edits to exact quotes from the conversation", async () => {
  const reply = "Ты написала «…Иногда кровата с утра выигрывает». А ещё “утро было приятный”. Можно отдохнуть. Алина рядом. Ты плакала. Ты пропустила встречу.";
  const draft = { reply };
  assert.equal(await applyCompanionProofreading(draft, [
    { ...fixes[0] },
    fixes[1],
    { span: "Можно отдохнуть", from: "Можно", to: "Нужно" },
    { span: "Алина рядом", from: "Алина", to: "Алиса" },
    { span: "приятный", from: "приятный", to: "может быть приятным" },
    { span: "Ты плакала", from: "плакала", to: "плавала" },
  ], ["Иногда кровата с утра выигрывает", "утро было приятный"], true), draft);
  const past = { reply: "Ты пропустила встречу." };
  assert.equal(await applyCompanionProofreading(past, [
    { span: "пропустила встречу", from: "пропустила", to: "пропустишь" },
  ], []), past);
  const suggestion = { reply: "Можно написать так: «Спасибо, что утро было приятный»." };
  assert.equal((await applyCompanionProofreading(suggestion, [fixes[1]], [], true)).reply,
    "Можно написать так: «Спасибо, что утро было приятным».");
  const withDash = { reply: "«Кровать – мой выбор. Иногда кровата с утра выигрывает»." };
  assert.equal(await applyCompanionProofreading(withDash, [fixes[0]],
    ["Кровать — мой выбор. Иногда кровата с утра выигрывает"], true), withDash);
  const progress = { reply: "Утро было приятный?", notes: [{ kind: "progress", question: "утро было приятный?" }] };
  assert.equal(await applyCompanionProofreading(progress, [
    { span: "Утро было приятный", from: "приятный", to: "приятным" },
  ], []), progress);
});

test("failure of the optional correction leaves the original reply available", async () => {
  const draft = { reply: "Утро было спокойным, и теперь хочется продолжить." };
  const options = { apiKey: "test", base: "https://example.test", protectedSources: [] };
  for (const request of [async () => Response.json({ error: "timeout" }, { status: 504 }),
    async () => { throw new DOMException("Timeout", "TimeoutError"); },
    async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: "не JSON" } }] })]) {
    assert.equal(await proofreadCompanionReply(draft, { ...options, request }), draft);
  }
});
