import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { rankCardIds, semanticCardScores } from "./companion-card-search";
import examples from "./companion-search-examples.json";
import variants from "./companion-search-paraphrases.json";

test("mean and cosine ranks share the same context gate and weight", () => {
  const whole = new Map([
    ["perinatal-support", 0.94], ["judgment", 0.9], ["waiting-news", 0.86], ["mi-focus", 0.82],
  ]);
  const norms = new Map([
    ["perinatal-support", 0.95], ["judgment", 1], ["waiting-news", 0.87], ["mi-focus", 0.88],
  ]);
  const rank = (scores: Parameters<typeof rankCardIds>[3]) => rankCardIds("абвг", "", new Set(), scores);
  assert.deepEqual(rank(whole), ["judgment", "waiting-news", "mi-focus"]);
  assert.deepEqual(rank({ whole, norms, parts: [] }), ["waiting-news", "judgment", "mi-focus"]);
});

const sensitiveCases = [
  ["gambling-harm", "Накануне матча опять полез к букмекеру, боюсь проиграть остаток зарплаты."],
  ["gambling-harm", "Уже дважды проигрывал в казино и опять лезу за деньгами."],
  ["belongings-shared-space", "Каждую простыню жалко выкинуть, на кровати из-за вещей уже не поспать."],
  ["belongings-shared-space", "Соседка завалила нашу кухню коробками до потолка, не даёт их убирать."],
  ["feeling-unreal", "Узнаю свой подъезд, только всё вокруг словно ненастоящее. Пугает это ощущение."],
  ["feeling-unreal", "Иду по улице и как будто вижу себя со стороны. Немного страшно."],
  ["parent-contact-boundary", "Мама зовёт в гости после семи лет молчания, а мне бы хватило редких звонков."],
  ["parent-contact-boundary", "Отец оборвал со мной связь ещё в школе, а теперь просит встречи. Мне уже 29, что решать?"],
] as const;

test("sensitive topics need a domain cue even with a strong semantic score", () => {
  const scores = new Map(sensitiveCases.map(([id]) => [id, 1]));
  for (const [id, text] of sensitiveCases) {
    assert.ok(rankCardIds(text, "", new Set()).slice(0, 7).includes(id), text);
  }
  const generic = rankCardIds("Тревожно и стыдно, как теперь быть?", "", new Set(), scores);
  for (const id of scores.keys()) assert.ok(!generic.includes(id), id);
});

test("context gate admits every indexed example for the new protocols", () => {
  for (const id of new Set(sensitiveCases.map(([id]) => id))) {
    for (const text of [examples[id], ...variants[id]]) {
      const ranked = rankCardIds(text, "", new Set(), new Map([[id, 1]]));
      assert.ok(ranked.slice(0, 24).includes(id), id + ": " + text);
    }
  }
});

test("local index covers both sides of shared space and indirect descriptions of distress",
  { skip: !existsSync(".diary-model/card-index.json") }, async () => {
    for (const [id, text] of sensitiveCases) {
      const scores = await semanticCardScores(text);
      assert.ok(scores.whole.has(id), "Missing index entry for " + id);
      assert.ok(rankCardIds(text, "", new Set(), scores).slice(0, 7).includes(id), text);
    }
  });

// Fresh synthetic contrasts with overlapping vocabulary. Each group of IDs
// is one need. These are retrieval checks, not instructions to start a method.
type Probe = [string, string[], ...string[][]];
const singles: Probe[] = [
  ["В салоне торопят дать ответ прямо сейчас, говорят, завтра такой цены уже не будет.", ["pressure-immediate-answer"]],
  ["Уже заплатила за полгода в салоне, поэтому продолжаю ходить, хотя давно хочу бросить.", ["decision-sunk-cost"]],
  ["После инсульта у мужа весь уход на мне, я без сил и мечтаю о передышке.", ["care-load"]],
  ["Муж обещал забрать заказ, забыл, и мне пришлось ехать за ним через весь город.", ["broken-promise"]],
  ["Только после закрытия студии узнала о долгах. И всё же корю себя, что не догадалась раньше.", ["cbt-hindsight"]],
  ["Другому я бы простил ошибку в смете студии, а себе такого не прощу.", ["cbt-double-standard"]],
  ["Пока не начали уговаривать, хотела попробовать йогу. Теперь мне хочется сделать наоборот.", ["mi-advice-pushback"]],
  ["Йога, ссора с отцом и аврал на работе смешались в голове. С чего нам начать разговор?", ["mi-focus"]],
];
const paired: Probe[] = [
  ["Как попросить соседку сделать музыку потише, какими словами? Ещё я третью ночь просыпаюсь в пять утра и не могу снова заснуть.", ["wording"], ["sleep-night-waking"]],
  ["Тревожно ждать результатов конкурса до пятницы. И зачем я открываю расписание каждые пять минут, если успокаиваюсь ненадолго?", ["waiting-news"], ["cbt-reassurance-loop"]],
  ["Я завидую тому, как коллега легко меняет работу. А ещё хочу порепетировать отказ, сыграешь директора?", ["work-envy-specific-want"], ["cbt-role-rehearsal"]],
  ["После увольнения не знаю, чем платить за жильё. А ещё скучаю по бывшему, всё представляю нашу случайную встречу.", ["money-uncertainty"], ["breakup-imagined-response", "missing-someone"]],
];

// Less explicit wording is a separate stress test. Record partial matches
// so that finding only the easy half of a pair never counts as finding both.
const indirect: Probe[] = [
  ["Риелтор уже зовёт следующих на просмотр, а я ещё даже не открывала бумаги. Бронировать или всё-таки взять паузу?", ["pressure-immediate-answer"]],
  ["Пять лет отдала флейте. Как же я её теперь брошу, когда столько позади?", ["decision-sunk-cost"]],
  ["У дочки ветрянка, третью ночь сижу у кровати. Как бы мне хоть ненадолго выйти из дома одной?", ["care-load"]],
  ["Вместо бабушки побежала сама из офиса за дочкой, хотя мы с ней ещё вчера всё обговорили. Даже не позвонила!", ["broken-promise"]],
  ["Смотрю на руины дачи и злюсь на себя. Почему весной по той крошечной щели я не поняла, что стена рухнет?", ["cbt-hindsight"]],
  ["Промах напарника мне кажется мелочью, а когда промахиваюсь я, это сразу катастрофа.", ["cbt-double-standard"]],
  ["Сначала мне даже нравилась мысль про переезд. Послушал, как родня в один голос за, и аж отвернуло.", ["mi-advice-pushback"]],
  ["На душе и шеф, и двойки сына, и мамин юбилей. Что бы вынести за скобки и обсудить отдельно?", ["mi-focus"]],
  ["Сижу караулю письмо от издателя, до четверга как до луны. А ещё по ночам в три глаза открываются до самого рассвета.", ["waiting-news"], ["sleep-night-waking"]],
  ["Увидела в ленте подругу на яхте, кольнуло, хотя я и плавать боюсь. А ещё давай ты сыграешь продавца, а я попробую попросить возврат.", ["work-envy-specific-want"], ["cbt-role-rehearsal"]],
  ["Не знаю, наскребём ли на коммуналку. А вчера достала из шкафа мамино пальто и расплакалась, полгода без неё.", ["money-uncertainty"], ["grief-ordinary-moment", "loss-memory"]],
  ["Завтра читать доклад перед однокурсниками, страшно услышать смешки. Ещё нужно написать старосте, что приду позже, набросаешь пару строк?", ["judgment", "anticipation"], ["wording"]],
];

for (const [label, probes, minimum, minimumAny] of [
  ["single", singles, 6, 6],
  ["both", paired, 2, 4],
  ["indirect", indirect, 2, 6],
] as const) {
  test("shortlist contrasts — " + label, { skip: !existsSync(".diary-model/card-index.json") }, async t => {
    let hits = 0, any = 0;
    for (const [text, ...needs] of probes) {
      const scores = await semanticCardScores(text);
      assert.ok(scores.whole.size);
      const top = rankCardIds(text, "", new Set(), scores).slice(0, 7);
      const missing = needs.filter(options => !options.some(id => top.includes(id)));
      if (missing.length < needs.length) any++;
      if (!missing.length) hits++;
      else t.diagnostic("Missed " + missing.join(" + ") + " for " + text);
    }
    t.diagnostic(`Top 7 — all ${hits}/${probes.length}, any ${any}/${probes.length}`);
    assert.ok(any >= minimumAny);
    assert.ok(hits >= minimum);
  });
}
