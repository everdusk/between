import { stemmer } from "@orama/stemmers/russian";

// Scoped to one suggestion, never a property of the person or a completed task.
export const proposalStates = ["open", "declined", "chosen", "tried"] as const;
export type ProposalEvidence = { state: "open" } | {
  state: Exclude<typeof proposalStates[number], "open">;
  quote: string;
};

const undecided = /(?<!\p{L})(?:если|бы|может|возможно|наверно|наверное|подумаю|сомневаюсь|не знаю|не уверена?|не (?:\p{L}+ ){0,2}решил[аи]?|вдруг|вряд ли)(?!\p{L})|[?？]/iu;
const tentative = /(?<!\p{L})(?:хочу|думаю|хотел[аи]?|можно|боюсь|страшно|пока не|ещ[её] не|не буду|не хочу|не стал[аи]?|так и не)(?!\p{L})/iu;
const prior = /(?<!\p{L})(?:обычно|раньше|тогда|часто|каждый раз|в прошлый раз|вчера|всегда)(?!\p{L})/iu;
const refusal = /(?<!\p{L})(?:не (?:буду|хочу|стану|готов[аы]?|подходит)|нет|отказываюсь|передумал[аи]?)(?!\p{L})/iu;
const trial = /(?<!\p{L})(?:\p{L}{3,}л(?:а|ся|ась)?|сходил[а]?|пош[её]л|смог|получилось)(?!\p{L})/iu;
const reference = /(?<!\p{L})(?:так и сдела|так и поступ|уже попробовал[аи]?[.!… ]*$|попробую[.!… ]*$|этот вариант|по твоему совету)/iu;
const terms = (s: string) => (s.toLowerCase().replace(/ё/gu, "е").match(/\p{L}{4,}/gu) ?? [])
  .filter(w => !/^(?:можно|попробу|можешь|сейчас|сегодня|потом|просто|только|снова|сначала|стало|чтобы|будет|стоит|когда|тогда|давай|тебе|если)/u.test(w))
  .map(stemmer);

export function uncertainPlan(text: string) {
  return undecided.test(text) || tentative.test(text);
}

export function proposalEvidence(suggestion: string, text: string, quote: string, state: unknown): ProposalEvidence {
  const open = { state: "open" } as const;
  const own = text.replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu, "");
  if (!suggestion || !quote || !own.includes(quote) || undecided.test(own) ||
      /(?<!\p{L})(?:он|она|они|ты|вы) (?:уже )?\p{L}/iu.test(quote)) return open;
  if (state === "declined") return refusal.test(quote) ? { state, quote } : open;
  if (tentative.test(own) || refusal.test(own) || prior.test(own)) return open;
  const action = new Set(terms(suggestion));
  if (!reference.test(quote) && !terms(quote).some(term => action.has(term))) return open;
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
  declined: "Вариант отклонён. Уважай отказ, не уговаривай и не считай, что человек пробовал.",
  tried: "Учитывай только названную попытку. Успех или неудачу можно узнать только из слов человека.",
};

// Check confident assertions, not hypotheses, invitations, or a user's own plan.
// Match the action against the actual offer. A generic check on second-person
// verbs would reject empathy and unrelated decisions in the same conversation.
export function attributesProposal(reply: string, previous: string, current: string, evidence?: ProposalEvidence) {
  if (evidence?.state === "tried" || !previous || (!evidence &&
      !/(?:можно|давай|попробу|можешь|можете|предлагаю|может,|вариант|стоит )/iu.test(previous))) return false;
  const offered = new Set(terms(previous));
  const self = new Set(terms(current));
  return reply.split(/(?<=[.!?…])\s+/u).some(sentence => {
    if (/[?？«»"]|(?<!\p{L})(?:если|вдруг|может|возможно|пока не|ещ[её] не|не решил|не выбрал|не пробовал)/iu.test(sentence)) return false;
    const completion = /(?:ты|вы) (?:уже |вс[её]-таки )?(?:попробовал[аи]?|сделал[аи]?|воспользовал[аи]?сь|проверил[аи]?)(?!\p{L})/iu;
    const selection = /(?:мы (?:с тобой |с вами )?(?:уже )?договорились|(?:ты|вы) (?:уже |вс[её]-таки )?(?:решил[аи]?|выбрал[аи]?|договорил[аи]?сь)|выбранн\p{L}*|как (?:и )?договорились)(?!\p{L})/iu;
    return (completion.test(sentence) || (evidence?.state !== "chosen" && selection.test(sentence))) &&
      terms(sentence).some(term => offered.has(term) && !self.has(term));
  });
}

export function agencyDirection(evidence?: ProposalEvidence) {
  return "История: твой совет, вопрос или черновик не свидетельствуют о действиях собеседника. Для ответа и дневника опирайся на его слова." +
    (evidence ? " " + guidance[evidence.state] : " Если выбор не подтверждён, оставь его открытым.");
}
