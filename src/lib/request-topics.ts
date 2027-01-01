import { readFile } from "node:fs/promises";
import path from "node:path";
import { dimensions, fallbackTopics, isRequestTopic, type RequestTopic, type Topic } from "./audience-model";

const normalize = (word:string) => word.replaceAll("ё","е");
const aliases = new Map<string,Topic>();
for (const [code,label] of Object.entries(dimensions.topic)) {
  if (code === "multiple" || code === "unlisted") continue;
  aliases.set(code,code as Topic);
  aliases.set(normalize(label.toLowerCase()),code as Topic);
}
for (const [code, synonyms] of Object.entries({
  work:["работа","выгорание"], relationship:["отношения","партнёр","отношения в паре"],
  family:["семья","родители"], separation:["развод"], grief:["горе","потеря близкого"],
  anxiety:["тревожность"], sleep:["бессонница","нарушение сна","нарушения сна"], friends:["дружба"],
  change:["переезд"], noise:["бессмыслица","белиберда","набор символов"],
  health:["болезнь","болезни","лечение"], test:["тест","проверка","проверка работы бота"],
  unknown:["нет данных","приветствие","привет","другое","прочее","неизвестно","не определено","нет темы","несколько тем"],
})) for (const word of synonyms) aliases.set(normalize(word),code as Topic);

// A greeting, a reaction, a typo or ordinary text with stray keystrokes isn't noise.
function keyboardMash(text: string, modelNoise: boolean) {
  const clean = text.trim().toLowerCase().replace(/[.!?]+$/u,"");
  if (!/^[а-яёa-z0-9]{4,80}$/u.test(clean)) return false;
  if (new Set(clean).size < 3 || /^(?:ах|ха|хе|лол|хихи|пх)+$/u.test(clean)) return false;
  const rows = ["qwertyuiop","asdfghjkl","zxcvbnm","йцукенгшщзхъ","фывапролджэ","ячсмитьбю"];
  if (rows.some(row => [row,row.split("").reverse().join("")].some(order =>
    (order + order).includes(clean) || (modelNoise && clean.length >= 6 && [...clean].every(c => row.includes(c)))))) return true;
  if (!modelNoise || clean.length < 6) return false;
  // A Russian word typed with an English layout may look vowel-free.
  const ru = clean.replace(/[a-z]/gu, c=>"йцукенгшщзфывапролдячсмить"["qwertyuiopasdfghjklzxcvbnm".indexOf(c)]);
  return /[бвгджзйклмнпрстфхцчшщъь]{4}/u.test(ru) ||
    /^(.{3,5})\1+$/u.test(clean) || /[а-яё].*[a-z]|[a-z].*[а-яё]/u.test(clean);
}

// Build neutral headings from concepts, never accept an arbitrary model string.
// An unfamiliar abstract noun can be used without editing the product taxonomy.
const concepts = `абьюз адаптации адаптация азартные алкоголем алкоголь алкоголя апатия атаки аэрофобия баланс
безопасности безопасность беременность бесплодие беспомощность бессмысленность бессонница близкими
близких близкого близости близость болезни болезнь боль брак будущего будущее будущем буллинг быт вес
вечерние взросление вина вины внешность внимание внимания воды вождения возражения возраста воспитание
вредные времени выбор выбора выбором выгорание выгорания высота высоты выступлений выступления
выученная газлайтинг гигиена гиперопека гнев горе границ границами границы давление давления денег
деньгами деньги депрессивное детей дети детьми дня доверие доверия долги дом дома домашнего домашнее
домашние дорога досуг другими дружба дружбе друзья еда еде едой еды животного животное животные
животных жизненные жизни жизнь жильё забота зависимости зависимость зависть задач запрос затраты звуки
звуков здоровье злости злость игра играм игры избегание измена изучение интерес интереса истощение
карьера кибербуллинг климата коллегами контроль контроля конфликт конфликтов концентрация кошмары
кризис крик критики курение курения лифтов личная личные личный любовь людей материнское медитация
межличностные мотивация мысли навязчивость навязчивые нагрузки напряжение нарушений насекомых насилие
настроение настроения недоверие недосып нежелательная незапланированная неопределённость
нерешительность неудачи неудовлетворённость нехватка нужности обида обман обмана общение общении
общения одиночества одиночестве одиночество одиночный одобрения опасения опора опоры ориентация
оскорбления осуждения отвержения ответственности отдых отдыха отказ отказа отказать отказов отношений
отношения отношениям ошибки память паника панические партнёра партнёрами партнёром пауков перегрузка
переедание переезд переживание переживания пережить перемен перемены перепады перфекционизм питание
питанием питомец питомца питомцев питомцем питомцы пищевое пищевые планирование планов планы поведение
поддержка поддержки подростками поиск покупок полёта полётов полёты помощи помощь потери потеря
потерянность потребности привычек привычками привычки привязанности привязанность принятие притяжение
проблемы прокрастинации прокрастинация профессиональная профессиональное профессиональный
психологическое публичность публичные публичных пустота работа работой работы радость развод
раздражение раздражения раздражительность разлука разрыв распорядок расставание расставания
расстройство ребёнка ревность режим режима релокация ресурсов решения родителей родительское
родительства родительство родителями родов роды романтические самовыражение самозванца самоконтроль
самокритика самооценка самопознание саморазвитие самореализации самореализация самосаботаж
самостоятельности самостоятельность самочувствие самочувствия себя секс сексуальное сексуальность
семейные семьи семья сенсорная сепарация сети сеть сил синдром скука смерти смерть смысл смысла сна
сновидения сны собак собеседований созависимость сомнения состояние социальная социальные спорт спорта
спортом сравнение сравнения среднего старение старения старость старта страх страха страхи стресс стыд
стыда стыдно сцены творчества творчество тела тело темнота темноты тоска травля травма травмы тревога
тревожные трудности трудоустройство успеваемости усталости усталость утомление утомляемость утрата
утраты утренние уход учёба учёбой учёбы финансовая фобия хобби хроническая целей ценностей ценности
чтение чтению чувствительность чувство шум экзаменов экзамены экологическая экономия эмиграции
эмиграция эмоции эмоций эмоциональная эмоциональное эмоциональные языков`.split(/\s+/u);
const links = new Set(["в","с","на","из","и","за","от","о","к","по","без","при","для"]);
const spelling = new Map(concepts.map(word => [normalize(word),word]));
async function abstractNouns() {
  const file = path.join(process.cwd(),"node_modules","dictionary-ru","index.dic");
  const words = new Set<string>();
  for (const line of (await readFile(file,"utf8")).split(/\r?\n/u)) {
    const word = line.split("/",1)[0];
    if (/^[а-яё]{3,}(?:ность|ствие|ация|ство)$/u.test(word))
      words.add(normalize(word));
  }
  return words;
}
let lexicon: ReturnType<typeof abstractNouns> | undefined;
async function generalLabels(candidates: string[], text: string) {
  const accepted: string[] = [];
  const source = normalize(text.toLowerCase());
  const sensitive = /парол|логин|называется|имя|зовут|фамили|адрес|никнейм|пос[её]лок|город|деревн|улиц|фирм|компани[яию]|[«»"@]/iu.test(text);
  for (const label of candidates) {
    if (/парол|логин|никнейм|фамили|адрес/iu.test(text) || (sensitive && source.includes(normalize(label)))) continue;
    const parts = label.split(" ").map(w=>spelling.get(normalize(w)) ?? w);
    if (parts.filter(word=>!links.has(word)).length <= 3 && parts.every((word,i) =>
      spelling.has(normalize(word)) || (i>0 && i<parts.length-1 && links.has(word)))) {
      accepted.push(parts.join(" "));
      continue;
    }
    // No unfamiliar proper nouns, quoted details or arbitrary combinations.
    if (parts.length !== 1 || sensitive || /^(?:дегенерац|деградац|госпитализац|интоксикац|галлюцинац|диссоциац|дебильност|отсталост|суицидальност)/u.test(label) || source.includes(normalize(label)) ||
        !/(?:ность|ствие|ация|ство)$/u.test(label)) continue;
    if ((await (lexicon ??= abstractNouns())).has(normalize(label))) accepted.push(label);
  }
  return accepted;
}

export async function firstRequestTopics(text: string, answer: unknown): Promise<RequestTopic[]> {
  const items = Array.isArray(answer) ? answer.slice(0,3) : [];
  const labels = items.filter((v): v is string => typeof v === "string" && v.length <= 44)
    .map(v=>v.trim().toLowerCase().replace(/ +/gu," "));
  const codes = labels.map(v=>aliases.get(normalize(v))).filter((v):v is Topic=>!!v);
  if (keyboardMash(text,codes.includes("noise"))) return ["noise"];
  if (!Array.isArray(answer)) return fallbackTopics(text);
  if (!items.length) return ["unknown"];
  const result = new Set<RequestTopic>(codes.filter(c=>c!=="unknown" && c!=="test" && c!=="noise"));
  const fresh = labels.filter(label => !aliases.has(normalize(label)));
  const extra = fresh.filter(label => isRequestTopic("new:"+label));
  if (extra.length < fresh.length) result.add("unlisted");
  try {
    const accepted = await generalLabels(extra,text);
    for (const label of accepted) result.add(`new:${label}`);
    if (accepted.length < extra.length) result.add("unlisted");
  } catch {
    // A missing dictionary must never delay delivery with an exception or expose raw labels.
    lexicon = undefined;
    result.add("unlisted");
  }
  if (codes.includes("test")) return ["test"];
  if (result.size) return [...result];
  if (codes.includes("unknown")) return ["unknown"];
  return codes.includes("noise") ? fallbackTopics(text) : ["unlisted"];
}
