import { hasOwnQuote } from "./companion-appraisal";

// Evidence belongs to the current exchange, never to the diary or the next episode.
const tasks = {
  clarify: "Коротко посочувствуй. Выясни, что именно изменилось в договорённости или какая помощь реально нужна. Выбери один вопрос, который меняет варианты. Не угадывай виноватого и не считай важный план отменённым.",
  divide: "Помоги сохранить важное для человека и учесть реальную нужду другого. Если объём помощи ещё неясен, сначала уточни его. Когда ясен, предложи один конкретный обратимый шаг: разделить обязанности или сам поиск помощи, поменять время, найти частичную замену. Учитывай доступность, согласие и ограничения. Не считай, что все обязаны согласиться или что забота целиком на собеседнике.",
  discount: "Человек мог обесценить то, что ему дорого. Сначала по-человечески посочувствуй. Верни вес его желанию через один факт о том, сколько оно для него значило. Не путай сроки, чьи-то обязательства и чьи-то желания. Разочарование само по себе ничего не говорит об отношении к другому. Не приписывай человеку вину, эгоизм или плохой поступок.",
  compare: "Человек судит себя за собственное желание или реакцию. Отдели чувство от поступка и его последствий. Не придумывай обвинение и не подсказывай, как он обязан ответить.",
};
export type Dilemma = { stage: keyof typeof tasks; quote: string; stake: string };

export const dilemmaField = {
  type: ["object", "null"], additionalProperties: false, required: ["stage", "quote", "stake"],
  description: "Две заботы столкнулись или человек ругает себя за что-то важное для него. Определи по смыслу current и recent. При обычном огорчении, шутке, чужих словах, отказе от разбора, решённом вопросе или сомнении — null.",
  properties: {
    stage: { type: "string", enum: Object.keys(tasks), description:
      "clarify — важный план под угрозой, реальная помеха или объём помощи ещё не ясны. divide — уже ясны объём участия и ограничения, ищем как сохранить оба интереса. Если известно лишь, что другой не справится один, это clarify. Приоритет у нового самоупрёка: discount — сам умаляет важное для себя на фоне чужой нужды, даже косвенно. compare — явно осуждает себя за своё желание или переживание. Не выводи вину из одного огорчения." },
    quote: { type: "string", description: "Короткая дословная цитата из current про помеху или свой упрёк себе." },
    stake: { type: "string", description: "Дословные слова, показывающие ценность собственного плана или желания человека, из current или recent этой истории. Ищи, чего он ждал, что вложил. Не цитируй вместо этого его обязанность, самообвинение или ответ бота." },
  },
};

export function readDilemma(raw: unknown, current: string, recent: readonly { user: string }[]): Dilemma | undefined {
  if (!raw || typeof raw !== "object") return;
  const { stage, quote, stake } = raw as Partial<Dilemma>;
  if (typeof stage !== "string" || !Object.hasOwn(tasks, stage) ||
      typeof quote !== "string" || typeof stake !== "string" || quote === stake ||
      !hasOwnQuote(quote, current) ||
      !(hasOwnQuote(stake, current) || recent.some(t => hasOwnQuote(stake, t.user)))) return;
  return { stage, quote, stake };
}

export function dilemmaDirection({ stage }: Dilemma, canAsk: boolean) {
  const emotional = stage === "compare" || stage === "discount";
  const action = !canAsk && (stage === "clarify" || stage === "divide")
    ? "Назови одно условие, от которого зависит решение, и как его проверить. Не советуй отказываться от важного заранее."
    : tasks[stage];
  const next = !canAsk ? "Сейчас без вопросов." : emotional
    ? "При самоупрёке после короткой поддержки задай один мягкий вопрос, как бы человек отнёсся к близкому на своём месте. Сравнивай именно реакцию, не заставляй оправдывать поступок. Если уже ответил или не хочет сравнивать, не повторяй."
    : "Уже известное не переспрашивай. При неизвестной эмоции можно коротко обозначить своё впечатление от ситуации.";
  return action + " " + next + (emotional ? " Для объяснения выбери normalize, если есть такой ход. Не переходи сейчас к организации дел." : "");
}

/** Narrow only formats whose existing move supports this exact task. */
export function withDilemmaMove<T extends { json_schema: { schema: { properties: object } } }>(format: T, stage: Dilemma["stage"]): T {
  const { schema } = format.json_schema;
  const props = schema.properties as Record<string, { enum?: readonly string[] }>;
  const moves = props.move?.enum;
  if (!moves || stage === "divide") return format;
  const move = stage === "clarify" ? (moves.includes("ask") ? "ask" : "question") : "normalize";
  if (!moves.includes(move)) return format;
  const description = stage === "clarify"
    ? "Две части. Сначала несколько слов участия без пересказа. Если есть shortReaction, вынеси их туда. Затем один вопрос. Если непонятно, почему сорвался исходный план, уточни, что изменилось. Если причина уже известна, выясни, какая часть и сколько времени действительно требуют участия. Отличай прежнюю договорённость от необходимого минимума. Пока он неизвестен, искать замену на весь срок рано."
    : "Поддержи с опорой на один известный факт. Если человек корит себя, предложи сравнить отношение к себе и к другому одним вопросом. Если он уже ответил или сравнение не подходит, ограничься поддержкой.";
  const properties = { ...props, move: { ...props.move, enum: [move] }, reply: { ...props.reply, description } };
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema, properties } } };
}
