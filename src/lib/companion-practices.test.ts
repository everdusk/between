import assert from "node:assert/strict";
import { test } from "node:test";
import { askCompanion } from "./companion-model";
import { reflectionContext } from "./companion-flow";
import { companionProviderFor } from "./companion-provider";
import { companionEverydayPrompt, companionPrompt } from "./companion-prompt";
import { mentionsBreakup, dialogueCards, recognizesOwnResult } from "./companion-dialogue-cards";
import { findPractice } from "./companion-practices";
import { practiceFooter } from "./companion-search";

test("only Luna card planning prefers Google without changing the eligible providers", () => {
  for (const model of ["gpt-6-luna", "openai/gpt-6-luna"]) {
    const policy = { data_collection: "deny", require_parameters: true,
      only: ["azure", "google-vertex/global"], allow_fallbacks: false };
    assert.deepEqual(companionProviderFor(model, "card_plan"), {
      ...policy, order: ["google-vertex/global", "azure"],
    });
    assert.deepEqual(companionProviderFor(model), { ...policy, order: policy.only });
  }
  for (const model of ["gpt-6-luna-pro", "openai/gpt-6-luna-pro", "custom"]) {
    assert.deepEqual(companionProviderFor(model, "card_plan"), companionProviderFor(model));
  }
});

test("Luna Pro stays on its eligible Azure route and custom writers keep their available providers", () => {
  for (const model of ["gpt-6-luna-pro", "openai/gpt-6-luna-pro"]) {
    assert.deepEqual(companionProviderFor(model), {
      data_collection: "deny", require_parameters: true,
      order: ["azure"], only: ["azure"], allow_fallbacks: false,
    });
  }
  assert.deepEqual(companionProviderFor("other-writer"), { data_collection: "deny", require_parameters: true });
});

test("breakup detection supplies a topic without selecting a spoken response", () => {
  for (const text of ["Мой бывший позвонил", "Скучаю по бывшему.", "Вчера виделась с бывшей девушкой.", "Мы расстались зимой.", "Мы больше не вместе.", "Нашла фотку бывшего в старом рюкзаке.", "После развода сплю лучше."]) {
    assert.ok(mentionsBreakup(text));
  }
  for (const text of ["Скучаю по бывшей работе", "Думаю о бывшей квартире.", "Мы с бывшей одноклассницей в кафе.", "Хочу увидеть сестру.", "Нашла фото бывшей коллеги.", "Мы с бывшим начальником не виделись год."]) {
    assert.equal(mentionsBreakup(text), false);
  }
});

test("own achievement is distinguished from luck, another person's experience and genuine celebration", () => {
  const history = ["Я защитила идею на практикуме"];
  for (const message of ["у меня все равно ощущение что любой бы смог", "Каждый справился бы.",
    "Просто повезло", "Но гордости нет"]) assert.ok(recognizesOwnResult(message, history), message);
  assert.ok(recognizesOwnResult("Сегодня сдала ДЗ и вроде должна гордиться собой, но этого не происходит", []));
  for (const message of ["Не любой бы смог", "Она говорит, что любой бы смог", "Ей просто повезло",
    "Сегодня я горжусь собой!", "Любой бы смог мне помочь?"]) assert.ok(!recognizesOwnResult(message, history), message);
  assert.ok(!recognizesOwnResult("С автобусом просто повезло", []));
});

test("semantic hits select the revised local card text while the hosted edition remains indexed", async () => {
  const result = await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", message: "Мы всё обсудили, и поручение снова осталось на мне.",
    context: {}, read: (raw, cards) => ({ reply: JSON.parse(raw).reply, cards }),
    request: async (url, init) => {
      if (String(url).endsWith("/search"))
        return Response.json({ data: [{ results: [{ path: "task-follow-through.md", text: "Старая версия." }] }] });
      const body = JSON.parse(String(init?.body));
      return Response.json({ choices: [{ message: body.tools ? { tool_calls: [{ function: {
        name: "search_practices", arguments: '{"query":"договорённость о поручении и сроках"}',
      } }] } : { content: '{"reply":"Можно выбрать срок вместе.","usedCards":["task-follow-through"]}' } }] });
    },
  });
  assert.match(result.cards.find(card => card.id === "task-follow-through")?.text ?? "", /Не поручай/);
});

test("discounting a result directly supplies guidance even with three unrelated hits; preserves opt-outs and attribution", async () => {
  const recent = [{ user: "Я сдала работу и защитила свою идею.", reply: "Что тебе в ней нравится?" }];
  const line = "у меня все равно ощущение что любой бы смог";
  const id = "recognize-own-result";
  for (const mode of ["applied", "unused", "listen", "urgent"]) {
    const eligible = mode === "applied" || mode === "unused";
    let lookups = 0;
    const footer = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", urgent: mode === "urgent",
      context: { recent }, message: mode === "listen" ? "Просто послушай. " + line : line,
      read: (raw, cards, status) => {
        const parsed = JSON.parse(raw);
        return practiceFooter(parsed.usedCards, cards, status, parsed.noCardReason);
      },
      request: async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith("/search")) {
          lookups++;
          if (eligible) assert.equal(body.query, dialogueCards.find(c => c.id === id)?.title);
          return Response.json({ data: [{ results: ["one", "two", "three"].map(name => ({ path: name + ".md", text: "Другой приём" })) }] });
        }
        assert.ok(!body.tools);
        assert.equal(body.messages[0].content.includes("(" + id + ")"), eligible);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "Тест",
          usedCards: mode === "applied" ? [id] : [], noCardReason: "support" }) } }] });
      },
    });
    assert.equal(lookups, eligible ? 1 : 0);
    assert.equal(footer.includes("Свой результат кажется мелочью"), mode === "applied");
  }
});

test("search can retrieve one bundled dialogue card, use the book index, or leave a simple exchange alone", async () => {
  const recent = [
    { user: "На выходных было тоскливо", reply: "В какой момент особенно?" },
    { user: "Когда шла за покупками", reply: "Чего тебе тогда хотелось?" },
  ];
  for (const choice of ["lonely-company", "compare-conversations", "plain", "unknown-id"]) {
    const compare = choice === "compare-conversations";
    const message = compare ? "С сестрой легко делиться, а с другом почему-то сложнее" : "Просто чтоб ктото за компанию пошёл";
    const query = compare ? "разные ожидания от общения" : "одиночество и повседневное общение";
    let searches = 0;
    const reply = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "test",
      context: { recent }, message,
      read: (raw, cards, status) => ({ raw, ids: cards.map(c => c.id), status }),
      request: async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith("/search")) {
          searches++;
          assert.equal(body.query, query);
          return Response.json({ data: [{ results: [] }] });
        }
        assert.equal(body.model, "gpt-6-luna");
        assert.deepEqual(body.messages.slice(-3).map((m: { content: string }) => m.content),
          [recent[1].user, recent[1].reply, message]);
        if (body.tools) {
          assert.ok(body.tools[0].function.parameters.properties.dialogueCard.enum.includes("lonely-company"));
          return Response.json({ choices: [{ message: { tool_calls: [{ function: { name: "search_practices",
            arguments: JSON.stringify({ dialogueCard: choice, query }) } }] } }] });
        }
        const chosen = dialogueCards.some(card => card.id === choice);
        const supplied = JSON.parse(body.messages[1].content).practiceCards ?? [];
        assert.deepEqual(supplied.map((card: { id: string }) => card.id), chosen ? [choice] : []);
        assert.ok(!JSON.stringify(body.messages).includes(dialogueCards[0].text));
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          reply: compare ? "Может, от этих разговоров ты ждёшь разного." : "Вдвоём и по магазинам веселее.",
          usedCards: chosen ? [choice] : [], noCardReason: "support",
        }) } }] });
      },
    });
    assert.equal(searches, choice === "plain" ? 0 : 1);
    assert.deepEqual(reply.ids, dialogueCards.some(card => card.id === choice) ? [choice] : []);
  }
});

test("the search runs even if the model skips or rejects the requested tool call", async () => {
  for (const rejectTool of [false, true]) {
    let calls = 0;
    await askCompanion({
      apiKey: "test",
      base: "https://example.test",
      knowledgeBaseId: "kb_test",
      message: "Мне трудно решить, как к этому относиться",
      context: {},
      read: raw => JSON.parse(raw),
      request: async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith("/search")) {
          assert.equal(++calls, 2);
          assert.equal(body.provider, undefined);
          return Response.json({data: [{results: []}]});
        }
        assert.deepEqual(body.provider, {
          data_collection: "deny", require_parameters: true,
          order: ["azure", "google-vertex/global"], only: ["azure", "google-vertex/global"], allow_fallbacks: false,
        });
        if (++calls === 1) {
          assert.equal(body.tools[0].function.name, "search_practices");
          assert.deepEqual(body.tool_choice, { type: "function", function: { name: "search_practices" } });
          if (rejectTool) return new Response(null, { status: 400 });
        } else {
          assert.equal(body.response_format.type, "json_schema");
          assert.equal(body.tools, undefined);
          assert.equal(calls, 3);
        }
        return Response.json({
          choices: [
            {
              message: {
                content: '{"reply":"Привет","notes":[],"followUp":""}',
              },
            },
          ],
        });
      },
    });
    assert.equal(calls, 3);
  }
});

test("a failed query-writing call leaves time for database search and the actual reply", async t => {
  const deadlines = new Map<number, AbortController>();
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const controller = new AbortController();
    deadlines.set(ms, controller);
    return controller.signal;
  });
  const info = t.mock.method(console, "info", () => {});
  const message = "Мне трудно решить, как к этому относиться";
  for (const failure of ["timeout", "request_error", 502]) {
    let prepareSignal: AbortSignal | null | undefined;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test",
      message, context: {},
      read: (raw, cards, status) => ({ raw, cards, status }),
      request: async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith("/search")) {
          assert.ok(prepareSignal);
          assert.notEqual(init?.signal, prepareSignal);
          assert.equal(init?.signal?.aborted, false);
          assert.ok(deadlines.has(6000));
          assert.ok(!body.query.includes(message));
          return Response.json({ data: [{ results: [{ path: "mi-meaning.md", text: "# Услышать смысл" }] }] });
        }
        if (body.tools) {
          prepareSignal = init?.signal;
          assert.deepEqual(body.reasoning, { effort: "low", exclude: true });
          assert.ok(!body.messages[0].content.includes(companionPrompt));
          if (failure === 502) return new Response(null, { status: 502 });
          if (failure === "request_error") throw new TypeError("fetch failed");
          deadlines.get(10_000)!.abort(new DOMException("timed out writing query", "TimeoutError"));
          prepareSignal!.throwIfAborted();
        }
        assert.ok(prepareSignal);
        assert.notEqual(init?.signal, prepareSignal);
        assert.equal(init?.signal?.aborted, false);
        assert.deepEqual(body.reasoning, { effort: "medium", exclude: true });
        assert.ok(body.messages[0].content.startsWith(companionEverydayPrompt));
        return Response.json({ choices: [{ message: { content: '{"reply":"Я слушаю","usedCards":[],"noCardReason":"support"}' } }] });
      },
    });
    assert.equal(JSON.parse(result.raw).reply, "Я слушаю");
    assert.equal(result.status, 1);
    assert.equal(result.cards[0]?.id, "mi-meaning");
    const event = info.mock.calls.filter(c => c.arguments[0] === "companion_practice_search").at(-1)?.arguments[1];
    assert.equal(event?.stage, "database");
    assert.equal(event.reason, "ok");
    assert.equal(event.prepareReason, typeof failure === "string" ? failure : undefined);
    assert.equal(event.prepareHttpStatus, typeof failure === "number" ? failure : undefined);
  }
});

test("practice diagnostics distinguish both deadlines, HTTP and unreadable responses without logging chat text", async t => {
  const deadlines = new Map<number, AbortController>();
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const controller = new AbortController();
    deadlines.set(ms, controller);
    return controller.signal;
  });
  const events: Record<string, unknown>[] = [];
  t.mock.method(console, "info", (key: string, fields: Record<string, unknown>) => {
    if (key === "companion_practice_search") events.push(fields);
  });
  const message = "На него нельзя рассчитывать";
  for (const reason of ["lookup_timeout", "database_timeout", "http_error", "request_error", "invalid_json", "ok"]) {
    const status = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", message, context: {},
      read: (_, __, status) => status,
      request: async (url, init) => {
        if (!String(url).endsWith("/search")) return Response.json({ choices: [{ message: { content:
          JSON.stringify({ reply: "Я слушаю", usedCards: [], noCardReason: "support" }) } }] });
        if (reason.endsWith("_timeout")) {
          deadlines.get(reason === "lookup_timeout" ? 18000 : 6000)!.abort(new DOMException("timeout", "TimeoutError"));
          init!.signal!.throwIfAborted();
        }
        if (reason === "http_error") return new Response(null, { status: 429 });
        if (reason === "request_error") throw new TypeError(message);
        if (reason === "invalid_json") return new Response(message);
        return Response.json({ data: [{ results: [] }] });
      },
    });
    assert.equal(events.length, 1);
    const event = events.pop()!;
    assert.equal(event.stage, "database");
    assert.equal(event.result, status);
    assert.equal(event.reason, reason);
    assert.equal(event.httpStatus, reason === "http_error" ? 429 : undefined);
    assert.ok(typeof event.prepareMs === "number" && event.prepareMs >= 0);
    assert.ok(typeof event.databaseMs === "number" && event.databaseMs >= 0);
    assert.ok(!JSON.stringify(event).includes(message));
  }
});

test("recognises lack of support without pathologising independence or overriding a request to listen", () => {
  for (const line of ["Не на кого положиться", "Всё на мне, могу рассчитывать только на себя", "На него нельзя рассчитывать"]) {
    assert.equal(findPractice(line)?.id, "relying-on-others");
  }
  assert.notEqual(findPractice("Я люблю делать это сама")?.id, "relying-on-others");
  assert.equal(findPractice("Просто хочу выговориться. На него нельзя рассчитывать")?.id, "listen");
});

test("a generic support draft gets one content retry; a bare change of attribution never earns a citation", async () => {
  const id = "recognize-own-result";
  for (const revision of ["changed", "unchanged", "unavailable"]) {
    const draft = { reply: "Твои усилия реальны.", usedCards: [], noCardReason: "support", notes: [] };
    const grounded = "Идею для защиты выбрала ты. Даже если бы кто-то ещё мог её защитить, этот выбор всё равно твой.";
    let calls = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", context: { recent: [{ user: "Я выбрала и защитила идею", reply: "Что тебе понравилось?" }] },
      message: "У меня всё равно ощущение что любой бы смог", read: raw => JSON.parse(raw),
      request: async (_, init) => {
        calls++;
        const messages = JSON.parse(String(init?.body)).messages;
        if (calls === 1) return Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] });
        assert.match(messages.at(-1).content, /перепиши reply/);
        if (revision === "unavailable") return new Response(null, { status: 503 });
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          reply: revision === "changed" ? grounded : draft.reply, usedCards: [id], notes: ["unexpected"],
        }) } }] });
      },
    });
    assert.equal(calls, 2);
    assert.equal(result.reply, revision === "changed" ? grounded : draft.reply);
    assert.deepEqual(result.usedCards, revision === "changed" ? [id] : []);
    assert.deepEqual(result.notes, []);
  }
});

test("a repeated handoff reaches the answer prompt even when the index finds nothing", async () => {
  const message = "С бытом так же. Прошу забрать заказ, а он забывает, и я весь день держу это в голове.";
  const card = findPractice(message);
  assert.equal(card?.id, "task-follow-through");
  assert.equal(findPractice("Просто послушай. " + message)?.id, "listen");
  assert.notEqual(findPractice("Приходится напоминать себе делать перерывы")?.id, card.id);
  let checked = false;
  await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "test", context: {}, message,
    request: async (url, init) => {
      if (String(url).endsWith("/search")) return Response.json({ data: [{ results: [] }] });
      const body = JSON.parse(String(init?.body));
      assert.ok(body.messages[0].content.includes(card.guidance));
      checked = true;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: "test", usedCards: [card.id] }) } }] });
    },
    read: (_, cards) => cards,
  });
  assert.ok(checked);
});

test("chooses a practice from the current intent, using the previous question for a short answer", () => {
  const previous = "Есть кто-то конкретный, чьей реакции ты опасаешься?";
  const cases = [
    ["Ну есть один друг от чьего мнения я завишу", "judgment"],
    ["Мама", "judgment"],
    ["Ты меня не понял, я боюсь осуждения", "repair"],
    ["Он тогда высмеял мою работу", "hurt"],
    ["Помоги написать ему сообщение", "wording"],
    ["Я всё-таки отправила письмо", "return"],
    ["Без советов, просто хочу выговориться", "listen"],
    ["Помоги, что может значить такой сон?", "dream-exploration"],
    ["Почему мне постоянно снится одна и та же остановка?", "dream-exploration"],
    ["Разбери мой сон", "dream-exploration"],
    ["Запиши: почему мне снится поезд?", undefined],
    ["Почему мне снится поезд? Просто послушай", "listen"],
    ["Как наладить режим сна?", undefined],
    ["Да", undefined],
    ["Мама купила цветы", undefined],
    ["Запиши: я опять себя накручиваю", undefined],
    ["У всех вышло, а у меня нет", "self-judgment"],
    ["у других получилось а у меня нет", "self-judgment"],
    ["Сравниваю себя с однокурсниками", "self-judgment"],
    ["Я сравневаю себя с другими", "self-judgment"],
    ["Мои ровесники уже открыли студии, а я всё ещё учусь", "self-judgment"],
    ["Ровесники уже нашли квартиру", undefined],
    ["У всех вышло обновление, а у меня нет", undefined],
    ["Без советов. У всех вышло, а у меня нет", "listen"],
    ["Ничего, я просто рассуждаю", "mi-thinking-aloud"],
    ["Давай вместе подумаем, почему так выходит", "mi-thinking-aloud"],
    ["Я логически понимаю, что у встречи могло быть другое время, но всё равно", "cbt-head-and-heart"],
    ["Думаю вслух: умом я понимаю, что люди заняты, а мне всё равно обидно", "cbt-head-and-heart"],
    ["Я просто рассуждаю, просто послушай", "listen"],
    ["Запиши: я думаю вслух", undefined],
    ["Сегодня на занятии были пространственные задачи", undefined],
    ["Я логически понимаю объяснение", undefined],
    ["Головой понимаю, что далеко, но всё равно поеду", undefined],
    ["Не хочу порассуждать об этом", undefined],
  ] as const;
  for (const [message, expected] of cases) {
    assert.equal(findPractice(message, previous)?.id, expected, message);
  }
  assert.equal(findPractice("Мама")?.id, undefined);
});

test("recognises comparisons and attributes only cited sources from the actual generation request", async () => {
  for (const explicit of [true, false]) {
    let searches = 0, generations = 0;
    const footer = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test",
      context: {}, message: explicit ? "У всех вышло, а у меня нет" : "Как смотреть на это по-другому?",
      read: (raw, cards, failed) => practiceFooter(JSON.parse(raw).usedCards, cards, failed),
      request: async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith("/kb_test/search")) {
          searches++;
          assert.match(body.query, /сравнение себя/i);
          return Response.json({data: [{ results: [
            { path: "books/cbt-double-standard.md", text: "books/cbt-double-standard.md — Двойной стандарт\n\nТекст карточки" },
          ] }]});
        }
        if (body.tools) return Response.json({choices: [{message: {tool_calls: [{function: {
          name: "search_practices", arguments: JSON.stringify({query: "сравнение себя с ровесниками"}),
        }}]}}]});
        generations++;
        assert.equal(JSON.parse(body.messages[1].content).practiceCards[0].id, "cbt-double-standard");
        return Response.json({choices: [{message: {content: '{"reply":"Отклик","usedCards":["cbt-double-standard","invented"]}'}}]});
      },
    });
    assert.equal(searches, 1);
    assert.equal(generations, 1);
    assert.equal(footer, "Карточки ответа · Двойной стандарт (из базы получено 1)");
  }
});

test("the comparison conversation consults the index on each continuation, including a one-word answer", async () => {
  const turns = [
    ["Когда я вроде трачу столько же времени а результат хуже", "Что для тебя значит разрыв в результатах?"],
    ["Странный вопрос. Разрыв в результатах приводит к выводу", "Что делает вывод о таланте убедительным в этом разрыве результатов?"],
    ["Ну факт разницы", "Ты сравниваешь себя с людьми, у которых был похожий старт?"],
    ["Да", "В первую очередь предыдущий опыт или одинаковое время?"],
    ["Если есть предыдущий опыт, то легче. Если условия полностью одинаковые, то сложно", "Спасибо"],
  ];
  for (const [i, [message]] of turns.entries()) {
    const [previousMessage, previousReply] = turns[i - 1] ?? [];
    const calls: string[] = [];
    const status = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test",
      context: {}, message, previousMessage, previousReply,
      read: (_, __, status) => status,
      request: async (url, init) => {
        calls.push(String(url).split("/").at(-1)!);
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith("/search")) {
          assert.match(body.query, /сравнение себя/i);
          return Response.json({data: [{results: []}]});
        }
        assert.equal(body.tools, undefined);
        return Response.json({choices: [{message: {content: "{}"}}]});
      },
    });
    assert.equal(status, 0);
    assert.deepEqual(calls, ["search", "completions"], message);
  }
});

test("closing, saving, or an urgent turn does not inherit the previous comparison search", async () => {
  for (const [message, urgent] of [["Спасибо!", false], ["Давай другую тему", false], ["На сегодня хватит", false], ["Запиши: про работу", false], ["Да", true]] as const) {
    await askCompanion({apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test",
      context: {}, previousReply: "Ты сравниваешь себя с людьми?", message, urgent,
      read: (_, cards, status) => { assert.deepEqual(cards, []); assert.equal(status, "skipped"); },
      request: async (url, init) => {
        assert.ok(String(url).endsWith("/completions"));
        assert.equal(JSON.parse(String(init?.body)).tools, undefined);
        return Response.json({choices: [{message: {content: "{}"}}]});
      },
    });
  }
});

test("an unavailable index still allows a grounded local source or a candid empty trace", async () => {
  await askCompanion({
    apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test",
    context: {}, message: "У всех вышло, а у меня нет",
    request: async url => String(url).endsWith("/search") ? new Response(null, {status: 503}) :
      Response.json({ choices: [{message: {content: "{}"}}] }),
    read: (_, cards, failed) => {
      assert.equal(failed, "failed");
      assert.match(practiceFooter(["self-judgment"], cards, failed), /Самокритика/);
      assert.match(practiceFooter(["unknown"], cards, failed), /поиск недоступен/);
      assert.match(practiceFooter([], cards, 2), /бот не указал источник/);
      assert.match(practiceFooter(undefined, cards, "skipped"), /бот не указал источник/);
    },
  });
});

test("writer timing records failed requests once without including private input or errors", async t => {
  const info = t.mock.method(console, "info", () => {});
  const message = "Вчера у меня было собеседование.";
  let calls = 0;
  for (const remaining of [10, 1]) {
    await assert.rejects(askCompanion({
      apiKey: "test", base: "https://example.test", message, context: {}, remaining, read: raw => raw,
      request: async () => {
        if (++calls === 2) return new Response(null, { status: 503 });
        throw new DOMException("PRIVATE_ERROR", "TimeoutError");
      },
    }), { name: "TimeoutError" });
  }
  const metrics = info.mock.calls.filter(c => c.arguments[0] === "companion_writer_call").map(c => c.arguments[1]);
  assert.deepEqual(metrics.map(m => m.result), ["timeout", "http_503", "timeout"]);
  assert.ok(metrics.every(m => m.ms >= 0 && m.messageChars > 0));
  assert.doesNotMatch(JSON.stringify(metrics), /PRIVATE_ERROR|собеседование/);
});

test("the pilot corrects an unexplained empty attribution once without re-searching or altering diary writes", async t => {
  const info = t.mock.method(console, "info", () => {});
  const original = { reply: "Давай подумаем.", usedCards: [], notes: [{ detail: "Первая заметка" }], followUp: "Как прошла встреча?" };
  for (const outcome of ["source", "support", "invalid", "timeout"]) {
    let searches = 0, calls = 0;
    const message = "У всех вышло, а у меня нет";
    const sizes: number[] = [];
    const answer = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test",
      context: { reflection: reflectionContext([], message, undefined), recent: [], cardWork: [] },
      message,
      read: (raw, cards, status) => {
        const result = JSON.parse(raw);
        return { ...result, footer: practiceFooter(result.usedCards, cards, status, result.noCardReason) };
      },
      request: async (url, init) => {
        if (String(url).endsWith("/search")) {
          searches++;
          return Response.json({data:[{results:["one","two","three"].map(id => ({path:id+".md",text:id+" — Карточка "+id}))}]});
        }
        calls++;
        const body = JSON.parse(String(init?.body));
        assert.match(body.messages[0].content, /Доступные id карточек/);
        sizes.push(JSON.stringify(body.messages).length);
        if (calls === 2) {
          const facts = JSON.parse(body.messages[1].content);
          assert.deepEqual(Object.keys(facts).sort(), ["current", "practiceCards"]);
          assert.ok(facts.practiceCards.some((c: { id: string }) => c.id === "two"));
          assert.equal(JSON.parse(body.messages[2].content).reply, original.reply);
        }
        assert.deepEqual(body.provider, {
          data_collection: "deny", require_parameters: true,
          order: ["azure", "google-vertex/global"], only: ["azure", "google-vertex/global"], allow_fallbacks: false,
        });
        if (calls === 2 && outcome === "timeout") throw new Error("timeout");
        const revision = outcome === "support"
          ? {reply: original.reply, usedCards: [], noCardReason: "support"}
          : {reply: "Что ты тогда подумала о себе?", usedCards: [outcome === "source" ? "two" : "invented"], notes: [], followUp: ""};
        return Response.json({id: "chat-test-" + calls, usage: { cost_rub: 0.25 },
          choices:[{message:{content:JSON.stringify(calls === 1 ? original : revision)}}]});
      },
    });
    assert.equal(calls, 2);
    assert.equal(searches, 1);
    assert.ok(sizes[1] < sizes[0] / 2, "attribution must not resend the whole writer prompt");
    if (outcome !== "timeout") assert.ok(info.mock.calls.some(c => c.arguments[0] === "companion_usage" &&
      c.arguments[1]?.stage === "attribution" && c.arguments[1]?.requestId === "chat-test-2" && c.arguments[1]?.rub === 0.25));
    assert.deepEqual(answer.notes, original.notes);
    assert.equal(answer.followUp, original.followUp);
    assert.equal(answer.reply, original.reply);
    assert.match(answer.footer, /из базы получено 3/);
    if (outcome === "source") assert.match(answer.footer, /Карточка two/);
    else if (outcome === "support") assert.match(answer.footer, /поддержка без отдельного приёма/);
    else { assert.match(answer.footer, /бот не указал источник/); assert.equal(answer.reply, original.reply); }
  }
});

test("the plain retry reports only a card it explicitly names from the retrieved set", async () => {
  const reply = "Может помочь вспомнить, что именно ты сделала для этого результата.";
  for (const [marker, footerPattern] of [
    ["\r\nCARD: two", /Карточка two \(из базы получено 3\)/],
    ["\nCARD: none", /поддержка без отдельного приёма/],
    ["\nCARD: invented", /запасной ответ без метки источника/],
    ["", /запасной ответ без метки источника/],
  ] as const) {
    let queries = 0;
    let replies = 0;
    const result = await askCompanion({
      apiKey: "test", base: "https://example.test", knowledgeBaseId: "kb_test", context: {},
      message: "У всех вышло, а у меня нет",
      read: (raw, cards, status, replyOnly) => {
        const parsed = JSON.parse(raw);
        return { ...parsed, footer: practiceFooter(parsed.usedCards, cards, status, parsed.noCardReason, replyOnly) };
      },
      request: async (url, init) => {
        if (String(url).endsWith("/search")) {
          queries++;
          return Response.json({ data: [{ results: ["one", "two", "three"].map(id => ({ path: id + ".md", text: id + " — Карточка " + id })) }] });
        }
        replies++;
        if (replies === 2) assert.match(JSON.parse(String(init?.body)).messages[0].content, /CARD: none/);
        return Response.json({ choices: [{
          finish_reason: "stop", message: { content: replies === 1 ? '{"reply":' : reply + marker },
        }] });
      },
    });
    assert.equal(result.reply, reply);
    assert.equal(result.notes, undefined);
    assert.match(result.footer, footerPattern);
    assert.equal(queries, 1);
    assert.equal(replies, 2);
  }
});

test("adds only the retrieved guidance to the model prompt and leaves diary context in user data", async () => {
  const context = { recent: [], diary: { notes: [{ text: "Старая запись" }] } };
  const message = "Как отказать коллеге?";
  const card = findPractice(message)!;
  assert.equal(card.id, "wording");
  for (const urgent of [false, true]) {
    await askCompanion({
      apiKey: "test",
      base: "https://example.test",
      message,
      context,
      urgent,
      read: raw => JSON.parse(raw),
      request: async (_, init) => {
        const { messages } = JSON.parse(String(init?.body));
        assert.equal(messages[0].content.startsWith(companionPrompt), true);
        assert.equal(messages[0].content.includes(card.guidance), !urgent);
        assert.equal(messages[0].content.includes("Старая запись"), false);
        assert.deepEqual(messages.slice(1), [
          { role: "user", content: JSON.stringify({ diary: context.diary }) },
          { role: "user", content: message },
        ]);
        return Response.json({ choices: [{ message: { content: "{}" } }] });
      },
    });
  }
});
