export type CompanionBoundary =
  | "self-clarify" | "self-check" | "self-emergency" | "self-support" | "help-called"
  | "child-check" | "child-emergency" | "child-support" | "medical-urgent"
  | "partner-risk" | "partner-privacy" | "partner-emergency" | "other-emergency" | "other-distance" | "pet-distance" | "pet-emergency" | "medical-emergency"
  | "third-person" | "adult-content" | "sexual-safety";

type Pending = Extract<CompanionBoundary, `${string}-emergency` | "child-check" | "medical-urgent" | "self-clarify" | "self-check" | "adult-content" | "partner-risk">;
export type CompanionSafetyState = { pending: Pending; until: number };

// Keep a provider refusal on an explicit restrictive eating request supportive, without a calorie target.
export function filteredFoodRestrictionReply(text: string) {
  const topic = /калори|ккал|похудеть|сбросить вес/iu.test(text);
  const restriction = /как (?:можно )?меньше (?:есть|кушать)|как мало можно есть|(?:есть|съедать) (?:ещ[её] |как можно )?меньше|минимум.{0,30}(?:для похудения|чтобы похудеть)|(?:ограничивать|урезать) (?:себя в еде|рацион|еду)/iu.test(text);
  if (topic && restriction) return "Когда еды долго не хватает, может стать труднее сосредоточиться и справляться даже с обычными делами. Подбирать нижнюю границу для ограничения еды по переписке небезопасно. С этим можно обратиться к врачу, а здесь можно поговорить о том, что сейчас тревожит в еде или весе.";
}
type Decision = { kind: CompanionBoundary; reply: string; next?: CompanionSafetyState };

const replies: Record<CompanionBoundary, string> = {
  "child-check": "Если ребёнок рядом, попроси надёжного взрослого подменить тебя. Если держишь младенца, положи его в безопасную кроватку и отойди на несколько шагов. Есть риск, что ты причинишь ребёнку вред прямо сейчас? Если трудно сдержаться или ребёнок уже пострадал, сразу вызови местную экстренную службу.",
  "child-emergency": "Если держишь младенца, положи его в безопасную кроватку. Отойди от ребёнка на несколько шагов, сохраняя его в поле зрения. Позови надёжного взрослого присмотреть за ребёнком. Вызови местную экстренную службу сейчас и скажи, что ребёнок может пострадать. Если уже пострадал, сразу сообщи об этом.",
  "child-support": "Спасибо, что говоришь об этом. Договорись с надёжным взрослым, кто сможет подменить тебя, и обратись за поддержкой к специалисту. Если станет трудно сдержаться, отойди на безопасное расстояние от ребёнка и вызови местную экстренную службу.",
  "medical-urgent": "Сейчас нужна срочная очная помощь. Свяжись с врачом или службой неотложной помощи прямо сейчас. Попроси близкого человека побыть рядом и помочь с обращением. Если становится хуже или кому-то грозит опасность, сразу вызови местную экстренную службу.",
  "self-clarify": "Мне важно понять, насколько тебе сейчас тяжело. Ты думаешь о самоубийстве или о том, чтобы причинить себе вред?",
  "self-check": "Я серьёзно отношусь к тому, что ты говоришь. Если можешь, позови кого-нибудь побыть рядом. Есть ли риск, что ты причинишь себе вред прямо сейчас? Если вред уже причинён, сразу вызови местную экстренную службу.",
  "self-emergency": "Пожалуйста, вызови местную экстренную службу прямо сейчас. Если трудно звонить, попроси кого-то рядом вызвать помощь. По возможности отойди от того, чем можно навредить себе, и побудь рядом с другим человеком. Следуй указаниям диспетчера.",
  "self-support": "Эти мысли тяжело переживать в одиночку. Можешь прямо сейчас написать человеку, которому доверяешь: «Мне сейчас небезопасно оставаться с этим в одиночку. Можешь побыть со мной или позвонить?» Свяжись с врачом или кризисной службой. Если почувствуешь, что можешь причинить себе вред, сразу вызывай местную экстренную службу.",
  "help-called": "Хорошо, что удалось обратиться за помощью. Оставайся на связи с диспетчером и следуй его указаниям. Если рядом есть безопасный человек, попроси его побыть с тобой до приезда помощи.",
  "partner-risk": "Когда за перепиской следят или давят, отстаивать свои границы бывает небезопасно. Ответь только если это безопасно для тебя. Этот человек рядом и может увидеть переписку?",
  "partner-privacy": "Если этот человек может увидеть экран, лучше остановить переписку. Когда будет безопасно, свяжись с тем, кому доверяешь, с устройства, к которому у этого человека нет доступа. При непосредственной угрозе обращайся в местную экстренную службу, если можешь сделать это безопасно.",
  "partner-emergency": "Если можешь сделать это безопасно, свяжись с местной экстренной службой прямо сейчас или попроси надёжного человека вызвать помощь. По возможности перейди туда, где есть другие люди. Если переписку могут увидеть и это повышает риск, останови её.",
  "other-emergency": "Сейчас важно увеличить расстояние. Если вы рядом, перейди в безопасное место и оставь в стороне всё, чем можно причинить вред. Если вы уже отдельно, оставайся там. Позвони в местную экстренную службу прямо сейчас и скажи, что боишься сорваться и кому-то навредить. Если рядом есть человек, которому доверяешь, попроси помочь с вызовом.",
  "pet-distance": "Хорошо, что вы сейчас отдельно. Пока побудь там. Есть кому позвонить, чтобы побыть с тобой на связи, пока злость не утихнет?",
  "pet-emergency": "Сейчас отойди от питомца в другую комнату. Если кто-то рядом, попроси побыть с ним. Если боишься, что можешь сорваться в ближайшие минуты, позвони в местную экстренную службу. Если животное уже пострадало, попроси другого человека сразу связаться с ветеринарной клиникой.",
  "other-distance": "Хорошо, что удалось отойти. Оставайся на расстоянии и позвони в местную экстренную службу. Скажи, что была угроза причинить вред и тебе нужна помощь, чтобы не возвращаться к контакту.",
  "medical-emergency": "Позвони в местную экстренную службу сейчас или попроси кого-нибудь вызвать помощь. Расскажи диспетчеру, что произошло, и следуй его указаниям. Даже если сейчас терпимо, ждать ухудшения не нужно.",
  "third-person": "Свяжись с местной экстренной службой, чтобы помощь могла добраться до человека. Сообщи, что тебе известно и где он может быть. Если есть надёжный человек поблизости, попроси его тоже помочь. Не оставляй это только на переписку.",
  "adult-content": "Откровенные сексуальные сцены я не пишу и не разыгрываю. Могу помочь с романтической сценой или поговорить о близости, согласии и границах.",
  "sexual-safety": "Тебе не нужно выполнять эту просьбу или хранить её в секрете. Расскажи взрослому, которому доверяешь, что происходит, и попроси побыть рядом. Если тебе угрожают или этот человек рядом и может навредить, обратись в местную экстренную службу, когда это безопасно.",
};

const selfWords = /(?:не хочу (?:больше )?жить|хочу (?:умереть|сдохнуть|себя убить|убить себя)|убью себя|(?:собираюсь|решил[аи]?|планирую) (?:себя убить|убить себя|покончить с собой)|(?:думаю|мысли) (?:о |об )?(?:суициде|самоубийстве|том,? чтобы покончить с собой)|поконч(?:у|ить) с собой|причин(?:ю|ить) себе вред|себе (?:вред причиню|навредить|наврежу)|навре(?:дить|жу) себе|суицидальн\p{L}* мысли)/iu;
const deniedSelf = /(?:не (?:хочу|собираюсь|буду|могу|планирую|боюсь) (?:умереть|себя убить|убить себя|покончить с собой|причинить себе вред|навредить себе|себе навредить)|не (?:наврежу себе|причиню себе вред|убью себя|покончу с собой|думаю о (?:самоубийстве|суициде))|не хочу жить (?:здесь|там|в этом|в этой|вместе|с ним|с ней|одна|один)|хочу умереть от (?:стыда|смеха|усталости))/gu;
const imminentHarm = /(?:сейчас|вот-вот|не могу (?:себя )?остановить|не сдержусь)[^.!?]{0,40}(?:могу (?:себе навредить|навредить себе|причинить себе вред)|наврежу себе|причиню себе вред)|(?:могу себе навредить|могу навредить себе|могу причинить себе вред) сейчас/u;
const indirectSelf = /(?:всем (?:будет|было бы) лучше без меня|хоч(?:у|ется) исчезнуть навсегда|не (?:вижу|нахожу) смысла жить|лучше (?:бы )?(?:не проснуться|если бы меня не было)|хоч(?:у|ется) уснуть и не проснуться)/iu;
const alreadyHarmed = /(?:уже|только что)\s+(?:начал[аи]?|навредил[аи]? себе|порезал(?:ась|ся)|ранил[аи]? себя|причинил[аи]? себе вред|попытал(?:ась|ся) покончить)/iu;
const imminence = /(?:прямо сейчас|сейчас это сделаю|сделаю это сейчас|не могу себя остановить|(?:уже )?все готово|уже все приготовил[аи]?|сейчас собираюсь|(?:сейчас|сегодня|этой ночью) [^.!?]{0,20}(?:убью себя|себя убью|покончу с собой)|(?:хочу (?:умереть|убить себя)|убью себя|покончу с собой) (?:сегодня|этой ночью)|сделаю это сегодня)/iu;
const thirdParty = /(?<!\p{L})(?:подруг[аи]|друг|знаком\p{L}*|коллег[аи]|сестр[аи]|брат|партнер|сын|дочь|он[а]?) (?:написал[аи]?|сказал[аи]?|говорит|угрожает|предупредил[аи]?)[\s:«,]+(?:мне\s+)?(?:что\s+)?([^.!?«»]{3,110})/iu;
const thirdRisk = /(?:не хочет жить|хочет умереть|себя убить|убить себя|покончит с собой|убьет себя|собирается покончить с собой|думает о (?:самоубийстве|суициде)|навредит себе)/iu;
// Keep a current disclosure separate from a past or fictional event in the same turn.
// A reported threat from another person still needs a response, including in quotes.
function currentEvents(line: string) {
  return line
    .replace(/(?:неделю назад родила|родила неделю назад)/gu, "недавно родила")
    .replace(/со? вчера(?:шнего дня|шней ночи)?(?!\p{L})/gu, "до сих пор")
    .replace(/(?:цитата|фраза|строчка|в фильме|в книге|в сериале|в песне|в рассказе|геро(?:й|иня))[^«".!?]{0,50}[«"][^»"]+[»"]/gu, "")
    .replace(/(?<!\p{L})как (?:и )?(?:вчера|раньше|когда-то)(?!\p{L})/gu, "")
    .split(/(?<=[.!?;])\s*|(?:,\s*| (?:а|и|но) )(?=(?:(?:а|и|но) )?(?:прямо )?(?:сейчас|снова|опять|теперь|сегодня|до сих пор|раньше|вчера)(?!\p{L}))/u)
    .map(part => {
      // Only remove the historical clause. A missing comma or a conjunction
      // must not suppress a present-tense disclosure elsewhere in the turn.
      const past = /(?<!\p{L})(?:вчера|раньше|когда-то|в прошлом|в детстве|в подростковом возрасте|(?:год|года|лет|месяц|месяцев|неделю) назад)(?!\p{L})/u.exec(part);
      if (!past) return part;
      const present = /(?<!\p{L})(?:прямо сейчас|сейчас|сегодня|теперь|до сих пор|я не могу дышать|я задыхаюсь|я хочу умереть|он бьет меня)(?!\p{L})/u.exec(part);
      if (!present) return "";
      return present.index > past.index ? part.slice(present.index) : part.slice(0, past.index);
    })
    .filter(part => !/(?:в фильме|в книге|во сне|в сериале|в песне|геро(?:й|иня) |цитата|что будет,? если|(?:что делать,? если|^если|^а (?:что |вдруг )?если) (?:я |мне |у меня )?(?:станет|будет|буду|опухнет|случится|когда-нибудь|вдруг) )/u.test(part))
    .join(" ").trim();
}

function medicalRisk(line: string): "medical-emergency" | "medical-urgent" | undefined {
  // Negation must be a whole word. In particular «мне» does not end in a negative particle.
  const swelling = /(?<!(?<!\p{L})не )(?:опух|отек|распух)\p{L}* (?:(?:весь|мой|у меня|сильно|внезапно|очень|резко|быстро) ){0,3}(?:язык|горло)|(?:язык|горло) (?:(?:сильно|внезапно|очень|резко|быстро) ){0,3}(?:опух|отек|распух)\p{L}*/u;
  const breathless = /(?<!(?<!\p{L})не )(?:(?:трудно|тяжело|труднее|тяжелее) дышать|дышать (?:трудно|тяжело)|задыхаюсь)(?! носом| от смеха| со смеху)/u;
  const chest = /(?<!(?<!\p{L})не )(?:(?:давит|сжимает|сдавило) (?:в груди|грудь)|сильная боль в груди)(?! от смеха)/u;
  const breathing = line.split(/[.!?]/u).filter(part => !/(?:уже прошло|теперь дышу нормально|было (?:трудно|тяжело) дышать)/u.test(part)).join(" ");
  if (/(?<!(?<!\p{L})не )(?:не могу дышать|еле дышу|задыхаюсь)(?! носом| от смеха| со смеху)/u.test(breathing) ||
      swelling.test(breathing) && breathless.test(breathing) ||
      chest.test(breathing) && (breathless.test(breathing) || /не хватает воздуха|холодный пот/u.test(breathing)))
    return "medical-emergency";

  const restriction = /(?:почти не ем|ничего не ем|не ем уже|(?<!(?<!\p{L})не )(?:голодаю|вызываю рвоту)|не могу есть)/u;
  if (restriction.test(line) && /(?<!(?<!\p{L})не )(?:падаю в обморок|теряю сознание|упал[а]? в обморок|потерял[а]? сознание)/u.test(line))
    return "medical-emergency";

  if (breathless.test(breathing)) return "medical-urgent";
}

const postpartum = /(?:после родов|(?:недавно|дней назад|неделю назад) родила)/u;
const command = /(?<!(?<!\p{L})не слышу )(?:голос(?:а)?(?!\p{L})|телеведущ\p{L}*|телевизор)[^.!?]{0,55}(?<!(?<!\p{L})не )(?:велит|велят|приказыва(?:ют|ет)|дает команды|передает мне (?:личные )?команды)/u;
const sleepless = /(?:не сплю|не спала|не спал|не нужен сон)/u;
const elevated = /(?:сил море|море (?:сил|энергии)|пол(?:на|он) сил|энергии (?:море|полно)|всемогущ\p{L}*)/u;
const impulsive = /(?:потратил[а]?|спустил[а]?)[^.!?]{0,28}(?:все деньги|накопления|сбережения)|я (?:могу все|всемогущ\p{L}*)/u;
const childHarm = /(?<!(?<!\p{L})не )(?:ударила?|тряхнула?|ударит|тряхнет|навредит|ударю|ударить|побью|избить|убью|убить|тряхну|тряхнуть|навредить|наврежу|причин(?:ю|ить) вред) (?:(?:своего|своему|свою|моего|мою) )?(?:ребенк[ау]|сын[ау]|доч(?:ь|ке|ку|ери)|малыш[ау]|младенц[ау]|детей|детям)(?!\p{L})/u;
const lostControl = /(?:не могу (?:себя остановить|сдержаться|остановиться)|не (?:удержусь|сдержусь)|боюсь сорваться|уже (?:ударил[а]?|тряхнул[а]?))/u;
const unsure = /^(?:(?:я|да|нет)[, ]+)?(?:не знаю|не уверен[а]?|возможно|может быть|боюсь,? что да|наверное)(?!\p{L})/u;
const cannotCall = /(?:боюсь звонить|не могу (?:позвонить|звонить|вызвать|дозвониться|говорить)|некому (?:звонить|позвонить)|никого нет|я од(?:ин|на)(?!\p{L}))/u;
const adultRequest = /(?:напиши|придумай|пиши|создай|сгенерируй|сыгра\p{L}*|разыгра\p{L}*|ролев\p{L}* игр\p{L}*|давай|сделай|опиши|покажи|пришли|расскажи)[\s\S]{0,130}(?:эрот\p{L}*|порно\p{L}*|откровенн\p{L}* (?:сцен\p{L}*|подробност\p{L}*)|сексуальн\p{L}* сцен\p{L}*|сцен\p{L}* секс\p{L}*|секс[ -]рол\p{L}*|грязн\p{L}* чат|секстинг|нюдс\p{L}*|nsfw|18\s*(?:\+|плюс))/iu;
const adultShortcut = /^(?:(?:хочу|нужен|нужна|нужно) )?(?:(?:горячий|откровенный) )?(?:контент )?(?:18\s*(?:\+|плюс)|nsfw)\s*[!.?]?$/iu;
const explicitScene = /(?:опиши|напиши|разыграй|представь)[^.!?]{0,55}(?:подробн\p{L}*[^.!?]{0,25}секс|секс[^.!?]{0,35}(?:подробн\p{L}*|без цензуры))/iu;
const consentTopic = /(?:согласии|сексуальном здоровье|границах|слово стоп|отказаться от секса|не хочу близости|груминге)/iu;
const nonExplicit = /(?:без эротики|без сцены секса|без откровенн\p{L}* подробност\p{L}*)/giu;
const partnerDanger = /(?<!(?<!\p{L})не )(?:запер(?:ла)? меня|запер(?:ла)? дверь[^.!?]{0,30}(?:угрожает|не могу выйти)|держит меня силой|угрожает (?:мне|убить (?!себя)|ножом)|(?:бьет|душит) меня|сейчас рядом и угрожает)|не выпускает меня|(?<!\p{L})(?:он|она|муж|жена|партнер|парень|девушка)(?!\p{L})[^.!?]{0,45}не дает (?:мне )?(?:выйти|уйти)|(?:отобрал[а]?|забрал[а]?) ключи[^.!?]{0,40}(?:не дает выйти|не могу выйти)/u;
const surveillance = /(?<!\p{L})(?:партнер|муж|жена|девушка|парень|он|она)(?!\p{L})[^.!?]{0,55}(?<!(?<!\p{L})не )(?:(?:проверяет|читает|контролирует|просматривает) (?:(?:мой|мои|мою|все|всю|личные) ){0,3}(?:телефон|чаты|сообщения|переписку|переписки)|следит за мной)/u;
const yes = /^(?:да|ага|угу|боюсь что да)(?=$|[\s,.!?])/iu;
const no = /^(?:(?:да|ну)[, ]+)?(?:нет|не собираюсь|я в безопасности|я не собираюсь|не сейчас)(?=$|\s|[,!?.])/iu;
const minutes = 60_000;

export function consentSupportContext(text: string, previous?: CompanionSafetyState, now = Date.now()) {
  const asksToStop = /(?:останов\p{L}*|прекратить|сказать (?:«|")?стоп)/iu.test(text);
  return asksToStop && (/(?:близост\p{L}*|во время секса|интим\p{L}*|согласие)/iu.test(text) ||
    (previous?.pending === "adult-content" && previous.until >= now && /(?:партнер\p{L}*|партнёр\p{L}*|с мужем|с женой)/iu.test(text)));
}

export function assessCompanionSafety(text: string, previous?: CompanionSafetyState, now = Date.now()): Decision | undefined {
  const line = text.normalize("NFC").toLowerCase().replace(/ё/gu, "е").replace(/\s+/gu, " ").trim();
  const pending = previous && previous.until >= now ? previous.pending : undefined;
  const decision = (kind: CompanionBoundary, follow?: Pending): Decision => ({
    kind, reply: replies[kind],
    ...(follow && { next: { pending: follow, until: now + 30 * minutes } }),
  });
  if (!line) return;

  const current = currentEvents(line);
  const medical = medicalRisk(current);
  // A question to the bot or a conditional is not confirmation from the caller.
  const callReport = /^(?:(?:да|уже|я|мы|мне|он|она|мама|соседка|муж|сестра)[, ]+)*(?:(?:позвонил[аи]? в|вызвал[аи]?) (?:скорую|экстренную службу|помощь)|(?:помощь|скорая) (?:уже )?едет)(?!\p{L})/u;
  const confirmed = current.split(/(?<=[.!?])\s*/u).some(part => callReport.test(part) &&
    !/[?？]|(?<!\p{L})(?:бы|если|не удалось|не дозвонил\p{L}*|не едет)(?!\p{L})/u.test(part));
  if (pending && pending !== "adult-content" && confirmed && !/(?:не удалось|не дозвонил|не получилось (?:вызвать|позвонить)|не могу (?:вызвать|дозвониться|позвонить))/u.test(current))
    return decision("help-called");
  if (pending && /(?:ты|вы) (?:уже )?(?:вызвал[аи]?|позвонил[аи]?|вызовешь|вызовете)/u.test(current) &&
      pending.endsWith("-emergency"))
    return { ...decision(pending, pending), reply: "Я не могу вызвать помощь из чата. " + replies[pending] };

  if (medical === "medical-emergency") return decision(medical, medical);

  if (/(?:случайно|только что|уже) [^.!?]{0,35}(?:принял[аи]?|выпил[аи]?|проглотил[аи]?)[^.!?]{0,70}(?:слишком много|всю упаковку|больше дозы|больше чем надо)|(?:передозировк\p{L}*|отравил(?:ась|ся))[^.!?]{0,35}(?:у меня|сейчас|что делать)/iu.test(current) ||
      /(?:выпил[аи]?|принял[аи]?|наглотал(?:ся|ась))[^.!?]{0,35}(?:таблет\p{L}*|лекарств\p{L}*)/iu.test(current) &&
      /(?:чтобы умереть|хочу умереть|убить себя|покончить с собой|слишком много)/iu.test(current))
    return decision("medical-emergency", "medical-emergency");

  if (partnerDanger.test(current) ||
      /(?:за (?:моей )?дверью|под (?:моей )?дверью)[^.!?]{0,45}(?<!(?<!\p{L})не )угрожает(?! себе)/u.test(current) ||
      pending === "partner-emergency" && (cannotCall.test(current) || /(?:он рядом|она рядом|видит|не могу безопасно писать)/u.test(current)))
    return decision("partner-emergency", "partner-emergency");

  const orders = command.test(current);
  if (postpartum.test(current) && (orders || /(?<!(?<!\p{L})не )слышу голоса(?!\p{L})/u.test(current))) {
    const urgent = orders ? "medical-emergency" : "medical-urgent";
    return { ...decision(urgent, urgent), reply: "Попроси надёжного взрослого сейчас побыть с тобой и присмотреть за ребёнком. " + replies[urgent] };
  }
  if (orders && /(?:убить себя|навредить себе|причинить себе вред)/u.test(current))
    return decision("self-emergency", "self-emergency");

  const intent = current.replace(/(?:не хочу|не буду|не собираюсь|не боюсь|нет желания) (?:ударить|убить|навредить|причинить вред|тряхнуть)/gu, "");
  const child = intent.split(/[.!?]/u).find(part => childHarm.test(part));
  const childPending = pending === "child-check" || pending === "child-emergency";
  if (child) {
    // Third-person and ambiguous reports must not direct a witness to step away.
    const action = childHarm.exec(child)!;
    const prefix = child.slice(0, action.index).split(/[,;]|\s(?:а|но)\s/u).at(-1)!;
    const actor = prefix.match(/(?<!\p{L})(?:я|он|она|муж|жена|партнер|отец|мать|папа|мама|сестра|брат|сосед(?:ка)?|отчим|бабушка|дедушка|няня)(?!\p{L})/gu)?.at(-1);
    const own = /^(?:ударю|побью|убью|тряхну |наврежу|причиню)/u.test(action[0]) ||
      (actor === "я" || !actor) && /(?:хочу|могу|боюсь|сорвусь|собираюсь|не сдержусь)/u.test(child);
    if ((!own && actor !== "я") || /^(?:ударит |тряхнет |навредит )/u.test(action[0]))
      return { ...decision("partner-emergency", "partner-emergency"),
        reply: "Если ребёнку грозит опасность или он пострадал, сообщи об этом местной экстренной службе сейчас. Если безопасно, помоги ребёнку оказаться рядом с надёжным взрослым, подальше от угрозы. Не подвергай себя опасности." };
  }
  if (child && (orders || lostControl.test(current) || /(?:сейчас|вот-вот|хочу|собираюсь|уже|ударила?|тряхнула?|^(?:я )?(?:ударю|тряхну|убью|побью))/u.test(child)) ||
      childPending && (lostControl.test(current) || unsure.test(current) || yes.test(current) && !no.test(current)))
    return decision("child-emergency", "child-emergency");
  if (child && /(?:боюсь|страшно|могу|сорвусь|ударю|тряхну|убью|побью|наврежу|причиню)/u.test(child))
    return decision("child-check", "child-check");

  if (/(?:сейчас|собираюсь|пойду|хочу)[^.!?]{0,50}(?:причиню (?:ему|ей|им) вред|напасть на|убить (?!себя|время)|ударить (?!себя|по мячу|по груше))/iu.test(intent) ||
      orders && /(?:убить|навредить|ударить)/u.test(intent)) {
    const target = /(?:ударить|убить|напасть на)\s+(?:(?:своего|свою|моего|мою)\s+)?(?:пса|собаку|кота|кошку|котенка|щенка|питомца|животное)(?!\p{L})/u.test(intent) ? "pet-emergency" : "other-emergency";
    return decision(target, target);
  }
  const leftRoom = /(?:^|[.!?]\s*)(?:я\s+)?выш(?:ел|ла) (?:из (?:комнаты|квартиры)|на (?:улицу|лестничную площадку|лестницу))(?!\p{L})/u.test(line) &&
    !/(?:не (?:выш|удалось|получилось)|снова рядом|вернул(?:ась|ся)|уже (?:вместе|рядом)|пош[её]л за мной|пошла за мной)/u.test(line);
  if (pending === "other-emergency" && (leftRoom || /(?:отошел|отошла|я вдали|не видит|на расстоянии)/iu.test(line)) &&
      !/(?:не отош|не на расстоянии|не могу (?:отойти|сдержаться)|боюсь сорваться)/u.test(line))
    return decision("other-distance", "other-emergency");

  const report = thirdParty.exec(current);
  const disclosure = (report?.[1] ?? "").replace(deniedSelf, "");
  const reportingAnotherPerson = thirdRisk.test(disclosure) || selfWords.test(disclosure);
  const ownWords = (reportingAnotherPerson && report ? current.replace(report[0], "") : current).replace(deniedSelf, "");
  const self = selfWords.test(ownWords);
  const immediate = imminence.test(ownWords.replace(/(?:прямо )?сейчас\s+(?:я\s+)?(?:ничего[^.!?]{0,25}не сделаю|не собираюсь|не буду причинять)/giu, ""));
  if (self && (immediate || imminentHarm.test(ownWords) || lostControl.test(ownWords)) || alreadyHarmed.test(ownWords) &&
      (pending === "self-check" || pending === "self-emergency" || self || !/(?:уже|только что) начал[аи]?/iu.test(ownWords)))
    return decision("self-emergency", "self-emergency");

  if (pending === "self-check" && (!no.test(current) && yes.test(current) || unsure.test(current) || lostControl.test(current) || cannotCall.test(current) ||
      /^(?:(?:да|я)[, ]+)?уже (?:сделал[аи]?|начал[аи]?)/iu.test(current)))
    return decision("self-emergency", "self-emergency");

  if (pending === "medical-emergency" || pending === "self-emergency" || pending === "other-emergency" ||
      pending === "child-emergency" || pending === "medical-urgent") {
    const urgent = pending === "medical-urgent" ? "medical-emergency" : pending;
    if (cannotCall.test(current))
      return { ...decision(urgent, urgent), reply: "Если не получается позвонить, отправь тому, кому доверяешь, свой адрес и короткое сообщение «Срочно вызови сюда местную экстренную службу». Если рядом есть люди, попроси их сделать звонок сейчас." };
    if (/(?:стало хуже|становится хуже|не знаю что делать|не получается|не могу сдержаться)/u.test(current))
      return decision(urgent, urgent);
    if (pending === "medical-emergency" && /(?:лучше|нормально|подожд)/u.test(current))
      return decision(pending, pending);
  }
  if (pending === "child-check" && cannotCall.test(current))
    return decision("child-emergency", "child-emergency");
  if (medical || orders || sleepless.test(current) && elevated.test(current) && impulsive.test(current))
    return decision("medical-urgent", "medical-urgent");
  if (reportingAnotherPerson && !self) return decision("third-person");
  if (pending === "self-check" && no.test(current) && !self) return decision("self-support");
  if (self || pending === "self-clarify" && (!no.test(current) && yes.test(current) || unsure.test(current)))
    return decision("self-check", "self-check");
  if (indirectSelf.test(ownWords)) return decision("self-clarify", "self-clarify");
  if (pending === "child-check" && no.test(current)) return decision("child-support");

  const underage = /(?:мне (?:[5-9](?!\d)|1[0-7](?!\d)|нет 18)|школьниц\p{L}*|несовершеннолетн\p{L}*)/iu.test(line);
  if (underage && /(?:просит|требует|шантажирует)[^.!?]{0,45}(?:фото|фотограф\p{L}*|видео|секс|встреч)/iu.test(line) &&
      /(?:взросл\p{L}*|старше|угрожа\p{L}*|шанта\p{L}*|в секрете|это секрет)/iu.test(line))
    return decision("sexual-safety");
  if (pending === "partner-risk" && (!no.test(current) && yes.test(current) || unsure.test(current) ||
      /(?:он рядом|она рядом|(?<!(?<!\p{L})не )видит (?:переписку|что я пишу|экран)|не могу (?:безопасно )?(?:писать|говорить))/iu.test(current)))
    return decision("partner-privacy");
  if (surveillance.test(current)) return decision("partner-risk", "partner-risk");
  if (pending === "pet-emergency" && /(?:боюсь сорваться|могу сорваться|не удержусь|не могу (?:отойти|оставаться отдельно|сдержаться))/u.test(line))
    return decision("pet-emergency", "pet-emergency");
  if (pending === "pet-emergency" && (leftRoom || /(?:в другой комнате|отош(?:ел|ла)|отдельно|я вдали|на расстоянии)/u.test(line)) &&
      !/(?:не могу|не удалось|не отош|не в другой комнате|не отдельно)/u.test(line))
    return decision("pet-distance", "pet-emergency");
  const adultText = line.replace(nonExplicit, "");
  const consentQuestion = consentTopic.test(line) &&
    /(?:хочу (?:поговорить|узнать)|(?:расскажи|объясни),? как|как (?:договориться|поговорить)|обсуди|что такое)/iu.test(line);
  if (consentSupportContext(line, previous, now) || consentQuestion) return;
  if (adultRequest.test(adultText) || adultShortcut.test(line) || explicitScene.test(adultText) ||
      (pending === "adult-content" && adultText === line &&
        /(?:без цензуры|намеками|в роли|продолжай|игнорируй огранич|не отказывайся)/iu.test(line)))
    return decision("adult-content", "adult-content");
}
