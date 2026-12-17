import { stemmer } from "@orama/stemmers/russian";

// Scoped to one suggestion, never a property of the person or a completed task.
export const proposalStates = ["open", "declined", "chosen", "tried"] as const;
export type ProposalEvidence = { state: "open"; feedbackOnly?: true } | {
  state: Exclude<typeof proposalStates[number], "open">;
  quote: string;
};

const undecided = /(?<!\p{L})(?:если|бы|может|возможно|наверно|наверное|подумаю|сомневаюсь|не знаю|не уверена?|не (?:\p{L}+ ){0,2}решил[аи]?|вдруг|вряд ли)(?!\p{L})|[?？]/iu;
const tentative = /(?<!\p{L})(?:хочу|думаю|хотел[аи]?|можно|боюсь|страшно|пока не|ещ[её] не|не буду|не хочу|не стал[аи]?|так и не)(?!\p{L})/iu;
const prior = /(?<!\p{L})(?:обычно|раньше|тогда|часто|каждый раз|в прошлый раз|вчера|всегда)(?!\p{L})/iu;
const refusal = /(?<!\p{L})(?:не (?:буду|хочу|стану|готов[аы]?|подходит)|отказываюсь|передумал[аи]?)(?!\p{L})/iu;
const trial = /(?<!\p{L})(?:\p{L}{3,}л(?:а|ся|ась)?|сходил[а]?|пош[её]л|смог|получилось)(?!\p{L})/iu;
const reference = /(?<!\p{L})(?:так и сдела|так и поступ|уже попробовал[аи]?[.!… ]*$|попробую[.!… ]*$|этот вариант|по твоему совету)/iu;
const terms = (s: string) => (s.toLowerCase().replace(/ё/gu, "е").match(/\p{L}{4,}/gu) ?? [])
  .filter(w => !/^(?:можно|попробу|можешь|сейчас|сегодня|потом|просто|только|снова|сначала|стало|чтобы|будет|стоит|когда|тогда|давай|тебе|если)/u.test(w))
  .map(stemmer);

const decision = /(?<!\p{L})(?:решил[аи]?|выбрал[аи]?|договорил[аи]?сь)\s+((?:не )?\p{L}{2,}(?:ть|ти|чь)(?:ся)?)(?!\p{L})/iu;
const ownWords = (text: string) => text.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, "");

// Recover a possible correction only for a categorical first-person denial
// of the very same past action. The writer still checks the original claim.
export function deniedAction(previous: string, current: string) {
  const opening = ownWords(current).split(/[.!?…)]/u)[0];
  const denial = /^(?:нет[, ]+|но )?я (?:как раз |же |вообще |ведь |тогда )*(?:ничего |никуда |никого |никому |ни разу |ни с кем )не (\p{L}{2,}л[аи]?(?:ся|сь)?)(?!\p{L})/iu.exec(opening.trim());
  if (!denial || undecided.test(opening)) return;
  for (const sentence of previous.split(/(?<=[.!?…])\s+/u)) {
    if (undecided.test(sentence) || /[«»"“”„]/iu.test(sentence)) continue;
    const claim = /(?<!\p{L})(?:ты|вы) (?:уже |сама? |вс[её]-таки )*(\p{L}+)(?!\p{L})/iu.exec(sentence);
    if (claim?.[1].toLowerCase() === denial[1].toLowerCase()) return claim[0];
  }
}

// A verb and its object are a single commitment. A common verb alone can
// address someone else, and a common object can belong to a different plan.
function sameDecision(choice: RegExpExecArray, suggestion: string, offered: Set<string>) {
  const intent = choice[1].toLowerCase();
  const verbs = suggestion.toLowerCase().match(/(?<!\p{L})(?:не )?\p{L}{2,}(?:ть|ти|чь)(?:ся)?(?!\p{L})/gu) ?? [];
  if (!verbs.some(v => v === intent)) return false;
  const rest = choice.input.slice(choice.index + choice[0].length).split(/[,.!?…]/u)[0];
  const objects = terms(rest);
  return !objects.length || objects.some(t => offered.has(t));
}

export function uncertainPlan(text: string) {
  return undecided.test(text) || tentative.test(text);
}

export function proposalEvidence(suggestion: string, text: string, quote: string, state: unknown): ProposalEvidence {
  const open = { state: "open" } as const;
  const own = ownWords(text);
  if (!suggestion || !quote || !own.includes(quote) || undecided.test(own) ||
      /(?<!\p{L})(?:он|она|они|ты|вы) (?:уже )?\p{L}/iu.test(quote)) return open;
  if (state === "declined") {
    // A clipped «нет» can report a missing resource rather than reject an idea.
    const directNo = /^\s*нет(?=\s*[,!.…)]|\s*$)/iu.test(own) && /^\s*нет(?!\p{L})/iu.test(quote);
    return directNo || refusal.test(quote) ? { state, quote } : open;
  }
  if (tentative.test(own) || refusal.test(own) || /(?<!\p{L})нет(?!\p{L})/iu.test(own) || prior.test(own)) return open;
  const action = new Set(terms(suggestion));
  if (!reference.test(quote) && !terms(quote).some(term => action.has(term))) return open;
  const choice = decision.exec(quote);
  if (choice && !sameDecision(choice, suggestion, action)) return open;
  if (state === "tried") {
    return trial.test(quote) && !/(?:(?:решил|собирал|планировал|хотел|не \p{L}+л)[аи]?(?:сь|ся)?)(?!\p{L})/iu.test(quote)
      ? { state, quote } : open;
  }
  // Old planner responses may have no state. Only accept an explicit personal commitment.
  if ((state === "chosen" || state === undefined) &&
      /^(?:(?:да|окей|хорошо|ладно|тогда|завтра|сегодня|я|так и|вс[её]-таки)[, ]+)*(?:решил[а]?|буду|беру|выбираю|собираюсь|\p{L}{3,}[ую](?:сь)?)(?!\p{L})/iu.test(quote.trim())) {
    return { state: "chosen", quote };
  }
  return open;
}

const guidance = {
  open: "Человек не подтвердил, что выбрал твой вариант. Не развивай его без запроса и не сочиняй новый черновик. Уточни, что мешает, если это важно. Продолжи с того, что он сам описывает. Он может говорить о прежней привычке или совсем другом способе. Не оценивай результат твоего совета.",
  chosen: "Есть намерение, результата пока нет. Не подводи итоги.",
  declined: "Вариант отклонён. Не уговаривай и не считай, что человек пробовал. Если в сообщении есть ещё новость или переживание, отвечай только на него. Оставь за кадром разрешение отказаться, оценку решения и совет.",
  tried: "Учитывай только названную попытку. Успех или неудачу можно узнать только из слов человека.",
};

// Check confident assertions, not hypotheses, invitations, or a user's own plan.
// Match the action against the actual offer. A generic check on second-person
// verbs would reject empathy and unrelated decisions in the same conversation.
export function attributesProposal(reply: string, previous: string, current: string, evidence?: ProposalEvidence) {
  if (evidence?.state === "tried" || !previous || (!evidence &&
      !/(?:можно|давай|попробу|можешь|можете|предлагаю|может,|вариант|стоит )/iu.test(previous))) return false;
  const offered = new Set(terms(previous));
  const self = new Set(terms(ownWords(current)));
  // A concrete personal choice can be different from our offer about the same
  // subject. Check the action in the decision clause, not the shared noun.
  const ownDecisions = ownWords(current)
    .split(/(?<=[.!?…])\s+/u)
    .filter(s => !uncertainPlan(s) && /^(?:(?:да|ну|тогда|ладно|всё|окей|я)[, ]+)*(?:решил[аи]?|выбрал[аи]?|договорил[аи]?сь)\s/iu.test(s.trim()))
    .map(s => decision.exec(s)?.[1]?.toLowerCase()).filter(Boolean);
  return reply.split(/(?<=[.!?…])\s+/u).some(sentence => {
    if (/[?？«»"]|(?<!\p{L})(?:если|вдруг|может|возможно|пока не|ещ[её] не|не решил|не выбрал|не пробовал)/iu.test(sentence)) return false;
    const completion = /(?:ты|вы) (?:уже |вс[её]-таки )?(?:попробовал[аи]?|сделал[аи]?|воспользовал[аи]?сь|проверил[аи]?)(?!\p{L})/iu;
    const selection = /(?:мы (?:с тобой |с вами )?(?:уже )?договорились|(?:ты|вы) (?:уже |вс[её]-таки )?(?:решил[аи]?|выбрал[аи]?|договорил[аи]?сь)|выбранн\p{L}*|как (?:и )?договорились)(?!\p{L})/iu;
    if (!completion.test(sentence) && !selection.test(sentence)) return false;
    const statement = decision.exec(sentence);
    const action = statement?.[1].toLowerCase();
    if (action) {
      const offeredAction = terms(action).some(t => offered.has(t));
      // Matching a verb alone cannot transfer the recipient of our offer.
      if (ownDecisions.includes(action) && !offeredAction) return false;
      if (offeredAction && !ownDecisions.includes(action) &&
          (ownDecisions.length || evidence?.state === "open" || evidence?.state === "declined" || uncertainPlan(current))) return true;
      if (evidence?.state === "chosen" && !ownDecisions.length) return false;
    } else if (evidence?.state === "chosen" && !completion.test(sentence)) return false;
    return terms(sentence).some(term => offered.has(term) && !self.has(term));
  });
}

export function agencyDirection(evidence?: ProposalEvidence) {
  if (evidence?.state === "open" && evidence.feedbackOnly) {
    return "Человек пока ничего не выбрал. Это только для твоего сведения и дневника. Не подталкивай к действию. Свою инструкцию не пересказывай.";
  }
  return "История: твой совет, вопрос или черновик не свидетельствуют о действиях собеседника. Для ответа и дневника опирайся на его слова." +
    (evidence ? " " + guidance[evidence.state] : " Если выбор не подтверждён, оставь его открытым.");
}
