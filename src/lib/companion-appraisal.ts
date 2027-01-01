import { outsideSpeech } from "./companion-outcome";

// This choice is about the next contribution, independent of tone, method and
// the user's goal. Never send a generated interpretation to the writer.
export const openings = {
  discovery: "Человек сам заметил что-то про себя. Как из-за этого меняется взгляд на начало истории?",
  contrast: "Человека удивила разница. Что неожиданного она открывает? Поделись одной своей мыслью, которая не сводится к перечислению обеих сторон.",
  connection: "Что для человека значит именно эта связь? Откликнись на поступок или на то, что стало важным сейчас. Не угадывай настроение и ожидания.",
  uncertainty: "Отдели то, в чём человек сомневается, от известного. Дай свой взгляд с опорой на конкретный факт. Не подтверждай самообвинение, не решай, что подумали другие.",
  initiative: "Откликнись как первый зритель или собеседник, которому показали идею. Что тебе в ней интересно? Замысел ещё не результат.",
};
export type ConversationOpening = { kind: keyof typeof openings; quote: string; concern?: string };
export const openingField = {
  type: "object", additionalProperties: false, required: ["kind","quote"],
  properties: {
    kind: {type:"string", enum:[...Object.keys(openings), "none"], description:
      "Что нового по сравнению с recent человек приоткрыл к концу current, в том числе после поправки? discovery — сам замечает связь, в том числе с прошлым, contrast — удивлён разницей, connection — открывает близость, uncertainty — сомневается в трактовке, initiative — делится замыслом. Для обычной реакции, просьбы о помощи, общей шутки, одной поправки, отказа, завершения и при сомнениях none."},
    quote: {type:["string","null"], description:"Короткая дословная цитата рассказчика об этом из current. Сохрани сомнение, условие или отрицание. При none — null."},
  },
};

export function ownSpeech(text: string) {
  return outsideSpeech(text).replace(
    /(?<!\p{L})(?:написал|сказал|спросил|ответил|прислал)[аи]?(?: мне)?[ \t]*:(?:[ \t]*\r?\n[ \t]*[—–-][ \t]+[^\r\n]+)+/giu,
    block => " ".repeat(block.length));
}

export function hasOwnQuote(quote: string, current: string) {
  if (!/\p{L}/u.test(quote) || !current.includes(quote)) return false;
  const spoken = ownSpeech(current);
  const start = spoken.indexOf(quote);
  if (start < 0 || /(?:^|[^\p{L}])(?:не|ни|без)\s+$/iu.test(spoken.slice(0,start))) return false;
  const prefix = spoken.slice(0,start).split(/[.!?…\n]/u).at(-1) ?? "";
  if (/(?:не\s+(?:говорил|писал|утверждал|сказал|имел)[аи]?|(?:написал|сказал|спросил|ответил|прислал)[аи]?(?: мне)?\s*:)[^.!?…]*$/iu.test(prefix)) return false;
  return true;
}

export function readOpening(kind: unknown, quote: string, current: string): ConversationOpening | undefined {
  if (typeof kind !== "string" || !Object.hasOwn(openings, kind) || !hasOwnQuote(quote, current)) return;
  if (kind === "initiative") {
    const start = ownSpeech(current).indexOf(quote);
    // A clipped plan can be someone else's wish, a question or a retraction.
    // Only highlight a self-contained statement. Leave complex turns intact.
    if (!/^(?:я\s+)?$/iu.test(current.slice(0,start).trimStart()) ||
        !/^[\s.!…)]*$/u.test(current.slice(start+quote.length)) ||
        /[?？:\n]|[.!…]\s*\p{L}|(?<!\p{L})(?:не|если|бы)(?!\p{L})/iu.test(quote)) return;
  }
  return { kind: kind as ConversationOpening["kind"], quote };
}

export function withOpening<T extends {json_schema: {schema: {properties: object; required: readonly string[]}}}>(
  format: T, kind: ConversationOpening["kind"], canAsk: boolean, casual = false,
) {
  const {schema} = format.json_schema;
  const properties = {...schema.properties};
  const field = "nextTurn" in properties ? "nextTurn" : "reply";
  const visible = Reflect.get(properties, field);
  if (visible?.type !== "string") return format;
  if ("acknowledgment" in properties && kind === "uncertainty") {
    // The correction retracts our interpretation. It is not evidence for
    // either account and must not become a fresh explanation after repair.
    Reflect.set(properties, field, {...visible, description:
      "После acknowledgment спорное оставь открытым до конца. Не объясняй, почему одна из версий верна. Если в current есть отдельная просьба, ответь на неё. Иначе дай самостоятельный отклик на то, что достоверно сейчас. Обязательно заполни reply."});
    return {...format,json_schema:{...format.json_schema,schema:{...schema,properties}}};
  }
  const ask = canAsk && !("storyQuestion" in properties);
  // Reuse the writer's move instead of competing with a second decision.
  const move = Reflect.get(properties, "move");
  const mode = ask && move?.enum?.find((value:string) => ["interest","question","ask"].includes(value));
  const point = Reflect.get(properties, "openPoint");
  const hasPoint = mode && point?.type?.includes("null");
  const exploring = hasPoint && kind === "discovery";
  if (hasPoint) {
    // The emotion can be clear while the story is still open.
    Reflect.set(properties, "openPoint", {...point,description: exploring ?
      "Что человек сам пока пытается понять? Где именно он сомневается? Если ясно, что задело, но неясно почему — это открытый вопрос. Если уже разобрался, null." :
      "Чего ты ещё не знаешь именно о newDetail? Назови один пробел в истории, даже если чувство уже ясно. " +
      "Что отличает эту ситуацию от похожих для самого рассказчика? Если важнее просто откликнуться, null."});
  }
  const story = field === "reply" && "storyAnchor" in properties && "storyFocus" in properties &&
    !("add" in properties) && !("contextGap" in properties);
  const direction = (casual && kind === "contrast"
    ? "Что изменилось для самого человека? Если он сам рад тому, как отреагировал, раздели эту радость простыми словами. Оставь шутку ему. Если про себя ничего не сказал, отзовись на событие."
    : openings[kind]) + (ask
    ? " Какой кусочек истории человек только приоткрыл? Если хочется узнать больше, сразу задай один конкретный дружеский вопрос без подводки." +
      (mode ? " Для вопроса выбери move=" + mode + "." : "")
    : " Личное наблюдение без вопроса.") +
    " Не объясняй человеку его чувства и не повторяй его слова.";
  Reflect.set(properties, field, {...visible, description: exploring
    ? "При openPoint задай один короткий вопрос о причине или смысле newDetail для человека, move=" + mode +
      ". Начни с вопроса без вводной. Если есть concern, прежде всего дай свой взгляд на это сомнение с опорой на историю. Не решай, что думают другие. Возможность не равна намерению."
    : direction + (story ? " Интонацию подбери по storyFocus. Если сомнение осталось, ответь на него, даже когда человек улыбается." : " " + (visible.description ?? "")) +
      (hasPoint ? " Когда есть openPoint, спроси о нём сразу, без вступления." : "")});
  return {...format,json_schema:{...format.json_schema,schema:{...schema,properties}}};
}

// A one-turn reading of the story, never a diagnosis or a memory update.
const stakes = ["gain", "setback", "loss", "exposure", "mixed", "ordinary"] as const;
const tones = ["direct", "play", "wry", "uncertain"] as const;
const feelings = ["joy", "shame", "regret", "relief", "other"] as const;
export type Appraisal = {
  event: string;
  stakes: typeof stakes[number];
  tone: typeof tones[number];
  feeling: typeof feelings[number];
};

export const appraisalField = {
  type: ["object", "null"], additionalProperties: false, required: ["event", "stakes", "tone", "feeling", "words"],
  description: "Для личной истории оцени по отдельности событие, подачу и признание. Для задачи, отказа, чужой истории или если нет опоры в current — null.",
  properties: {
    event: { type: "string", description: "Точная короткая цитата из current о главном изменении или поступке, ради которого рассказали. Не жест, реквизит или шутка о нём." },
    stakes: { type: "string", enum: stakes, description: "Сначала что пришлось пережить, включая recent. exposure — давление, унижение или страх оценки, setback — неудача или ощутимая цена, loss — потеря, gain — ценное событие, mixed — важны разные стороны, ordinary — бытовое. Облегчение после давления не превращает его в gain. Не суди по тону." },
    tone: { type: "string", enum: tones, description: "play — явно зовёт вместе посмеяться, wry — самоирония или горькая шутка, uncertain — двусмысленно, direct — прямо. Скобка сама по себе не шутка." },
    feeling: { type: "string", enum: feelings, description: "Своё прямо названное чувство. joy — радость, даже если дальше возникла неловкость, shame — стыд, regret — сожаление, в том числе огорчение из-за того, что забросил что-то важное, relief — облегчение. Без догадок." },
    words: { type: ["string","null"], description: "Вся собственная фраза о чувстве из current дословно, включая субъект и отрицания. Для other, чужих, отрицаемых или предполагаемых чувств null." },
  },
};

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some(item => item === value);
}

export function readAppraisal(raw: unknown, message: string): Appraisal | undefined {
  if (!raw || typeof raw !== "object") return;
  const { event, stakes: impact, tone, feeling, words } = raw as Record<string, unknown>;
  const own = outsideSpeech(message);
  const grounded = (s: unknown): s is string => typeof s === "string" && s.length <= 180 &&
    /\p{L}/u.test(s) && own.includes(s) && message.includes(s);
  // An event can contain reported speech. Only the narrator can supply the feeling.
  if (!member(stakes, impact) || !member(tones, tone)) return;
  const at = typeof event === "string" ? message.indexOf(event) : -1;
  if (typeof event !== "string" || event.length > 180 || at < 0 ||
      !/\p{L}/u.test(own.slice(at, at + event.length))) return;
  const stated = member(feelings, feeling) && grounded(words) && personalStatement(own, words);
  return { event, stakes: impact, tone, feeling: stated ? feeling : "other" };
}

function personalStatement(own: string, words: string) {
  const at = own.indexOf(words);
  if (at !== own.lastIndexOf(words)) return false;
  const before = own.slice(0,at).split(/[.,;:!?…\n]/u).at(-1) ?? "";
  const after = own.slice(at + words.length).split(/[.,;:!?…\n]/u)[0];
  const clause = before + words.split(/[.,;:!?…\n]/u)[0] + (/[.,;:!?…\n]/u.test(words) ? "" : after);
  // A positive fragment can occur inside a denial or a report about someone else.
  const sentenceEnd = own.slice(at).match(/[.!?…\n]/u)?.[0];
  if (sentenceEnd === "?" || /(?:^|[^\p{L}])(?:не(?!\s+\p{L}+(?:ть|ться)(?!\p{L}))|нет|если бы|бы|разве)(?!\p{L})/iu.test(clause)) return false;
  return /(?:^|[^\p{L}])(?:я|мне|меня|мы|нам|жалею|сожалею|радуюсь|стыжусь)(?!\p{L})/iu.test(words) &&
    !/^(?:мне|я|нам|мы)$/iu.test(words.trim()) &&
    !/(?:^|[^\p{L}])(?:за|про)\s+меня(?!\p{L})/iu.test(clause);
}

export function needsCare(scene?: Appraisal) {
  return !!scene && (scene.feeling === "shame" || scene.feeling === "regret" || scene.tone === "wry" ||
    (scene.tone !== "play" && (scene.stakes === "loss" || scene.stakes === "exposure" ||
      scene.stakes === "setback" || scene.stakes === "mixed")));
}

function sharedGoodNews(scene: Appraisal) {
  return scene.feeling === "joy" || ((scene.stakes === "gain" || scene.stakes === "mixed") &&
    scene.tone !== "wry" && scene.tone !== "uncertain");
}

export function appraisalDirection(scene: Appraisal, canAsk: boolean) {
  const light = scene.tone === "wry";
  const advice: string[] = [];
  if (scene.tone === "uncertain" && scene.feeling === "other") {
    advice.push("Интонация неясна. Опирайся на само событие, скобки ничего не доказывают. Если есть повод поздравить, назови его как в обычной переписке, без описания сцены. О чужих чувствах не гадай.");
  }
  if (scene.stakes === "mixed" && scene.feeling === "joy") {
    advice.push("Коротко раздели радость, если она ещё важна. Когда вслед за ней человек открывает трудность, продолжи с того, что его задело.");
  } else if (sharedGoodNews(scene)) {
    advice.push("Если человек рад, раздели радость от самого события. Жест или предмет может только выдавать эту радость. Не придумывай, как это досталось. Если ты уже поздравила, откликнись на новое.");
  }
  if (scene.feeling === "shame") {
    advice.push("Если человек говорит о своём стыде, начни с участия. Не повторяй вопрос, после которого стало стыдно. Не выдавай за факт ни чужие ожидания, ни собственную мечту.");
    if (canAsk) advice.push("Если причина неизвестна, поинтересуйся, что так задело, без намёка на проступок. Если ясна, помоги отличить собственное желание от предполагаемой оценки, не решай за человека.");
  } else if (scene.feeling === "regret") {
    advice.push("Отзовись на сожаление. Если речь о том, что перестало быть частью жизни, различай досаду и желание вернуться. Маленькую пробу предложи, только когда такое желание уже есть.");
    if (canAsk) advice.push("Если непонятно, поинтересуйся, как так вышло или хочется ли этого сейчас. Выбери одно.");
  } else if (scene.feeling === "relief") {
    advice.push("Если человек говорит об облегчении, поверь ему. Не ищи за этим скрытую боль.");
  } else if (scene.stakes === "loss" && scene.tone === "direct") {
    advice.push("Если человек только сейчас заметил потерю, откликнись на открытие. Что могло остаться незаметным и почему? Если уместно, предложи одно осторожное объяснение без повторения его слов. При горе достаточно участия.");
  }
  if (light && needsCare(scene) && scene.feeling === "other") {
    advice.push("Шутливую версию произошедшего не принимай за хорошую новость, намерение или выход. Отзовись на сам опыт. Не приписывай чувств.");
    if (canAsk) advice.push(scene.stakes === "exposure"
      ? "Если человек прямо назвал страх и сам над собой пошутил, раздели улыбку. Когда он по-прежнему не решается сделать важное и причина неясна, спроси, что именно пугает. Не подсказывай ответ. Шутка уже удалась ему, свою придумывать не нужно."
      : "Если сам человек замечает разницу между шуткой и переживанием, можно поинтересоваться, что ему даёт шутка. Не толкуй скобки и не объявляй юмор защитой.");
  }
  return advice.length ? "\n" + advice.join(" ") : "";
}

// The planner may abstain or notice only the opening of a story. A decision
// before reply keeps the ending visible without storing an interpretation.
const storyMoves = {
  relief: "Сейчас легче. Раздели облегчение. Человек уже знает, что изменилось.",
  hope: "Впереди желанная возможность. Поддержи надежду без предсказаний.",
  unmet: "Желание остаётся без ответа, в том числе за иронией. Встань на сторону человека без шуток и поиска плюсов.",
  hurt: "Прямо названа боль или случилось тяжёлое. Отзовись на это, даже если рядом хорошая новость.",
  shame: "Прими признание без осуждения. Стыд ещё не вывод о себе. Не подсказывай, за что себя ругать.",
  turn: "После радости поведение переменилось и причина пока неизвестна. Оставь место объяснить перемену.",
  shared_fun: "Человек явно пришёл посмеяться вместе. Шутливая подача сомнения сама по себе этого не означает.",
  other: "Откликнись на главное в рассказе.",
};

export function withStoryReading<T extends {json_schema: {schema: {required: string[]; properties: object}}}>(
  format: T, canAsk: boolean, continuing = false, exploreContrast = false, scene?: Appraisal,
) {
  const {schema} = format.json_schema;
  const split = canAsk && "contextGap" in schema.properties && "gesture" in schema.properties && "alreadySaid" in schema.properties;
  const storyAnchor = {
    type: ["string", "null"],
    description: exploreContrast
      ? "Сохрани обе стороны поворота дословно и в исходном порядке. Что было сначала и что человек сделал или захотел потом?"
      : "Короткая цитата из последней реплики о том, что человека занимает сейчас. При самоиронии ищи событие за шуткой. Если неизвестно, null.",
  };
  const moves = split ? { ...storyMoves,
    initiative: "У человека возникла своя идея. Скажи, что в ней тебе самой нравится, почему она может сработать. Его интерес уже ясен, а замысел ещё не действие.",
  } : storyMoves;
  // Keep the planner's distinction between a light tone and a request to
  // play. Leave room for humour while addressing the unresolved difficulty.
  const choices = Object.entries(moves).filter(([key]) =>
    key !== "shared_fun" || !needsCare(scene) || scene?.feeling === "joy" || scene?.feeling === "relief");
  const storyFocus = {
    type: "string",
    enum: choices.map(([key]) => key),
    description: (split ? "Что главное к концу последней реплики? " : "Что изменилось СЕЙЧАС относительно storyAnchor? ") +
      "Если по-прежнему больно или человек остался в стороне, это важнее забавной подачи. " +
      choices.map(([key, description]) => key + " — " + description).join(" "),
  };
  // In a two-sided story, choosing the unresolved part first can erase a
  // milestone. Let the existing gesture slot carry the opening independently.
  const occasion = { type: ["string","null"], description:
    "Если есть повод поздравить, назови само достижение в двух-трёх словах. Что изменилось в жизни? Не предмет, жест или действие, которым поделились. Если повода нет или это догадка, null." };
  if (split) {
    // Decide what is unknown before committing to an interpretation in the reply.
    // The fields that describe the diary and social reaction remain unchanged.
    const alreadySaid = {type:"string", description:
      (continuing ? "Только новое из последней реплики. Различи факт, опасение и желание. Сохрани условия и сомнения человека. " : "") +
      "Здесь оставь то, что человек уже знает и сказал. Одно короткое предложение, включая названное чувство. В reply этому пересказу места нет."};
    const gesture = { ...Reflect.get(schema.properties, "gesture") as object,
      description:"Чего ещё нет в alreadySaid и что ты можешь дать? Например, разделить радость, встать на сторону человека или оценить его идею." +
        (continuing ? " Если человек сравнивает, заметь разницу. Поддержка при сомнении в себе не означает согласие с самооценкой." : "")};
    // A stated feeling or a clear accomplishment already invites an immediate reaction.
    const early = scene?.stakes !== "gain" && (!scene || scene.feeling === "other");
    const reply = {type:"string", description: (early
      ? "При пробеле хватит короткой реакции перед storyQuestion. При celebrate прямо поздравь с occasion. При initiative скажи, чем хороша находка. В остальных случаях дай собственную мысль по существу. Не соединяй два чувства общей фразой. Без вопроса."
      : "Только твоя часть разговора после alreadySaid. При celebrate прямо поздравь с occasion. При боли поддержи человека, не комментируя его манеру рассказывать и свой выбор интонации. При initiative скажи, чем хороша находка. Начни сразу с этой мысли. Без вопроса.") +
      (continuing ? " Скажи, что сама заметила в ситуации. Не делай из опасения факт, из желания намерение или из чужой реакции оценку человека." : "")};
    const contextGap = {type:"string",enum:["relationship","event","meaning","none"],
      description: early
        ? "relationship — неизвестно, кто этот человек. event — важные обстоятельства неясны. meaning — поступок удивил, неизвестно, зачем человек так сделал или что изменилось для него самого. Его догадка о чужих мыслях ещё не факт. При понятном исходе, утрате или если хватает участия, none."
        : "Если в центре другой человек и знаешь только имя, relationship. Если уже понятно, что их связывает, название отношений не требуется. event — неясно, что произошло. meaning — неясно, почему это важно. Когда достаточно участия или интерес уже выражен, none."};
    const storyQuestion = {type:["string","null"],description:
      "При none — null. Иначе один дружеский вопрос о конкретном пробеле. Не проси подтвердить уже сказанное."};
    const ordered = early ? {alreadySaid, occasion, storyFocus, contextGap, gesture, reply, storyQuestion}
      : {alreadySaid, occasion, storyFocus, gesture, reply, contextGap, storyQuestion};
    const rest = Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !(name in ordered)));
    const fields = {...ordered, ...rest};
    return { ...format, json_schema: { ...format.json_schema, schema: { ...schema,
      required: Object.keys(fields), properties: fields } } };
  }
  const properties = { storyAnchor, storyFocus, ...schema.properties };
  const key = "nextTurn" in properties ? "nextTurn" : "reply";
  const field = Reflect.get(properties, key);
  const context = "contextGap" in properties && canAsk
    ? " При contextGap=relationship мягко поинтересуйся, кем приходится этот человек. Причину его важности ты ещё не знаешь." : "";
  // Distinguish an expressed self-judgment from the feeling itself before
  // choosing whether to challenge it. The private slot never goes to the user.
  const firstStory = key === "reply" && "add" in properties && "move" in properties;
  // A funny story can already have a punchline. Find out what actually
  // happened before extending the scene or asking for the ending.
  const playful = scene?.stakes === "ordinary" && scene.tone === "play" && !needsCare(scene);
  if (firstStory) Reflect.set(properties, "add", { type: "string", description: exploreContrast
    ? "Что осталось неизвестным между двумя частями storyAnchor? Не объясняй причины за человека."
    : (playful ? "При shared_fun что здесь оказалось неожиданным? Кто что сделал на самом деле?" +
      (canAsk ? " Если развязку ещё ждёшь, что хочешь узнать?" : "") : "Что добавишь сверх storyAnchor? Свой отклик или помощь.") +
      (canAsk ? " При shame что хочешь узнать о самочувствии или обстоятельствах в последнее время? Если всё ясно, пустая строка." : "") });
  if (playful && !continuing && firstStory && canAsk && !exploreContrast &&
      !("askNow" in properties) && !("askNext" in properties) && !("contextGap" in properties)) {
    const move = Reflect.get(properties, "move") as { enum?: readonly string[] };
    if (move.enum?.includes("question") && move.enum.includes("response")) {
      Reflect.set(properties,"add",{type:"string",description:
        "Кто что сделал? Чего ещё не знаешь? Сам вопрос напиши только в reply."});
      Reflect.set(properties,"move",{...move,description:
        "question — история только начинается, интересно узнать продолжение. response — ты уже знаешь развязку. help — нужна помощь. normalize — сомнение в себе. explain — просит объяснить."});
      Reflect.set(properties,key,{...field,description:
        "При question коротко спроси о самом интересном, без подводки и пересказа. Дай ему самому рассказать самое смешное. При response посмейся вместе. Только по приглашению подыграть продолжи логику собеседника. Если за шуткой трудность, помоги с ней. При прямой просьбе ответь по делу."});
      return {...format,json_schema:{...format.json_schema,schema:{...schema,required:Object.keys(properties),properties}}};
    }
  }
  if (firstStory && canAsk && !exploreContrast) {
    const move = Reflect.get(properties, "move") as { enum?: readonly string[]; description?: string };
    if (move.description && move.enum?.includes("question")) Reflect.set(properties, "move", { ...move, description:
      "При стыде без явного самообвинения и пробеле в add выбери question. Поинтересуйся самим человеком. Не требуй оправдать бездействие. " + move.description });
  }
  const action = exploreContrast
    ? "Откликнись на неожиданную перемену. Не связывай события придуманной причиной." + (canAsk ? " Поинтересуйся, что к ней привело, если это ещё неизвестно." : "")
    : firstStory
    ? "Используй add. При стыде отзовись по-доброму, без разрешений и комментариев о разговоре. Оспаривай лишь высказанный упрёк. Сохрани факты и исход."
    : key === "reply" && "openPoint" in properties
    ? "Что важное открылось в этом ответе? Если есть практическая трудность, помоги с ней. При обиде можешь высказать своё мнение о поступке. Не приписывай другим намерений или требований."
    : continuing
    ? "Человек уже ответил тебе. Воспользуйся ответом. Что ты теперь можешь предложить, объяснить или спросить по существу? Если удивляет собственная реакция, объясни, откуда она иногда берётся. Не докладывай, что ты поняла. Не подводи итог сравнению, которое собеседник сделал сам."
    : "Сразу сделай ход storyFocus.";
  Reflect.set(properties, key, { ...field, description:
    "Личная реакция в переписке. " + action +
    (playful && "openPoint" in properties ? " При shared_fun подхвати игру несколькими словами. Если шутка прикрывает сомнение, заинтересуйся тем, что смущает. Сначала выясни, что предстоит, прежде чем подбадривать. Не придумывай названия и должности."
      : playful ? " При shared_fun смейся вместе. Только по приглашению подыграть продолжи логику самого человека в одной короткой реплике. Без выдуманных фактов, должностей и оценок. Если он оставил интригу, дай её раскрыть." : "") +
    " Оставь в storyAnchor уже известное. Сочувствуй прямо. Убери оговорку, без которой мысль та же. Сохрани важное условие совета и ответ на реальное сомнение человека. Не переспрашивай об известном." +
    context + (canAsk ? " Если важное непонятно, спроси об этом без версии ответа." : " Только отклик без вопросов.") });
  return { ...format, json_schema: { ...format.json_schema, schema: { ...schema,
    required: Object.keys(properties), properties } } };
}

// Keep the contract intact. The generic "what else interests you?" field can
// otherwise make the author repeat a question that hurt the speaker.
export function withFeelingFocus<T extends {json_schema: {schema: {properties: object}}}>(
  format: T, scene: Appraisal | undefined, canAsk: boolean,
) {
  if (!scene) return format;
  const {schema} = format.json_schema;
  const props = schema.properties;
  const aim = scene.feeling === "shame"
    ? "Что особенно задело человека в тот момент? Повод известен, причина стыда может быть ещё не ясна. Не выясняй ответ на чужой вопрос."
    : scene.feeling === "regret"
    ? "Как человек сам относится к утрате занятия или возможности и чего хотел бы сейчас?"
    : scene.tone === "wry" && needsCare(scene) && scene.feeling === "other"
    ? "Где здесь ирония? Не соглашайся с ней буквально. Что изменилось для человека, если убрать шутку?"
    : "";
  if (!("reply" in props)) return format;
  if ("nextTurn" in props && (scene.feeling === "shame" || scene.feeling === "regret")) {
    const next = Reflect.get(props,"nextTurn") as { type?: string; description?: string };
    if (next?.type !== "string") return format;
    const direction = aim + (canAsk
      ? " Если причина неизвестна, задай один открытый вопрос об этом. Оставь место собственной версии человека."
      : " Откликнись бережно, без вопросов и домыслов.");
    return { ...format, json_schema:{ ...format.json_schema, schema:{...schema,
      properties:{...props,nextTurn:{...next,description:direction + " " + (next.description ?? "")}}} } };
  }
  if (!aim && sharedGoodNews(scene)) {
    const reply = Reflect.get(props,"reply") as { type?: unknown; description?: string } | undefined;
    if (reply?.type !== "string") return format;
    const focus = scene.stakes === "mixed"
      ? "Откликнись на то, что важно к концу реплики. Без пересказа обеих частей." +
        (canAsk ? " Если вопрос сам выражает участие, задай его сразу." : " Без вопросов.")
      : "Если радуешься за человека, назови саму новость. Мысленно убери из сцены предметы и жесты. Что произошло в его жизни? Не перечисляй детали.";
    const description = focus + " " + (reply.description ?? "");
    return { ...format, json_schema:{ ...format.json_schema, schema:{...schema,
      properties:{...props, reply:{...reply,description}}} } };
  }
  if (!aim) return format;
  const updated = { ...props };
  for (const field of ["openPoint","stillOpen","reply"]) {
    const source = Reflect.get(props,field);
    if (source?.type !== "string" && !Array.isArray(source?.type)) continue;
    const description = field === "reply"
      ? aim + " Начни с живого участия без повтора истории. " + (canAsk
        ? "Если это неизвестно, задай один бережный вопрос именно об этом. Оставь место для другой трактовки."
        : "Поддержи без вопросов и домыслов.")
      : canAsk ? aim + " Если уже известно, null." : "Оставь null.";
    Reflect.set(updated,field,{...source,description});
  }
  return { ...format, json_schema:{ ...format.json_schema, schema:{...schema, properties:updated} } };
}
