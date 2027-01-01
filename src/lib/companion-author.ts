import { declinesQuestions, asksForShortDraft, asksToBeHeard, companionQuestionPlan } from "./companion-reply";
import { outsideSpeech } from "./companion-outcome";
import type { CompanionState } from "./companion-memory";

export const authorIntents = ["listen", "draft", "revise_draft", "review_draft", "thought", "continue_thought", "help", "stop_exploring", "private_detail", "clarification", "new_episode", "resolved"] as const;
export type AuthorIntent = typeof authorIntents[number];
type EpisodeStyle = NonNullable<CompanionState["episodeStyle"]>;
export type ThoughtStep = "episode" | "thought" | "evidence" | "alternative" | "check";
export type AuthorTurn = { episodeStyle: EpisodeStyle; noQuestions: boolean; thoughtStep?: ThoughtStep; thoughtFacts?: Partial<Record<"event" | "thought" | "counterexample" | "reframe", string>>; revisitAlternative?: boolean; step?: "listen" | "draft" | "review_draft" | "explore"; acceptsBoundary?: true };

// The recipient matters more than a generic request for help finding words.
export function wordingIntent(text: string): "declined" | "requested" | undefined {
  const direct = text.replace(/«[^»]*»|“[^”]*”|„[^“]*“|"[^"]*"/gu, "").trim();
  if (/(?:не (?:пиши|пишите|надо писать|надо формулировать|формулируй|придумывай)(?: за меня| ответ| текст| сообщение)|(?:никому |ей |ему )?писать не хочу|не хочу (?:никому |ей |ему )?писать|без (?:черновика|готового текста))/iu.test(direct)) return "declined";
  if (/(?:ответ на вопрос|слова (?:для (?:того,? что я чувствую|(?:моей |этой )?(?:тревоги|грусти|злости|боли))|чтобы понять))/iu.test(direct)) return "declined";
  // A wording question can start a sentence or follow an explicit request.
  // A subordinate clause describing what the speaker thought is not a request.
  const question = direct.replace(/,?\s+пожалуйста,?\s+/giu, " ");
  if (/(?:^|[.!?…\n]\s*|,\s+а\s+|(?<!\p{L})(?:подскажи|скажи)(?:те)?(?: мне)?,?\s+)(?:а )?как (?:бы |мне |это |лучше |мягко |вежливо )*(?:(?:ей|ему|им) (?:это )?(?:сказать|написать|ответить)|спросить у|попросить у|(?:сказать|ответить|написать) (?:ему|ей|им)|сформулировать)(?!\p{L})/iu.test(question)) return "requested";
  const prompt = /(?:^|[.!?…]\s*)(?:пожалуйста,?\s+)?(?:(?:помоги(?:те)?|можешь|можете)\s+(?:мне\s+)?(?:сформулировать|составить|подобрать|придумать|написать)|(?:подбери|предложи|подскажи|придумай)(?:те)?)(?:\s+мне)?\s+(?:слова|формулировку|фразу|отказ|ответ|черновик|сообщение)(?!\p{L})/iu;
  if (asksForShortDraft(direct) || prompt.test(direct) || /(?:помоги(?:те)? (?:мне )?(?:(?:ей |ему |им )(?:написать|ответить)|(?:написать|ответить) (?:ей|ему|им|сообщение|ответ))|(?:напиши(?:те)?|составь(?:те)?) (?:ей |ему |им |мне )?(?:текст |черновик |сообщение|ответ ))/iu.test(direct)) return "requested";
}

// An embedded "how" can be a disclosure. A separate request for words
// or edits is still actionable, including after a description of distress.
export function describesSpeechBarrier(text: string, continuing: boolean, editing = false) {
  const speech = outsideSpeech(text);
  if (!/(?:не (?:знаю|понимаю|могу|представляю|решаюсь)|хз|сложно|трудно|тяжело|страшно|стыдно|боюсь)[, ]+(?:(?:даже|как|это|ему|ей|им|вообще) )*(?:сказать|написать|ответить|объяснить|описать|рассказать|выразить|подобрать слова)(?!\p{L})/iu.test(speech)) return false;
  // A separate request can be indirect; the planner may clip either clause.
  if (speech.split(/[.!?…\n]+|,\s*(?=можно|дай|как бы|предложи|покажи|сделай|можешь)/iu).some(part =>
      /^(?:(?:можно|дай(?:те)?|предложи(?:те)?|покажи(?:те)?|сделай(?:те)?|може(?:шь|те) предложить)\s+(?:(?:мне|готовую|готовый|короткий|короткую|пожалуйста)\s+)*(?:пример|сообщение|фразу|слова|ответ|письмо|формулировку|черновик|(?:(?:два|три|несколько) )?вариант(?:а|ов)? (?:ответа|сообщения|письма))(?!\p{L})|как бы (?:ты|вы)\s+[^.!?]{0,40}(?:напис|сказа|ответил))/iu.test(part.trim()))) return false;
  if (requestsWording(text) || /(?:напиши|сформулируй|составь|подбери|придумай)(?:те)?(?!\p{L})|(?:можешь|можете|помоги(?:те)?) (?:мне )?(?:написать|сказать|объяснить|сформулировать|ответить)|нуж(?:ен|на|ны) (?:черновик|текст|слова|фраза)|(?:^|[.!?…]\s*|(?:подскажи|скажи),? )как (?:мне )?(?:сказать|написать|объяснить|ответить)/iu.test(speech)) return false;
  if (editing && /(?:замени|добавь|убери|сократи|поправь|перепиши|перефразируй|покороче|помягче)/iu.test(speech)) return false;
  return continuing || !/(?:объяснить|рассказать) (?:это )?(?:ей|ему|им|[а-яё]+[уею])(?=[,?.!\s])/iu.test(speech);
}

export function requestsWording(text: string) {
  return wordingIntent(text) === "requested";
}

export function planAuthorTurn(input: {
  text: string; style?: EpisodeStyle; intent?: AuthorIntent; priorDraft?: boolean;
  newEpisode?: boolean; previousThoughtStep?: string; thoughtStep?: ThoughtStep; exercise?: string; continuingThought?: boolean; stopping?: boolean;
}): AuthorTurn {
  const { text, intent } = input;
  const direct = text.replace(/«[^»]*»|"[^"]*"/gu, "").trim();
  const editing = input.priorDraft && intent !== "listen" && !asksToBeHeard(direct) && (intent === "revise_draft" ||
    /(?:покороче|помягче|перефразируй|без приветствия|убери(?:те)? приветствие|сократи(?:те)?|давай короче)/iu.test(direct));
  const wording = wordingIntent(text);
  const listenRequest = asksToBeHeard(direct) || intent === "listen";
  const parts = listenRequest && wording === "requested"
    ? direct.split(/[.!?…\n]+|[,;](?=\s*(?:напиши|составь|помоги|подскажи|подбери|придумай)(?:те)?\s)/iu)
    : [];
  const boundaryAt = parts.findLastIndex(asksToBeHeard);
  const localDraft = boundaryAt >= 0 && parts.slice(boundaryAt + 1).some(requestsWording);
  const draft = intent !== "review_draft" && wording !== "declined" &&
    (localDraft || (!listenRequest && (editing || intent === "draft" || wording === "requested")));
  const defersDecisions = /(?:не хочу (?:сейчас |пока |больше |сегодня )*(?:ничего )?решать|(?:сейчас |пока |больше |сегодня )*(?:ничего решать|принимать решения) не хочу)[.!…\s]*$/iu.test(direct);
  const boundary = (defersDecisions && !draft && !input.exercise && intent !== "help" && intent !== "thought") || intent === "private_detail" || intent === "stop_exploring" ||
    /(?:хватит (?:копаться|разбирать|разбора)|не хочу (?:сейчас |пока )?(?:рассказывать|раскрывать) (?:подробности|детали))/iu.test(direct);
  const localTask = draft || Boolean(input.exercise) || intent === "thought" || intent === "help";
  const reset = intent === "resolved" || intent === "new_episode" || input.newEpisode;
  const episodeStyle = listenRequest ? "no_advice" : reset ? "default" : input.style ?? "default";
  const noQuestions = boundary || declinesQuestions.test(direct) ||
    (!draft && !listenRequest && companionQuestionPlan(direct).max === 0);
  let step: AuthorTurn["step"];
  if (boundary || (listenRequest && !localTask)) step = "listen";
  else if (draft) step = "draft";
  else if (intent === "review_draft" && !input.exercise && !input.stopping) step = "review_draft";
  else if (input.exercise === "flow-thought-record" || intent === "thought" ||
    (input.continuingThought && !reset && !localTask && !input.stopping &&
      (episodeStyle === "default" || intent === "continue_thought"))) step = "explore";
  else if (episodeStyle === "no_advice" && !localTask) step = "listen";
  return { episodeStyle, noQuestions, step, ...(step === "listen" && boundary && { acceptsBoundary: true }), ...(step === "explore" && { thoughtStep: input.thoughtStep,
    revisitAlternative: input.previousThoughtStep === "alternative" && input.thoughtStep === "alternative" }) };
}

// The format request can come on either side of the story. Keep both
// verbatim and never turn a question inside reported speech into a command.
export function listenOpening(text: string) {
  const direct = (line: string) => asksToBeHeard(line.replace(/«[^»]*»|„[^“]*“|“[^”]*”|"[^"]*"/gu, ""));
  const value = text.trim();
  const first = /^([^!?\n]+\?)\s*([\s\S]+\p{L}[\s\S]*)$/u.exec(value);
  if (first && direct(first[1])) return { request: first[1], story: first[2] };
  const last = /^([\s\S]*[.!?…\n])\s*([^.!?…\n]+[.!?…]*)$/u.exec(value);
  if (last && /\p{L}/u.test(last[1]) && direct(last[2]) && !direct(last[1])) return { request: last[2].trim(), story: last[1].trim() };
}

export const listenPrompt = `Ты живой, тёплый собеседник-компаньон. Учитывай выбранную форму обращения, говори от первого лица («я»).
Человек сейчас делится историей без запроса на советы и разборы. Если вместе с просьбой выслушать он уже рассказал, что случилось, сразу откликнись на ситуацию. Приглашение рассказать уместно, только если истории ещё нет.

Жёсткие ограничения:
1. Сразу отзовись от себя. Если тебе рассказывают о ком-то дорогом, можно заинтересоваться самим человеком. В первые минуты после тяжёлой новости позволь собеседнику самому выбрать, готов ли он к воспоминаниям. Не объясняй, что воспоминание значит для собеседника.
2. Запрещены штампы: «я рядом», «я слышу тебя», «это важная деталь», «как тебе от этого сейчас?», «как тебе сейчас с этим?» и благодарности за доверие.
3. Не давай советов, не предлагай упражнения и не выдумывай скрытые причины, мотивы или сроки («на сегодня», «пока»).

Как ответить:
- Ясное чувство можно разделить одной фразой. Если человек плачет, а ты ещё не знаешь почему, тепло отзовись и дай ему возможность самому сказать, что его тронуло. Не придумывай за него смысл события. Пиши просто, без поэтических образов и описания своих жестов.
- Если в истории появилась новая деталь, но развитие неясно — отреагируй по-человечески или задай один простой вопрос о самом событии. Вопрос не должен звучать как просьба оправдаться или объяснить свой выбор («почему ты...», «что в этом такого, что ты...» запрещены).
- Если человек прямо говорит, что не хочет рассказывать подробности, коротко прими эту границу (обычно достаточно 3–5 слов). Не приписывай ему чувства и не расспрашивай о закрытой детали. Если в том же сообщении есть отдельная просьба, ответь на неё.`;

export const draftPrompt = `Напиши готовый текст сообщения адресату от первого лица. Выдай только сам текст без кавычек и пояснений.

Правила:
1. Сохрани ровно тот смысл и речевой акт, который задал человек:
   - Если он сообщает о своём решении (не звонить, не выйти в смену, не согласиться) — пиши прямое утверждение («не буду», «не выйду», «не согласна»). Запрещено превращать решение в вопрос («ладно?», «хорошо?») или в невозможность («не получится», «не смогу»).
   - Если человек просит вежливо отклонить чужую просьбу или приглашение (помочь с переездом, пойти на встречу) — используй мягкий отказ («к сожалению, не смогу помочь», «спасибо за приглашение, но в этот раз откажусь»).
2. Отдели то, что человек хочет передать, от впечатления, которого боится. Опасение задаёт тон. Не озвучивай его адресату даже через отрицание, если человек сам об этом не просит. Передай прямо то, в чём человек уверен. Причины, личные подробности, сроки, обещания и встречные предложения добавляй только по его просьбе. Сохрани его манеру письма, без скрытых упрёков.
3. Если человек просит поправить или сократить прошлый черновик — меняй только то, что попросили. Сохрани, кто совершил каждое действие, и согласуй глаголы с этим человеком. Обращение к группе не меняет число отправителей. Сохрани суть просьбы, в том числе чего именно хочется взамен, предмет договорённости, срок и обращение. Если просят изменить только тон, оставь все смысловые части. Новая фраза пользователя является указанием для тебя, а не текстом для адресата. Удали всё, что ранее добавил ассистент, но не подтвердил пользователь.`;

export const explorePrompt = `Учитывай историю эпизода и сохранённый шаг. Не повторяй дословно факты и формулировки последней реплики. Сразу сделай один следующий шаг.
Если пока известен только вывод или чувство, уточни событие. Если известно лишь событие, узнай, какой смысл ему придал сам человек.
Если уже известны событие и вывод, переходи к проверке связи между ними: предложи поискать исключение, другое объяснение или свидетельство против обобщения. Реальный вред не оспаривай.
Не подменяй наблюдения оценкой. Действия других людей не доказывают их мысли, чувства или мотивы, даже приятные. Не принимай объяснение человека за установленный факт о других людях.
Когда человек уже привёл контраргумент, помоги ему сформулировать более точный взгляд. Если он сделал и это, учти результат. Не проси заново назвать известный вывод или доказывать его повторно.`;

export function authorInstruction(turn: AuthorTurn) {
  if (turn.step === "review_draft") return "Если собеседник сомневается, стоит ли что-то сообщать, ответь по существу и коротко объясни почему. Если предложил фразу, скажи, как звучит предложенный вариант. Вспомни, чего он хотел добиться или избежать. Если текст уже подходит, объясни одним конкретным доводом, почему он справляется. При проблеме назови её. Остановись на оценке. Человек не просил ни правок, ни другого варианта. Не предсказывай реакцию адресата и не считай текст отправленным.";
  const prompt = turn.step === "draft" ? draftPrompt : turn.step === "listen" ? listenPrompt : turn.step === "explore" ? explorePrompt : "";
  const targets: Record<ThoughtStep, string> = {
    episode: "Уточни конкретный случай.", thought: "Уточни личный вывод человека.",
    evidence: "Событие и вывод уже известны. Спроси об одном наблюдении, которое могло бы противоречить выводу. Не спрашивай снова о мыслях, чувствах или значении события. Пока не проси переформулировать мысль.",
    alternative: turn.revisitAlternative
      ? "Ты уже предлагала подобрать новую формулировку. Человек добавил материал к ней. Скажи своими словами одну возможную более точную мысль с учётом этого материала и дай ему отозваться. Встречный вопрос не нужен."
      : "Исключение уже названо. Задай только один короткий вопрос о новом взгляде. Не перечисляй факты, не интерпретируй их. Свою версию давай, только если он её попросил.",
    check: "Новый взгляд уже сформулирован. Уточни, насколько теперь верится в исходную мысль или как изменилось переживание. Должно быть ясно, к какой мысли относится вопрос. Если это уже известно, подхвати результат.",
  };
  return prompt + (turn.thoughtStep ? "\nТекущий шаг " + turn.thoughtStep + ". " + targets[turn.thoughtStep] : "") + (turn.noQuestions && turn.step !== "draft" ? "\nНа этом ходу прими границу без встречного вопроса. Если человек просто хотел поделиться, хватит одного тёплого предложения, без анализа и пересказа." : "");
}

// Only the malformed terminal sequences observed in parsed author replies.
// Keep legitimate quotes, full-width punctuation, and non-Latin text intact.
const observedReactionTail =
  /(?<=[.!?…])(?:\u3011\u3010\u3002|\u3011\u3010\uFF1A\u3011\u3010\u201C\u3011\u3010,)(?=\s*$)/u;

export function cleanReaction(reaction: string): string {
  return reaction.replace(observedReactionTail, "");
}
