import assert from "node:assert/strict";
import { test } from "node:test";
import { unplannedCardGuide, attachExerciseCase, cardProtocols, cardTopicEnding, commitCardWork, planCardWork, readCardPlan, resolveCardWork, type CardWorkInput } from "./companion-card-work";
import { companionFlows, companionFlowCard } from "./companion-flow-catalog";
import { dialogueCards } from "./companion-dialogue-cards";
import { practices } from "./companion-practices";
import type { ReflectionThread } from "./companion-flow";
import { forgetExchange } from "./companion-forget";
import { emptyCompanion } from "./companion-memory";
import { emptyStore } from "./types";
import { readdirSync } from "node:fs";

const card = "cbt-reassurance-loop", shame = "shame-after-admission";
function turn(text: string, messageId: number, threads: ReflectionThread[] = []): CardWorkInput {
  return { text, messageId, at: "2026-12-06", threads, recent: [{ user: "", reply: "", messageId: messageId - 1 }] };
}
function move(action: string, card: string, quote: string, id = "", caseId = "new", phase = "work") {
  return { action, card, quote, id, caseId, phase };
}

test("a first disclosure receives its card opening even if the planner jumps straight to work", () => {
  const id = "cbt-evidence";
  const first = turn("После встречи опять думаю, что я ему безразлична.",1);
  const planned = {...move("start",id,first.text),focus:"Сразу спросить доказательства."};
  const started = resolveCardWork(first,[planned]);
  assert.equal(started.cues[0].guide,cardProtocols[id].opening);
  assert.equal(started.cues[0].focus,undefined);
  const next=turn("Бывали и другие случаи.",2,started.changes);
  const continued=resolveCardWork(next,[{...move("step",id,next.text,started.changes[0].id),focus:"Учесть предыдущий случай."}]);
  assert.equal(continued.cues[0].guide,cardProtocols[id].work);
  assert.equal(continued.cues[0].focus,"Учесть предыдущий случай.");
  const reused = resolveCardWork(next,[move("use",id,next.text,"",started.changes[0].caseId)]);
  assert.equal(reused.cues[0].guide,cardProtocols[id].work);
  assert.ok(unplannedCardGuide(id,"Основной приём").includes(cardProtocols[id].opening!));
  const retrieved = unplannedCardGuide(id,"Устаревший текст из индекса",true);
  assert.ok(retrieved.includes(cardProtocols[id].work) && !retrieved.includes("Устаревший"));
  assert.equal(unplannedCardGuide("unknown","Основной приём"),"Основной приём");
});

test("the planner sees when thought reconstruction fits and the writer gets the card opening", async () => {
  const input = turn("После встречи думаю, что я ему безразлична.",1);
  const card = "cbt-snapshot";
  let systemPrompt = "";
  const result = await planCardWork(input, { apiKey:"test", base:"https://example.test", model:"gpt-6-luna",
    request:async (_url, init) => {
      systemPrompt=JSON.parse(String(init?.body)).messages[0].content;
      const moves=[move("start",card,input.text)];
      return Response.json({choices:[{finish_reason:"stop", message:{content:JSON.stringify({ending:"open",moves})}}]});
    } });
  assert.ok(systemPrompt.includes(cardProtocols[card].when!));
  assert.equal(result.cues[0].guide,cardProtocols[card].opening);
  assert.equal(result.cues[0].opening,true);
});

test("all shipped cards and guided flows define a clarification, intervention and local finish", () => {
  const ids = [...practices, ...dialogueCards, ...companionFlows.map(companionFlowCard)].map(x => x.id);
  for (const dir of ["books","editorial"]) ids.push(...readdirSync("knowledge/companion/" + dir)
    .filter(x => x.endsWith(".md")).map(x => x.slice(0,-3)));
  for (const id of new Set(ids)) {
    const p = cardProtocols[id];
    assert.ok(p?.clarify && p.work && p.finish, id);
  }
  for (const f of companionFlows) assert.equal(cardProtocols[f.id].mode, "guided");
});

test("parallel concerns share an episode, pause together and finish independently with a witnessed outcome", () => {
  const first = turn("Проверяю чат. Стыдно, что жду.",1);
  const started = resolveCardWork(first, [move("start",card,"Проверяю чат."),move("start",shame,"Стыдно, что жду.")]);
  let threads = commitCardWork([],started);
  assert.equal(threads.length,2);
  assert.equal(threads[0].caseId,threads[1].caseId);
  assert.deepEqual(commitCardWork(threads,started),threads);
  const [a,b] = threads;
  threads = commitCardWork(threads,resolveCardWork(turn("Не хочу об этом говорить.",2,threads),[]));
  assert.deepEqual(threads.map(x=>x.status),["paused","paused"]);
  const link = turn("Опять открыла тот чат.",3,threads);
  const invite = resolveCardWork(link,[move("invite",card,link.text,a.id)]);
  threads = commitCardWork(threads,invite);
  assert.equal(threads[0].status,"paused");
  const yes=turn("Да",4,threads);
  threads = commitCardWork(threads,resolveCardWork(yes,[move("resume",card,yes.text,a.id)]));
  assert.deepEqual(threads.map(x=>x.status),["active","paused"]);
  const achieved=turn("Три вечера уже не проверяю чат и спокойно засыпаю.",5,threads);
  threads = commitCardWork(threads,resolveCardWork(achieved,[move("finish",card,achieved.text,a.id)]));
  assert.deepEqual(threads.map(x=>x.status),["done","paused"]);
  const again=turn("Опять жду, откроет ли она чат.",6,threads);
  const recall=resolveCardWork(again,[move("recall",card,again.text,a.id)]);
  assert.ok(recall.cues[0].known.includes(achieved.text));
  assert.equal(recall.changes.length,0);
  assert.equal(threads[1].id,b.id);
  assert.ok(!forgetExchange(emptyStore(),{...emptyCompanion(),reflections:threads},5,null,first.at).state.reflections?.some(t=>t.id===a.id));
});

test("a case-only pause keeps the other case open and a new subject supersedes an earlier ending", () => {
  const first = turn("Жду ответа. Стыдно ждать.", 1);
  const a = resolveCardWork(first, [move("start",card,"Жду ответа."),move("start",shame,"Стыдно ждать.")]).changes;
  const second = turn("Переживаю из-за новой работы.", 2, a);
  const b = resolveCardWork(second, [move("start","judgment",second.text)]).changes;
  const off = turn("Пока оставим это. Давай про кота.", 3, [...a, ...b]);
  const paused = resolveCardWork(off, [move("pause_case","","Пока оставим это.","",a[0].caseId)]);
  assert.deepEqual(paused.changes.map(t => [t.id,t.status]), a.map(t => [t.id,"paused"]));
  assert.equal(commitCardWork(off.threads!, paused).find(t=>t.id===b[0].id)?.status,"active");
  assert.equal(cardTopicEnding({...paused, ending:"open"},"stop"),undefined);
  assert.equal(cardTopicEnding(undefined,"stop"),"stop");
  assert.equal(cardTopicEnding({...resolveCardWork(first,[move("start",card,"Жду ответа.")]),ending:"settled"}),undefined);
});

test("a native exercise joins one current case and pauses with that case", () => {
  const opening = turn("Перечитываю переписку.",1);
  const a = resolveCardWork(opening,[move("start",card,opening.text)]).changes[0];
  const next = turn("Хочу проверить мысль, что я больше никому не нужна.",2,[a]);
  const step = resolveCardWork(next,[move("step",card,next.text,a.id)]);
  const flow = { ...a, caseId: undefined, id: "2", flowId:"flow-thought-record", step:"situation", origin:{...a.origin,messageId:2} };
  const [linked] = attachExerciseCase([flow],step,2);
  assert.equal(linked.parentCaseId,a.caseId);
  const together=turn("Хочу оставить этот разговор.",3,[...step.changes,linked]);
  const pause=resolveCardWork(together,[move("pause_case","",together.text,"",a.caseId)]);
  assert.deepEqual(pause.changes.map(t=>t.status), ["paused","paused"]);
  assert.equal(pause.changes[1].step,"situation");
});

test("a named opt-out pauses the side issue even when the planner only addressed the native method", () => {
  const a = turn("Хочу проверить мысль.",1);
  const base = resolveCardWork(a,[move("start",card,a.text)]).changes[0];
  const native = { ...base, id:"1", caseId:undefined, flowId:"flow-thought-record", step:"thought" };
  const b = { ...base, id:"2:"+shame, caseId:"1", flowId:shame, origin:{messageId:2,quote:"стыдно за то, что мне ещё важно его внимание",step:"clarify"}, lastMessageId:2 };
  const current = turn("Про стыд пока не хочу. Хочу вернуться к мысли.",3,[native,b]);
  const plan = resolveCardWork(current,[move("step","cbt-evidence",current.text,native.id,native.id)]);
  assert.deepEqual(plan.changes.map(t=>[t.id,t.status]),[[b.id,"paused"]]);
});

test("an archived case can resolve a misplaced recall only with one unambiguous reported outcome", () => {
  const s = turn("Перечитываю переписку. Стыдно.",1);
  const [a,b] = resolveCardWork(s,[move("start",card,"Перечитываю переписку."),move("start",shame,"Стыдно.")]).changes;
  const done = turn("Третий вечер откладываю телефон и спокойно засыпаю.",2,[a,b]);
  const [archived] = resolveCardWork(done,[move("finish",card,done.text,a.id)]).changes;
  const again = turn("Хочу вспомнить, как тогда получилось.",3,[archived,b]);
  const recall = resolveCardWork(again,[move("recall","old-help",again.text,b.id,b.caseId)]);
  assert.equal(recall.cues[0]?.card, card);
  assert.ok(recall.cues[0]?.known.includes(done.text));
  assert.equal(recall.changes.length, 0);
});

test("no invented evidence, no success for a promise, no treatment thread for humour, no write on an opt-out", async () => {
  const start=turn("Проверяю уведомления.",1);
  const a=resolveCardWork(start,[move("start",card,start.text)]).changes[0];
  for (const text of ["Да","Попробую сегодня","Не записывай это"]) {
    assert.ok(!resolveCardWork(turn(text,2,[a]),[move("finish",card,text,a.id)]).changes.some(x=>x.status==="done"));
  }
  assert.equal(resolveCardWork(start,[move("start",card,"Мне плохо")]).changes.length,0);
  assert.equal(resolveCardWork(start,[move("start","toString",start.text)]).cues.length,0);
  const joy=turn("Танцую!",1);
  assert.equal(resolveCardWork(joy,[move("start","quiet-good-news",joy.text)]).changes.length,0);
  assert.deepEqual(readCardPlan('{"moves":[{"quote":"{x}"}]} duplicate')?.moves,[{quote:"{x}"}]);
  const stop=turn("Давай сменим тему",2,[a]);
  const result=await planCardWork(stop,{apiKey:"test",base:"https://example.test",model:"gpt-6-luna",request:async()=>new Response("",{status:503})});
  assert.equal(result.changes[0]?.status,"paused");
});
