import assert from "node:assert/strict";
import { test } from "node:test";
import { proofreadCompanionReply } from "./companion-model";
import { applyCompanionProofreading } from "./companion-proofread";
import { acceptCompanionProse, clarificationReply, cutCompanionRecap, reviewSentences } from "./companion-prose";

test("credit a correction to the actual speaker and keep a standalone contribution", () => {
  const fact = "Билет уже есть";
  const opening = fact + ".";
  const question = "С кем хочется пойти?";
  const answer = opening + " " + question;
  const fields = { correctedFact: fact, echoedOpening: opening, previousClaim: "Ты ещё не купила билет.",
    acknowledgment: "Я зря так решила. Билет уже есть." };
  assert.equal(clarificationReply(answer, "Когда выставка?", fact, fields), question);
  assert.equal(clarificationReply(answer, fields.previousClaim, fact, fields, fields.previousClaim), "Я зря так решила. " + question);
  assert.equal(clarificationReply(answer, fields.previousClaim, fact, fields), question);
  assert.equal(clarificationReply(answer, "Когда выставка?", "Я не об этом.", fields), answer);
  assert.equal(clarificationReply(opening, "Когда выставка?", fact, fields), opening);
  assert.equal(clarificationReply("Я неверно поняла про дату. " + question, "Когда выставка?", fact, {}), question);
});

const fixes = [
  { span: "Иногда кровата с утра", from: "кровата", to: "кровать" },
  { span: "утро было приятный", from: "приятный", to: "приятным" },
];

test("removes a dangling object before a fear clause without rewriting a quotation", async () => {
  const malformed = "Её ты боялась, что забракуют твой отчёт.";
  assert.equal((await applyCompanionProofreading({reply: malformed}, [], [])).reply, "Ты боялась, что забракуют твой отчёт.");
  const quoted = `Ты привела фразу «${malformed}»`;
  assert.equal((await applyCompanionProofreading({reply: quoted}, [], [malformed])).reply, quoted);
  const nested = `Ты написала «В дневнике была фраза «Ты уточнила» и ${malformed}»`;
  assert.equal((await applyCompanionProofreading({reply: nested}, [], [nested])).reply, nested);
  const clear = "Её ты боялась, хотя она не проверяла работу.";
  assert.equal((await applyCompanionProofreading({reply: clear}, [], [])).reply, clear);
});

test("proofreading cannot swap the outcomes of two tasks in one sentence", async () => {
  const original = {reply: "Первую домашку приняли, вторую вернули на доработку."};
  const changed = "Первую домашку вернули на доработку, вторую приняли.";
  assert.equal(await acceptCompanionProse(original, changed, []), original);
});

test("proofreads spelling and agreement without changing the saved note or card", async () => {
  const draft = { reply: "Иногда кровата с утра выигрывает. Здорово, что утро было приятный. Похоже, сегодня можно выдохнуть.",
    recallTags: { hypothesis: { quote: "Похоже, сегодня можно выдохнуть", tag: "утро" } },
    notes: [{ kind: "situation", quote: "Мне было уютно", detail: "Приятное утро" }], usedCards: ["small-change"] };
  await assert.doesNotReject(async () => {
    const result = await proofreadCompanionReply(draft, {
      apiKey: "test", base: "https://example.test", protectedSources: ["Мне было уютно"],
      request: async (_url, init) => {
        const { messages, model, response_format } = JSON.parse(String(init?.body));
        assert.equal(model, "gpt-6-luna");
        assert.equal(response_format, undefined);
        assert.deepEqual(JSON.parse(messages[1].content), { draft: draft.reply });
        return Response.json({ choices: [{ finish_reason: "stop", message: {
          content: "Иногда кровать с утра выигрывает. Здорово, что утро было приятным. Похоже, сегодня можно выдохнуть.",
        } }] });
      },
    });
    assert.equal(result.reply, "Иногда кровать с утра выигрывает. Здорово, что утро было приятным. Похоже, сегодня можно выдохнуть.");
    assert.equal(result.recallTags, draft.recallTags);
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

test("the language editor can preserve an independent reaction without turning it into a question", async () => {
  const opening = "Получается, ты оставила чемодан дома.";
  for (const [ending, independent] of [["Я рада за тебя.", true], ["Поэтому всё прошло легко.", false]] as const) {
    const reply = opening + " " + ending;
    const edited = await proofreadCompanionReply({ reply }, { apiKey: "test", base: "https://example.test", protectedSources: [],
      currentUtterance: "Оставила чемодан дома.", request: async () => Response.json({ choices: [{ message: {
        content: JSON.stringify({ prose: reply, cuts: [{ index: 0, quote: "Оставила чемодан дома" }] }),
      } }] }) });
    assert.equal(edited.reply, independent ? ending : reply);
  }
});

test("the language editor may omit only an exact redundant opening before a complete question", async () => {
  const opening = "Ты уже написала заявку.";
  const question = "Кто принимает решение?";
  const original = { reply: opening + " " + question, notes: [{ kind: "situation" }] };
  for (const [quote, expected] of [["Уже написала заявку", question], ["Ты написала.", original.reply], [null, original.reply]]) {
    const result = await proofreadCompanionReply(original, {
      apiKey: "test", base: "https://example.test", protectedSources: [], currentUtterance: "Уже написала заявку.",
      request: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.response_format.type, "json_object");
        assert.equal(JSON.parse(body.messages[1].content).currentUtterance, "Уже написала заявку.");
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          prose: original.reply, cuts: quote ? [{ index: 0, quote }] : [],
        }) } }] });
      } });
    assert.equal(result.reply, expected);
    assert.equal(result.notes, original.notes);
  }
});

test("the editor can keep an exact standalone ending but cannot invent one or discard a condition", async () => {
  const ending = "Хорошего вечера!";
  const lead = "Ты выбрала книгу. Она уже у тебя в руках. ";
  for (const [prefix, quote, cut] of [
    [lead, "Нашла книгу", true], [lead, "Закрыла книгу", false], [lead, null, false],
    ["Если стемнеет, включи свет. Книга уже у тебя. ", "Нашла книгу", false],
  ] as const) {
    const reply = prefix + ending;
    const result = await proofreadCompanionReply({ reply }, {
      apiKey: "test", base: "https://example.test", protectedSources: [], currentUtterance: "Нашла книгу, пойду читать.",
      request: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        prose: reply, cuts: quote ? [{ index: 0, quote }, { index: 1, quote }] : [],
      }) } }] }),
    });
    assert.equal(result.reply, cut ? ending : reply);
  }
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

test("a card and unavailable editor do not force a verbatim recap before a complete question", async () => {
  const source = "Я передумала выходить на смену. Мне эта неделя вообще-то нужна для переезда.";
  const question = "Какие даты тебе предложили?";
  const draft = { reply: "Ох, понимаю, почему сроки поджимают: эта неделя тебе нужна для переезда. " + question,
    usedCards: ["wording"], notes: [{ kind: "situation" }] };
  const edited = await proofreadCompanionReply(draft, { apiKey: "test", base: "https://example.test",
    currentUtterance: source, protectedSources: [source], request: async () => Response.json({}, { status: 503 }) });
  assert.deepEqual(edited, { ...draft, reply: question });
});

test("remove an echo in the middle or at the end but keep quotes, questions and the only useful reply", () => {
  const user = ["Завтра экзамен."];
  const check = (reply: string, index: number, reaction?: string, allowReaction = false) =>
    cutCompanionRecap(reply, reviewSentences(reply), [{ index, quote: user[0] }], reaction, user, allowReaction);
  assert.equal(check("Ох, сочувствую. Экзамен уже завтра. Есть кому тебя подменить?", 1), "Ох, сочувствую. Есть кому тебя подменить?");
  assert.equal(check("Обнимаю. Экзамен уже завтра.", 1), "Обнимаю.");
  assert.equal(check("Напиши: «Завтра экзамен». Удачи!", 0), "Напиши: «Завтра экзамен». Удачи!");
  assert.equal(check("Экзамен завтра? Хорошо.", 0), "Экзамен завтра? Хорошо.");
  assert.equal(check("Экзамен уже завтра.", 0), "Экзамен уже завтра.");
  assert.equal(check("Экзамен уже завтра.", 0, "Держу кулачки!", true), "Держу кулачки!");
});

test("an isolated acknowledgment can be rewritten, but a second question or invented card attribution cannot", async () => {
  const user = "Мне пора выбрать день, а оба варианта неудобные.";
  const useful = "Можно сначала узнать, получится ли передвинуть одну из встреч.";
  for (const [candidate, usedCards, expected] of [
    [useful, [], useful], ["Какие дни тебе предложили?", [], "Понимаю тебя."],
    [useful, ["unknown-book-method"], "Понимаю тебя."], ["Понимаю.", [], "Понимаю тебя."],
  ] as const) {
    const result = await proofreadCompanionReply({ reply: "Понимаю тебя.", usedCards }, {
      apiKey: "test", base: "https://example.test", protectedSources: [user], currentUtterance: user,
      previousReply: "Когда надо дать ответ?", request: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        const ctx = JSON.parse(body.messages[1].content);
        assert.equal(ctx.canAsk, false);
        const content = body.response_format ? JSON.stringify({
          cuts: [], reaction: { known: user, contribution: candidate }, prose: "Понимаю тебя.",
        }) : candidate;
        return Response.json({ choices: [{ message: { content } }] });
      },
    });
    assert.equal(result.reply, expected);
  }
});

test("the editor cannot introduce a third-party apology while clarifying the person's own concern", async () => {
  const user = "Мы поговорили, но мне ещё неловко.";
  const draft = { reply: "Понимаю тебя.", usedCards: ["conflict-repair"] };
  let edited = false;
  const result = await proofreadCompanionReply(draft, {
    apiKey: "test", base: "https://example.test", protectedSources: [user], currentUtterance: user,
    request: async () => {
      edited = true;
      return Response.json({ choices: [{ message: { content: "Можно сказать ему: «Прости меня за вчерашнее»." } }] });
    },
  });
  assert.ok(edited);
  assert.equal(result.reply, draft.reply);
});

test("a verified empty edit gets one short writing call with no discarded draft", async () => {
  const user = "Коллеги поменяли смены, а я опять узнала последней.";
  const draft = { reply: "О сменах ты снова узнала позже всех." };
  let count = 0;
  const candidate = "Можно попросить, чтобы изменения писали в общий чат.";
  const result = await proofreadCompanionReply(draft, { apiKey: "test", base: "https://example.test",
    currentUtterance: user, protectedSources: [user], request: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      const ctx = JSON.parse(body.messages[1].content);
      assert.equal(ctx.currentUtterance, user);
      if (++count === 2) assert.equal(ctx.parts, undefined);
      return Response.json({ choices: [{ message: { content: count === 1 ?
        JSON.stringify({ cuts: [{ index: 0, quote: "я опять узнала последней" }], reaction: null, prose: "" }) : candidate } }] });
    } });
  assert.equal(count, 2);
  assert.equal(result.reply, candidate);
});

test("after a grounded cut leaves a bare acknowledgment the editor can supply a useful continuation", () => {
  const user = ["Мне предложили два неудобных дня."];
  const reply = "Оба дня тебе неудобны. Понимаю тебя.";
  const line = "Есть смысл уточнить, получится ли поменяться с кем-нибудь.";
  assert.equal(cutCompanionRecap(reply, reviewSentences(reply), [{index: 0, quote: user[0]}], line, user, true), line);
  const question = "Сколько времени у тебя есть на ответ?";
  assert.equal(cutCompanionRecap("Я тебя слышу.", ["Я тебя слышу."], [], question, user, true, true), question);
  const messageToSomeoneElse = "Можно написать: «У тебя есть возможность поменяться со мной?»";
  assert.equal(cutCompanionRecap("Поняла.", ["Поняла."], [], messageToSomeoneElse, user, true, false), messageToSomeoneElse);
  const sigh = "Ох. Тебе предложили два неудобных дня.";
  assert.equal(cutCompanionRecap(sigh, reviewSentences(sigh), [{index: 1, quote: user[0]}], null, user, true, false, true), "");
  assert.equal(cutCompanionRecap("Ох.", ["Ох."], [], line, user, true, false), line);
  const reassurance = "Не глупо. Ты ждала этого дня.";
  assert.equal(cutCompanionRecap(reassurance, reviewSentences(reassurance), [{index: 0, quote: "Глупо"}],
    null, ["Глупо, правда?"], false), reassurance);
});

test("editing cannot leave a conditional referral as the entire response to an everyday decision", () => {
  const source = "Хочу гулять в обед.";
  const reply = "Можно начать с короткой прогулки в обед. Если боль вернётся, расскажи об этом врачу.";
  assert.equal(cutCompanionRecap(reply, reviewSentences(reply), [{ index: 0, quote: "гулять в обед" }],
    null, [source], false), reply);
});

test("removing echoes cannot turn a written reaction into a lone emoji", () => {
  const user = ["Вчера увидела его подпись. Год уже прошёл."];
  const cuts = [{ index: 0, quote: "его подпись" }, { index: 1, quote: "Год уже прошёл" }];
  const reply = "Ты увидела его подпись. Мне очень жаль, что его уже год нет. ❤️";
  assert.equal(cutCompanionRecap(reply, reviewSentences(reply), cuts, null, user, false), "Мне очень жаль, что его уже год нет. ❤️");
  const followup = "Мне очень жаль, что мамы не стало. Что на нём?";
  assert.equal(cutCompanionRecap(followup, reviewSentences(followup), [{ index: 0, quote: "Мама умерла" }], null, ["Мама умерла прошлой зимой."], false), followup);
  const other = "Ты увидела его подпись. Целый год прошёл. 🤍";
  assert.equal(cutCompanionRecap(other, reviewSentences(other), cuts, null, user, false), other);
});

test("overzealous cuts cannot turn support into only an apology", () => {
  const reply = "Прости, я сразу ушла в советы. У них получилось, а тебе стало грустно. Не нужно заставлять себя радоваться.";
  const source = "Они справились, я должна радоваться, а мне грустно.";
  const cuts = [{ index: 1, quote: "Они справились" }, { index: 2, quote: "я должна радоваться" }];
  assert.equal(cutCompanionRecap(reply, reviewSentences(reply), cuts, null, [source], false),
    "Прости, я сразу ушла в советы. Не нужно заставлять себя радоваться.");
});

test("a short reaction remains when the editor flags both it and an ornamental echo", () => {
  const reply = "Как же это трогательно. Пусть улыбка подольше побудет с тобой.";
  const user = ["Нашла старую открытку. Сижу улыбаюсь."];
  assert.equal(cutCompanionRecap(reply, reviewSentences(reply), [
    {index: 0, quote: "Нашла старую открытку"}, {index: 1, quote: "Сижу улыбаюсь"},
  ], null, user, false), "Как же это трогательно.");
});

test("simplifies recurring time phrases while preserving their meaning and quoted text", async () => {
  const first = { span: "есть ли у твоих утр что-то", from: "у твоих утр", to: "по утрам" };
  const draft = { reply: "Посмотри, есть ли у твоих утр что-то, чего ты ждёшь. И бывают ли у ваших вечеров моменты, когда хочется тишины." };
  assert.equal((await applyCompanionProofreading(draft, [], [])).reply,
    "Посмотри, есть ли по утрам что-то, чего ты ждёшь. И бывают ли по вечерам моменты, когда хочется тишины.");
  assert.match((await applyCompanionProofreading(draft, [{ ...first, to: "по вечерам" }], [])).reply, /есть ли по утрам/u);
  const quoted = { reply: "Ты спросила: «посмотри, есть ли у твоих утр что-то, чего ждёшь»." };
  assert.equal(await applyCompanionProofreading(quoted, [], []), quoted);
  const property = { reply: "Есть ли у твоих выходных чёткие границы?" };
  assert.equal(await applyCompanionProofreading(property, [], []), property);
  assert.equal(await acceptCompanionProse(property, "Есть ли по выходным чёткие границы?", []), property);
});

test("edits a whole awkward suggestion and punctuation while retaining the advice", async () => {
  const draft = { reply: "Может, помочь маленькая своя «необходимость»: не обязанность, а что-то, что происходит в конкретное время. Похоже тебе хочется правил попроще." };
  const revision = "Может, поможет небольшое дело, которое ты выберешь сама: не обязанность, а что-то, что происходит в конкретное время. Похоже, тебе хочется правил попроще.";
  assert.equal((await acceptCompanionProse(draft, revision, [])).reply, revision);
});

test("rejects edits that change the story, certainty, recalled question or a user's quote", async () => {
  for (const [before, after] of [
    ["Ты утром плакала.", "Ты утром плавала."],
    ["Ты сказала, что не хочешь отменять встречу.", "Ты сказала, что хочешь отменять встречу."],
    ["Ты сказала, что не хочешь отменять встречу.", "Ты сказала, что не хочешь переносить важную встречу."],
    ["Вчера утром ты виделась с мамой дома.", "Завтра утром ты увидишься с мамой дома."],
    ["Анна сказала, что встретится с тобой вечером.", "Лена сказала, что встретится с тобой вечером."],
    ["Казнить нельзя, помиловать.", "Казнить, нельзя помиловать."],
    ["Ты можешь уйти. Я останусь рядом.", "Ты можешь уйти! Я останусь рядом..."],
    ["Ты устала.", "Вы устали."],
    ["Ты устала и осталась дома.", "Ты устал и остался дома."],
    ["Хочешь спокойно поговорить об этом завтра вечером?", "Поговорим об этом завтра вечером, когда будет спокойнее?"],
    ["После работы ты сказала маме, что заедешь к ней.", "После работы ты сказала маме, что она заедет к тебе."],
    ["Ты говоришь, что можешь отказаться от встречи с братом.", "Ты говоришь, что должна отказаться от встречи с братом первой."],
    ["Вчера ты сказала маме, что завтра уходишь.", "Вчера ты решила уйти, а завтра скажешь маме."],
    ["Ты видишь, как мама устала и сестра тревожится.", "Ты видишь, как мама устала, и сестра тревожится."],
    ["Похоже, сегодня тебе тревожнее.", "Похоже сегодня, тебе тревожнее."],
    ["Ты чувствуешь обиду, когда говоришь с мамой.", "Ты чувствуешь злость, когда споришь с мамой."],
    ["Ты не спала всю ночь, когда сильно тревожилась.", "Ты не спала пару ночей, когда сильно тревожилась."],
    ["Может, тебя расстроила встреча с братом.", "Тебя расстроила встреча с братом."],
    ["Приём назначен на 12:50.", "Приём назначен на 13:50."],
    ["Скажи ему: «я не хочу торопиться».", "Скажи ему: «я хочу всё обдумать»."],
  ]) {
    const draft = { reply: before };
    assert.equal(await acceptCompanionProse(draft, after, ["я не хочу торопиться"]), draft);
  }
  const question = { reply: "Похоже, тебе помогло то, что ты сделала паузу?", notes: [{ kind:"progress", question:"Тебе помогло то, что ты сделала паузу" }] };
  assert.equal(await acceptCompanionProse(question, "Похоже, тебе помогло сделать паузу.", []), question);
  const quoted = { reply: "Ты сказала: «Мне было страшно. Я осталась дома»." };
  assert.equal(await acceptCompanionProse(quoted, "Ты сказала: «Мне стало немного страшно. Я осталась дома».", ["Мне было страшно. Я осталась дома"]), quoted);
  const recalled = { reply: "Ты встала. Ты пошла потренироваться и выдохнула.",
    recallTags: { hypothesis: { quote: "Ты пошла потренироваться и выдохнула" } } };
  assert.equal(await acceptCompanionProse(recalled, "Ты встала и пошла потренироваться. Ты выдохнула.", []), recalled);
  assert.equal((await acceptCompanionProse({ reply: "Кровата с утра выигрывает." }, "Кровать с утра выигрывает.", [])).reply,
    "Кровать с утра выигрывает.");
  assert.equal((await acceptCompanionProse({ reply: "Хочешь расскаазть об этом подробнее?" }, "Хочешь рассказать об этом подробнее?", [])).reply,
    "Хочешь рассказать об этом подробнее?");
  const shortQuote = { reply: "Ты говоришь «мне страшно»." };
  assert.equal(await acceptCompanionProse(shortQuote, "Ты говоришь «мне очень страшно».", ["Мне страшно."]), shortQuote);
});

test("the prose editor preserves the presence and tone of emoji in delivered replies", async () => {
  for (const [before, after] of [
    ["Ух ты 🥳 Какая новость!", "Ух ты 😊 Какая новость!"],
    ["Рада за тебя!", "Рада за тебя ❤️!"],
    ["Дай пять 🙌🏽", "Дай пять 🙌"],
  ]) {
    const original = { reply: before };
    assert.equal(await acceptCompanionProse(original, after, []), original);
  }
});
