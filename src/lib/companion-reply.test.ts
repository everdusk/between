import assert from "node:assert/strict";
import { test } from "node:test";
import { brokenCompanionReply, companionProductFeedback, companionQuestionPlan, leavesTaskReminderInDraft, limitCompanionQuestions, retryContext, telegramReplyTarget } from "./companion-reply";
import { askCompanion } from "./companion-model";
import { companionContext, readCompanionReply } from "./companion-memory";
import { emptyStore } from "./types";

const chat = { id: 17 };
const original = { chat, message_id: 23, from: { id: 18, is_bot: true },
  text: "Хочешь поговорить о работе? Или о переезде?\n\nКарточки · из базы получено 2, ответ без карточек" };
const message = { chat, from: { id: 17 }, reply_to_message: original };

test("a rejected suggestion is treated as a constraint even without cards", async () => {
  const previousReply = "Можно попросить напарника выйти с созвона и помочь.";
  for (const [user, expectsAlternative] of [
    ["Я не буду отрывать его от созвона. Сама веду такие встречи.", true],
    ["Я не буду его отрывать. Сейчас просто выслушай, без советов.", false],
    ["У него пока идёт созвон.", false],
  ] as const) {
    let checked = false;
    await askCompanion({
      apiKey: "test", base: "https://example.test", message: user, previousReply, context: {}, read: raw => JSON.parse(raw),
      request: async (_url, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.equal(messages[0].content.includes("Прими это как условие"), expectsAlternative);
        checked = true;
        return Response.json({choices: [{finish_reason: "stop", message: {content: '{"reply":"Я рядом.","notes":[]}'}}]});
      },
    });
    assert.ok(checked);
  }
});

test("an echoed ending gets one rewrite and a short acknowledgement if it still repeats the update", async () => {
  const message = "Ну в итоге он сам поменял.";
  let replies = 0;
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", message,
    previousMessage: "Он всё ещё на звонке, пелёнка промокла. Я не могу удержать кота одна.",
    context: {}, read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      if (++replies > 1) assert.match(messages[0].content, /пересказала финальное действие/iu);
      return Response.json({choices: [{finish_reason: "stop", message: {content: '{"reply":"Хорошо, что он сам поменял.","notes":[]}'}}]});
    },
  });
  assert.equal(replies, 2);
  assert.match(result.reply, /выдохнуть/iu);
  assert.doesNotMatch(result.reply, /поменял/iu);
});

test("retains practical advice after discarding an extra question, including after a decimal or clock time", () => {
  const plan = companionQuestionPlan("Дай один вопрос.");
  assert.equal(limitCompanionQuestions("Что помешало? Например, в 7.30 было уже поздно? На завтра хватит одного будильника.", plan),
    "Что помешало? На завтра хватит одного будильника.");
  assert.equal(companionQuestionPlan("Дай две короткие формулировки вопроса").max, 2);
  assert.equal(companionQuestionPlan("Дай два вопроса").max, 2);
  const draft = companionQuestionPlan("Напиши одну фразу, чтобы попросить всё прислать письменно.");
  assert.equal(limitCompanionQuestions("«Можете прислать условия письменно?» Как тебе такое?", draft), "«Можете прислать условия письменно?»");
  assert.ok(leavesTaskReminderInDraft("Фраза: «Привет! Напомню про заказ»"));
  assert.ok(leavesTaskReminderInDraft("«Если не успеешь, я не жду, а сразу звоню.»"));
  assert.ok(!leavesTaskReminderInDraft("«Если не успеешь, позвони мне заранее, пожалуйста»"));
  const quoted = limitCompanionQuestions("«Чего я хочу?» Потом спроси: «Почему?»", plan);
  assert.equal(quoted, "«Чего я хочу?»");
});

test("broken generated language is regenerated before the reply or diary actions can escape", async () => {
  for (const reply of ["Хороший叠加 результат.", "Тогда это feels как оценка.", "Всё упирается в став¬ку.",
    "Мне кажется, что это feels.", "Мне кажется, это feels like an evaluation.",
    "Ставки, ставки, ставки уже другие.", "Ставки, стоп, это я запуталась.", "Ты сам(а) уже понял(а).", "Ты ничего не должен(на)."]) {
    assert.ok(brokenCompanionReply(reply, ""), reply);
  }
  assert.ok(brokenCompanionReply("This feels like an evaluation.", "Как быть?"));
  for (const [reply, text] of [["С VPN всё понятно.", ""], ["С тобой не происходит ничего странного.", ""],
    ["Это просто feels как знакомая фраза.", "Могу сказать feels как?"], ["Еле-еле успела.", ""]]) {
    assert.ok(!brokenCompanionReply(reply, text), reply);
  }
  let count = 0;
  const reply = await askCompanion({
    apiKey: "test", base: "https://example.test", message: "Твои ответы стали кривыми.", context: {},
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      count++;
      const { messages, response_format } = JSON.parse(String(init?.body));
      assert.equal(response_format.type, "json_schema");
      assert.match(messages[0].content, /говорит о качестве твоих ответов/);
      if (count === 2) assert.match(messages[0].content, /содержал сбой языка/);
      return Response.json({ choices: [{ message: { content: count === 1
        ? '{"reply":"Хороший叠加 пример.","notes":[{"title":"Несохранённый черновик"}]}'
        : '{"reply":"Я перепутала, в каком разговоре тебе было спокойно.","notes":[]}' } }] });
    },
  });
  assert.equal(count, 2);
  assert.deepEqual(reply.notes, []);
  assert.equal(reply.reply, "Я перепутала, в каком разговоре тебе было спокойно.");
  assert.ok(companionProductFeedback("Ты так криво отвечаешь, как я тебя могу показать?"));
  assert.ok(companionProductFeedback("Ты опять перепутал, где мне было спокойно. Твои ответы стали хуже."));
  assert.ok(!companionProductFeedback("Я боюсь показать свою работу знакомой."));
});

test("a second attempt without Reply stays on the selected original, including old history", async () => {
  const source = "Умом понимаю, что письмо ещё не прочитали, но всё равно";
  const target = { author: "user" as const, messageId: 8, text: source };
  const first = retryContext("попробуй еще раз на этот вопрос ответить", target);
  assert.equal(first?.original, source);
  const previous = { user: "попробуй еще раз на этот вопрос ответить", reply: "Ты поверила, что всё плохо.",
    replyTo: { author: "user" as const, text: source } };
  const retry = retryContext("и еще раз попробуй", undefined, previous);
  assert.deepEqual(retry, { original: source, previousAnswer: previous.reply });
  assert.equal(retryContext("ответь заново", undefined,
    { user: "и еще раз попробуй", reply: "Какой-то другой ответ", retryOf: source })?.original, source);
  assert.equal(retryContext("Я хочу еще раз попробовать написать письмо", undefined, previous), undefined);
  assert.equal(retryContext("Попробуй еще раз найти письмо", undefined, previous), undefined);
  await askCompanion({
    apiKey: "test", base: "https://example.test", context: {}, message: "и еще раз попробуй", retry,
    read: raw => JSON.parse(raw),
    request: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      assert.deepEqual(JSON.parse(messages[1].content).retry, retry);
      assert.ok(messages[0].content.includes("cbt-head-and-heart"));
      assert.ok(!messages[0].content.includes(previous.reply));
      assert.equal(messages[2].content, "и еще раз попробуй");
      return Response.json({choices: [{message: {content: '{"reply":"А что дальше?","usedCards":["cbt-head-and-heart"]}'}}]});
    },
  });
});

test("both search and generation receive the selected old message and exact excerpt", async () => {
  const replyTo = telegramReplyTarget({ ...message, quote: { text: "о переезде?", is_manual: true } });
  assert.deepEqual(replyTo, { author: "assistant", messageId: 23,
    text: "Хочешь поговорить о работе? Или о переезде?", quote: "о переезде?" });
  let requests = 0;
  await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test",
    message: "Вот про это", context: { recent: [{user: "Как прошёл экзамен?", reply: "Уже есть оценки?"}] },
    replyTo, previousReply: replyTo?.quote, read: raw => JSON.parse(raw),
    request: async (url, init) => {
      if (String(url).endsWith("/search")) return Response.json({data: [{results: []}]});
      ++requests;
      const { messages } = JSON.parse(String(init?.body));
      assert.equal(JSON.parse(messages[1].content).quotedMessageContext, replyTo?.text);
      assert.deepEqual(messages.slice(2), [
        { role: "user", content: "Как прошёл экзамен?" },
        { role: "assistant", content: "Уже есть оценки?" },
        { role: "user", content: JSON.stringify({ replyTo: { author: "assistant", selectedQuote: "о переезде?" }, text: "Вот про это" }) },
      ]);
      assert.ok(!messages[0].content.includes("о переезде?"));
      return Response.json({ choices: [{message: {content: '{"reply":"Хорошо"}'}}] });
    },
  });
  assert.equal(requests, 2);
});

test("reads the user's own caption and ignores automatic or ungrounded excerpts", () => {
  const own = { chat, message_id: 9, from: { id: 17 }, caption: "Здесь стало спокойнее" };
  const expected = { author: "user", messageId: 9, text: own.caption };
  assert.deepEqual(telegramReplyTarget({...message, reply_to_message: own}), expected);
  assert.deepEqual(telegramReplyTarget({...message, reply_to_message: own, quote: {text: "Здесь"}}), expected);
  assert.deepEqual(telegramReplyTarget({...message, reply_to_message: own, quote: {text: "придумано", is_manual: true}}), expected);
  assert.equal(telegramReplyTarget({...message, reply_to_message: {...own, chat: {id: 99}}}), undefined);
  assert.equal(telegramReplyTarget({...message, reply_to_message: {...own, forward_origin: {type: "user"}}}), undefined);
  assert.equal(telegramReplyTarget({chat, from: chat}), undefined);
});

test("offer and selected hypothesis remain distinct turns, even without remote retrieval", async () => {
  const question = "Что тебе сложно обсуждать?";
  const offer = "Может, хочется самой решать. Или вера в успех пока хрупкая. Или хочется сделать идеально.";
  const recent = [{ user: "Думаю про свой замысел", reply: question }];
  const replyTo = telegramReplyTarget({ ...message, reply_to_message: { ...original, text: offer },
    quote: { text: "Или вера в успех пока хрупкая.", is_manual: true } });
  for (const [index, id] of ["offer-hypotheses", "follow-selected-thought"].entries()) {
    const messageText = index ? "вот это откликается" : "не знаю, подскажи";
    const parsed = await askCompanion({
      apiKey: "test", base: "https://example.test", context: { recent }, message: messageText,
      previousMessage: recent.at(-1)?.user, previousReply: recent.at(-1)?.reply, replyTo: index ? replyTo : undefined,
      read: (raw, cards) => ({ reply: JSON.parse(raw).reply, ids: cards.map(c => c.id) }),
      request: async (_, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.match(messages[0].content, /двух последних ответов/);
        if (index) {
          assert.deepEqual(JSON.parse(messages.at(-1).content), {
            replyTo: { author: "assistant", selectedQuote: replyTo?.quote }, text: messageText,
          });
        }
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          reply: index ? "Иногда хочется подольше побыть с новым замыслом, прежде чем обсуждать его." : offer,
          usedCards: [id],
        }) } }] });
      },
    });
    assert.deepEqual(parsed.ids, [id]);
    recent.push({ user: messageText, reply: parsed.reply });
  }
});

test("ordinary Reply does not imply selection; question pacing yields to urgent turns", async () => {
  const target = telegramReplyTarget(message)!;
  const recent = [{ user: "Привет", reply: "Как ты?" }];
  for (const urgent of [false, true]) {
    await askCompanion({ apiKey: "test", base: "https://example.test", context: { recent },
      message: "да", replyTo: target, urgent, read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.deepEqual(JSON.parse(messages.at(-1).content).replyTo, { author: "assistant", text: target.text });
        assert.equal(messages[0].content.includes("двух последних ответов"), !urgent);
        assert.ok(!messages[0].content.includes("(follow-selected-thought)"));
        return Response.json({ choices: [{ message: { content: "{}" } }] });
      },
    });
  }
});

test("the question pause still lets the companion continue an accepted invitation", async () => {
  const invitation = "Похоже, больше всего тяготит ожидание оценки. Хочешь, предложу пару вопросов для себя?";
  const recent = [{ user: "Пока жду оценку, не могу переключиться", reply: invitation }];
  let attempts = 0;
  await askCompanion({
    apiKey: "test", base: "https://example.test", context: { recent },
    message: "да", previousReply: invitation, read: raw => JSON.parse(raw),
    request: async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const system = messages[0].content;
      assert.match(system, /Приглашение само считается вопросом/);
      assert.match(system, /отказался или сменил тему/);
      assert.match(system, /дай два-три на выбор/);
      assert.match(system, /двух последних ответов[^\n]*ясное согласие на твоё приглашение/);
      assert.deepEqual(messages.slice(-2), [
        { role: "assistant", content: invitation },
        { role: "user", content: "да" },
      ]);
      attempts++;
      return attempts === 1 ? new Response(null, { status: 422 })
        : Response.json({ choices: [{ message: { content: "{}" } }] });
    },
  });
  assert.equal(attempts, 2);
});

test("the base reply answers a practical request in short paragraphs even when card search fails", async () => {
  const recent = [{ user: "У меня две срочные задачи и к вечеру успею только одну.", reply: "Что для тебя сейчас важнее?" }];
  const text = "Сроки расставляет руководитель. Что мне сделать?";
  const context = companionContext(emptyStore(), text);
  const draft = [
    "Тебе нужно получить решение о сроках. Ты уже знаешь, сколько реально успеешь.",
    "Можно написать «К вечеру я успею либо закончить отчёт, либо сделать новую задачу. Какую поставить первой?»",
    "Если обе задачи остаются срочными, попроси уточнить, какую часть можно сдать позже или передать коллеге.",
  ].join("\n\n");
  let answerAttempts = 0;
  const parsed = await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", message: text, context: { recent },
    read: (raw, cards, status) => ({ ...readCompanionReply(raw, text, context), cards, status }),
    request: async (url, init) => {
      if (String(url).endsWith("/search")) return new Response(null, { status: 503 });
      const { messages, tools } = JSON.parse(String(init?.body));
      if (tools) return new Response(null, { status: 400 });
      const system = messages[0].content;
      assert.match(system, /Если он делится или уточняет деталь, одной полезной мысли может хватить/);
      assert.match(system, /Не заполняй ответ догадками о том, что он чувствует/);
      assert.match(system, /«что делать\?» предложи шаг, который имеет смысл при уже известных условиях/);
      assert.match(system, /дай готовую фразу с честной целью просьбы/);
      assert.match(system, /Это работает и без карточки/);
      assert.match(system, /Если просят выслушать, побудь рядом/);
      assert.match(system, /В одном из двух последних ответов/);
      return ++answerAttempts === 1 ? new Response(null, { status: 422 })
        : Response.json({ choices: [{ message: { content: JSON.stringify({ reply: draft, notes: [], usedCards: [], noCardReason: "support" }) } }] });
    },
  });
  assert.equal(parsed.reply, draft);
  assert.deepEqual(parsed.cards, []);
  assert.equal(parsed.status, "failed");
  assert.equal(answerAttempts, 2);
});
