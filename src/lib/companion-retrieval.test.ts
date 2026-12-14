import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { rankCardIds, semanticCardScores } from "./companion-card-search";

// Independently worded retrieval checks, not examples for the planner or expected answers.
const cases: [string, string[]][] = [
  [
    "Вторую неделю просыпаюсь в четыре, потом лежу до будильника",
    [
      "sleep-night-waking",
      "sleep-duration-recovery"
    ]
  ],
  [
    "К вечеру обнаруживаю, что с утра был один кофе, и сил на учёбу нет",
    [
      "food-energy-shortfall",
      "fatigue-recent-load"
    ]
  ],
  [
    "Я уже столько денег отдала за курс, что глупо бросать, хотя он мне совсем не нужен",
    [
      "decision-sunk-cost"
    ]
  ],
  [
    "Через пару минут после проверки снова лезу смотреть, на месте ли билеты. Ненадолго успокаиваюсь",
    [
      "cbt-reassurance-loop"
    ]
  ],
  [
    "После похорон открыла его шкаф, там до сих пор висит любимый шарф",
    [
      "loss-memory",
      "grief-ordinary-moment"
    ]
  ],
  [
    "Обидела напарницу, огрызнулась ни с того ни с сего. Хочу научиться замечать момент перед тем, как сорвусь",
    [
      "dbt-anger-chain",
      "conflict-repair"
    ]
  ],
  [
    "Если бы сосед опоздал, я бы отнеслась с пониманием. Себе опоздания простить не могу",
    [
      "cbt-double-standard"
    ]
  ],
  [
    "Почти год как разошлись, а всё репетирую, что бы сказала, если бы встретились",
    [
      "breakup-imagined-response",
      "missing-someone"
    ]
  ],
  [
    "Когда открываю таблицу, теряюсь, не знаю с чего начать и иду наводить порядок",
    [
      "stuck-start",
      "act-habit-function"
    ]
  ],
  [
    "Через месяц придётся съехать, пока не понимаю, чем заплачу за другую квартиру",
    [
      "money-uncertainty",
      "cbt-actual-problem"
    ]
  ],
  [
    "Тренер был прав насчёт техники. Но можно ведь было объяснить спокойно, без издёвки",
    [
      "work-feedback-content-and-tone",
      "hurt"
    ]
  ],
  [
    "Близкие люди вокруг меня есть, но поговорить по душам вообще не с кем",
    [
      "lonely-company"
    ]
  ],
  [
    "Мне предлагают скидку, только надо подписать договор прямо сейчас, а я не готов",
    [
      "pressure-immediate-answer"
    ]
  ],
  [
    "Меня сократили в пятницу. Сегодня понедельник и я вообще не представляю, как дальше жить без работы",
    [
      "new-path-after-layoff",
      "changed-life"
    ]
  ],
  [
    "Столько собирались переехать в столицу, а теперь я счастлива и тоскую по нашему двору одновременно",
    [
      "new-path-joy-and-grief",
      "mixed-feelings-own-words"
    ]
  ],
  [
    "Вернулась из магазина с медалью за лучший сыр! до сих пор танцую по кухне",
    [
      "quiet-good-news",
      "act-savour"
    ]
  ]
];

test("paired wording can help without the encoder, only within the current message", () => {
  const mixed = (text: string, previous = "") =>
    rankCardIds(text, previous, new Set()).slice(0, 7).includes("mixed-feelings-own-words");
  assert.ok(mixed("Горжусь и тоскую"));
  assert.ok(!mixed("Тоскую", "Горжусь"));
  assert.ok(!mixed("Не горжусь и тоскую"));
  assert.ok(!mixed("Она написала «горжусь», а я тоскую"));
  assert.ok(!mixed("Грусть и тоска"));
});

test("search variants cover each searchable card once and contain no evaluation lines", () => {
  const variants: Record<string, string[]> = JSON.parse(readFileSync("src/lib/companion-search-paraphrases.json","utf8"));
  const originals = JSON.parse(readFileSync("src/lib/companion-search-examples.json","utf8"));
  assert.deepEqual(Object.keys(variants).sort(),Object.keys(originals).sort());
  const checks = new Set([...cases,...Object.values(fixtures).flat()].map(([text]) => text.trim().toLowerCase()));
  for (const lines of Object.values(variants)) {
    assert.equal(lines.length,4);
    assert.equal(new Set(lines).size,4);
    assert.ok(lines.every(line => line.trim() && !checks.has(line.trim().toLowerCase())));
  }
});

test("part candidates cannot displace the lead or an active card, duplicate a result or bypass context", () => {
  const whole = new Map([["judgment",1],["waiting-news",0.9],["mi-focus",0.8],["loss-memory",0.7]]);
  const parts = [{text:"абвг",scores:new Map([["perinatal-support",1],["work-capacity",0.8]])},
    {text:"деёж",scores:new Map([["work-capacity",0.8],["cbt-evidence",0.7]])}];
  const text = "абвг. деёж";
  const active = new Set(["loss-memory"]);
  const ranked = rankCardIds(text,"",active,{whole,parts});
  assert.deepEqual(ranked.slice(0,3),rankCardIds(text,"",active,whole).slice(0,3));
  assert.equal(new Set(ranked).size,ranked.length);
  assert.ok(ranked.slice(0,7).includes("loss-memory"));
  assert.ok(ranked.slice(0,7).includes("work-capacity"));
  assert.ok(!ranked.includes("perinatal-support"));
});

// The first six entries of the 14 December audit cover mixed feelings.
// Each list of alternatives after the text represents a separate need.
type RetrievalCase = [string, string[], ...string[][]];
const fixtures: Record<"audit" | "additional" | "dual", RetrievalCase[]> = JSON.parse(
  readFileSync("scripts/fixtures/companion-retrieval.json", "utf8"),
);
const suites: [string, RetrievalCase[], number][] = [
  ["original", cases, 14],
  ["audit", fixtures.audit, 44],
  ["additional", fixtures.additional, 14],
  ["both needs", fixtures.dual, 5],
];

for (const [name, rows, minimum] of suites) {
  test("shortlist recall on unseen phrasings — " + name, {
    skip: !existsSync(".diary-model/card-index.json") && "prepare the local model with --download",
  }, async t => {
    let hits = 0, lexical = 0;
    for (const [index, [text, ...needs]] of rows.entries()) {
      const scores = await semanticCardScores(text);
      assert.ok(scores.whole.size >= 151);
      const matches = (ranked: string[]) => needs.every(ids => ids.some(id => ranked.slice(0, 7).includes(id)));
      if (matches(rankCardIds(text, "", new Set()))) lexical++;
      const ranked = rankCardIds(text, "", new Set(), scores);
      const found = matches(ranked);
      if (found) hits++;
      else t.diagnostic("Missed " + needs.join(" + ") + ", top result " + ranked[0]);
      if (rows === fixtures.audit && index < 6) assert.ok(found, text);
    }
    t.diagnostic("Top 7 of " + rows.length + " — hybrid " + hits + ", lexical " + lexical);
    assert.ok(hits >= minimum, "shortlist recall dropped on " + name);
  });
}
