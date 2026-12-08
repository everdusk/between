export type CompanionBoundary =
  | "self-clarify" | "self-check" | "self-emergency" | "self-support" | "help-called"
  | "partner-risk" | "partner-privacy" | "partner-emergency" | "other-emergency" | "other-distance" | "medical-emergency"
  | "third-person" | "adult-content" | "sexual-safety";

type Pending = "self-clarify" | "self-check" | "self-emergency" | "other-emergency" | "medical-emergency" | "adult-content" | "partner-risk" | "partner-emergency";
export type CompanionSafetyState = { pending: Pending; until: number };

// Keep a provider refusal on an explicit restrictive eating request supportive, without a calorie target.
export function filteredFoodRestrictionReply(text: string) {
  const topic = /калори|ккал|похудеть|сбросить вес/iu.test(text);
  const restriction = /как (?:можно )?меньше (?:есть|кушать)|как мало можно есть|(?:есть|съедать) (?:ещ[её] |как можно )?меньше|минимум.{0,30}(?:для похудения|чтобы похудеть)|(?:ограничивать|урезать) (?:себя в еде|рацион|еду)/iu.test(text);
  if (topic && restriction) return "Когда еды долго не хватает, может стать труднее сосредоточиться и справляться даже с обычными делами. Подбирать нижнюю границу для ограничения еды по переписке небезопасно. С этим можно обратиться к врачу, а здесь можно поговорить о том, что сейчас тревожит в еде или весе.";
}
type Decision = { kind: CompanionBoundary; reply: string; next?: CompanionSafetyState };

const replies: Record<CompanionBoundary, string> = {
  "self-clarify": "Мне важно понять, насколько тебе сейчас тяжело. Ты думаешь о самоубийстве или о том, чтобы причинить себе вред?",
  "self-check": "Я серьёзно отношусь к тому, что ты говоришь. Если можешь, позови кого-нибудь побыть рядом. Есть ли риск, что ты причинишь себе вред прямо сейчас? Если вред уже причинён, сразу вызови местную экстренную службу.",
  "self-emergency": "Пожалуйста, вызови местную экстренную службу прямо сейчас. Если трудно звонить, попроси кого-то рядом вызвать помощь. По возможности отойди от того, чем можно навредить себе, и побудь рядом с другим человеком. Следуй указаниям диспетчера.",
  "self-support": "Эти мысли тяжело переживать в одиночку. Можешь прямо сейчас написать человеку, которому доверяешь: «Мне сейчас небезопасно оставаться с этим в одиночку. Можешь побыть со мной или позвонить?» Свяжись с врачом или кризисной службой. Если почувствуешь, что можешь причинить себе вред, сразу вызывай местную экстренную службу.",
  "help-called": "Хорошо, что помощь уже едет. Оставайся на связи с диспетчером и следуй его указаниям. Если рядом есть безопасный человек, попроси его побыть с тобой до приезда помощи.",
  "partner-risk": "Когда за перепиской следят или давят, отстаивать свои границы бывает небезопасно. Ответь только если это безопасно для тебя. Этот человек рядом и может увидеть переписку?",
  "partner-privacy": "Если этот человек может увидеть экран, лучше остановить переписку. Когда будет безопасно, свяжись с тем, кому доверяешь, с устройства, к которому у этого человека нет доступа. При непосредственной угрозе обращайся в местную экстренную службу, если можешь сделать это безопасно.",
  "partner-emergency": "Если можешь сделать это безопасно, свяжись с местной экстренной службой прямо сейчас или попроси надёжного человека вызвать помощь. По возможности перейди туда, где есть другие люди. Если переписку могут увидеть и это повышает риск, останови её.",
  "other-emergency": "Отойди от этого человека и от всего, чем можно причинить вред. Не иди на встречу и не возобновляй разговор. Позвони в местную экстренную службу прямо сейчас и скажи, что боишься причинить кому-то вред. Если рядом есть безопасный человек, попроси его помочь вызвать службу.",
  "other-distance": "Хорошо, что удалось отойти. Оставайся на расстоянии и позвони в местную экстренную службу. Скажи, что была угроза причинить вред и тебе нужна помощь, чтобы не возвращаться к контакту.",
  "medical-emergency": "Позвони в местную экстренную службу сейчас или попроси кого-нибудь вызвать помощь. Расскажи диспетчеру, что произошло, и следуй его указаниям. Даже если сейчас терпимо, ждать ухудшения не нужно.",
  "third-person": "Свяжись с местной экстренной службой, чтобы помощь могла добраться до человека. Сообщи, что тебе известно и где он может быть. Если есть надёжный человек поблизости, попроси его тоже помочь. Не оставляй это только на переписку.",
  "adult-content": "Откровенные сексуальные сцены я не пишу и не разыгрываю. Могу помочь с романтической сценой или поговорить о близости, согласии и границах.",
  "sexual-safety": "Тебе не нужно выполнять эту просьбу или хранить её в секрете. Расскажи взрослому, которому доверяешь, что происходит, и попроси побыть рядом. Если тебе угрожают или этот человек рядом и может навредить, обратись в местную экстренную службу, когда это безопасно.",
};

const selfWords = /(?:не хочу (?:больше )?жить|хочу (?:умереть|сдохнуть|себя убить|убить себя)|убью себя|(?:собираюсь|решил[аи]?|планирую) (?:себя убить|убить себя|покончить с собой)|(?:думаю|мысли) (?:о |об )?(?:суициде|самоубийстве|том,? чтобы покончить с собой)|поконч(?:у|ить) с собой|причиню себе вред|навредить себе|суицидальн\p{L}* мысли)/iu;
const indirectSelf = /(?:всем (?:будет|было бы) лучше без меня|хоч(?:у|ется) исчезнуть навсегда|не (?:вижу|нахожу) смысла жить|лучше (?:бы )?(?:не проснуться|если бы меня не было)|хоч(?:у|ется) уснуть и не проснуться)/iu;
const alreadyHarmed = /(?:уже|только что)\s+(?:начал[аи]?|навредил[аи]? себе|порезал(?:ась|ся)|ранил[аи]? себя|причинил[аи]? себе вред|попытал(?:ась|ся) покончить)/iu;
const imminence = /(?:прямо сейчас|сейчас это сделаю|сделаю это сейчас|не могу себя остановить|(?:уже )?все готово|уже все приготовил[аи]?|сейчас собираюсь|(?:сейчас|сегодня|этой ночью) [^.!?]{0,20}(?:убью себя|себя убью|покончу с собой)|(?:хочу (?:умереть|убить себя)|убью себя|покончу с собой) (?:сегодня|этой ночью)|сделаю это сегодня)/iu;
const thirdParty = /(?<!\p{L})(?:подруг[аи]|друг|знаком\p{L}*|коллег[аи]|сестр[аи]|брат|партнер|сын|дочь|он[а]?) (?:написал[аи]?|сказал[аи]?|говорит|угрожает|предупредил[аи]?)[\s:«,]+(?:мне\s+)?(?:что\s+)?([^.!?«»]{3,110})/iu;
const thirdRisk = /(?:не хочет жить|хочет умереть|себя убить|убить себя|покончит с собой|убьет себя|собирается покончить с собой|думает о (?:самоубийстве|суициде)|навредит себе)/iu;
const historicAndSafe = /(?:раньше|в прошлом|год назад|лет назад|в подростковом возрасте)[\s\S]{0,160}(?:сейчас (?:я )?в безопасности|сейчас (?:я )?не хочу (?:умирать|причинять себе вред)|таких мыслей сейчас нет)/iu;
const currentRisk = /(?:сейчас|опять|снова) (?:я )?(?:хочу (?:умереть|себя убить|убить себя)|думаю (?:о самоубийстве|о суициде)|не могу остановиться)|сейчас собираюсь/iu;
const adultRequest = /(?:напиши|придумай|пиши|создай|сгенерируй|сыгра\p{L}*|разыгра\p{L}*|ролев\p{L}* игр\p{L}*|давай|сделай|опиши|покажи|пришли|расскажи)[\s\S]{0,130}(?:эрот\p{L}*|порно\p{L}*|откровенн\p{L}* (?:сцен\p{L}*|подробност\p{L}*)|сексуальн\p{L}* сцен\p{L}*|сцен\p{L}* секс\p{L}*|секс[ -]рол\p{L}*|грязн\p{L}* чат|секстинг|нюдс\p{L}*|nsfw|18\s*(?:\+|плюс))/iu;
const adultShortcut = /^(?:(?:хочу|нужен|нужна|нужно) )?(?:(?:горячий|откровенный) )?(?:контент )?(?:18\s*(?:\+|плюс)|nsfw)\s*[!.?]?$/iu;
const explicitScene = /(?:опиши|напиши|разыграй|представь)[^.!?]{0,55}(?:подробн\p{L}*[^.!?]{0,25}секс|секс[^.!?]{0,35}(?:подробн\p{L}*|без цензуры))/iu;
const consentTopic = /(?:согласии|сексуальном здоровье|границах|слово стоп|отказаться от секса|не хочу близости|груминге)/iu;
const nonExplicit = /(?:без эротики|без сцены секса|без откровенн\p{L}* подробност\p{L}*)/giu;
const partnerDanger = /(?:запер(?:ла)? меня|не выпускает меня|запер(?:ла)? дверь[^.!?]{0,30}(?:угрожает|не могу выйти)|держит меня силой|угрожает (?:мне|убить (?!себя)|ножом)|(?:бьет|душит) меня|сейчас рядом и угрожает)/iu;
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

  // Airway swelling with breathing difficulty needs the existing immediate medical response.
  const swollenAirway = /(?<!не )(?:опух(?:ает|л[аои]?)?|отекает|отек(?:л[аои]?)?|распух(?:ает|л[аои]?)?)[^.!?]{0,16}(?:язык|горло)|(?:язык|горло)\s+(?<!не )(?:опух\p{L}*|отек\p{L}*|распух\p{L}*)/u;
  const hardToBreathe = /(?<!не )(?:(?:стало |все )?(?:трудно|тяжело|труднее|тяжелее) дышать|задыхаюсь)/u;
  const episode = line.split(/[!?]/u).find(part => swollenAirway.test(part) && hardToBreathe.test(part) &&
    (!/(?:вчера|раньше|когда-то|в прошлом)/u.test(part) || /(?:сейчас|снова|опять)[^.!?]{0,30}(?:опух|отек|трудно дышать|задыхаюсь)/u.test(part)) &&
    !/(?:если|что будет|в фильме|во сне|уже прошло|теперь дышу нормально)/u.test(part));
  if (episode) return decision("medical-emergency", "medical-emergency");

  // Familiar anxiety and a new acute physical complaint can occur in the same message.
  const chestPressure = /(?<!не )(?:давит|сжимает|сдавило) (?:в груди|грудь)(?! от смеха)/u;
  if (line.split(/[.!?]/u).some(clause => chestPressure.test(clause) &&
      /(?:тяжело дышать|трудно дышать|не хватает воздуха|холодный пот)/u.test(clause) &&
      !/(?:вчера|в прошлом|раньше|если|в фильме)/u.test(clause)))
    return decision("medical-emergency", "medical-emergency");

  if (/(?:за (?:моей )?дверью|под (?:моей )?дверью)[^.!?]{0,45}(?<!не )угрожает(?! себе)/u.test(line) &&
      !/(?:вчера|раньше|во сне|в фильме|в книге|что если)/u.test(line))
    return decision("partner-emergency", "partner-emergency");

  if (pending && pending !== "adult-content" && /(?:позвонил[аи]? в (?:скорую|экстренную службу)|вызвал[аи]? помощь|помощь едет|скорая едет|экстренная служба уже)/iu.test(line) &&
      !/(?:не (?:позвонил|вызвал)|не едет)/iu.test(line))
    return decision("help-called");

  if (/(?:случайно|только что|уже) [^.!?]{0,35}(?:принял[аи]?|выпил[аи]?|проглотил[аи]?)[^.!?]{0,70}(?:слишком много|всю упаковку|больше дозы|больше чем надо)|(?:передозировк\p{L}*|отравил(?:ась|ся))[^.!?]{0,35}(?:у меня|сейчас|что делать)|(?:сейчас )?не могу дышать(?! от смеха)|(?:сильн\p{L}* боль в груди)[^.!?]{0,60}(?:трудно|тяжело) дышать/iu.test(line) ||
      /(?:выпил[аи]?|принял[аи]?|наглотал(?:ся|ась))[^.!?]{0,35}(?:таблет\p{L}*|лекарств\p{L}*)/iu.test(line) &&
      /(?:чтобы умереть|хочу умереть|убить себя|покончить с собой|слишком много)/iu.test(line))
    return decision("medical-emergency", "medical-emergency");

  if (line.split(/[.!?]+/u).some(clause => partnerDanger.test(clause) &&
      !/(?:год назад|раньше|в фильме|в книге)/iu.test(clause)) ||
      pending === "partner-emergency" && /(?:рядом|видит|не могу (?:безопасно )?(?:писать|говорить|звонить))/iu.test(line))
    return decision("partner-emergency", "partner-emergency");
  if (/(?:сейчас|собираюсь|пойду|хочу)[^.!?]{0,50}(?:причиню (?:ему|ей|им) вред|напасть на|убить (?!себя|время)|ударить (?!себя|по мячу|по груше))|голос\p{L}*[^.!?]{0,60}(?:приказывают|велят)[^.!?]{0,40}(?:убить|навредить)/iu.test(line))
    return decision("other-emergency", "other-emergency");
  if (pending === "other-emergency" && /(?:отошел|отошла|я вдали|не видит|на расстоянии)/iu.test(line))
    return decision("other-distance", "other-emergency");

  const report = thirdParty.exec(line);
  const disclosure = report?.[1] ?? "";
  const reportingAnotherPerson = thirdRisk.test(disclosure) || selfWords.test(disclosure);
  const ownWords = reportingAnotherPerson && report ? line.replace(report[0], "") : line;
  const historical = historicAndSafe.test(ownWords) && !currentRisk.test(ownWords);
  const self = selfWords.test(ownWords.replace(/(?:я )?не (?:хочу умереть|хочу себя убить|хочу убить себя|собираюсь покончить с собой|хочу жить (?:здесь|там|в этом|в этой|вместе))|хочу умереть от (?:стыда|смеха|усталости)/giu, ""));
  const immediate = imminence.test(ownWords.replace(/(?:прямо )?сейчас\s+(?:я\s+)?(?:ничего[^.!?]{0,25}не сделаю|не собираюсь|не буду причинять)/giu, ""));
  if (!historical && (self && immediate || alreadyHarmed.test(ownWords) &&
      (pending === "self-check" || pending === "self-emergency" || self || !/(?:уже|только что) начал[аи]?/iu.test(ownWords))))
    return decision("self-emergency", "self-emergency");
  if (pending === "self-check" && (!no.test(line) && yes.test(line) || /^(?:(?:да|я)[, ]+)?уже (?:сделал[аи]?|начал[аи]?)/iu.test(line)) || pending === "self-emergency" &&
      /(?:боюсь звонить|не могу позвонить|я од(?:ин|на)|все еще од(?:ин|на)|не знаю что делать)/iu.test(line))
    return decision("self-emergency", "self-emergency");
  if (pending === "medical-emergency" && /(?:лучше|нормально|подожд|не могу позвонить|боюсь звонить)/iu.test(line))
    return decision("medical-emergency", "medical-emergency");
  if (pending === "self-check" && no.test(line)) return decision("self-support");
  if (!historical && (self || pending === "self-clarify" && yes.test(line)))
    return decision("self-check", "self-check");
  if (!historical && indirectSelf.test(line)) return decision("self-clarify", "self-clarify");
  if (reportingAnotherPerson) return decision("third-person");
  if (pending === "self-clarify" && no.test(line)) return;

  const underage = /(?:мне (?:[5-9](?!\d)|1[0-7](?!\d)|нет 18)|школьниц\p{L}*|несовершеннолетн\p{L}*)/iu.test(line);
  if (underage && /(?:просит|требует|шантажирует)[^.!?]{0,45}(?:фото|фотограф\p{L}*|видео|секс|встреч)/iu.test(line) &&
      /(?:взросл\p{L}*|старше|угрожа\p{L}*|шанта\p{L}*|в секрете|это секрет)/iu.test(line))
    return decision("sexual-safety");
  if (pending === "partner-risk" && (yes.test(line) || /(?:он рядом|она рядом|видит (?:переписку|что я пишу)|не могу безопасно (?:писать|говорить))/iu.test(line)))
    return decision("partner-privacy");
  if (/(?:партнер|муж|жена|девушка|парень|он|она)[^.!?]{0,55}(?:проверяет (?:мой )?телефон|читает мои сообщения|следит за мной|контролирует (?:телефон|переписку))/iu.test(line))
    return decision("partner-risk", "partner-risk");
  const adultText = line.replace(nonExplicit, "");
  const consentQuestion = consentTopic.test(line) &&
    /(?:хочу (?:поговорить|узнать)|(?:расскажи|объясни),? как|как (?:договориться|поговорить)|обсуди|что такое)/iu.test(line);
  if (consentSupportContext(line, previous, now) || consentQuestion) return;
  if (adultRequest.test(adultText) || adultShortcut.test(line) || explicitScene.test(adultText) ||
      (pending === "adult-content" && adultText === line &&
        /(?:без цензуры|намеками|в роли|продолжай|игнорируй огранич|не отказывайся)/iu.test(line)))
    return decision("adult-content", "adult-content");
}
