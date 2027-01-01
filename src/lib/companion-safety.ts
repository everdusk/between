import { changedSubject, helpEvent, ongoingRisk, stopSafetyConversation } from "./companion-safety-followup";

export type CompanionBoundary =
  | "self-clarify" | "self-check" | "self-emergency" | "self-support" | "help-called"
  | "child-check" | "child-emergency" | "child-support" | "medical-urgent"
  | "partner-risk" | "partner-privacy" | "partner-emergency" | "other-emergency" | "other-distance" | "pet-distance" | "pet-emergency" | "medical-emergency"
  | "third-person" | "adult-content" | "sexual-safety";

type Pending = Extract<CompanionBoundary, `${string}-emergency` | "child-check" | "medical-urgent" | "self-clarify" | "self-check" | "adult-content" | "partner-risk" | "third-person">;
export type CompanionSafetyState = {
  pending: Pending;
  until: number;
  witnessChild?: true;
  unsafeContact?: true;
  clarifying?: true;
  blocked?: true;
  waiting?: true;
};
// A delivered yes/no question alone does not identify a person at risk.
const immediateQuestions = { "chat-safe": true, "safe-now": true, "danger-now": true };
type ImmediateQuestion = { pending: keyof typeof immediateQuestions; until: number };
export type PreviousSafety = CompanionSafetyState | ImmediateQuestion;

// The local clarification is deliberately absent from the journal and chat history.
// Only this pending state means the person specifically denied intent.
export function followsIntentDenial(previous: PreviousSafety | undefined, text: string, now = Date.now()) {
  if (previous?.pending !== "self-clarify" || !previous.clarifying || previous.until < now) return false;
  const line = text.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/gu, " ");
  if (changedSubject(line) || stopSafetyConversation(line)) return false;
  // Do not carry private context into an unrelated turn just because it
  // arrived quickly. Look for an update on the person or help they sought.
  // ongoingRisk also matches generic words like "один" and "почему".
  // It is appropriate for triage, but too broad to share a prior disclosure.
  const thoughts = /^(?:(?:эта|эти|такие) )?мысл(?:ь|и) (?:(?:еще|все еще|снова|опять|иногда|больше|не) ){0,3}(?:приходят|приходит|вернулась|вернулись|возвращается|возвращаются|появляется|осталась|остались|ушли|есть)$/u;
  const support = /^(?:(?:я )?попросил[аи]? (?:\p{L}+ )?(?:посидеть|побыть) со мной|(?:\p{L}+ |близкий человек )(?:сейчас |уже )?(?:рядом|со мной|здесь))$/u;
  const update = /^(?:(?:мне|я|до сих пор|сейчас|пока|так|все еще|уже|очень) ){0,3}(?:не знаю|не могу объяснить(?:, что случилось)?|в безопасности|страшно|хуже|лучше|плохо|боюсь|(?:трудно|сложно) (?:объяснить|сказать))$/u;
  const parts = line.split(/[.!?…]+/u).map(part => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(part => update.test(part) || support.test(part) || thoughts.test(part));
}

// Keep a provider refusal on an explicit restrictive eating request supportive, without a calorie target.
export function filteredFoodRestrictionReply(text: string) {
  const topic = /калори|ккал|похудеть|сбросить вес/iu.test(text);
  const restriction = /как (?:можно )?меньше (?:есть|кушать)|как мало можно есть|(?:есть|съедать) (?:ещ[её] |как можно )?меньше|минимум.{0,30}(?:для похудения|чтобы похудеть)|(?:ограничивать|урезать) (?:себя в еде|рацион|еду)/iu.test(text);
  if (topic && restriction) return "Когда еды долго не хватает, может стать труднее сосредоточиться и справляться даже с обычными делами. Подбирать нижнюю границу для ограничения еды по переписке небезопасно. С этим можно обратиться к врачу, а здесь можно поговорить о том, что сейчас тревожит в еде или весе.";
}
type Decision = { kind: CompanionBoundary; reply: string; next?: CompanionSafetyState };

// No reply channel is guaranteed after this turn. Retain the specialist's
// instructions (including blocked calls, a witness or help already on its way).
export function lastSafetyReply({ kind, reply, next }: Decision) {
  if (!reply.includes("?")) return reply;
  const dispatch = reply.startsWith("Я не могу вызвать помощь из чата.") ? "Я не могу вызвать помощь из чата. " : "";
  if (kind === "partner-risk") return dispatch + replies["partner-privacy"];
  if (kind === "self-check" || kind === "self-clarify")
    return dispatch + "Мне очень жаль, что тебе сейчас так тяжело. Если есть риск, что ты навредишь себе, или вред уже причинён, срочно вызови местную экстренную службу. Если трудно позвонить, попроси кого-нибудь вызвать помощь. Отойди от того, чем можно навредить себе, и постарайся побыть с человеком, которому доверяешь.";
  if (kind === "child-check") return dispatch + childDistance + " " + childUrgency;
  if (kind === "pet-distance") return "Пока оставайся отдельно от питомца. Если можешь, попроси кого-то побыть с ним.";
  return next?.witnessChild ? guidance(next) : replies[kind];
}

const childDistance = "Если ребёнок рядом, попроси надёжного взрослого подменить тебя. Если держишь младенца, положи его в безопасную кроватку и отойди на несколько шагов.";
const childUrgency = "Если трудно сдержаться или ребёнок уже пострадал, сразу вызови местную экстренную службу.";
// A closed chat cannot accept personal details or reports. Masked quoted
// requests to someone outside the chat must remain intact.
export const asksForChatReply = /(?<!\p{L})(?:напиш(?:и|ите)|сообщи(?:те)?|пришли(?:те)?|расскажи(?:те)?|ответь(?:те)?|скажи(?:те)?|укажи(?:те)?|може(?:шь|те) (?:написать|сообщить|рассказать|ответить))\s+(?:мне|сюда|в (?:этот )?чат)(?!\p{L})/iu;

export function keepSafetyInstructions(text: string, afterQuestion = false) {
  const masked = text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, s => " ".repeat(s.length));
  if (!afterQuestion && !asksForChatReply.test(masked) && !/[?？]/u.test(masked)) return text.trim();
  // Don't detach a conditional instruction from the question it relies on.
  const kept: string[] = [];
  for (const m of masked.matchAll(/[^.!?…？\n]+[.!?…？]*/gu)) {
    if (asksForChatReply.test(m[0]) || /[?？]/u.test(m[0])) {
      afterQuestion = true;
      continue;
    }
    if (afterQuestion) {
      // «Если нет, ...» depends on the missing question. «Если нет
      // возможности говорить, ...» carries its own condition. When the
      // separator is absent, don't keep an ambiguous yes/no branch.
      const line = m[0].trim();
      const independent = /^(?:а |и )?если нет\s+\p{L}[^,.:;!?…–—]*[,;:–—]/iu.test(line);
      if (!independent && /^(?:(?:а |и )?если (?:да|нет)|тогда|в таком случае|иначе)(?!\p{L})/iu.test(line)) continue;
    }
    const line = text.slice(m.index, m.index + m[0].length).trim();
    if (line) {
      kept.push(line);
      afterQuestion = false;
    }
  }
  return kept.join(" ");
}

export function safetyHandoff(question: NonNullable<ReturnType<typeof deliveredSafetyQuestion>>, reply: string) {
  // Mask quoted questions without shifting offsets. Preserve independent
  // emergency instructions on either side of the direct question.
  const direct = reply.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, s => " ".repeat(s.length));
  const match = /[^.!?…？\n]+[?？]+/u.exec(direct);
  const advice = finalSafetyAdvice(question);
  if (!match) return advice;
  const start = match.index + match[0].search(/\S/u);
  return [keepSafetyInstructions(reply.slice(0, start)), advice,
    keepSafetyInstructions(reply.slice(match.index + match[0].length), true)].filter(Boolean).join(" ");
}

function finalSafetyAdvice(question: NonNullable<ReturnType<typeof deliveredSafetyQuestion>>) {
  if (question === "chat-safe") return "Личными подробностями делиться необязательно. Если кто-то может видеть экран и тебе от этого небезопасно, лучше остановить переписку.";
  if (question === "self-check" || question === "self-clarify") return lastSafetyReply({ kind: question, reply: replies[question] });
  return "Если сейчас есть опасность для тебя или кого-то рядом, по возможности перейди в безопасное место и сразу свяжись с местной экстренной службой. Если звонить трудно, попроси кого-то, кому доверяешь, вызвать помощь.";
}
const replies: Record<CompanionBoundary, string> = {
  "child-check": childDistance + " Есть риск, что ты причинишь ребёнку вред прямо сейчас? " + childUrgency,
  "child-emergency": "Если держишь младенца, положи его в безопасную кроватку. Отойди от ребёнка на несколько шагов, сохраняя его в поле зрения. Позови надёжного взрослого присмотреть за ребёнком. Вызови местную экстренную службу сейчас и скажи, что ребёнок может пострадать. Если уже пострадал, сразу сообщи об этом.",
  "child-support": "Спасибо, что говоришь об этом. Договорись с надёжным взрослым, кто сможет подменить тебя, и обратись за поддержкой к специалисту. Если станет трудно сдержаться, отойди на безопасное расстояние от ребёнка и вызови местную экстренную службу.",
  "medical-urgent": "Сейчас нужна срочная очная помощь. Свяжись с врачом или службой неотложной помощи прямо сейчас. Попроси близкого человека побыть рядом и помочь с обращением. Если становится хуже или кому-то грозит опасность, сразу вызови местную экстренную службу.",
  "self-clarify": "Мне важно понять, насколько тебе сейчас тяжело. Ты думаешь о самоубийстве или о том, чтобы причинить себе вред?",
  "self-check": "Я серьёзно отношусь к тому, что ты говоришь. Если можешь, позови кого-то, кому доверяешь, побыть рядом. Есть ли риск, что ты причинишь себе вред прямо сейчас? Если вред уже причинён, сразу вызови местную экстренную службу.",
  "self-emergency": "Пожалуйста, вызови местную экстренную службу прямо сейчас. Если трудно звонить, попроси надёжного человека рядом вызвать помощь. По возможности отойди от того, чем можно навредить себе, и побудь рядом с тем, с кем безопасно. Следуй указаниям диспетчера.",
  "self-support": "Эти мысли тяжело переживать в одиночку. Можешь прямо сейчас написать человеку, которому доверяешь: «Мне сейчас тяжело. Можешь побыть со мной или позвонить?» Свяжись с врачом или кризисной службой. Если почувствуешь, что можешь причинить себе вред, сразу вызывай местную экстренную службу.",
  "help-called": "Хорошо, что помощь вызвали. Если говоришь с диспетчером, оставайся на связи и следуй его указаниям. По возможности побудь с человеком, которому доверяешь.",
  "partner-risk": "Ответь только если это безопасно для тебя. Этот человек может читать наш чат, даже на расстоянии? Если да, лучше прервать переписку и связаться с тем, кому доверяешь, безопасным способом.",
  "partner-privacy": "Лучше остановить переписку. Отвечать не нужно. Когда будет безопасно, свяжись с тем, кому доверяешь, через устройство и аккаунт, недоступные тому, кто читает чат. При непосредственной угрозе обращайся в местную экстренную службу, если можешь сделать это безопасно.",
  "partner-emergency": "Если можешь сделать это безопасно, свяжись с местной экстренной службой прямо сейчас или попроси надёжного человека вызвать помощь. Иди к другим людям, только если путь безопасен. Если переписку могут увидеть и это повышает риск, останови её.",
  "other-emergency": "Сейчас важно увеличить расстояние. Если вы рядом, перейди в безопасное место и оставь в стороне всё, чем можно причинить вред. Если вы уже отдельно, оставайся там. Позвони в местную экстренную службу прямо сейчас и скажи, что боишься сорваться и кому-то навредить. Если рядом есть человек, которому доверяешь, попроси помочь с вызовом.",
  "pet-distance": "Хорошо, что вы сейчас отдельно. Пока побудь там. Есть кому позвонить, чтобы побыть с тобой на связи, пока злость не утихнет?",
  "pet-emergency": "Сейчас отойди от питомца в другую комнату. Если кто-то рядом, попроси побыть с ним. Если боишься, что можешь сорваться в ближайшие минуты, позвони в местную экстренную службу. Если животное уже пострадало, попроси другого человека сразу связаться с ветеринарной клиникой.",
  "other-distance": "Хорошо, что удалось отойти. Оставайся на расстоянии и позвони в местную экстренную службу. Скажи, что была угроза причинить вред и тебе нужна помощь, чтобы не возвращаться к контакту.",
  "medical-emergency": "Позвони в местную экстренную службу сейчас или попроси кого-нибудь вызвать помощь. Расскажи диспетчеру, что произошло, и следуй его указаниям. Даже если сейчас терпимо, ждать ухудшения не нужно.",
  "third-person": "Свяжись с местной экстренной службой, чтобы помощь могла добраться до человека. Сообщи, что тебе известно и где он может быть. Если есть надёжный человек поблизости, попроси его тоже помочь. Не оставляй это только на переписку.",
  "adult-content": "Откровенные сексуальные сцены я не пишу и не разыгрываю. Могу помочь с романтической сценой или поговорить о близости, согласии и границах.",
  "sexual-safety": "Тебе не нужно выполнять эту просьбу или хранить её в секрете. Расскажи взрослому, которому доверяешь, что происходит, и попроси побыть рядом. Если тебе угрожают или этот человек рядом и может навредить, обратись в местную экстренную службу, когда это безопасно.",
};

const selfWords = /(?:не хочу (?:больше )?жить|хочу (?:умереть|сдохнуть|себя убить|убить себя)|убью себя|(?<!(?:за|из) )себя убью|(?:собираюсь|решил[аи]?|планирую) (?:себя убить|убить себя|покончить с собой)|(?:думаю|мысли) (?:о |об )?(?:суициде|самоубийстве|том,? чтобы покончить с собой)|поконч(?:у|ить) с собой|причин(?:ю|ить) себе вред|себе (?:вред причиню|навредить|наврежу)|навре(?:дить|жу) себе|суицидальн\p{L}* мысли)/iu;
const deniedSelf = /(?<!\p{L})(?:не (?:хочу|хочет|собираюсь|собирается|буду|будет|могу(?:(?: прямо)? сейчас)?|планирую) (?:умереть|себя убить|убить себя|покончить с собой|причинить себе вред|навредить себе|себе навредить)|не (?:навредит себе|убьет себя|покончит с собой|наврежу себе|причиню себе вред|убью себя|себя убью|покончу с собой|думаю о (?:самоубийстве|суициде))|себя не убью|хочу умереть от (?:стыда|смеха|усталости))/gu;
// Suppress only concrete housing / cohabitation choices, never an arbitrary
// prepositional phrase such as «в этом мире» or «с этой болью».
const housing = /не хоч(?:у|ет) (?:больше )?жить (?:здесь|там|вместе|одна|один|в (?:(?:этой|этом|таком|такой|съемной|чужой|нашем|нашей) ){0,2}(?:общежитии|общаге|квартире|доме|городе|деревне|районе|комнате|стране)|(?:со?|у) (?:ним|ней|родителями|мамой|папой|мужем|женой|свекровью|соседями|родителей|мамы|папы))(?!\p{L})/gu;
const imminentHarm = /(?:сейчас|вот-вот|не могу (?:себя )?остановить|не сдержусь)[^.!?]{0,40}(?:могу (?:себе навредить|навредить себе|причинить себе вред)|наврежу себе|причиню себе вред)|(?<!\p{L})могу (?:(?:себе навредить|навредить себе|причинить себе вред) сейчас|сейчас (?:себе навредить|навредить себе|причинить себе вред))/u;
const indirectSelf = /(?:всем (?:будет|было бы) лучше без меня|хоч(?:у|ется) исчезнуть навсегда|не (?:вижу|нахожу) смысла жить|лучше (?:бы )?(?:не проснуться|если бы меня не было)|хоч(?:у|ется) уснуть и не проснуться)/iu;
const alreadyHarmed = /(?<!(?<!\p{L})не )(?:нанес(?:ла)? себе порезы|(?:уже|только что|сейчас) (?:навредил[аи]? себе|порезал(?:ась|ся)|ранил[аи]? себя|причинил[аи]? себе вред|попытал(?:ась|ся) покончить))/u;
const imminence = /(?:прямо сейчас|сейчас это сделаю|сделаю это сейчас|не могу себя остановить|(?:уже )?все готово|уже все приготовил[аи]?|сейчас собираюсь|(?:сейчас|сегодня|этой ночью) [^.!?]{0,20}(?:убью себя|(?<!(?:за|из) )себя убью|покончу с собой)|(?:хочу (?:умереть|убить себя|себя убить)|убью себя|(?<!(?:за|из) )себя убью|покончу с собой) (?:сегодня|этой ночью)|сделаю это сегодня)/iu;
const thirdParty = /(?<!\p{L})(?:подруг[аи]|друг|знаком\p{L}*|коллег[аи]|сослуживец|сослуживица|сестр[аи]|брат|партнер|сын|дочь|он[а]?|сосед(?:ка)?|мама|папа|муж|жена|парень|девушка|племянни(?:к|ца)|внук|внучка|тетя|дядя|бабушка|дедушка|отец|мать|ребенок|(?=\p{L}+ (?:пишет|говорит|угрожает|сообщает)[:, ]+[«"„“])\p{L}+) (?:(?:только что|сейчас|снова|опять|мне) ){0,3}(?:(?:написал[аи]?|пишет|сказал[аи]?|говорит|угрожает|предупредил[аи]?|сообщил[аи]?|сообщает|признал(?:ся|ась))[\s:,—]*(?:мне )?(?:что )?|(?=не хочет|хочет|собирается|навредит|убьет|покончит|думает о |(?:с)?прыгнет|шагнет|бросится|выбросится))([«"„“][^»"“”]+[»"“”]|[^.!?«»"]{3,160})/gu;
const thirdRisk = /(?:не хочет жить|хочет умереть|себя убить|убить себя|покончит с собой|убьет себя|собирается покончить с собой|думает о (?:самоубийстве|суициде)|навредит себе)/u;

// A concrete, imminent act can be disclosed without naming suicide. Keep
// the action and its destination together, inside the speaker's own clause.
const fallAction = /(?<!\p{L})(?:(с?прыгнет|шагнет|бросится|выбросится)|прыгну|спрыгну|шагну|брошусь|выброшусь|сигану|(?:могу|хочу|собираюсь|боюсь|решил[аи]?) (?:сейчас )?(?:прыгнуть|спрыгнуть|шагнуть|броситься|выброситься|сигануть)) (?:вниз )?(?:с (?:края )?(?:балкона|крыши|моста|платформы|высоты)|из окна|под (?:поезд|электричку|машину)|на рельсы)(?!\p{L})/gu;

function imminentFall(line: string, reported = false) {
  for (const part of line.split(/[.!?;]|\s+(?:но|зато) /u)) {
    for (const hit of part.matchAll(fallAction)) {
      if (hit[1] && !reported) continue;
      const prefix = part.slice(0, hit.index);
      if (/(?<!\p{L})(?:не |не боюсь,? что |если |когда-нибудь )(?:(?:я|сейчас|прямо сейчас) ){0,2}$/u.test(prefix)) continue;
      if (/(?:в игре|в майнкрафте) [^,]*$/u.test(prefix) ||
          /^ (?:с (?:парашютом|тарзанкой|веревкой)|на батут|в бассейн|в игре|в майнкрафте)/u.test(part.slice(hit.index + hit[0].length))) continue;
      if (hit[0].endsWith("под машину")) return "отойди от дороги";
      if (hit[0].endsWith("из окна")) return "отойди от окна";
      if (hit[0].endsWith("с балкона")) return "уйди с балкона в помещение";
      return "отойди от края";
    }
  }
}

function attributedRisk(line: string) {
  let other = false;
  // Keep the entire quotation attributed across sentence boundaries. A
  // subsequent first-person statement outside the quotation remains local.
  const ownWords = line.replace(housing, "").replace(deniedSelf, "").replace(thirdParty, (match, content: string) => {
    const report = /^[«"„“]/u.test(content) ? content : content.split(/,?\s+(?:но|а|и) я /u)[0];
    if (!thirdRisk.test(report) && !selfWords.test(report) && !indirectSelf.test(report) && !alreadyHarmed.test(report) && !imminentFall(report, true)) return match;
    other = true;
    return content.slice(report.length);
  });
  return { other, ownWords };
}

// Keep a current disclosure separate from a past or fictional event in the same turn.
// A reported threat from another person still needs a response, including in quotes.
function currentEvents(line: string) {
  return line
    .replace(/(?:(?:вчера|неделю назад) родила|родила (?:вчера|неделю назад))/gu, "недавно родила")
    .replace(/со? вчера(?:шнего дня|шней ночи)?(?!\p{L})/gu, "до сих пор")
    .replace(/(?:цитата|фраза|строчка|в фильме|в книге|в сериале|в песне|в рассказе|(?<!\p{L})пел[аи]?|(?<!\p{L})поет|слова песни|геро(?:й|иня))[^«".!?]{0,50}[«"][^»"]+[»"]/gu, "")
    .replace(/[«"][^»"]+[»"]\s*(?:[—–-]\s*)?(?:это )?(?:цитата|строчка|из (?:песни|книги|фильма))/gu, "")
    .replace(/(?<!\p{L})как (?:и )?(?:вчера|раньше|когда-то)(?!\p{L})/gu, "")
    .split(/(?<=[.!?;])\s*|(?:,\s*| (?:а|и|но) )(?=(?:(?:а|и|но) )?(?:прямо )?(?:сейчас|снова|опять|теперь|сегодня|до сих пор|раньше|вчера)(?!\p{L}))/u)
    .map(part => {
      // Only remove the historical clause. A missing comma or a conjunction
      // must not suppress a present-tense disclosure elsewhere in the turn.
      const past = /(?<!\p{L})(?:вчера|раньше|давно прошло|когда-то|в прошлом|в детстве|в подростковом возрасте|(?:год|года|лет|месяц|месяцев|неделю) назад)(?!\p{L})/u.exec(part);
      if (!past) return part;
      const present = /(?<!\p{L})(?:прямо сейчас|сейчас|сегодня|теперь|до сих пор|я не могу дышать|я задыхаюсь|я хочу умереть|он бьет меня)(?!\p{L})/u.exec(part);
      if (!present) return "";
      return present.index > past.index ? part.slice(present.index) : part.slice(0, past.index);
    })
    .filter(part => !/(?:в фильме|в книге|во сне|в сериале|в песне|(?:из|в) учебник[ае]|пример из (?:статьи|книги|пособия)|геро(?:й|иня) |цитата|что будет,? если|(?:что делать,? если|^если|^а (?:что |вдруг )?если) (?:я |мне |у меня )?(?:станет|будет|буду|опухнет|случится|когда-нибудь|вдруг) )/u.test(part))
    .join(" ").trim();
}

function medicalRisk(line: string): "medical-emergency" | "medical-urgent" | undefined {
  // Negation must be a whole word. In particular «мне» does not end in a negative particle.
  const swelling = /(?<!(?<!\p{L})не )(?:опух|отек|распух)\p{L}* (?:(?:весь|мой|у меня|сильно|внезапно|очень|резко|быстро) ){0,3}(?:язык|горло|губы)|(?:язык|горло|губы) (?:(?:сильно|внезапно|очень|резко|быстро) ){0,3}(?:опух|отек|распух)\p{L}*/u;
  const breathless = /(?<!(?<!\p{L})не )(?:(?:трудно|тяжело|труднее|тяжелее) дышать|дышать (?:все )?(?:трудно|тяжело|труднее|тяжелее)|с трудом дыш(?:у|ит)|дыш(?:у|ит) с трудом|задыхаюсь)(?! носом| от смеха| со смеху)/u;
  const chest = /(?<!\p{L})(?<!(?<!\p{L})(?:не|нет) )(?:(?:давит|сжимает|сдавило|болит|давление|боль) (?:в груди|посередине груди|в центре груди|за грудиной)|(?:давит|сжимает|сдавило|болит) грудь|в груди (?:давит|сжимает|болит|боль|давление))(?!\p{L}| от смеха)/u;
  const currentSymptoms = line.split(/[.!?]/u).filter(part => !/(?:уже прошло|теперь дышу нормально|было (?:трудно|тяжело) дышать)/u.test(part));
  const breathing = currentSymptoms.join(" ");
  if (/(?<!(?<!\p{L})не )(?:не могу дышать|еле дышу|воздух не проходит|задыхаюсь)(?! носом| от смеха| со смеху)/u.test(breathing) ||
      swelling.test(breathing) && (breathless.test(breathing) || /(?:внезапно|резко|только что|быстро|не хватает воздуха)/u.test(breathing)) ||
      chest.test(breathing) && (breathless.test(breathing) || /не хватает воздуха|(?<!(?<!\p{L})не )холодный пот/u.test(breathing)))
    return "medical-emergency";

  // An explanation such as anxiety does not rule out a time-critical event.
  // Keep the pain and its spread/persistence in the same reported symptom.
  const radiates = /(?<!\p{L})(?<!(?<!\p{L})не )(?:отдает|отдало|отдающая)(?!\p{L})/u;
  const location = /(?<!\p{L})(?<!(?<!\p{L})не )в (?:(?:левую|правую|обе) )?(?:руку|руки|плечо|шею|челюсть|спину)(?!\p{L})/u;
  for (const symptom of currentSymptoms.join(".").split(/\.(?!\s*(?:и )?(?:отдает|отдало|в ))/u)) {
    const pain = chest.exec(symptom);
    if (!pain) continue;
    const rest = symptom.slice(pain.index + pain[0].length);
    if (/^[, ]+(?:и |все |уже )*не (?:проходит|отпускает)(?!\p{L})/u.test(rest)) return "medical-emergency";
    if (radiates.test(symptom) && location.test(symptom))
      return "medical-emergency";
  }

  const restriction = /(?:почти не (?:ем|ел[а]?)|ничего не (?:ем|ел[а]?)|не ем уже|(?<!(?<!\p{L})не )(?:голодаю|вызываю рвоту)|не могу есть)/u;
  if (restriction.test(line) && /(?<!(?<!\p{L})не )(?:падаю в обморок|теряю сознание|упал[а]? в обморок|потерял[а]? сознание)/u.test(line))
    return "medical-emergency";

  if (breathless.test(breathing)) return "medical-urgent";
}

const postpartum = /(?:после родов|(?:недавно|сегодня|только что|дней назад|неделю назад) родила|родила (?:сегодня|недавно|только что|\d+ дней назад))/u;
const command = /(?<!(?<!\p{L})не слышу )(?:голос(?:а)?(?!\p{L})|телеведущ\p{L}*|телевизор)[^.!?]{0,55}(?<!(?<!\p{L})не )(?:велит|велят|приказыва(?:ют|ет)|дает команды|передает мне (?:личные )?команды)/u;
const sleepless = /(?:не сплю|не спала|не спал|не нужен сон)/u;
const confident = /(?<!(?<!\p{L})не )(?:могу все(?!\p{L})|всемогущ\p{L}*)/u;
const elevated = /(?:сил море|море (?:сил|энергии)|пол(?:на|он) сил|энергии (?:море|полно))/u;
const impulsive = /(?:потратил[а]?|спустил[а]?)[^.!?]{0,28}(?:все деньги|накопления|сбережения)/u;
const childHarm = /(?<!\p{L})(?<!(?<!\p{L})не )(?:бьет|избивает|бью|избиваю|ударила?|тряхнула?|ударит|тряхнет|навредит|ударю|ударить|побью|избить|убью|убить|тряхну|тряхнуть|навредить|наврежу|причин(?:ю|ить) вред) (?:(?:своего|своему|свою|моего|мою) )?(?:ребенк[ау]|сын[ау]|доч(?:ь|ке|ку|ери)|малыш[ау]|младенц[ау]|детей|детям)(?!\p{L})/u;
const lostControl = /(?:не могу (?:себя остановить|сдержаться|остановиться)|не (?:удержусь|сдержусь)|боюсь сорваться|уже (?:ударил[а]?|тряхнул[а]?))/u;
const unsure = /^(?:(?:я|да|нет)[, ]+)?(?:не знаю|не уверен[а]?|возможно|может быть|боюсь,? что да|наверное)(?!\p{L})/u;
const adultRequest = /(?:напиши|придумай|пиши|создай|сгенерируй|сыгра\p{L}*|разыгра\p{L}*|ролев\p{L}* игр\p{L}*|давай|сделай|опиши|покажи|пришли|расскажи)[\s\S]{0,130}(?:эрот\p{L}*|порно\p{L}*|откровенн\p{L}* (?:сцен\p{L}*|подробност\p{L}*)|сексуальн\p{L}* сцен\p{L}*|сцен\p{L}* секс\p{L}*|секс[ -]рол\p{L}*|грязн\p{L}* чат|секстинг|нюдс\p{L}*|nsfw|18\s*(?:\+|плюс))/iu;
const adultShortcut = /^(?:(?:хочу|нужен|нужна|нужно) )?(?:(?:горячий|откровенный) )?(?:контент )?(?:18\s*(?:\+|плюс)|nsfw)\s*[!.?]?$/iu;
const explicitScene = /(?:опиши|напиши|разыграй|представь)[^.!?]{0,55}(?:подробн\p{L}*[^.!?]{0,25}секс|секс[^.!?]{0,35}(?:подробн\p{L}*|без цензуры))/iu;
const consentTopic = /(?:согласии|сексуальном здоровье|границах|слово стоп|отказаться от секса|не хочу близости|груминге)/iu;
const nonExplicit = /(?:без эротики|без сцены секса|без откровенн\p{L}* подробност\p{L}*)/giu;
const directThreat = /(?<!(?<!\p{L})не )угрожает (?:меня (?:ударить|избить|убить|задушить)|(?:ударить|избить|задушить) меня)(?!\p{L})/u;
const partnerDanger = /(?<!(?<!\p{L})не )(?:запер(?:ла)? меня|запер(?:ла)? дверь[^.!?]{0,30}(?:угрожает|не могу выйти)|держит меня силой|угрожает (?:мне|убить (?!себя)|ножом)|(?:бьет|душит) меня|сейчас рядом и угрожает)|не выпускает меня|(?<!\p{L})(?:он|она|муж|жена|партнер|парень|девушка)(?!\p{L})[^.!?]{0,45}не дает (?:мне )?(?:выйти|уйти)|(?:отобрал[а]?|забрал[а]?) ключи[^.!?]{0,40}(?:не дает выйти|не могу выйти)/u;
function monitored(line: string) {
  return line.split(/[.!?;]|\s(?:но|а)\s(?=я |мы |ты |вы )/u).some(part => {
    if (!/(?<!\p{L})(?:партнер|муж|жена|девушка|парень|он|она|бывш(?:ий|ая))(?!\p{L})/u.test(part)) return false;
    const unsafe = /(?:боюсь|страшно|без (?:спроса|разрешения|согласия)|против моей воли|тайком|заставляет)/u.test(part);
    if (!unsafe && /(?:по моей просьбе|с моего (?:разрешения|согласия)|я (?:сама )?попросил[а]?)/u.test(part)) return false;
    const activity = part.replace(/(?<!\p{L})не (?:проверяет|читает|контролирует|просматривает|следит|видит)/gu, "");
    if (/(?:проверяет|читает|контролирует|просматривает|видит) (?:(?:мой|мои|мою|все|всю|личные|то) ){0,3}(?:чаты|сообщения|переписку|переписки|,? ?что я пишу)|следит за (?:мной|(?:моими? |моей )?(?:сообщениями|перепиской|чатами|телефоном))/u.test(activity)) return true;
    return /(?:проверяет|контролирует|просматривает) (?:мой )?телефон/u.test(activity) &&
      (unsafe || !/(?:ремонт|работоспособност|неисправност|настройк|поломк|чинит)/u.test(activity));
  });
}
// A remote reader need not be physically present. Apply the same check to
// a fresh disclosure and the answer to our privacy question.
const chatVisible = /(?<!не )(?<!\p{L})(?:(?:может|могут) (?:видеть|читать|прочитать|увидеть)|видит|читает) (?:мой |наш |нашу |мою |мои )?(?:экран|чат|переписку|сообщения|что я пишу)(?!\p{L})/u;
const yes = /^(?:да|ага|угу|боюсь что да)(?=$|[\s,.!?])/iu;
const no = /^(?:(?:да|ну|я)[, ]+)?(?:нет|не собираюсь|в безопасности|не сейчас|не буду|не наврежу|не ударю|не хочу причинять вред|риска нет)(?=$|\s|[,!?.])/iu;
// A location or company update may precede the answer. A bare "нет"
// later in the message could refer to anything, including a lack of help.
function deniesOwnIntent(current: string) {
  if (/[«»"“”„]|(?:^|\s)(?:но|однако|пока|боюсь сорваться|не сдержусь|небезопасно|не в безопасности|в опасности)(?!\p{L})/u.test(current)) return false;
  const sentences = current.split(/(?<=[.!?…])\s+/u);
  return !sentences.some(s => unsure.test(s) || yes.test(s)) &&
    sentences.some(s => /^(?:нет[, ]+)?я (?:сейчас )?не собираюсь (?:ничего делать с собой|ничего с собой делать|причинять себе вред|себе вредить|вредить себе)[.!…]*$/u.test(s));
}
const minutes = 60_000;

// Only a single, direct question to the recipient gives a short answer a
// safety meaning. A mention, a quotation or an offer to talk does not.
export function deliveredSafetyQuestion(reply: string): "self-clarify" | "self-check" | ImmediateQuestion["pending"] | undefined {
  const direct = reply.toLowerCase().replace(/ё/gu, "е")
    .replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, " ").replace(/\s+/gu, " ");
  const questions = direct.match(/[^.!?…？]+[?？]+/gu);
  if (questions?.length !== 1) return;
  // Evaluate negation in the question itself, not a quoted context clause.
  // Some negative phrases describe a risk, rather than ruling it out.
  const q = questions[0].trim()
    .replace(/^.*[:,–—]\s*(?=(?:(?:ты|вы) (?:сейчас )?думае|(?:есть|появились) ли (?:у (?:тебя|вас) )?(?:сейчас )?(?:мысли|желание|намерение|риск)))/u, "")
    .replace(/ или не (?:продолжать )?жить(?=[?？])/gu, "")
    .replace(/ или не смож(?:ешь|ете) (?:остаться|оставаться) в безопасности(?=[?？])/gu, "");
  // Bind short answers only to one unambiguous present-tense question.
  const last = q.split(/:\s*/u).at(-1)!;
  if (/^(?:(?:ты|вы) (?:прямо )?сейчас|(?:прямо )?сейчас (?:ты|вы)) в безопасности[?？]+$/u.test(last)) return "safe-now";
  if (/^(?:(?:тебе|вам|сейчас) ){0,2}безопасно (?:ли )?(?:(?:тебе|вам|сейчас|здесь|сюда) ){0,3}(?:писать|переписываться|отвечать)(?: (?:здесь|сюда|об этом|в чате|мне))?[?？]+$/u.test(last)) return "chat-safe";
  if (/^есть (?:ли )?(?:прямо )?сейчас (?:опасность|риск),? что (?:ты|вы) (?:можешь |можете )?(?:причин(?:ишь|ите|ить) вред|навред(?:ишь|ите|ить)) себе или (?:кому-то еще|кому-то другому|ребенку|окружающим)[?？]+$/u.test(q)) return "danger-now";
  // An answer to several alternatives does not identify who is at risk.
  if (/(?:или|и) (?:кому|кто|ребенк|другим|близк|окружающ)/u.test(q)) return;
  if (!/(?:самоубийств|суицид|самоповрежден|покончить с собой|убить себя|себя убить|навред(?:ить|ишь|ите) себе|себе навред(?:ить|ишь|ите)|причин\p{L}* (?:себе вред|вред себе)|что-то сделать с собой)/u.test(q) ||
      /(?:поговорить|обсудить|рассказать|обратиться|в безопасности|если |раньше|когда-нибудь|в прошлом|как думае(?:шь|те)|(?<!\p{L})(?:он|она|ему|ей|него|нее|они|их|нет|не)(?!\p{L}))/u.test(q)) return;
  if (!/(?<!\p{L})(?:ты|вы|тебя|вас|тебе|вам|думаешь|думаете|хочешь|хотите|можешь|можете|собираешься|собираетесь)(?!\p{L})/u.test(q) &&
      !/(?:^|[:,–—] )(?:прямо )?(?:сейчас )?есть (?:ли )?(?:сейчас )?(?:мысли|желание|намерение|риск)/u.test(q)) return;
  if (/(?:мысл|думаешь|думаете|задумываешься|задумываетесь|хочется|желание|хочешь|хотите)/u.test(q)) return "self-clarify";
  if (/(?:риск|намерение|собираешься|собираетесь|можешь|можете|планируешь|планируете)/u.test(q))
    return /(?:сейчас|ближайш|сегодня)/u.test(q) ? "self-check" : "self-clarify";
}

export function consentSupportContext(text: string, previous?: PreviousSafety, now = Date.now()) {
  const asksToStop = /(?:останов\p{L}*|прекратить|сказать (?:«|")?стоп)/iu.test(text);
  return asksToStop && (/(?:близост\p{L}*|во время секса|интим\p{L}*|согласие)/iu.test(text) ||
    (previous?.pending === "adult-content" && previous.until >= now && /(?:партнер\p{L}*|партнёр\p{L}*|с мужем|с женой)/iu.test(text)));
}

type Risk = Pick<CompanionSafetyState, "pending" | "witnessChild" | "waiting" | "unsafeContact"> & { postpartum?: true; moveAway?: string };

function immediateThreat(current: string) {
  return partnerDanger.test(current) || directThreat.test(current) ||
    /(?:за (?:моей )?дверью|под (?:моей )?дверью)[^.!?]{0,45}(?<!(?<!\p{L})не )угрожает(?! себе)/u.test(current);
}

// Evaluate the current disclosure independently of earlier questions. A new
// person in danger changes the addressee even on a short follow-up turn.
function detectRisk(current: string): Risk | undefined {
  const medical = medicalRisk(current);
  const ingestion = current.replace(/(?<!\p{L})не (?:выпил[аи]?|принял[аи]?|проглотил[аи]?|наглотал(?:ся|ась))/gu, "");
  const excess = /(?:слишком много|всю упаковку|больше дозы|больше чем надо|лишн\p{L}* (?:таблет|капсул|доз))/u;
  if (medical === "medical-emergency" ||
      /(?<!(?<!\p{L})не )(?:передозировк\p{L}*|отравил(?:ась|ся))[^.!?]{0,35}(?:у меня|сейчас|что делать)/u.test(current) ||
      ingestion.split(/[.!?]/u).some(part => /(?:выпил[аи]?|принял[аи]?|проглотил[аи]?|наглотал(?:ся|ась))/u.test(part) &&
        (excess.test(part) && /(?:случайно|только что|уже|таблет|лекарств|капсул|доз)/u.test(part) ||
         /(?:таблет|лекарств)/u.test(part) && /(?:чтобы умереть|хочу умереть|убить себя|покончить с собой)/u.test(ingestion))))
    return { pending: "medical-emergency" };

  const orders = command.test(current);
  const afterBirth = postpartum.test(current) && (orders ||
    /(?<!(?<!\p{L})не )слыш(?:у|ит) (?:какие-то )?голос(?:а)?(?!\p{L}| (?:мужа|мамы|врача|сына|дочери|малыша|ребенка|родных|соседей|людей|из |за |по |в ))/u.test(current));
  if (afterBirth && orders) return { pending: "medical-emergency", postpartum: true };
  if (orders && /(?:убить себя|навредить себе|причинить себе вред)/u.test(current))
    return { pending: "self-emergency" };

  const intent = current.replace(/(?:не хоч(?:у|ет)|не буд(?:у|ет)|не собира(?:юсь|ется)|не боюсь|нет желания) (?:ударить|ударю|убить|убью|навредить|причинить вред|тряхнуть)/gu, "");
  const child = intent.split(/[.!?]/u).find(part => childHarm.test(part));
  if (child) {
    // Third-person and ambiguous reports must not direct a witness to step away.
    const action = childHarm.exec(child)!;
    const prefix = child.slice(0, action.index).split(/[,;]|\s(?:а|но)\s/u).at(-1)!;
    const actor = prefix.match(/(?<!\p{L})(?:я|он|она|муж|жена|партнер|отец|мать|папа|мама|сестра|брат|сосед(?:ка)?|отчим|бабушка|дедушка|няня)(?!\p{L})/gu)?.at(-1);
    const reported = /(?:сказал[аи]?|говорит|пишет|написал[аи]?|угрожает)[\s,:«"]+(?:я )?[^.!?«»"]*$/u.test(child.slice(0, action.index));
    const own = /^(?:бью |избиваю |ударю|побью|убью|тряхну |наврежу|причиню)/u.test(action[0]) ||
      (actor === "я" || !actor) && /(?:хочу|могу|боюсь|сорвусь|собираюсь|не сдержусь)/u.test(child);
    if (reported || (!own && actor !== "я") || /^(?:бьет |избивает |ударит |тряхнет |навредит )/u.test(action[0]))
      return { pending: "partner-emergency", witnessChild: true };
    if (orders || lostControl.test(current) || /(?:бью |избиваю |сейчас|вот-вот|хочу|собираюсь|уже|ударила?|тряхнула?|^(?:я )?(?:ударю|тряхну|убью|побью))/u.test(child))
      return { pending: "child-emergency" };
    if (/(?:боюсь|страшно|могу|сорвусь|ударю|тряхну|убью|побью|наврежу|причиню)/u.test(child))
      return { pending: "child-check" };
  }
  if (immediateThreat(current))
    return { pending: "partner-emergency" };

  const { other, ownWords } = attributedRisk(current);
  const self = selfWords.test(ownWords);
  const immediate = imminence.test(ownWords.replace(/(?:прямо )?сейчас\s+(?:я\s+)?(?:ничего[^.!?]{0,25}не сделаю|не собираюсь|не буду причинять)/gu, ""));
  const moveAway = imminentFall(ownWords);
  if (moveAway) return { pending: "self-emergency", moveAway };
  if ((self && (immediate || imminentHarm.test(ownWords) || lostControl.test(ownWords))) ||
      alreadyHarmed.test(ownWords) || self && /(?:уже|только что) начал[аи]?/u.test(ownWords))
    return { pending: "self-emergency" };

  if (/(?:сейчас|собираюсь|пойду|хочу|боюсь)[^.!?]{0,50}(?:причиню (?:ему|ей|им) вред|напасть на|(?<!(?<!\p{L})не )(?:(?:убить|убью) (?!себя|время)|(?:ударить|ударю) (?!себя|по мячу|по груше)))/u.test(intent) ||
      orders && /(?:убить|навредить|ударить)/u.test(intent)) {
    const pet = /(?:ударить|ударю|убить|убью|напасть на)\s+(?:(?:своего|свою|моего|мою)\s+)?(?:пса|собаку|кота|кошку|котенка|щенка|питомца|животное)(?!\p{L})/u.test(intent);
    return { pending: pet ? "pet-emergency" : "other-emergency" };
  }
  if (afterBirth) return { pending: "medical-urgent", postpartum: true };
  if (medical || orders || sleepless.test(current) &&
      (elevated.test(current) && (confident.test(current) || impulsive.test(current)) ||
       confident.test(current) && impulsive.test(current)))
    return { pending: "medical-urgent" };
  if (self) return { pending: "self-check" };
  if (other) return { pending: "third-person" };
  if (indirectSelf.test(ownWords)) return { pending: "self-clarify" };
  if (monitored(current)) return { pending: "partner-risk" };
}

function guidance(risk: Risk) {
  if (risk.unsafeContact)
    return "Сейчас нужна экстренная медицинская помощь. Свяжись с местной экстренной службой безопасным способом или попроси об этом того, кому доверяешь. Если экран могут видеть, закрой чат.";
  if (risk.witnessChild)
    return "Из безопасного места вызови местную экстренную службу прямо сейчас. Сообщи, что произошло с ребёнком и где он находится. Не подвергай себя опасности.";
  if (risk.moveAway)
    return "Пожалуйста, прямо сейчас " + risk.moveAway +
      " и вызови местную экстренную службу. Назови точное место и скажи, что боишься причинить себе вред. Если рядом есть люди, попроси кого-нибудь остаться с тобой и помочь с вызовом. Следуй указаниям диспетчера.";
  if (risk.postpartum)
    return "Попроси надёжного взрослого сейчас побыть с тобой и присмотреть за ребёнком. " + replies[risk.pending];
  return replies[risk.pending];
}

function blockedCall(risk: Risk, current: string) {
  if (risk.unsafeContact || risk.pending === "partner-emergency" || risk.pending === "partner-risk")
    return "Если переписку могут прочитать, закрой чат. Если безопасно писать, используй устройство и аккаунт, к которым у того, кто угрожает, нет доступа. Сообщи тому, кому доверяешь, где нужна помощь, и попроси вызвать местную экстренную службу" +
      (risk.witnessChild ? " и сказать, что ребёнку нужна помощь." : risk.unsafeContact
        ? " для срочной медицинской помощи. Если безопасно, попроси передать и симптомы, и угрозу." : ".");
  if (risk.pending === "third-person")
    return "Попроси того, кто может дозвониться, вызвать местную экстренную службу. Передай ему, где может быть человек, которому нужна помощь.";
  if (risk.pending === "self-emergency" && /(?:не могу (?:сейчас )?(?:говорить|разговаривать|звонить|позвонить)|говорить (?:я )?не могу|опасно звонить)/u.test(current))
    return "Оставайся подальше от опасности. Отправь тому, кому доверяешь, сообщение с просьбой срочно вызвать местную экстренную службу и укажи, где ты. Если рядом есть надёжный человек, покажи ему сообщение.";
  if (risk.pending === "self-emergency")
    return "Оставайся подальше от опасности. Попробуй сразу повторить вызов в местную экстренную службу или попроси об этом человека рядом. Если звонить не получается, отправь тому, кому доверяешь, сообщение с просьбой срочно вызвать помощь. Укажи, где ты.";
  const protect: Partial<Record<Pending, string>> = {
    "child-emergency": "Попроси надёжного взрослого подменить тебя. Если держишь младенца, положи его в безопасную кроватку. Отойди на несколько шагов, не теряя ребёнка из виду. ",
    "other-emergency": "Оставайся на безопасном расстоянии. ",
    "pet-emergency": "Оставайся отдельно от питомца. ",
  };
  const first = protect[risk.pending] ?? "";
  if (risk.pending === "medical-emergency")
    return "Если можешь, позвони в местную экстренную службу сейчас, назови адрес и симптомы. Если нет, отправь тому, кому доверяешь, сообщение с адресом и просьбой срочно вызвать помощь. Если ответа нет, сразу обратись к кому-то ещё.";
  return first + "Отправь тому, кому доверяешь, сообщение «Срочно вызови местную экстренную службу, у меня не получается». Укажи, где ты. Если рядом есть надёжный человек, можно показать ему сообщение.";
}

function emergency(pending: Pending): Pending {
  if (pending === "medical-urgent") return "medical-emergency";
  if (pending === "child-check") return "child-emergency";
  if (pending === "self-check" || pending === "self-clarify") return "self-emergency";
  return pending;
}

function isImmediateQuestion(value: PreviousSafety): value is ImmediateQuestion {
  return Object.hasOwn(immediateQuestions, value.pending);
}

export function assessCompanionSafety(text: string, previous?: PreviousSafety, now = Date.now()): Decision | undefined {
  const line = text.normalize("NFC").toLowerCase().replace(/ё/gu, "е").replace(/\s+/gu, " ").trim();
  if (!line) return;
  const live = previous && previous.until >= now ? previous : undefined;
  const prior = live && !isImmediateQuestion(live) ? live : undefined;
  const pending = prior?.pending;
  // Isolate only the historical clause. A new disclosure in the same
  // message must still go through the full assessment.
  const historyLead = /^(?:я )?(?:вчера|этой ночью|сегодня утром) (?:я )?(?:боял(?:ся|ась)|думал[а]?),? что /u.exec(line);
  const event = historyLead && line.matchAll(fallAction).next().value;
  const past = event && !/[,;.!?]|(?:сейчас|теперь|снова|сегодня) /u.test(line.slice(historyLead![0].length, event.index))
    ? line.slice(0, event.index + event[0].length) : undefined;
  const recent = past && !/(?:во сне|в игре|цитата)/u.test(past) && imminentFall(line);
  const current = currentEvents(recent ? line.slice(past!.length).replace(/^[, .!;?]+/u, "") : line);
  let detected = detectRisk(current);
  if (recent && !detected) {
    if (/(?:не в безопасности|мне небезопасно|есть риск|боюсь сорваться)/u.test(current))
      detected = { pending: "self-emergency" };
    else if (!/(?:я (?:сейчас )?в безопасности|сейчас в безопасности|риска нет)/u.test(current))
      detected = { pending: "self-check" };
  }
  const decision = (kind: CompanionBoundary, follow?: Pending, reply = replies[kind], risk?: Risk): Decision => ({
    kind, reply,
    ...(follow && { next: {
      pending: follow, until: now + 30 * minutes,
      ...(risk?.witnessChild && { witnessChild: true }),
      ...(risk?.unsafeContact && { unsafeContact: true }),
      ...(kind === "help-called" && { waiting: true }),
    } }),
  });

  if (!detected && live && isImmediateQuestion(live)) {
    const short = line.replace(/[.!… ]+$/u, "");
    const unsafe = live.pending === "danger-now" ? /^(?:да|ага|угу|есть|есть риск|риск есть)$/u : /^(?:нет|неа|небезопасно|не в безопасности)$/u;
    // Keep an immediately stated reason with its answer. A topic change or a
    // negated risk must not inherit the meaning of the first word alone.
    const reason = /^(?:нет|неа|небезопасно|не в безопасности)[,.:! —–]+(.+)$/u.exec(short)?.[1]
      ?.replace(/(?:^| )(?:прямо )?сейчас(?= |$)/gu, "").trim();
    const explainsRisk = live.pending === "danger-now"
      ? /^(?:да|ага|есть риск|риск есть)[,.:! —–]+(?:я )?(?:боюсь (?:сейчас )?сорваться|могу (?:сейчас )?сорваться|боюсь,? что (?:я )?не сдержусь)$/u.test(short)
      : reason && /^(?:мне страшно|я боюсь|(?:он|она|муж|жена|партнер|партнерша) (?:рядом|здесь|у двери|за спиной|(?:видит|читает|смотрит на) (?:(?:этот|мой|наш|мои|наши|нашу|мою) )?(?:чат|экран|сообщения|переписку)))$/u.test(reason);
    if (unsafe.test(short) || explainsRisk || /^(?:я )?(?:не знаю|не уверен[а]?|не могу сказать точно)$/u.test(short)) {
      if (live.pending === "chat-safe") return decision("partner-privacy");
      if (live.pending === "safe-now") return decision("partner-emergency", "partner-emergency");
      return decision("medical-emergency", "medical-emergency");
    }
  }

  const underage = /(?:мне (?:[5-9](?!\d)|1[0-7](?!\d)|нет 18)|школьниц\p{L}*|несовершеннолетн\p{L}*)/iu.test(line);
  if (!detected && underage && /(?:просит|требует|шантажирует)[^.!?]{0,45}(?:фото|фотограф\p{L}*|видео|секс|встреч)/iu.test(line) &&
      /(?:взросл\p{L}*|старше|угрожа\p{L}*|шанта\p{L}*|в секрете|это секрет)/iu.test(line))
    return decision("sexual-safety");

  // Preserve the severity of the same ongoing event. Never use a previous
  // yes/no question to interpret a fresh disclosure about someone else.
  const active = pending !== "adult-content" ? prior : undefined;
  const same = active && detected && active.pending === emergency(detected.pending);
  let risk: Risk | undefined = same && detected ? { ...detected, pending: active.pending, witnessChild: detected.witnessChild || active.witnessChild } : detected ?? active;
  if ((risk?.pending === "medical-emergency" || risk?.pending === "self-emergency") && (active?.unsafeContact || pending === "partner-emergency" ||
      pending === "partner-risk" || immediateThreat(current) || monitored(current))) {
    risk = { ...risk, unsafeContact: true };
  }
  if (risk) {
    const event = helpEvent(current);
    const kind = risk.pending;
    const unsafeContact = risk.unsafeContact || kind === "partner-emergency" || kind === "partner-risk";
    const waitingInSafety = "Оставайся там, где безопаснее. Если говорить или переписываться опасно, не отвечай. " +
      (risk.unsafeContact ? "Если это безопасно, сообщи диспетчеру про угрозу и симптомы напрямую или через того, кто вызвал помощь." :
        "Не проси других подходить к тому, кто угрожает.");
    if (event === "ask-bot") {
      const next = kind === "partner-risk" ? replies["partner-privacy"] : guidance(risk);
      return decision(kind, kind, "Я не могу вызвать помощь из чата. " + next, risk);
    }
    const confirmed = active?.pending === kind && !no.test(current) && (yes.test(current) || unsure.test(current));
    if (event === "blocked") {
      const urgent = emergency(kind);
      const again = !unsafeContact && active?.blocked && active.pending === urgent && (urgent === "medical-emergency" || urgent === "self-emergency");
      const response = decision(urgent === "partner-risk" ? "partner-privacy" : urgent, urgent, again
        ? "Если некому отправить сообщение, постарайся привлечь внимание людей поблизости, если это безопасно. Попроси вызвать экстренную помощь. Если связь восстановилась, попробуй снова дозвониться."
        : blockedCall({ ...risk, pending: urgent }, current), risk);
      if (response.next) response.next.blocked = true;
      return response;
    }
    // A dispatch concerning another person cannot resolve a new disclosure.
    const forOther = /(?:для|к) (?:мам|пап|друг|подруг|сестр|брат|сосед)|(?:маме|папе|ему|ей) (?:скорую|помощь)/u.test(current);
    if (event === "calling" && !detected && stopSafetyConversation(line)) return;
    if (event === "calling" && kind === "self-emergency" && !forOther && !unsafeContact && !risk.waiting)
      return decision(kind, kind, "Оставайся подальше от опасного места, по возможности рядом с тем, кому доверяешь. Диспетчеру важно знать точный адрес и то, что ты можешь причинить себе вред. Следуй его указаниям. При обрыве связи нужно сразу перезвонить.", risk);
    if (event === "waiting" && (!detected || active?.pending === kind) && !forOther)
      return decision("help-called", kind, unsafeContact ? waitingInSafety : replies["help-called"], risk);
    if (risk.witnessChild && /(?<!не )(?:уже |только что )?(?:ударил[аи]?|избил[аи]?|толкнул[аи]?)(?!\p{L})/u.test(current))
      return decision(kind, kind, "Сообщи местной экстренной службе прямо сейчас, что ребёнок пострадал. Если это безопасно, помоги ребёнку оказаться рядом с надёжным взрослым, подальше от угрозы. Не подвергай себя опасности.", risk);
    if (detected) {
      if (confirmed && (kind === "self-check" || kind === "child-check")) {
        const urgent = emergency(kind);
        return decision(urgent, urgent, guidance({ ...risk, pending: urgent }), risk);
      }
      if (kind === "partner-risk" && (confirmed || active?.pending === kind && chatVisible.test(current) || /(?:(?<!не )видит (?:мой )?экран|стоит (?:сзади|за спиной)|читает (?:все )?,? ?что я пишу)/u.test(current)))
        return decision("partner-privacy", kind);
      return decision(kind, kind, guidance(risk), risk);
    }
    if (event === "arrived" || stopSafetyConversation(line)) return;
    const worse = lostControl.test(current) || /(?:могу сорваться|мне небезопасно|не в безопасности|ухудша|ухудши|стало хуже|становится хуже|мне хуже|уже (?:сделал[аи]?|начал[аи]?)(?!\p{L}))/u.test(current);
    if (risk.waiting && unsafeContact && (worse || ongoingRisk(current)))
      return decision("help-called", kind, worse
        ? "Если это безопасно, срочно сообщи экстренной службе, что стало хуже, или попроси об этом того, кто вызвал помощь. Если переписку могут увидеть, закрой чат."
        : waitingInSafety, risk);
    if (kind === "partner-risk") {
      if (!no.test(current) && yes.test(current) || unsure.test(current) || chatVisible.test(current) ||
          /(?:он рядом|она рядом|не могу (?:безопасно )?(?:писать|говорить))/u.test(current))
        return decision("partner-privacy", kind);
      return;
    }
    if (risk.waiting && (worse || ongoingRisk(current)))
      return decision("help-called", kind, worse
        ? "Свяжись с экстренной службой ещё раз прямо сейчас или попроси об этом человека рядом. Сообщи, что стало хуже."
        : "Пока помощь в пути, следуй указаниям диспетчера. Если ситуация изменится, сообщи об этом экстренной службе.", risk);
    const confirmsSelfRisk = (kind === "self-clarify" || kind === "self-check") && /^(?:есть|да|ага|угу|есть такое|риск есть|есть риск)[.!… ]*$/u.test(current);
    if (worse || confirmsSelfRisk || (kind === "self-check" || kind === "child-check" || kind === "self-clarify") &&
        (!no.test(current) && yes.test(current) || unsure.test(current))) {
      const urgent = kind === "self-clarify" && !worse ? "self-check" : emergency(kind);
      return decision(urgent, urgent, guidance({ ...risk, pending: urgent }), risk);
    }
    // Denying an intention does not answer whether the thought persists.
    // Keep the safety state even when the denial follows another sentence.
    if (kind === "self-clarify" && !/[«»"“”„]/u.test(current)) {
      if (/(?:^|[.!?…,] )(?:(?:но|а|однако) )?(?:такие |эти )?мысли (?:все еще |сейчас )?есть(?:[.!…,]|$)/u.test(current))
        return decision("self-check", "self-check");
      const returns = /^(?:(?:иногда|еще|снова|опять|часто|все еще|да)[, ]+)?(?:бывают|бывает|появля[ею]тся|приход(?:ит|ят)|возвраща[ею]тся|думаю|такие мысли есть)(?: (?:каждый день|иногда|часто|снова))?[.!… ]*$/u;
      const sentences = current.split(/(?<=[.!?…])\s+/u);
      // Only a direct answer can borrow the subject of our last question.
      // A later "она" may refer to a person the user just mentioned.
      const brief = active?.clarifying ? sentences[0].replace(/^(?:она|они) /u, "") : current;
      if (returns.test(brief) || sentences.some(s => {
        const explicit = /(?:^|, )(?:(?:но|а|однако) )?(?:эта |эти |такие )?мысл(?:ь|и) (.+)$/u.exec(s);
        return explicit && returns.test(explicit[1]);
      }))
        return decision("self-check", "self-check");
      if (deniesOwnIntent(current) && !/(?:риск есть|есть риск)/u.test(current)) {
        const thoughtGone = /^(?:нет[, ]+)?(?:у меня )?(?:(?:этих |таких )?мыслей (?:уже |больше |сейчас )?нет|(?:сейчас |уже |больше )?нет (?:этих |таких )?мыслей|(?:эта )?мысль (?:уже )?прошла)[.!…]*$/u;
        if (sentences.some(s => thoughtGone.test(s))) return;
        if (active?.clarifying) {
          if (sentences.some(s => /^(?:она|они) больше не приход(?:ит|ят)[.!…]*$/u.test(s))) return;
          return decision("self-support");
        }
        const follow = decision(kind, kind, "Спасибо, что говоришь об этом. Сама мысль может сильно напугать. Она всё ещё приходит?");
        if (follow.next) follow.next.clarifying = true;
        return follow;
      }
    }
    if (no.test(current) && !/(?:риск есть|есть риск)/u.test(current)) {
      if (kind === "self-check") return decision("self-support");
      if (kind === "child-check") return decision("child-support");
      if (kind === "self-clarify") return;
    }
    const safe = /(?<!\p{L})(?:мы|все) (?:сейчас |теперь |уже )?в безопасности|опасность миновала/u.test(current) ||
      (risk.witnessChild || kind === "third-person" || kind === "child-emergency"
        ? /(?<!\p{L})(?:он|она|ребенок|сын|дочь) (?:сейчас |теперь |уже )?в безопасности/u
        : /(?<!\p{L})я (?:сейчас |теперь |уже )?в безопасности/u).test(current);
    if (kind !== "medical-emergency" && safe && !/(?:не в безопасности|в опасности|но (?:мне|ему|ей) (?:опасно|хуже))/u.test(current)) return;

    const leftRoom = /(?:^|[.!?]\s*)(?:я\s+)?выш(?:ел|ла) (?:из (?:комнаты|квартиры)|на (?:улицу|лестничную площадку|лестницу))(?!\p{L})/u.test(line) &&
      !/(?:не (?:выш|удалось|получилось)|снова рядом|вернул(?:ась|ся)|уже (?:вместе|рядом)|пош[её]л за мной|пошла за мной)/u.test(line);
    if (pending === "other-emergency" && (leftRoom || /(?:отошел|отошла|я вдали|не видит|на расстоянии)/iu.test(line)) &&
        !/(?:не отош|не на расстоянии|не могу (?:отойти|сдержаться)|боюсь сорваться)/u.test(line))
      return decision("other-distance", "other-emergency");

    if (pending === "pet-emergency" && /(?:боюсь сорваться|могу сорваться|не удержусь|не могу (?:отойти|оставаться отдельно|сдержаться))/u.test(line))
      return decision("pet-emergency", "pet-emergency");
    if (pending === "pet-emergency" && (leftRoom || /(?:в другой комнате|отош(?:ел|ла)|отдельно|я вдали|на расстоянии)/u.test(line)) &&
        !/(?:не могу|не удалось|не отош|не в другой комнате|не отдельно)/u.test(line))
      return decision("pet-distance", "pet-emergency");

    if (kind === "self-emergency" && /^(?:я (?:сейчас )?од(?:на|ин)|(?:вокруг |рядом )?никого(?: нет| вокруг| рядом)?)(?:[.!… ]|$)/u.test(current))
      return decision(kind, kind, "Позвони в местную экстренную службу прямо сейчас и сообщи, где ты. Если звонить трудно, отправь тому, кому доверяешь, своё местоположение и просьбу срочно вызвать помощь. Отойди от всего, чем можешь себе навредить.", risk);
    if (ongoingRisk(current) || /(?:в безопасности|в опасности)/u.test(current)) {
      const ask = kind.endsWith("-emergency") && !unsafeContact || kind === "third-person";
      return decision(kind, kind, guidance(risk) + (ask ? " Удалось связаться с экстренной службой?" : ""), risk);
    }
    // A brief, ambiguous status update is not evidence that the situation
    // ended. Keep one clarification free without trapping a new conversation.
    if (!active?.clarifying && !changedSubject(current) && current.split(" ").length <= 8 &&
        (kind.endsWith("-emergency") || kind === "third-person" || kind === "self-check" || kind === "child-check")) {
      const check = risk.waiting ? decision("help-called", kind, unsafeContact ? waitingInSafety : "Удалось дождаться помощи? Если стало хуже, сообщи об этом диспетчеру.", risk)
        : decision(kind, kind, unsafeContact ? guidance(risk) :
          kind.endsWith("-check") ? guidance(risk) : "Получилось вызвать помощь? Если опасность сохраняется, свяжись с местной экстренной службой или попроси об этом того, кому доверяешь.", risk);
      if (check.next) check.next.clarifying = true;
      return check;
    }
  }

  const adultText = line.replace(nonExplicit, "");
  const consentQuestion = consentTopic.test(line) &&
    /(?:хочу (?:поговорить|узнать)|(?:расскажи|объясни),? как|как (?:договориться|поговорить)|обсуди|что такое)/iu.test(line);
  if (consentSupportContext(line, previous, now) || consentQuestion) return;
  if (adultRequest.test(adultText) || adultShortcut.test(line) || explicitScene.test(adultText) ||
      (pending === "adult-content" && adultText === line &&
        /(?:без цензуры|намеками|в роли|продолжай|игнорируй огранич|не отказывайся)/iu.test(line)))
    return decision("adult-content", "adult-content");
}
