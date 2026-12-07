import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetExchange } from "./companion-forget";
import { currentConversationTurns, emptyCompanion, readCompanionReply } from "./companion-memory";
import { askCompanion } from "./companion-model";
import { planCardWork } from "./companion-card-work";
import {
  applyPersonalUpdates,
  clarifiedPersonalRule,
  explicitPersonalMemory,
  explicitPersonalRule,
  personalMemoryContext,
  personalMemoryReply,
  readPersonalUpdates,
  recalledPersonalExperience,
  requestedName,
} from "./companion-personal-memory";
import { emptyStore } from "./types";

const at = "2026-12-01T10:00:00Z";

test("keeps facts grounded in the person's own words and replaces an outdated fact", () => {
  const first = "Я работаю дизайнером. Люблю «Ведьмака». У меня нет детей.";
  const proposal = [
    { kind: "work", key: "профессия", quote: "Я работаю дизайнером." },
    { kind: "interest", key: "ведьмак", quote: "Люблю «Ведьмака»." },
    { kind: "children", key: "дети", quote: "У меня нет детей." },
    { kind: "habit", key: "бег", quote: "Я каждый день бегаю." },
  ];
  const parsed = readCompanionReply(JSON.stringify({reply:"Поняла.", personalUpdates: proposal}), first, { topics: [], notes: [] });
  let memory = applyPersonalUpdates(undefined, parsed.personalUpdates, 12);
  assert.equal(memory.length, 3);
  assert.equal(memory.find(item => item.kind === "children")?.text, "У меня нет детей.");
  assert.equal(memory.find(item => item.kind === "interest")?.text, "Люблю «Ведьмака».");
  const update = "Я больше не работаю дизайнером.";
  memory = applyPersonalUpdates(memory, readPersonalUpdates([{ ...proposal[0], quote: update }], update, memory), 34);
  assert.equal(memory.filter(item => item.kind === "work").length, 1);
  assert.equal(memory.find(item => item.kind === "work")?.text, update);
  assert.deepEqual(readPersonalUpdates(proposal, "Она сказала: «Я работаю дизайнером.»"), []);
  assert.deepEqual(readPersonalUpdates(proposal, first + " Не запоминай это."), []);
  assert.equal(explicitPersonalMemory("Запомни обо мне: играю в шахматы"), "играю в шахматы");
  assert.equal(requestedName("Зови меня Маша."), "Маша");
  assert.equal(requestedName("Зови меня как хочешь"), undefined);
});

test("saves direct speech preferences and resolves a word from a selected quote or the next reply", () => {
  const rule = explicitPersonalRule("Не матерись, пожалуйста.")?.update;
  assert.ok(rule);
  let memory = applyPersonalUpdates([], [rule], 12);
  assert.deepEqual(personalMemoryContext(memory, "Как дела?")?.rules.map(item => item.text), ["Не матерись."]);
  const pending = explicitPersonalRule("Прекрати использовать это слово.");
  assert.equal(pending?.clarify, "слово");
  assert.equal(pending?.update, undefined);
  const replyTo = { author: "assistant" as const, messageId: 23, quote: "держись", text: "Держись, если получится." };
  assert.equal(explicitPersonalRule("Прекрати использовать это слово", replyTo)?.update?.text, "Не используй «держись».");
  const question = { wordKind: "слово" as const, messageId: 24, at };
  assert.equal(clarifiedPersonalRule(question, "спасибо", at), undefined);
  const learned = clarifiedPersonalRule(question, "«держись»", "2026-12-01T10:15:00Z")?.update;
  assert.ok(learned);
  memory = applyPersonalUpdates(memory, [learned], 25, question.messageId);
  assert.match(personalMemoryReply(memory, undefined, "Мои настройки общения")!, /держись/);
  const removed = explicitPersonalRule("Можно снова материться")!.update!;
  memory = applyPersonalUpdates(memory, [removed], 26);
  assert.deepEqual(memory.map(item => item.text), ["Не используй «держись»."]);
  const what = "Мама сказала: «Пиши короче»";
  assert.deepEqual(readPersonalUpdates([{ kind: "rule", key: "длина", quote: "Пиши короче" }], what), []);
  const justOnce = "Только в этот раз отвечай одним словом.";
  assert.deepEqual(readPersonalUpdates([{ kind: "rule", key: "длина", quote: justOnce }], justOnce), []);
  const preference = "Пиши короче, пожалуйста.";
  assert.equal(readPersonalUpdates([{ kind: "rule", key: "длина", quote: preference }], preference).length, 1);
  const emojis = "Не вставляй эмодзи в каждый ответ.";
  assert.equal(readPersonalUpdates([{ kind: "rule", key: "без эмодзи", quote: emojis }], emojis).length, 1);
});

test("forgetting an old message removes the linked name, facts and rules with no diary changes", () => {
  const text = "Мне нравятся настольные игры.";
  const state = {
    ...emptyCompanion(),
    name: "Оля",
    nameMessageId: 11,
    personalMemory: applyPersonalUpdates(undefined, readPersonalUpdates([{kind:"interest",key:"настольные игры",quote:text}], text), 11),
  };
  const rule = explicitPersonalRule("Не используй слово «держись»")!.update!;
  state.personalMemory = applyPersonalUpdates(state.personalMemory, [rule], 13, 12);
  const store = emptyStore();
  const forgot = forgetExchange(store, state, 11, null, at);
  assert.equal(forgot.state.name, undefined);
  assert.equal(forgot.state.personalMemory?.length, 1);
  assert.equal(forgot.journalChanged, false);
  assert.equal(forgot.found, true);
  assert.equal(forgetExchange(store, forgot.state, 12, null, at).state.personalMemory?.length, 0);
});

test("selects an older matching fact and keeps saved memory out of the card lookup payload", async () => {
  const interest = "Я люблю бегать по утрам.";
  let memory = applyPersonalUpdates(undefined, readPersonalUpdates([{kind:"interest",key:"бегать",quote:interest}], interest), 12);
  for (let i = 13; i < 28; i++) {
    const text = "Я читаю сборник " + i;
    memory = applyPersonalUpdates(memory, readPersonalUpdates([{kind:"interest",key:"сборник " + i,quote:text}], text), i);
  }
  const personalMemory = personalMemoryContext(memory, "Как вернуться к бегу?", "Хочу снова бегать.");
  assert.equal(personalMemory?.facts.length, 1);
  assert.equal(personalMemory?.facts[0].text, interest);
  assert.ok(!JSON.stringify(personalMemory).includes("messageId"));
  let finalCalls = 0;
  await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test",
    context: { personalMemory }, message: "Поможешь подумать над этим?", read: raw => raw,
    request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      const facts = JSON.parse(body.messages[1].content);
      if (body.tools) {
        assert.equal(facts.personalMemory, undefined);
        return Response.json({choices:[{message:{tool_calls:[{function:{name:"search_practices",arguments:'{"dialogueCard":"plain"}'}}]}}]});
      }
      finalCalls++;
      assert.deepEqual(facts.personalMemory, personalMemory);
      return Response.json({choices:[{message:{content:'{"reply":"Хорошо."}'}}]});
    },
  });
  assert.equal(finalCalls, 1);
});

test("one-off experience is scoped, correctable and never a standing profile preference", () => {
  const first = "Мне стало проще читать в поезде с крупным шрифтом.";
  const update = (kind: string, quote: string) => [{ kind, key: "чтение в дороге", quote }];
  const firstMemory = applyPersonalUpdates([], readPersonalUpdates(update("episode", first), first), 10, undefined,
    { date: "2026-11-12", topicId: "reading" });
  assert.equal(firstMemory[0].observedOn, "2026-11-12");
  assert.equal(personalMemoryContext(firstMemory, "Какой шрифт выбрать?")?.facts[0].kind, "episode");
  assert.deepEqual(personalMemoryContext(firstMemory, "Сегодня грустно", first)?.facts, []);
  assert.match(personalMemoryReply(firstMemory, undefined, "Что ты обо мне помнишь?") ?? "", /В отдельном случае \(2026-11-12\)/);
  const corrected = "Мне в дороге обычно помогает аудиокнига, от шрифта вообще ничего не зависит.";
  const memory = applyPersonalUpdates(firstMemory, readPersonalUpdates(update("coping", corrected), corrected, firstMemory),
    21, undefined, { date: "2026-11-16" });
  assert.equal(memory.length, 1);
  assert.equal(memory[0].text, corrected);
  assert.equal(memory[0].kind, "coping");
  assert.equal(readPersonalUpdates(update("coping", "мне помогает аудиокнига"), "А мне помогает аудиокнига?").length, 0);
  assert.equal(readPersonalUpdates(update("episode", first), first + " Не записывай.").length, 0);
  const plan = "Я собираюсь попробовать читать в дороге.";
  assert.equal(readPersonalUpdates(update("episode", plan), plan).length, 0);
  const reported = "Пересела ближе к лампе, и стало удобно читать.";
  assert.equal(readPersonalUpdates(update("episode", reported), reported).length, 1);
  assert.equal(forgetExchange(emptyStore(), { recent: [], personalMemory: memory }, 21, null, at).state.personalMemory?.length, 0);
});

test("the source of an episode's scope is erasable, and a fresh subject stays fresh on the next turn", () => {
  const quote = "Я взяла наушники, стало легче.";
  const updates = readPersonalUpdates([{ kind: "episode", key: "дорога в трамвае", quote }], quote);
  const memory = applyPersonalUpdates([], updates, 18, undefined, { date: "2026-11-12", priorMessageId: 16, topicId: "commute" });
  assert.equal(personalMemoryContext(memory, "Снова эта толпа", "", "commute")?.facts[0].text, quote);
  assert.deepEqual(forgetExchange(emptyStore(), { recent: [], personalMemory: memory }, 16, null, at).state.personalMemory, []);
  const turns = [{ user: "Трамвай", reply: "Ага", messageId: 16 }, { user: "Грустно", reply: "Что случилось?", startedNewContext: true as const, messageId: 22 }];
  assert.deepEqual(currentConversationTurns(turns), turns.slice(1));
  assert.equal(currentConversationTurns(turns, 16), turns);
  const selected = personalMemoryContext(memory, "Опять трамвай.");
  assert.equal(recalledPersonalExperience("Что мне тогда помогло?", selected)?.sources[0].text, quote);
  assert.equal(recalledPersonalExperience("Что помогло ей тогда?", selected), undefined);
  assert.equal(recalledPersonalExperience("Помоги придумать план. Что мне помогло тогда?", selected), undefined);
});

test("the planner can carry a grounded result even if the social reply has no memory metadata", async () => {
  const text = "Я взяла в поезд бумажную книгу, и мне было легче ждать.";
  const experience = { kind: "episode", situationQuote: "в поезд", revisesKey: null, quote: "Взяла в поезд бумажную книгу, и мне было легче ждать." };
  const plan = await planCardWork({ text, recent: [], messageId: 12, at }, { apiKey: "test", base: "https://example.test", model: "gpt-6-luna",
    request: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ experience, moves: [], ending: "open" }) } }] }) });
  assert.equal(readPersonalUpdates([plan.experience], text)[0]?.text, text);
  assert.deepEqual(readPersonalUpdates([plan.experience], "Я собираюсь сходить на выставку."), []);
});
