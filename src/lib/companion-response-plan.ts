import type { CompanionState } from "./companion-memory";
import type { ConversationTurn } from "./companion-turn";
import { requestsWording } from "./companion-author";

type History = ReadonlyArray<Pick<CompanionState["recent"][number], "user" | "authorTask" | "startedNewContext">>;
const possibility = /(?<![\p{L}]|не )(?:могу|можем|смогу|мог(?:ла|ли)? бы|готов[аы]?|предлагаю|есть возможность)(?:\s+(?:я|мы|вам|тебе|им|сам[аи]?|тоже|вместо этого|тогда|пока|только|сегодня|завтра|ещ[её]|и|вс[её]|это|сейчас|немного|попробовать)){0,4}\s+\p{L}+(?:ть|ться|ти|чь)(?!\p{L})/iu;
const tone = /(?:покороче|помягче|короче|перефразируй|без (?:этого |такого )?(?:\p{L}+ )?(?:тона|пафоса|приветствия|официальности)|сократи|попроще|сделай (?:мягче|короче|теплее)|не так (?:сухо|официально))/iu;
const deadline = /(?<!\p{L})(?:сегодня |завтра )?(?:до|к) (?:\d{1,2}(?::\d\d)?|полудню|полуночи|час[ау]|двух|двум|тр[её]х|тр[её]м|четыр[её]х|четыр[её]м|пяти|шести|семи|восьми|девяти|десяти)(?: утра| вечера| дня| ночи)?(?![\p{L}\d:])/giu;
// An offer can be a new term in a draft. It is not consent to carry it out.
export function draftAddition(text: string) {
  return /^(?:я |мы )?(?:могу|можем|смогу|мог(?:ла|ли)? бы|готов[аы]?|предлагаю) /iu.test(text.trim()) &&
    possibility.test(text) && !/[?？]|(?:боюсь|страшно|хуже|плохо|сомневаюсь|не знаю|но |если |вдруг |думать|только думать|расплакаться|умереть|сорваться)/iu.test(text);
}


// Edits inherit constraints only from contiguous turns of the same draft.
// Never infer a commitment from the assistant's version of the message.
export function draftEvidence(text: string, recent: History = []) {
  const sources = [text];
  if (!requestsWording(text) || tone.test(text)) {
    for (const t of [...recent].reverse()) {
      if (!t.authorTask && !(t === recent.at(-1) && recent.at(-2)?.authorTask && draftAddition(t.user))) break;
      // A replacement proposed by the user supersedes the older draft.
      // A tone check with no candidate keeps its existing constraints.
      if (t.authorTask === "review_draft") {
        const candidate = [...t.user.matchAll(/[«"“„]([^»"”“]+)[»"”“]/gu)].at(-1)?.[1];
        if (candidate) { sources.unshift(candidate); break; }
      }
      sources.unshift(t.user);
      if (t.startedNewContext || requestsWording(t.user)) break;
    }
  }
  const source = sources.findLast(s => possibility.test(s));
  const offer = !/(?<!не )(?:обещаю|точно сделаю|убери предложение|уже решил[аи]?|без предложения|обещай|не предлагай)/iu.test(text) &&
    Boolean(source);
  const verb = offer ? source?.match(possibility)?.[0].toLowerCase().split(/\s+/u).at(-1) : undefined;
  const terms = tone.test(text) && !/(?:врем|срок|вместо|убери|замени|исключи)/iu.test(text)
    ? sources.flatMap(s => s.match(deadline) ?? []).slice(-1) : [];
  const addition = sources.length > 1 && draftAddition(text) ? text : undefined;
  return { offer, terms, verb, addition };
}

// A proposed term can be inflected and addressed to the recipient while
// still omitting the rest of the draft. Only flag a near-verbatim fragment.
function onlyAddition(reply: string, addition: string) {
  const tokens = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(w => !/^(?:я|мы|вы|ты|тебе|вам|им|ему|ей|в|во|на|за|по|для|и|а|бы)$/u.test(w))
    .map(w => w.length >= 5 ? w.slice(0, -1) : w);
  const added = new Set(tokens(addition));
  const result = tokens(reply);
  return added.size >= 2 && result.length > 0 && result.every(w => added.has(w));
}

export function changedDraft(text: string, evidence: ReturnType<typeof draftEvidence>) {
  const offers = [...text.matchAll(new RegExp(possibility.source, "giu"))];
  return (evidence.offer && !offers.some(m => m[0].toLowerCase().endsWith(" " + evidence.verb)))
    || Boolean(evidence.addition && onlyAddition(text, evidence.addition))
    || evidence.terms.some(term => !text.toLowerCase().includes(term.toLowerCase()));
}

const enact = /(?:побудь(?:те)? (?!(?:здесь|тут|со мной|рядом|со мною|немного|просто|пожалуйста))(?:в роли |(?:\p{L}+ ){0,2}\p{L}+(?:ом|ем|ой|ей)(?!\p{L}))|сыграй(?:те)? (?:роль|за)|давай(?:те)? (?:порепетируем|разыграем)|представь,? что ты (?:играешь|в роли)|ты (?:будешь|играешь) (?:за|роль))/iu;
const stop = /(?:^|[.!?]\s*)(?:стоп(?!\p{L})|просто (?:послушай|побудь)|не (?:хочу|надо) (?:больше )?(?:играть|репетировать)|выйди из роли|хватит|закончили|закончим|конец (?:игры|репетиции)|больше не надо|давай о другом|теперь (?:оцени|дай обратную связь))/iu;
const recording = /(?<!\p{L})(?:запис[ьи]|записан[оа]?|кассет\p{L}*|видео|пл[её]нк\p{L}*|фотографи\p{L}*|фото|аудио|голосово[ем])(?!\p{L})/iu;

export function conversationFrame(text: string, recent: History = []) {
  const direct = (line: string) => line.replace(/«[^»]*»|“[^”]*”|„[^“]*“|"[^"]*"/gu, "");
  const history = recent.slice(-6).map(t => direct(t.user));
  const line = direct(text);
  const scene = history.findLast(s => stop.test(s) || enact.test(s) || requestsWording(s));
  if (stop.test(line)) return scene && enact.test(scene) && !stop.test(scene) ? "debrief" : undefined;
  if (enact.test(line) || (scene && !stop.test(scene) && enact.test(scene) && !requestsWording(line))) return "role";
  if (history.slice(-3).some(s => recording.test(s)) && /(?:там|слышно|видно|на н[её]м|на ней|в кадре|вспомнил)/iu.test(text)) return "recording";
}

// Resolve the conversation context once, before selecting either a writer
// or a persistence policy. Never infer the speaker's role from our reply.
export function bindFrame(turn: ConversationTurn | undefined, text: string, recent: History, detached: boolean, exercise?: string): ConversationTurn | undefined {
  if (!turn || turn.acceptsBoundary || exercise || turn.step === "explore" || turn.step === "draft" || turn.step === "review_draft" || turn.worsening) return turn;
  const frame = conversationFrame(text, detached ? [] : recent);
  if (!frame) return turn;
  if (frame === "recording") return { ...turn, frame };
  if (turn.step === "listen" && frame !== "debrief") return turn;
  return { ...turn, frame, step: undefined, need: "chat", direction: undefined, selfDirected: undefined };
}

export function responseBrief(turn: ConversationTurn | undefined, text: string, recent: History = []) {
  if (turn?.step === "draft") {
    const evidence = draftEvidence(text, recent);
    return [
      recent.at(-1)?.authorTask === "review_draft" && "При правке работай с последним вариантом самого человека. Твой отзыв о нём не входит в текст для адресата.",
      evidence.addition && "Это дополнение к предыдущему черновику. Верни целое сообщение с новой деталью, сохрани исходную цель и тон.",
      evidence.offer && "Человек предлагает возможность. Сохрани модальный глагол перед действием, не обещай его выполнить.",
      evidence.terms.length && "Сохрани срок из сообщения человека дословно.",
    ].filter(Boolean).join(" ");
  }
  if (turn?.worsening) return turn.direction ?? "";
  if (turn?.acceptsBoundary || turn?.step === "explore" || turn?.selfDirected) return "";
  switch (turn?.frame) {
    case "role": return "Идёт репетиция разговора. Выдай только следующую короткую реплику за назначенного тебе персонажа. Отказы внутри сцены адресованы персонажу. Не превращай репетицию в реальное событие или решение в дневнике.";
    case "debrief": return "Игра закончена. Выйди из роли. При запросе обратной связи оцени конкретные слова собеседника из репетиции.";
    case "recording": return "Проверь, не описывает ли человек содержимое записи из прошлого в настоящем времени. Откликайся на то, что с ним сейчас, не решай задачи персонажей записи.";
  }
  // A social cue is local to the moment. It must not compete with the
  // correction, explanation, or practical task selected for a later turn.
  if (!recent.length || turn?.step || turn?.noQuestions || turn?.moment !== "mixed") return "";
  return "Отзовись на то, как одно событие меняет другое. Оставь мотивы людей открытыми. Не перечисляй чувства и не выдавай разрешений.";
}

export function exactEcho(reply: string, user: string) {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const source = words(user);
  return source.length >= 3 && !reply.includes("?") && source.join(" ") === words(reply).join(" ");
}

// A choice of topics is a separate action. A user who already chose the next
// activity, said goodbye, or requested feedback has no pending choice to make.
export function keepTopicOffer(text: string, turn?: ConversationTurn, departing?: string) {
  if (turn?.noQuestions || turn?.step === "draft" || departing || turn?.selfDirected) return false;
  if (/[?？]|(?:^|\s)(?:спасибо|благодарю|пока|до завтра|пойду|пош[её]л|пошла|спокойной ночи|на сегодня (?:вс[её]|хватит)|вот и вс[её])(?=$|[\s.!…,])/iu.test(text)) return false;
  return true;
}
