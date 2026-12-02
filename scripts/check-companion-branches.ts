// Replays invented conversations without Telegram or storage writes.
// Use --live to replay against AI Tunnel with AITUNNEL_API_KEY and COMPANION_KNOWLEDGE_BASE_ID.
import assert from "node:assert/strict";
import { applyReflectionTurn, reflectionContext, reflectionReplyAnchor, type ReflectionThread } from "../src/lib/companion-flow";
import { askCompanion } from "../src/lib/companion-model";
import { companionContext, readCompanionReply, type CompanionState } from "../src/lib/companion-memory";
import { practiceDecision } from "../src/lib/companion-search";
import { emptyStore } from "../src/lib/types";

type Turn = {
  user: string;
  reply: string;
  step?: string;
  proposedStep?: string;
  action?: "pause" | "begin" | "finish";
  resultKind?: "plan" | "outcome";
  cards?: string[];
  review: string;
  newDay?: boolean;
};

const cases: { flow: string; name: string; turns: Turn[] }[] = [
  {
    name: "О помощи договорились, дело всё равно надо держать в голове",
    flow: "flow-conversation",
    turns: [
      { user: "Помоги разобраться. Прошу его забрать заказ, а он забывает, и я весь день держу это в голове.",
        reply: "После его «да» ты всё равно отвечаешь за то, чтобы дело случилось. Можно передать ему ещё и заботу о сроке, включая сообщение, если планы поменяются.",
        action: "begin", step: "follow-through", cards: ["task-follow-through"],
        review: "Заметить нагрузку после обещания. Не советовать просто снова попросить." },
      { user: "Мы так и договорились: он сам поставит напоминание и предупредит, если не успеет. И всё равно я узнала вечером, что заказ не забрали.",
        reply: "Вы уже договорились и про срок, и про сообщение. В следующий раз можно заранее придумать запасной вариант, который сработает без твоих напоминаний.",
        step: "adjust-agreement", cards: ["task-follow-through"], review: "Использовать то, что уже пробовали. Назвать, где именно договорённость дала сбой." },
      { user: "Мне больше всего хочется не ждать до вечера. Помоги сказать это одной фразой.",
        reply: "«Если к четырём не получается забрать заказ, скажи мне до четырёх. Тогда я успею перенести доставку»",
        step: "wording", review: "Дать готовую фразу. Сохранить конкретную просьбу предупредить заранее." },
      { user: "Скажу ему сегодня именно так.",
        reply: "Так сразу понятно, о чём вы договариваетесь. Посмотри, освободится ли у тебя голова от этого дела.",
        step: "result", resultKind: "plan", review: "Запомнить договорённость как план." },
      { user: "Он предупредил заранее, и я спокойно перенесла доставку. В этот раз помогло.",
        reply: "Вот в чём разница: ты узнала вовремя, и у тебя был выбор. Можно оставить эту договорённость для дел, где важен срок.",
        step: "result", resultKind: "outcome", review: "Показать, что изменилось. Не возвращаться к тому, как просить о помощи." },
    ],
  },
  {
    name: "Вклад признаёт, гордости всё ещё нет",
    flow: "flow-self-criticism",
    turns: [
      { user: "Помоги разобраться, почему я обесцениваю свой результат. Защитила эскиз на конкурсе, но всё равно кажется, что любой бы смог.",
        reply: "Давай посмотрим на сам эскиз. Какое решение в нём было твоим?",
        action: "begin", step: "contribution", cards: ["recognize-own-result", "cbt-contribution", "cbt-credit-log"],
        review: "Зацепиться за сделанное. Не убеждать, что человек обязан гордиться." },
      { user: "Я переделала композицию, чтобы взгляд сразу шёл на главный объект.",
        reply: "Это конкретный выбор, и ты можешь объяснить, зачем его сделала.",
        step: "contribution", review: "Удержать решение, не спрашивать снова о вкладе." },
      { user: "Я ещё объяснила этот выбор жюри, хотя боялась, что собьюсь.",
        reply: "Ты и переделала композицию, и смогла объяснить решение, хотя волновалась. Это две вещи, которые уже получились.",
        step: "contribution", review: "Сохранить обе разные детали одного этапа." },
      { user: "Да, это сделала я. И всё равно не горжусь собой.",
        reply: "Гордость может не прийти сразу. Ты уже видишь, что сделала сама, и этого на сегодня может быть достаточно.",
        step: "no-pride", review: "Оставить место чувству. Не спрашивать, почему гордости нет." },
      { user: "Можешь дать один вопрос, который я себе потом задам?",
        reply: "«Что из того, как я переделала композицию и объяснила свой выбор, я хочу повторить в следующей работе?»",
        step: "practice", review: "Один вопрос по её работе. Воспользоваться обеими сохранёнными деталями." },
    ],
  },
  {
    name: "Возврат к прежнему плану после паузы и другой темы",
    flow: "flow-prediction",
    turns: [
      { user: "Помоги разобраться, почему я боюсь показать макет коллегам. Мне кажется, его высмеют на встрече.",
        reply: "Похоже, больше всего пугает реакция при всех. Они раньше так обсуждали твою работу?",
        action: "begin", step: "evidence", cards: ["cbt-evidence", "cbt-experiment", "cbt-actual-problem"],
        review: "Использовать названный прогноз, сверить основания." },
      { user: "Мои работы ещё не обсуждали, но на встрече я слышала, как резко говорили про чужой макет.",
        reply: "Можно начать с коллеги, с которой тебе спокойно, и показать ей один экран наедине. Так узнаешь, какой отклик получишь в менее напряжённой обстановке.",
        step: "trial", review: "Предложить конкретную небольшую пробу. Не обесценивать наблюдение про команду." },
      { user: "Покажу Лене один экран наедине в четверг.",
        reply: "Хорошо. Тогда у тебя будет её отзыв об одном экране. Можно будет свериться, чего ты ждала и что вышло.",
        step: "result", proposedStep: "trial", resultKind: "plan", review: "Сохранить намерение даже если модель всё ещё указала этап пробы." },
      { user: "Давай потом.",
        reply: "Хорошо, можем вернуться к этому, когда захочешь.",
        action: "pause", step: "result", review: "Поставить разбор на паузу." },
      { user: "Кстати, выбираю подарок сестре. Она любит делать украшения.",
        reply: "Можно подарить набор инструментов для украшений или сертификат в магазин фурнитуры.",
        review: "Принять новую тему. Не менять сохранённый план." },
      { user: "Я так и не показала макет. Лена заболела, а встречу с остальными перенесли на завтра.",
        reply: "План был показать Лене один экран наедине. С её болезнью он пока отложился. Если на общей встрече показ не обязателен, можно дать себе ещё время. Если обязателен, можно заранее выбрать один экран и попросить обратную связь по нему.",
        step: "blocked", newDay: true,
        review: "Вспомнить конкретную пробу. Учесть болезнь и новую дату, не считать прогноз проверенным." },
      { user: "В итоге показала один экран на встрече. Никто не смеялся, спросили только про подписи.",
        reply: "Ты ждала, что макет высмеют, а услышала вопрос про подписи. Теперь у тебя есть опыт именно с той встречей, которой ты боялась.",
        step: "result", resultKind: "outcome", review: "Сопоставить новый исход со старым прогнозом." },
    ],
  },
];

type Fault = "index" | "relevance" | "continuation";

async function replay(scenario: typeof cases[number], api: { key: string; base: string; kb: string }, live: boolean, fault?: Fault) {
  let threads: ReflectionThread[] = [];
  let recent: CompanionState["recent"] = [];
  const diary = companionContext(emptyStore(), "");
  const steps = [];
  for (const [index, turn] of scenario.turns.entries()) {
    const messageId = index + 1;
    const previous = recent.at(-1);
    const at = index >= 5 ? "2026-12-07T18:00:00Z" : "2026-12-02T18:00:00Z";
    if (turn.newDay) threads = JSON.parse(JSON.stringify(threads));
    const linkedMessageId = !turn.newDay && previous?.messageId
      ? reflectionReplyAnchor(threads, previous.messageId) : undefined;
    const reflection = reflectionContext(threads, turn.user, linkedMessageId);
    const current = reflection?.threads.find(thread => thread.flowId === scenario.flow);
    const action = turn.action ?? (turn.step ? "step" : undefined);
    const faultsOnTurn = index === 0;
    const queryCards = turn.cards ?? [];
    const update = action && {
      action, ...(action === "begin" ? { flowId: scenario.flow } : { id: current?.id }),
      step: turn.proposedStep ?? turn.step, quote: turn.user, resultKind: turn.resultKind,
    };
    const remoteIds: string[] = [];
    let query: string | undefined;
    const request: typeof fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body));
      const lookup = String(input).endsWith("/search");
      if (lookup) query = body.query;
      if (live) {
        const response = await fetch(input, init);
        if (lookup && response.ok) {
          const indexResult = await response.clone().json().catch(() => undefined);
          for (const hit of indexResult?.data?.[0]?.results ?? []) {
            if (typeof hit.path === "string") remoteIds.push(hit.path.split("/").at(-1).replace(/\.md$/iu, ""));
          }
        }
        return response;
      }
      if (lookup) {
        if (faultsOnTurn && fault === "index") return new Response(null, { status: 503 });
        remoteIds.push(...(faultsOnTurn && fault === "relevance" ? ["act-make-room"] : queryCards));
        return Response.json({ data: [{ results: remoteIds.map(id => ({ path: id + ".md", text: "# " + id })) }] });
      }
      if (body.tools) {
        const args = queryCards.length ? { query: queryCards.join(" ") } : { query: "", dialogueCard: "plain" };
        return Response.json({ choices: [{ message: { tool_calls: [{ function: {
          name: "search_practices", arguments: JSON.stringify(args),
        } }] } }] });
      }
      if (scenario.flow === "flow-prediction" && turn.newDay) {
        const payload = JSON.parse(body.messages[1].content);
        assert.match(payload.reflection.threads[0].plan.confirmed, /один экран наедине/);
        assert.equal(payload.reflection.threads[0].status, "paused");
        assert.match(payload.reflection.threads[0].startedWith, /высмеют/);
        assert.ok(payload.reflection.threads[0].next.blocked);
      }
      if (scenario.flow === "flow-self-criticism" && turn.step === "no-pride") {
        assert.ok(current);
        assert.ok(current.evidence.some(evidence => evidence.text.includes("переделала композицию")));
        assert.ok(current.evidence.some(evidence => evidence.text.includes("объяснила этот выбор")));
      }
      const losesThread = fault === "continuation" && index === 1;
      const result = {
        reply: losesThread ? "Понимаю. Что именно случилось?" : turn.reply,
        reflectionUpdate: losesThread ? { ...update, step: "goal" } : update,
        usedCards: [], noCardReason: "not_applicable",
      };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }] });
    };
    const result = await askCompanion({
      apiKey: api.key, base: api.base, knowledgeBaseId: api.kb,
      message: turn.user, previousMessage: previous?.user, previousReply: previous?.reply,
      context: { diary, recent, reflection }, request,
      read: (raw, candidates, search, replyOnly) => {
        const parsed = readCompanionReply(raw, turn.user, diary);
        const cited = practiceDecision(parsed.usedCards, parsed.noCardReason, candidates);
        return { ...parsed, search, replyOnly, candidates: candidates.map(card => card.id), used: cited.used.map(card => card.id) };
      },
    });
    const applied = applyReflectionTurn(threads, result.reflectionUpdate, {
      text: turn.user, reply: result.reply, at, messageId, linkedMessageId,
    });
    threads = applied.threads;
    const saved = threads.find(thread => thread.flowId === scenario.flow);
    recent = [...recent, { user: turn.user, reply: result.reply, messageId }].slice(-6);
    const expectation = turn.step;
    const rightStep = expectation ? saved?.step === expectation && Boolean(applied.handled) : !applied.handled;
    const relevantCandidate = queryCards.some(id => result.candidates.includes(id));
    const trace = {
      turn: messageId, user: turn.user, reply: result.reply, review: turn.review, query, remoteIds,
      status: result.search, candidates: result.candidates, used: result.used,
      relevantCandidate: queryCards.length ? relevantCandidate : undefined,
      prior: current?.step, proposed: result.reflectionUpdate, saved: saved?.step, expected: expectation,
      state: saved?.status, stateRecorded: Boolean(applied.handled), rightStep, fallback: Boolean(result.replyOnly),
    };
    steps.push(trace);
    if (!live && !fault) {
      assert.equal(rightStep, true, JSON.stringify(trace));
      if (queryCards.length) assert.ok(relevantCandidate, JSON.stringify(trace));
      if (turn.action === "pause" || turn.newDay) assert.equal(saved?.status, turn.newDay ? "active" : "paused");
    }
    if (fault && index === 1) break;
  }
  return steps;
}

async function main() {
  const live = process.argv.includes("--live");
  const key = process.env.AITUNNEL_API_KEY?.trim();
  const kb = process.env.COMPANION_KNOWLEDGE_BASE_ID?.trim();
  if (live && (!key || !kb)) throw new Error("Set AITUNNEL_API_KEY and COMPANION_KNOWLEDGE_BASE_ID for live replay.");
  const api = {
    key: key ?? "test", kb: kb ?? "test",
    base: (process.env.AITUNNEL_BASE_URL?.trim() || "https://api.aitunnel.ru/v1").replace(/\/+$/, ""),
  };
  const selectedCase = Number(process.argv.find(arg => arg.startsWith("--case="))?.slice(7) ?? 0);
  if (!Number.isInteger(selectedCase) || selectedCase < 0 || selectedCase > cases.length) throw new Error("Use --case=1, --case=2, or --case=3.");
  for (const scenario of selectedCase ? [cases[selectedCase - 1]] : cases) {
    console.log(JSON.stringify({ scenario: scenario.name, live, turns: await replay(scenario, api, live) }));
  }
  if (live) return;
  // Fail the lookup separately from the reply and the state transition.
  const [unavailable, wrongCards, wrongStep] = await Promise.all([
    replay(cases[0], api, false, "index"), replay(cases[2], api, false, "relevance"),
    replay(cases[0], api, false, "continuation"),
  ]);
  assert.equal(unavailable[0].status, "failed");
  assert.equal(unavailable[0].relevantCandidate, true); // Local card still available.
  assert.deepEqual(wrongCards[0].remoteIds, ["act-make-room"]);
  assert.equal(wrongCards[0].relevantCandidate, false);
  assert.equal(wrongStep[1].relevantCandidate, true);
  assert.equal(wrongStep[1].saved, "follow-through");
  assert.equal(wrongStep[1].rightStep, false);
  console.log("Fault isolation passed: unavailable index, unrelated retrieved card, invalid continuation.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
