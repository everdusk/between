import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appendBacklogItem,
  backlogContext,
  backlogPassages,
  buildRuleBacklog,
  buildRuleBrief,
  fillBacklog,
  mergeBacklog,
  parseModelBacklog,
} from "./brief";
import {
  localeFromTelegram,
  resolveAppGreetingLocale,
  resolveBotLocale,
  resolveGreetingLocale,
} from "./i18n";
import { reviewLoginFromEnv } from "./web-account";
import { catalogsShareKeys, countPhrase, feelingLabel, formatPremiumStatus, translate } from "./messages";
import { pollText } from "./digest";
import { moodCheckinReply } from "./mood-checkin";
import { blockedTelegramUser, feelingKeyboard, isBotCommand, parseFeelingCallback } from "./telegram-bot";
import { buildWeekSpectrum, spectrumHeadline } from "./spectrum";
import { digestAction, duePoll } from "./digest";
import { applyJournalWrite, mergeStores } from "./journal-api";
import { normalizeStore } from "./migrate";
import { addManualTheme } from "./themes";
import { nextWeeklyOccurrence, previousWeeklyOccurrence, sessionPlanStamp } from "./session-plan";
import {
  applyThemePass,
  parseModelThemes,
  shownEntryTags,
  suggestTags,
  themeContext,
  themeContextChunks,
} from "./tags";
import type { ThemeParams } from "@twa-dev/types";
import {
  applyDevicePerformance,
  applyTelegramSafeArea,
  applyTelegramTheme,
  keptBottomInset,
  keyboardObscuresViewport,
  panelColor,
  performanceClassFromUserAgent,
  readVisualViewport,
  resetDeviceSafeBottom,
  isTelegramLaunchHash,
  schemeFromColor,
  telegramChromeColor,
} from "./telegram";
import { sheetShouldDismiss } from "./sheet";
import {
  aitunnelKeyProblem,
  briefSystemPrompt,
  modelBudget,
  textAfterModelFailure,
  normalizeAitunnelKey,
  resolveAitunnelModel,
  resolveGroqModel,
  textFromChatMessage,
  textFromGeminiParts,
} from "../app/api/brief/route";
import { formatDayLabel, formatMonthTitle, monthCells, shiftMonth } from "./dates";
import { buildPeriodSummary, entryInWindow, therapyWindow } from "./session-summary";
import { emptyStore, type JournalEntry, type SessionNote, type SessionPlan } from "./types";
import {
  VOICE_DAILY_LIMIT,
  transcriptFromResponse,
  voiceFileName,
  voiceNoteBody,
  voiceReplyPreview,
} from "./voice";
import {
  applyWhitelistGrant,
  daysPhrase,
  describeWeekAccess,
  isWeekAccessExempt,
  absorbWeekPremium,
  emptyWeekAccess,
  grantWeekPaidUntil,
  mergeWeekAccess,
  markWeekIntroSeen,
  normalizeWeekAccess,
  openWeekAccess,
  paidUntilForPlan,
  planDays,
  planFromPayload,
  WEEK_PLAN_PAYLOAD,
  settledStarPlan,
  starsChargeAccepted,
  rubPriceFromEnv,
  starPriceFromEnv,
  TRIAL_MS,
  canPreviewPaywall,
  voiceNotesOpen,
  whitelistSpan,
} from "./week-access";

function note(partial: Partial<JournalEntry> & Pick<JournalEntry, "id" | "body">): JournalEntry {
  return {
    date: "2026-10-09",
    createdAt: "2026-10-09T10:00:00.000Z",
    updatedAt: "2026-10-09T10:00:00.000Z",
    feelings: [],
    tags: [],
    source: "app",
    ...partial,
  };
}

describe("migrate", () => {
  it("turns the old scale and the bot tag into feelings and a source", () => {
    const store = normalizeStore({
      version: 1,
      entries: [
        {
          id: "1",
          date: "2026-10-01",
          mood: 1,
          body: "день",
          tags: ["бот", "мама"],
          updatedAt: "2026-10-01T10:00:00.000Z",
        },
        {
          id: "2",
          date: "2026-10-02",
          mood: 5,
          body: "легче",
          tags: [],
          updatedAt: "2026-10-02T10:00:00.000Z",
        },
      ],
      sessions: [],
      weekPreps: [],
    });
    assert.ok(store);
    assert.equal(store.version, 2);
    assert.deepEqual(store.entries[0].feelings, ["тяжело"]);
    assert.deepEqual(store.entries[0].tags, ["мама"]);
    assert.equal(store.entries[0].source, "bot");
    assert.deepEqual(store.entries[1].feelings, ["радость"]);
    assert.equal(store.entries[1].source, "app");
    assert.equal(store.notify.moodPolls, true);
  });

  it("keeps every chosen weekday and its own time", () => {
    const store = normalizeStore({
      version: 2,
      entries: [],
      sessions: [],
      weekPreps: [],
      sessionPlan: {
        mode: "weekly",
        date: "",
        time: "17:00",
        weekday: 3,
        slots: [
          { weekday: 3, time: "17:00" },
          { weekday: 0, time: "10:00" },
          { weekday: 3, time: "nope" },
          { weekday: 9, time: "12:00" },
        ],
        updatedAt: "2026-10-08T00:00:00.000Z",
      },
    });
    assert.deepEqual(store?.sessionPlan?.slots, [
      { weekday: 0, time: "10:00" },
      { weekday: 3, time: "17:00" },
    ]);
    assert.equal(store?.sessionPlan?.time, "10:00");
    assert.equal(store?.sessionPlan?.weekday, 0);
  });
});

describe("merge", () => {
  it("keeps two notes on the same day", () => {
    const left = emptyStore();
    left.entries = [note({ id: "a", body: "утро" })];
    const right = emptyStore();
    right.entries = [note({ id: "b", body: "вечер", createdAt: "2026-10-09T18:00:00.000Z" })];
    const merged = mergeStores(left, right);
    assert.equal(merged.entries.length, 2);
  });

  it("keeps a bot note an empty snapshot never saw", () => {
    const current = emptyStore();
    current.entries = [note({ id: "bot", body: "день рождения" })];
    const incoming = emptyStore();
    const merged = applyJournalWrite(current, incoming);
    assert.equal(merged.entries.length, 1);
    assert.equal(merged.entries[0]?.body, "день рождения");
  });

  it("keeps topics, outcomes and links across therapy switches and stale cloud writes", () => {
    let store = emptyStore();
    const day = "2026-11-21";
    store.themes = Array.from({length: 45}, (_, i) => ({
      ...addManualTheme([], "Topic " + i, day)[0],
      list: i % 2 ? "therapy" : "personal",
      ...(i % 3 === 0 ? { status: "discussed" as const, outcome: "Pause before answering" } : {}),
    }));
    store.themeLinks = Array.from({length: 405}, (_, i) => ({
      themeId: store.themes[i % 45].id, entryId: "note-" + i, confidence: 1,
    }));
    const {themes, themeLinks} = store;
    for (const [i, therapy] of [true, false, true].entries()) {
      const profile = {name: "Test", therapy, updatedAt: day + "T12:00:0" + i + "Z"};
      const saved = normalizeStore(JSON.parse(JSON.stringify({...store, profile})))!;
      store = applyJournalWrite(saved, store);
      assert.equal(store.profile?.therapy, therapy);
      assert.deepEqual(store.themes.map(t => [t.id, t.list, t.status, t.outcome]), themes.map(t => [t.id, t.list, t.status, t.outcome]));
      assert.deepEqual(store.themeLinks, themeLinks);
    }
  });

  it("drops only the note the person deleted", () => {
    const current = emptyStore();
    current.entries = [
      note({ id: "keep", body: "бот" }),
      note({ id: "gone", body: "удалить" }),
    ];
    const incoming = emptyStore();
    incoming.entries = [note({ id: "keep", body: "бот" })];
    const merged = applyJournalWrite(current, incoming, ["gone"]);
    assert.deepEqual(
      merged.entries.map((entry) => entry.id),
      ["keep"],
    );
    assert.deepEqual(merged.droppedEntryIds, ["gone"]);
  });

  it("does not bring a deleted note back from an older copy", () => {
    const remote = emptyStore();
    remote.entries = [note({ id: "gone", body: "удалено" }), note({ id: "keep", body: "жива" })];
    const local = emptyStore();
    local.droppedEntryIds = ["gone"];
    const merged = mergeStores(local, remote);
    assert.deepEqual(
      merged.entries.map((entry) => entry.id),
      ["keep"],
    );
    const again = applyJournalWrite(remote, merged);
    assert.deepEqual(again.entries.map((entry) => entry.id), ["keep"]);
    assert.deepEqual(again.droppedEntryIds, ["gone"]);
  });

  it("keeps talk notes when a newer week only carries the pattern", () => {
    const older = emptyStore();
    older.weekPreps = [
      { weekKey: "2026-W40", talkNotes: "important", updatedAt: "2026-10-01T00:00:00.000Z" },
    ];
    const newer = emptyStore();
    newer.weekPreps = [
      {
        weekKey: "2026-W40",
        talkNotes: "",
        updatedAt: "2026-10-02T00:00:00.000Z",
        patternText: "pattern",
      },
    ];
    const merged = mergeStores(older, newer);
    assert.equal(merged.weekPreps[0]?.talkNotes, "important");
    assert.equal(merged.weekPreps[0]?.patternText, "pattern");
  });
});

describe("tags", () => {
  it("does not turn a meal, a parent, or a place into a tag", () => {
    assert.deepEqual(suggestTags("Говорила с мамой про работу, опять бессонница"), []);
    assert.deepEqual(suggestTags("просто другой день"), []);
    assert.deepEqual(suggestTags("бот"), []);
    assert.deepEqual(suggestTags("вкусно поела и радуюсь"), []);
    assert.deepEqual(suggestTags("пропал аппетит, вчера переела"), []);
  });

  it("keeps a handwritten line and drops a meal label when themes are read", () => {
    const entry = note({
      id: "1",
      body: "вкусно поела, а вечером стыдно перед мамой",
      tags: ["еда", "дом", "отношения", "илья"],
      updatedAt: "2026-10-16T10:00:00.000Z",
    });
    const next = applyThemePass(entry, ["стыд", "еда", "семья", "нет такой"]);
    assert.deepEqual(next.tags, ["стыд", "семья", "илья"]);
    assert.deepEqual(next.autoThemes, ["стыд", "семья"]);
    assert.deepEqual(next.userTags, ["илья"]);
    assert.equal(next.updatedAt, entry.updatedAt);
    assert.deepEqual(shownEntryTags(entry), ["отношения", "илья"]);
  });

  it("leaves a theme the person removed", () => {
    const entry = note({
      id: "1",
      body: "стыдно",
      tags: ["илья"],
      userTags: ["стыд"],
      themeHidden: ["тело"],
    });
    const next = applyThemePass(entry, ["тело", "стыд"]);
    assert.deepEqual(next.autoThemes, ["стыд"]);
    assert.deepEqual(next.tags, ["стыд"]);
    assert.deepEqual(next.themeHidden, ["тело"]);
  });

  it("reads themes from the model and ignores a meal label", () => {
    assert.deepEqual(
      parseModelThemes('```json\n[{"id":"a","themes":["еда","детство","детство"]},{"id":"b","themes":[]}]\n```'),
      [
        { id: "a", themes: ["детство"] },
        { id: "b", themes: [] },
      ],
    );
    assert.equal(parseModelThemes("не json"), null);
    assert.deepEqual(parseModelThemes("[]"), []);
  });

  it("sends the note text and not its old tags", () => {
    const text = themeContext([
      note({
        id: "meal",
        body: "вкусно поела и радуюсь",
        tags: ["еда", "дом"],
        feelings: ["радость"],
      }),
      note({
        id: "dream",
        date: "2026-10-19",
        body: "снилось детство и квартира родителей",
        tags: ["дом"],
      }),
    ]);
    assert.match(text, /id: meal/);
    assert.match(text, /вкусно поела и радуюсь/);
    assert.match(text, /id: dream/);
    assert.match(text, /снилось детство/);
    assert.equal(text.includes("еда"), false);
    assert.equal(text.includes("дом"), false);
  });

  it("sends every note in the week, split when the text is long", () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      note({
        id: `n${index}`,
        date: `2026-10-${String(index + 1).padStart(2, "0")}`,
        body: `запись ${index} ${"слово ".repeat(80)}`,
      }),
    );
    const chunks = themeContextChunks(entries);
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) assert.ok(chunk.length <= 3500);
    const joined = chunks.join("\n");
    for (const entry of entries) assert.match(joined, new RegExp(`id: ${entry.id}`));
  });
});

describe("brief", () => {
  it("counts feelings and repeats a theme from last week", () => {
    const text = buildRuleBrief({
      weekEntries: [
        note({
          id: "1",
          body: "Снова мама и дедлайн на работе",
          feelings: ["тревожно", "тревожно"],
          tags: ["семья", "работа"],
        }),
      ],
      prevEntries: [
        note({
          id: "0",
          date: "2026-10-02",
          body: "мама",
          feelings: ["тревожно"],
          tags: ["семья"],
        }),
      ],
      talkNotes: "про дедлайн",
    });
    assert.match(text, /тревожно — 2/);
    assert.match(text, /С прошлой недели повторяется: семья/);
    assert.match(text, /про дедлайн/);
    assert.match(text, /Записи:\n/);
    assert.match(text, /Снова мама и дедлайн на работе/);
  });

  it("keeps today's notes when an older note already has the tag", () => {
    const text = buildRuleBrief({
      weekEntries: [
        note({
          id: "old",
          date: "2026-10-08",
          body: "[19:05] старая запись про маму",
          tags: ["мама"],
        }),
        note({
          id: "today",
          date: "2026-10-09",
          createdAt: "2026-10-09T16:00:00.000Z",
          body: "обида на подругу",
          tags: [],
        }),
      ],
      prevEntries: [],
      talkNotes: "",
      todayKey: "2026-10-09",
    });
    assert.match(text, /старая запись про маму/);
    assert.match(text, /сегодня: обида на подругу/);
    assert.doesNotMatch(text, /пока пустое/);
  });
});

describe("backlog", () => {
  it("puts a carried theme, a repeated heavy feeling, and a talk line first", () => {
    const items = buildRuleBacklog({
      weekEntries: [
        note({
          id: "1",
          body: "Снова мама и дедлайн на работе",
          feelings: ["тревожно"],
          tags: ["мама", "работа"],
        }),
        note({
          id: "2",
          date: "2026-10-10",
          body: "опять не сплю",
          feelings: ["тревожно", "радость"],
          tags: ["работа"],
        }),
      ],
      prevEntries: [
        note({
          id: "0",
          date: "2026-10-02",
          body: "мама",
          tags: ["мама"],
        }),
      ],
      talkNotes: "про дедлайн",
    });
    assert.deepEqual(
      items.map((item) => `${item.priority}:${item.text}`),
      [
        "high:про дедлайн",
        `high:${formatDayLabel("2026-10-10")}: опять не сплю`,
        `high:${formatDayLabel("2026-10-09")}: Снова мама и дедлайн на работе`,
      ],
    );
    assert.equal(items.some((item) => item.text.includes("радость")), false);
    assert.equal(items.some((item) => /— \d+$/.test(item.text)), false);
  });

  it("leaves a joyful meal off the list and keeps a hard episode", () => {
    const items = buildRuleBacklog({
      weekEntries: [
        note({
          id: "meal",
          body: "вкусно поела и радуюсь",
          feelings: ["радость"],
          tags: ["еда"],
        }),
        note({
          id: "meal2",
          date: "2026-10-10",
          body: "еще раз вкусно поела",
          feelings: ["радость"],
          tags: ["еда"],
        }),
        note({
          id: "hard",
          body: "стыдно, что переела за ужином",
          feelings: ["стыд"],
          tags: ["еда"],
        }),
      ],
      prevEntries: [],
      talkNotes: "",
    });
    assert.deepEqual(
      items.map((item) => item.text),
      [`${formatDayLabel("2026-10-09")}: стыдно, что переела за ужином`],
    );
    assert.equal(items[0].priority, "mid");
  });

  it("strips a json fence and drops a bad priority", () => {
    const parsed = parseModelBacklog(
      '```json\n[{"text":"разговор с мамой","priority":"mid"},{"text":"мимо","priority":"urgent"}]\n```',
    );
    assert.deepEqual(parsed, [{ text: "разговор с мамой", priority: "mid" }]);
    assert.deepEqual(parseModelBacklog("[]"), []);
    assert.equal(parseModelBacklog("не список"), null);
    assert.deepEqual(parseModelBacklog('[{"text":"мимо","priority":"urgent"}]'), []);
    assert.deepEqual(parseModelBacklog('[{"text":"еда — 2","priority":"mid"}]'), []);
    assert.deepEqual(
      parseModelBacklog(
        '[{"text":"вкусно поела","priority":"low"},{"text":"разговор с мамой про дедлайн","priority":"mid"}]',
      ),
      [
        { text: "разговор с мамой про дедлайн", priority: "mid" },
        { text: "вкусно поела", priority: "low" },
      ],
    );
  });

  it("fills the list from notes and keeps a handwritten line and a check", () => {
    const generated = buildRuleBacklog({
      weekEntries: [
        note({
          id: "1",
          body: "опять не сплю",
          feelings: ["тревожно"],
          tags: ["сон"],
        }),
      ],
      prevEntries: [],
      talkNotes: "",
    });
    const items = fillBacklog({
      generated,
      previous: [
        { id: "u", text: "разговор с мамой", priority: "high", done: false, origin: "user" },
        { id: "a", text: generated[0].text, priority: "mid", done: true, origin: "auto" },
      ],
    });
    assert.equal(items.some((item) => item.text === "разговор с мамой" && item.origin === "user"), true);
    assert.equal(
      items.some((item) => item.text === generated[0].text && item.done && item.origin === "auto"),
      true,
    );
  });

  it("leaves a removed note out when the list rebuilds", () => {
    const generated = buildRuleBacklog({
      weekEntries: [
        note({
          id: "1",
          body: "опять не сплю",
          feelings: ["тревожно"],
          tags: ["сон"],
        }),
      ],
      prevEntries: [],
      talkNotes: "",
    });
    const items = fillBacklog({ generated, hidden: [generated[0].text] });
    assert.deepEqual(items, []);
  });

  it("keeps an older handwritten list and still adds the note", () => {
    const generated = buildRuleBacklog({
      weekEntries: [
        note({
          id: "1",
          body: "опять не сплю",
          feelings: ["тревожно"],
          tags: ["сон"],
        }),
      ],
      prevEntries: [],
      talkNotes: "",
    });
    const items = fillBacklog({
      generated,
      handwritten: true,
      previous: [{ id: "u", text: "разговор с мамой", priority: "high", done: true }],
    });
    assert.equal(
      items.some((item) => item.text === "разговор с мамой" && item.done && item.origin === "user"),
      true,
    );
    assert.equal(items.some((item) => item.origin === "auto"), true);
  });

  it("adds a line and skips a repeat", () => {
    const first = appendBacklogItem([], "про дедлайн");
    assert.equal(first?.[0].text, "про дедлайн");
    assert.equal(first?.[0].origin, "user");
    assert.equal(appendBacklogItem(first ?? [], "Про дедлайн"), null);
  });

  it("keeps a checked item when the text matches", () => {
    const merged = mergeBacklog(
      [
        { text: "Про дедлайн", priority: "high" },
        { text: "работа — 2", priority: "mid" },
      ],
      [{ text: "про дедлайн", done: true }],
    );
    assert.equal(merged[0].done, true);
    assert.equal(merged[0].priority, "high");
    assert.equal(merged[1].done, false);
  });

  it("keeps a stored checklist and drops one without a stamp", () => {
    const kept = normalizeStore({
      version: 2,
      entries: [],
      sessions: [],
      weekPreps: [
        {
          weekKey: "since:2026-10-08",
          talkNotes: "про дедлайн",
          updatedAt: "2026-10-14T00:00:00.000Z",
          briefText: "— тревожно — 2",
          briefStamp: "abc:ru",
          backlog: [
            { id: "x", text: "про дедлайн", priority: "high", done: true },
            { text: "плохо", priority: "urgent", done: true },
          ],
          backlogStamp: "b:abc:ru",
          backlogSource: "model",
        },
      ],
    });
    assert.ok(kept);
    assert.equal(kept.weekPreps[0].talkNotes, "про дедлайн");
    assert.equal(kept.weekPreps[0].briefText, "— тревожно — 2");
    assert.equal(kept.weekPreps[0].backlogSource, "model");
    assert.deepEqual(kept.weekPreps[0].backlog, [
      { id: "x", text: "про дедлайн", priority: "high", done: true },
    ]);

    const dropped = normalizeStore({
      version: 2,
      entries: [],
      sessions: [],
      weekPreps: [
        {
          weekKey: "since:2026-10-08",
          talkNotes: "",
          updatedAt: "2026-10-14T00:00:00.000Z",
          backlog: [{ id: "x", text: "про дедлайн", priority: "high", done: false }],
        },
      ],
    });
    assert.ok(dropped);
    assert.equal(dropped.weekPreps[0].backlog, undefined);

    const keptEmpty = normalizeStore({
      version: 2,
      entries: [],
      sessions: [],
      weekPreps: [
        {
          weekKey: "since:2026-10-08",
          talkNotes: "",
          updatedAt: "2026-10-14T00:00:00.000Z",
          backlog: [],
          backlogStamp: "user",
          backlogSource: "user",
        },
      ],
    });
    assert.ok(keptEmpty);
    assert.deepEqual(keptEmpty.weekPreps[0].backlog, []);
    assert.equal(keptEmpty.weekPreps[0].backlogSource, "user");

    const nothing = normalizeStore({
      version: 2,
      entries: [],
      sessions: [],
      weekPreps: [
        {
          weekKey: "since:2026-10-08",
          talkNotes: "",
          updatedAt: "2026-10-14T00:00:00.000Z",
          backlog: [],
          backlogStamp: "b3:abc:ru",
          backlogSource: "model",
        },
      ],
    });
    assert.ok(nothing);
    assert.deepEqual(nothing.weekPreps[0].backlog, []);
    assert.equal(nothing.weekPreps[0].backlogSource, "model");
  });

  it("asks the model to rank by what happened, not by trigger words", () => {
    const brief = briefSystemPrompt("ru", "brief");
    assert.equal(brief.includes("три коротких"), false);
    assert.match(brief, /датой или числом повторов/);
    const backlog = briefSystemPrompt("ru", "backlog");
    assert.match(backlog, /по тому, что произошло/);
    assert.match(backlog, /Не поднимай тему только потому/);
    assert.equal(backlog.includes("вкусно поела"), false);
    assert.match(briefSystemPrompt("en", "backlog"), /JSON/);
    const themes = briefSystemPrompt("ru", "themes");
    assert.match(themes, /не по отдельным словам/);
    assert.match(themes, /еда/);
    assert.match(themes, /самооценка/);
    assert.match(themes, /не больше трёх/);
  });

  it("sends the note text and does not rank a meal by its tag", () => {
    const text = backlogContext({
      weekEntries: [
        note({
          id: "1",
          body: "вкусно поела и весь вечер было легко",
          feelings: ["радость"],
          tags: ["еда"],
        }),
        note({
          id: "2",
          date: "2026-10-10",
          body: "Снова мама и дедлайн на работе",
          feelings: ["тревожно"],
          tags: ["мама", "работа"],
        }),
      ],
      prevEntries: [
        note({
          id: "0",
          date: "2026-10-02",
          body: "мама звонила и я молчала",
          tags: ["мама"],
        }),
      ],
      talkNotes: "про дедлайн",
      todayKey: "2026-10-10",
    });
    assert.match(text, /вкусно поела и весь вечер было легко/);
    assert.match(text, /Снова мама и дедлайн на работе/);
    assert.match(text, /мама звонила и я молчала/);
    assert.match(text, /про дедлайн/);
    assert.match(text, /только как фон/);
    assert.equal(text.includes("×"), false);
    assert.equal(text.includes("Чаще всего"), false);
    assert.equal(text.includes("Темы:"), false);

    const passages = backlogPassages({
      weekEntries: [
        note({
          id: "meal",
          body: "вкусно поела и радуюсь",
          feelings: ["радость"],
          tags: ["еда"],
        }),
        note({
          id: "meal2",
          date: "2026-10-10",
          body: "еще раз вкусно поела",
          feelings: ["радость"],
          tags: ["еда"],
        }),
        note({
          id: "hard",
          date: "2026-10-11",
          body: "стыдно, что переела за ужином",
          feelings: ["стыд"],
          tags: ["еда"],
        }),
      ],
      talkNotes: "",
    });
    assert.deepEqual(
      passages.map((item) => item.priority),
      ["mid", "mid", "mid"],
    );
    assert.match(passages.map((item) => item.text).join("\n"), /вкусно поела и радуюсь/);
    assert.match(passages.map((item) => item.text).join("\n"), /стыдно, что переела/);
  });

  it("keeps the latest note when the week is long", () => {
    const weekEntries = Array.from({ length: 20 }, (_, index) => {
      const day = String((index % 28) + 1).padStart(2, "0");
      const month = index < 10 ? "09" : "10";
      return note({
        id: `n${index}`,
        date: `2026-${month}-${day}`,
        body: `эпизод ${index} ${"слово ".repeat(40)}`,
      });
    });
    const text = backlogContext({
      weekEntries,
      prevEntries: [
        note({
          id: "old",
          date: "2026-08-01",
          body: `старый фон ${"давно ".repeat(80)}`,
        }),
      ],
      talkNotes: "",
    });
    assert.ok(text.length <= 3500);
    assert.match(text, /эпизод 19/);
    assert.equal(text.includes("эпизод 0 "), false);
    assert.equal(text.includes("старый фон"), false);
  });
});

describe("spectrum", () => {
  const days = [
    "2026-10-05",
    "2026-10-06",
    "2026-10-07",
    "2026-10-08",
    "2026-10-09",
    "2026-10-10",
    "2026-10-11",
  ];

  it("orders the week from lighter feelings toward heavier ones", () => {
    const spectrum = buildWeekSpectrum(days, [
      note({
        id: "mon",
        date: "2026-10-05",
        createdAt: "2026-10-05T08:00:00.000Z",
        body: "злость с утра",
        feelings: ["злость"],
      }),
      note({
        id: "tue",
        date: "2026-10-06",
        createdAt: "2026-10-06T09:00:00.000Z",
        body: "легче",
        feelings: ["радость", "спокойно"],
      }),
      note({
        id: "wed-am",
        date: "2026-10-07",
        createdAt: "2026-10-07T07:00:00.000Z",
        body: "утро",
        feelings: ["тревожно"],
      }),
      note({
        id: "wed-pm",
        date: "2026-10-07",
        createdAt: "2026-10-07T19:00:00.000Z",
        body: "вечер",
        feelings: ["тревожно", "усталость"],
      }),
    ]);

    assert.deepEqual(
      spectrum.shares.map((share) => share.feeling),
      ["радость", "спокойно", "усталость", "тревожно", "злость"],
    );
    assert.deepEqual(spectrum.top, ["тревожно"]);
    assert.equal(spectrumHeadline(spectrum, 4), "Чаще всего — тревожно.");
    const wednesday = spectrum.days[2];
    assert.deepEqual(
      wednesday.slices.map((slice) => slice.feelings),
      [["тревожно"], ["тревожно", "усталость"]],
    );
    assert.equal(spectrum.days[6].slices.length, 0);
  });

  it("names a tie and an empty week", () => {
    const tied = buildWeekSpectrum(days, [
      note({
        id: "a",
        date: "2026-10-05",
        body: "радость",
        feelings: ["радость"],
      }),
      note({
        id: "b",
        date: "2026-10-06",
        body: "грусть",
        feelings: ["грусть"],
      }),
    ]);
    assert.equal(
      spectrumHeadline(tied, 2),
      "Одинаково часто — радость и грусть.",
    );
    const empty = buildWeekSpectrum(days, []);
    assert.equal(
      spectrumHeadline(empty, 0),
      "Неделя ещё пустая. Отметка самочувствия станет здесь цветной полосой.",
    );
  });

  it("leaves a note without a feeling out of the cells", () => {
    const spectrum = buildWeekSpectrum(
      ["2026-11-07", "2026-11-08"],
      [
        note({ id: "sat", date: "2026-11-07", body: "текст из бота" }),
        note({
          id: "sun",
          date: "2026-11-08",
          body: "",
          feelings: ["спокойно"],
        }),
      ],
    );
    assert.equal(spectrum.noteCount, 2);
    assert.equal(spectrum.days[0].noteCount, 1);
    assert.equal(spectrum.days[0].slices.length, 0);
    assert.deepEqual(
      spectrum.days[1].slices.map((slice) => slice.feelings),
      [["спокойно"]],
    );
    assert.deepEqual(spectrum.shares, [{ feeling: "спокойно", count: 1 }]);
    assert.equal(
      spectrumHeadline(spectrum, spectrum.noteCount),
      "Чаще всего — спокойно.",
    );
  });
});

describe("session plan", () => {
  it("rolls a Thursday session to next week after 17:00", () => {
    const next = nextWeeklyOccurrence(
      { mode: "weekly", date: "", time: "17:00", weekday: 3, updatedAt: "" },
      new Date(2026, 9, 8, 18, 0, 0),
    );
    assert.equal(next?.getFullYear(), 2026);
    assert.equal(next?.getMonth(), 9);
    assert.equal(next?.getDate(), 15);
  });

  it("picks the nearest time when several days are chosen", () => {
    const plan = weeklyPlan([
      { weekday: 0, time: "10:00" },
      { weekday: 3, time: "17:00" },
    ]);
    const thursdayMorning = new Date(2026, 9, 8, 16, 0, 0);
    const next = nextWeeklyOccurrence(plan, thursdayMorning);
    assert.equal(next?.getDate(), 8);
    assert.equal(next?.getHours(), 17);
    const prev = previousWeeklyOccurrence(plan, thursdayMorning);
    assert.equal(prev?.getDate(), 5);
    assert.equal(prev?.getHours(), 10);
    const after = nextWeeklyOccurrence(plan, new Date(2026, 9, 8, 18, 0, 0));
    assert.equal(after?.getDate(), 12);
    assert.equal(after?.getHours(), 10);
  });

  it("keeps the one-off time when weekly slots are also saved", () => {
    const slots = [{ weekday: 3, time: "17:00" }];
    const plan: SessionPlan = { mode: "once", date: "2026-11-24", time: "09:07", weekday: 3, slots, updatedAt: "" };
    assert.deepEqual(normalizeStore({ ...emptyStore(), sessionPlan: plan })?.sessionPlan, plan);
  });

  it("treats a weekly rhythm and a next date as a filled plan", () => {
    const empty = { mode: "once" as const, date: "", time: "", weekday: 0, updatedAt: "" };
    assert.equal(sessionPlanStamp(empty), "");
    assert.equal(
      sessionPlanStamp({ ...empty, date: "2026-11-12", time: "17:00" }),
      "2026-11-12T17:00",
    );
    const weekly = sessionPlanStamp({
      mode: "weekly",
      date: "",
      time: "",
      weekday: 0,
      slots: [
        { weekday: 3, time: "17:00" },
        { weekday: 0, time: "10:00" },
      ],
      updatedAt: "",
    });
    assert.equal(weekly, "0@10:00,3@17:00");
    assert.equal(sessionPlanStamp({ ...empty, mode: "weekly" }), "");
  });
});

describe("voice notes", () => {
  it("reads a transcript and keeps a caption above it", () => {
    assert.equal(transcriptFromResponse({ text: "  привет  " }), "привет");
    assert.equal(transcriptFromResponse({}), "");
    assert.equal(transcriptFromResponse(null), "");
    assert.equal(voiceNoteBody("сегодня тяжело", "к сеансу"), "к сеансу\nсегодня тяжело");
    assert.equal(voiceNoteBody("  только голос  "), "только голос");
    assert.equal(voiceReplyPreview("а".repeat(800)).length, 698);
    assert.equal(VOICE_DAILY_LIMIT, 10);
    assert.equal(voiceFileName("voice/file_1.ogg", "audio/ogg"), "file_1.ogg");
    assert.equal(voiceFileName(undefined, "audio/mpeg"), "voice.mp3");
    assert.equal(voiceFileName("file", "audio/wav"), "voice.wav");
  });
});

describe("telegram theme", () => {
  it("paints secondary buttons and badges with the Telegram text color", () => {
    const props = new Map<string, string>();
    const previous = globalThis.document;
    globalThis.document = {
      documentElement: {
        dataset: {},
        style: {
          setProperty(name: string, value: string) {
            props.set(name, value);
          },
          removeProperty(name: string) {
            props.delete(name);
          },
        },
      },
    } as unknown as Document;

    applyTelegramTheme(
      {
        bg_color: "#1c1c1e",
        text_color: "#ffffff",
        hint_color: "#8e8e93",
        button_color: "#3390ec",
        button_text_color: "#ffffff",
        secondary_bg_color: "#2c2c2e",
      } as unknown as ThemeParams,
      "dark",
    );

    globalThis.document = previous;
    assert.equal(props.get("--secondary"), "#2c2c2e");
    assert.equal(props.get("--popover"), "#2c2c2e");
    assert.equal(props.get("--muted"), "#2c2c2e");
    assert.equal(props.get("--secondary-foreground"), "#ffffff");
    assert.equal(props.get("--accent-foreground"), "#ffffff");
  });

  it("picks the calendar scheme from the custom background", () => {
    assert.equal(schemeFromColor("#2a1838"), "dark");
    assert.equal(schemeFromColor("#f7f1e8"), "light");
    assert.equal(schemeFromColor("purple"), null);
  });

  it("does not paint dark text on a light panel", () => {
    const light = panelColor(
      {
        bg_color: "#1c1c1e",
        text_color: "#ffffff",
        secondary_bg_color: "#f2f2f7",
      } as unknown as ThemeParams,
      "dark",
    );
    assert.equal(light, "#1c1c1e");
    const dark = panelColor(
      {
        bg_color: "#1c1c1e",
        secondary_bg_color: "#2c2c2e",
      } as unknown as ThemeParams,
      "dark",
    );
    assert.equal(dark, "#2c2c2e");
    const day = panelColor(
      {
        bg_color: "#ffffff",
        secondary_bg_color: "#f2f2f7",
      } as unknown as ThemeParams,
      "light",
    );
    assert.equal(day, "#f2f2f7");
  });

  it("writes Telegram's bottom inset for the dock", () => {
    const props = new Map<string, string>();
    const previous = globalThis.document;
    globalThis.document = {
      documentElement: {
        dataset: {},
        style: {
          setProperty(name: string, value: string) {
            props.set(name, value);
          },
          removeProperty(name: string) {
            props.delete(name);
          },
        },
      },
    } as unknown as Document;

    applyTelegramSafeArea({ bottom: 34 }, { bottom: 0 });
    globalThis.document = previous;
    assert.equal(props.get("--tg-safe-area-bottom"), "34px");
    assert.equal(props.has("--tg-content-safe-area-bottom"), false);
  });

  it("maps section, subtitle, accent, and link colors", () => {
    const props = new Map<string, string>();
    const previous = globalThis.document;
    globalThis.document = {
      documentElement: {
        dataset: {},
        style: {
          setProperty(name: string, value: string) {
            props.set(name, value);
          },
          removeProperty(name: string) {
            props.delete(name);
          },
        },
      },
    } as unknown as Document;

    applyTelegramTheme(
      {
        bg_color: "#17212b",
        text_color: "#f5f5f5",
        section_header_text_color: "#6ab2f2",
        subtitle_text_color: "#708499",
        accent_text_color: "#e5b25d",
        link_color: "#6ab3f3",
      } as unknown as ThemeParams,
      "dark",
    );
    assert.equal(props.get("--section-header"), "#6ab2f2");
    assert.equal(props.get("--subtitle"), "#708499");
    assert.equal(props.get("--accent-text"), "#e5b25d");
    assert.equal(props.get("--link"), "#6ab3f3");

    applyTelegramTheme({ bg_color: "#17212b" } as unknown as ThemeParams, "dark");
    assert.equal(props.get("--popover"), "#17212b");
    assert.equal(props.has("--section-header"), false);
    assert.equal(props.has("--link"), false);
    globalThis.document = previous;
  });

  it("keeps a hex chrome color and falls back when the value is not #RRGGBB", () => {
    assert.equal(telegramChromeColor("#17212b", "bg_color"), "#17212b");
    assert.equal(telegramChromeColor(undefined, "bg_color"), "bg_color");
    assert.equal(telegramChromeColor("red", "secondary_bg_color"), "secondary_bg_color");
    assert.equal(telegramChromeColor("#abc", "bottom_bar_bg_color"), "bottom_bar_bg_color");
  });

  it("treats a Telegram launch hash as Telegram and a MAX hash as something else", () => {
    assert.equal(isTelegramLaunchHash("#tgWebAppData=user%3D1"), true);
    assert.equal(isTelegramLaunchHash("#tgWebAppVersion=8.0"), true);
    assert.equal(isTelegramLaunchHash("#tgWebAppPlatform=ios"), true);
    assert.equal(isTelegramLaunchHash("#WebAppData=signed&WebAppPlatform=android"), false);
    assert.equal(isTelegramLaunchHash(""), false);
  });

  it("reads the Android performance class and ignores other clients", () => {
    const low =
      "Mozilla/5.0 (Linux; Android 14; sdk_gphone64_arm64) AppleWebKit/537.36 Telegram-Android/11.3.3 (Google sdk_gphone64_arm64; Android 14; SDK 34; LOW)";
    assert.equal(performanceClassFromUserAgent(low), "LOW");
    assert.equal(
      performanceClassFromUserAgent(low.replace("LOW", "AVERAGE")),
      "AVERAGE",
    );
    assert.equal(performanceClassFromUserAgent(low.replace("LOW", "HIGH")), "HIGH");
    assert.equal(performanceClassFromUserAgent("Telegram-Android/11.3.3"), null);
    assert.equal(
      performanceClassFromUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Telegram-iOS/10.0",
      ),
      null,
    );

    const previous = globalThis.document;
    const root = { dataset: {} as { performance?: string } };
    globalThis.document = { documentElement: root } as unknown as Document;
    assert.equal(applyDevicePerformance(low), "LOW");
    assert.equal(root.dataset.performance, "low");
    assert.equal(applyDevicePerformance("Mozilla/5.0"), null);
    assert.equal(root.dataset.performance, undefined);
    globalThis.document = previous;
  });

  it("writes every safe-area edge, including the content inset", () => {
    const props = new Map<string, string>();
    const previous = globalThis.document;
    globalThis.document = {
      documentElement: {
        dataset: {},
        style: {
          setProperty(name: string, value: string) {
            props.set(name, value);
          },
          removeProperty(name: string) {
            props.delete(name);
          },
        },
      },
    } as unknown as Document;

    applyTelegramSafeArea(
      { top: 0, right: 4, bottom: 34, left: 4 },
      { top: 56, right: 0, bottom: 12, left: 0 },
    );
    globalThis.document = previous;
    assert.equal(props.has("--tg-safe-area-top"), false);
    assert.equal(props.get("--tg-safe-area-right"), "4px");
    assert.equal(props.get("--tg-safe-area-bottom"), "34px");
    assert.equal(props.get("--tg-safe-area-left"), "4px");
    assert.equal(props.get("--tg-content-safe-area-top"), "56px");
    assert.equal(props.has("--tg-content-safe-area-right"), false);
    assert.equal(props.get("--tg-content-safe-area-bottom"), "12px");
    assert.equal(props.has("--tg-content-safe-area-left"), false);
  });

  it("puts the home-indicator inset back after the note keyboard closes", () => {
    resetDeviceSafeBottom();
    const props = new Map<string, string>();
    const previous = globalThis.document;
    globalThis.document = {
      documentElement: {
        dataset: {},
        style: {
          setProperty(name: string, value: string) {
            props.set(name, value);
          },
          removeProperty(name: string) {
            props.delete(name);
          },
        },
      },
    } as unknown as Document;

    applyTelegramSafeArea({ bottom: 34 }, undefined, { visible: 700, stable: 700 });
    assert.equal(props.get("--tg-safe-area-bottom"), "34px");

    applyTelegramSafeArea({ bottom: 0 }, undefined, { visible: 380, stable: 700 });
    assert.equal(props.has("--tg-safe-area-bottom"), false);

    applyTelegramSafeArea({ bottom: 0 }, undefined, { visible: 700, stable: 700 });
    assert.equal(props.get("--tg-safe-area-bottom"), "34px");
    globalThis.document = previous;
    resetDeviceSafeBottom();
  });

  it("keeps a phone with no home indicator at the bottom edge", () => {
    resetDeviceSafeBottom();
    assert.equal(keyboardObscuresViewport(380, 700), true);
    assert.equal(keyboardObscuresViewport(690, 700), false);
    assert.equal(keyboardObscuresViewport(0, 700), false);
    assert.equal(keptBottomInset(0, false), 0);
    assert.equal(keptBottomInset(34, false), 34);
    assert.equal(keptBottomInset(0, true), 0);
    assert.equal(keptBottomInset(0, false), 34);
    resetDeviceSafeBottom();
  });

  it("follows the visible viewport when the keyboard shifts it", () => {
    assert.deepEqual(readVisualViewport({ innerHeight: 800, height: 800, offsetTop: 0 }), {
      top: 0,
      height: 800,
      bottom: 0,
    });
    assert.deepEqual(readVisualViewport({ innerHeight: 800, height: 420, offsetTop: 80 }), {
      top: 80,
      height: 420,
      bottom: 300,
    });
    assert.deepEqual(readVisualViewport({ innerHeight: 800, height: 500, offsetTop: 0 }), {
      top: 0,
      height: 500,
      bottom: 300,
    });
  });
});

describe("sheet dismiss", () => {
  it("closes after a long drag or a fast flick", () => {
    assert.equal(sheetShouldDismiss(80, 0), true);
    assert.equal(sheetShouldDismiss(20, 0.8), true);
    assert.equal(sheetShouldDismiss(20, 0.1), false);
  });
});

describe("aitunnel key", () => {
  it("strips quotes, a bearer prefix, and whitespace", () => {
    assert.equal(normalizeAitunnelKey('  "sk-aitunnel-abc"  '), "sk-aitunnel-abc");
    assert.equal(normalizeAitunnelKey("Bearer sk-aitunnel-abc"), "sk-aitunnel-abc");
    assert.equal(normalizeAitunnelKey("sk-aitunnel-\nabc"), "sk-aitunnel-abc");
    assert.equal(aitunnelKeyProblem("sk-aitunnel-abc"), null);
    assert.equal(aitunnelKeyProblem("sk-deepseek-abc"), "shape");
    assert.equal(aitunnelKeyProblem(""), "shape");
  });
});

describe("model budget", () => {
  it("keeps the formulate button on its own small daily cap", () => {
    assert.deepEqual(modelBudget("pattern"), { limit: 8, bucket: "pattern" });
    assert.deepEqual(modelBudget("themes"), { limit: 10, bucket: "themes" });
    assert.deepEqual(modelBudget("judge"), { limit: 30, bucket: "judge" });
    assert.deepEqual(modelBudget("dedup"), { limit: 30, bucket: "judge" });
    assert.deepEqual(modelBudget("brief"), { limit: 8, bucket: "brief" });
  });

  it("keeps the last pattern when a fresh call fails", () => {
    assert.equal(textAfterModelFailure("Старый паттерн.", "pattern"), "Старый паттерн.");
    assert.equal(
      textAfterModelFailure(
        "Повторяющийся паттерн: каждый объект содержит одинаковую структуру с полями title и count, quotes — пустой массив.",
        "pattern",
      ),
      null,
    );
    assert.equal(textAfterModelFailure("  ", "pattern"), null);
    assert.equal(textAfterModelFailure("вердикт", "judge"), null);
    assert.equal(textAfterModelFailure(null, "brief"), null);
  });
});

describe("aitunnel model", () => {
  it("defaults to DeepSeek V4.1 Flash and keeps an override", () => {
    assert.equal(resolveAitunnelModel(undefined), "~deepseek/deepseek-v4-flash-latest");
    assert.equal(resolveAitunnelModel("  "), "~deepseek/deepseek-v4-flash-latest");
    assert.equal(resolveAitunnelModel("deepseek-v4.1-flash-1017"), "~deepseek/deepseek-v4-flash-latest");
    assert.equal(resolveAitunnelModel("deepseek-v4.1-flash"), "deepseek-v4.1-flash");
  });

  it("reads the assistant text from a string or content parts", () => {
    assert.equal(textFromChatMessage({ content: "  Привет  " }), "Привет");
    assert.equal(
      textFromChatMessage({ content: [{ type: "text", text: "один" }, { text: " два" }] }),
      "один два",
    );
    assert.equal(textFromChatMessage({ content: null }), "");
    assert.equal(
      textFromChatMessage({ content: null, reasoning_content: "Повторяется тревога перед звонком." }),
      "Повторяется тревога перед звонком.",
    );
    assert.equal(
      textFromChatMessage({
        content: [{ type: "reasoning", text: "думаю" }, { type: "text", text: "готовый абзац" }],
        reasoning: "думаю ещё",
      }),
      "готовый абзац",
    );
    const thought = `${"размышление ".repeat(80)}\n\nКороткий вывод о повторе.`;
    assert.equal(textFromChatMessage({ content: "", reasoning: thought }, true), "Короткий вывод о повторе.");
  });
});

describe("groq model", () => {
  it("replaces the retired free-tier models", () => {
    assert.equal(resolveGroqModel(undefined), "openai/gpt-oss-20b");
    assert.equal(resolveGroqModel("  "), "openai/gpt-oss-20b");
    assert.equal(resolveGroqModel("llama-3.1-8b-instant"), "openai/gpt-oss-20b");
    assert.equal(resolveGroqModel("llama-3.3-70b-versatile"), "openai/gpt-oss-20b");
    assert.equal(resolveGroqModel("openai/gpt-oss-120b"), "openai/gpt-oss-120b");
  });
});

describe("gemini text", () => {
  it("skips thought parts that hide the brief", () => {
    assert.equal(
      textFromGeminiParts([
        { thought: true, text: "internal" },
        { text: "Как прошла неделя." },
      ]),
      "Как прошла неделя.",
    );
    assert.equal(textFromGeminiParts([{ thought: true, text: "only thought" }]), "");
  });
});

describe("week access", () => {
  const now = new Date("2026-10-09T12:00:00.000Z");

  it("starts a 7-day trial on the first open and keeps the intro unread", () => {
    const opened = openWeekAccess(emptyWeekAccess(), now);
    assert.equal(opened.openedAt, now.toISOString());
    assert.equal(opened.introSeen, false);
    assert.equal(openWeekAccess(opened, new Date(now.getTime() + 1000)).openedAt, opened.openedAt);

    const view = describeWeekAccess(opened, now, 150);
    assert.equal(view.status, "trial");
    assert.equal(voiceNotesOpen(opened, now), true);
    assert.equal(voiceNotesOpen(opened, now, { exempt: true }), true);
    assert.equal(view.daysLeft, 7);
    assert.equal(view.starPrice, 150);
    assert.equal(view.introSeen, false);
    assert.equal(describeWeekAccess(markWeekIntroSeen(opened), now).introSeen, true);
  });

  it("locks the week after seven days and lets a later payment win", () => {
    const opened = openWeekAccess(emptyWeekAccess(), new Date(now.getTime() - TRIAL_MS));
    assert.equal(describeWeekAccess(opened, now).status, "locked");
    assert.equal(voiceNotesOpen(opened, now), false);

    const during = describeWeekAccess(
      openWeekAccess(emptyWeekAccess(), new Date(now.getTime() - TRIAL_MS + 60_000)),
      now,
    );
    assert.equal(during.status, "trial");
    assert.equal(during.daysLeft, 1);

    const paid = grantWeekPaidUntil(opened, "2026-11-08T12:00:00.000Z");
    assert.equal(describeWeekAccess(paid, now).status, "paid");
    assert.equal(voiceNotesOpen(paid, now), true);
    const renewed = grantWeekPaidUntil(paid, "2026-11-01T12:00:00.000Z");
    assert.equal(renewed.paidUntil, paid.paidUntil);
    const later = grantWeekPaidUntil(paid, "2026-12-08T12:00:00.000Z");
    assert.equal(later.paidUntil, "2026-12-08T12:00:00.000Z");
  });

  it("keeps an exempt account on the week after the trial", () => {
    const opened = openWeekAccess(emptyWeekAccess(), new Date(now.getTime() - TRIAL_MS));
    assert.equal(describeWeekAccess(opened, now).status, "locked");
    const exempt = describeWeekAccess(opened, now, 150, { exempt: true });
    assert.equal(exempt.status, "paid");
    assert.equal(exempt.introSeen, true);
    assert.equal(exempt.daysLeft, 0);

    assert.equal(isWeekAccessExempt({ id: 1, username: "@Aliatorovskaia" }), true);
    assert.equal(isWeekAccessExempt({ id: 1, username: " aliatorovskaia " }), true);
    assert.equal(isWeekAccessExempt({ id: 7 }), false);
    assert.equal(isWeekAccessExempt({ id: 7, username: "odinzrage" }), false);
    assert.equal(isWeekAccessExempt({ id: 0, username: "aliatorovskaia" }), true);
    assert.equal(isWeekAccessExempt({ id: 0, maxId: 1062664437 }), true);
    assert.equal(isWeekAccessExempt({ id: 0, maxId: 42 }), false);
    assert.equal(isWeekAccessExempt({ id: 1062664437 }), false);
    assert.equal(isWeekAccessExempt({ id: 0 }), false);
    assert.equal(isWeekAccessExempt({ id: 42 }, "7, nope 42"), true);
    assert.equal(isWeekAccessExempt({ id: 42 }, ""), false);
    assert.equal(isWeekAccessExempt({ id: 42 }, "12.5"), false);
    assert.equal(whitelistSpan({ id: 1, username: "@Aliatorovskaia" }), "forever");
    assert.equal(whitelistSpan({ id: 7, username: "odinzrage" }), null);
    assert.equal(canPreviewPaywall({ id: 1, username: "@Aliatorovskaia" }), true);
    assert.equal(canPreviewPaywall({ id: 7, username: "odinzrage" }), false);

    const forever = describeWeekAccess(opened, now, 150, { grant: "forever" });
    assert.equal(forever.premium, "forever");
    assert.equal(forever.premiumDaysLeft, 0);
    assert.equal(formatPremiumStatus("ru", forever), "Премиум без срока.");
  });

  it("starts a finite whitelist at first sight and keeps voice open on trial", () => {
    const ancient = openWeekAccess(emptyWeekAccess(), new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000));
    assert.equal(describeWeekAccess(ancient, now, 150, { grant: "month" }).status, "locked");
    assert.equal(voiceNotesOpen(ancient, now, { grant: "month" }), false);
    assert.equal(voiceNotesOpen(openWeekAccess(emptyWeekAccess(), now), now), true);

    const stamped = applyWhitelistGrant(ancient, "month", now);
    assert.equal(stamped.changed, true);
    assert.equal(stamped.record.grantFrom, now.toISOString());
    assert.equal(applyWhitelistGrant(stamped.record, "month", new Date(now.getTime() + 1000)).changed, false);
    assert.equal(
      normalizeWeekAccess({ ...stamped.record, grantFrom: stamped.record.grantFrom }).grantFrom,
      now.toISOString(),
    );

    const active = describeWeekAccess(stamped.record, now, 150, { grant: "month" });
    assert.equal(active.status, "paid");
    assert.equal(active.premium, "timed");
    assert.equal(active.premiumDaysLeft, 30);
    assert.equal(voiceNotesOpen(stamped.record, now, { grant: "month" }), true);
    assert.equal(formatPremiumStatus("ru", active), "Премиум ещё 30 дней.");

    const expiredAt = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000);
    const expired = describeWeekAccess(stamped.record, expiredAt, 150, { grant: "month" });
    assert.equal(expired.status, "locked");
    assert.equal(expired.premium, "none");
    assert.equal(voiceNotesOpen(stamped.record, expiredAt, { grant: "month" }), false);
    assert.equal(formatPremiumStatus("ru", expired), "Премиума нет.");

    const trial = describeWeekAccess(openWeekAccess(emptyWeekAccess(), now), now, 150);
    assert.equal(trial.premium, "none");
    assert.equal(formatPremiumStatus("ru", trial), "Всё приложение бесплатно ещё 7 дней.");
  });

  it("offers week, month and year while keeping the legacy receipt durations", () => {
    assert.equal(planDays("week"), 7);
    assert.equal(planDays("month"), 30);
    assert.equal(planDays("quarter"), 90);
    assert.equal(planDays("year"), 365);
    assert.equal(planFromPayload("between-week"), null);
    assert.equal(planFromPayload("between-week-quarter"), null);
    assert.equal(planFromPayload("between-week-year"), null);
    assert.equal(planFromPayload("other"), null);
    assert.equal(planFromPayload(WEEK_PLAN_PAYLOAD.week), "week");
    assert.equal(starsChargeAccepted("week", "XTR", 238), true);
    assert.equal(starsChargeAccepted("month", "XTR", 714), true);
    assert.equal(starsChargeAccepted("year", "XTR", 3331), true);
    assert.equal(starsChargeAccepted("month", "XTR", 200), false);
    assert.equal(starsChargeAccepted("month", "RUB", 714), false);
    assert.equal(settledStarPlan(WEEK_PLAN_PAYLOAD.week, "XTR", 238), "week");
    assert.equal(settledStarPlan("between-week", "XTR", starPriceFromEnv(process.env.WEEK_STAR_PRICE)), "month");

    const exp = Math.floor(now.getTime() / 1000) + 10 * 24 * 60 * 60;
    assert.equal(paidUntilForPlan("month", now, exp), new Date(exp * 1000).toISOString());
    assert.equal(
      paidUntilForPlan("quarter", now, exp),
      new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    );
    assert.equal(
      paidUntilForPlan("year", now),
      new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    );

    const paid = describeWeekAccess(
      grantWeekPaidUntil(emptyWeekAccess(), new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString()),
      now,
    );
    assert.equal(paid.premiumDaysLeft, 5);
    assert.deepEqual(paid.prices, { week: 238, month: 714, year: 3331 });
    assert.equal(paid.rubPrice, 1249);
    assert.equal(formatPremiumStatus("en", paid), "5 days of premium left.");
  });

  it("counts days and parses legacy receipt prices", () => {
    assert.equal(daysPhrase(1), "1 день");
    assert.equal(daysPhrase(2), "2 дня");
    assert.equal(daysPhrase(5), "5 дней");
    assert.equal(daysPhrase(11), "11 дней");
    assert.equal(daysPhrase(21), "21 день");
    assert.equal(starPriceFromEnv(undefined), 150);
    assert.equal(starPriceFromEnv("150"), 150);
    assert.equal(starPriceFromEnv("0"), 150);
    assert.equal(starPriceFromEnv("10001"), 150);
    assert.equal(starPriceFromEnv("12.5"), 150);
    assert.equal(rubPriceFromEnv(undefined), 150);
    assert.equal(rubPriceFromEnv("299"), 299);
    assert.equal(rubPriceFromEnv("350"), 350);
    assert.equal(rubPriceFromEnv("0"), 150);
  });

  it("adds paid time from both sides and keeps the earlier trial", () => {
    const day = 24 * 60 * 60 * 1000;
    const web = grantWeekPaidUntil(
      openWeekAccess(emptyWeekAccess(), new Date(now.getTime() - 2 * day)),
      new Date(now.getTime() + 10 * day).toISOString(),
    );
    const telegram = grantWeekPaidUntil(
      { ...openWeekAccess(emptyWeekAccess(), new Date(now.getTime() - 5 * day)), introSeen: true },
      new Date(now.getTime() + 20 * day).toISOString(),
    );
    const merged = mergeWeekAccess(web, telegram, now);
    assert.equal(merged.openedAt, telegram.openedAt);
    assert.equal(merged.introSeen, true);
    assert.equal(Date.parse(merged.paidUntil ?? ""), now.getTime() + 30 * day);

    const absorbed = absorbWeekPremium(web, telegram, now);
    assert.equal(absorbed.telegram.paidUntil, null);
    const again = absorbWeekPremium(absorbed.web, absorbed.telegram, now);
    assert.equal(again.web.paidUntil, absorbed.web.paidUntil);

    const onlyTelegram = mergeWeekAccess(emptyWeekAccess(), telegram, now);
    assert.equal(onlyTelegram.paidUntil, telegram.paidUntil);

    assert.equal(describeWeekAccess(merged, now, 150, { rubPrice: 299 }).rubPrice, 299);
  });

  it("opens the review door only with a full password", () => {
    assert.equal(reviewLoginFromEnv({}), null);
    assert.equal(reviewLoginFromEnv({ REVIEW_EMAIL: "not-an-email", REVIEW_PASSWORD: "longenough" }), null);
    assert.equal(reviewLoginFromEnv({ REVIEW_EMAIL: "review@between.test", REVIEW_PASSWORD: "short" }), null);
    assert.deepEqual(reviewLoginFromEnv({ REVIEW_EMAIL: "Review@Between.test", REVIEW_PASSWORD: "longenough" }), {
      email: "review@between.test",
      password: "longenough",
    });
  });
});

describe("languages", () => {
  it("maps Telegram language codes onto audience languages", () => {
    assert.equal(localeFromTelegram("en-US"), "en");
    assert.equal(localeFromTelegram("pt-BR"), "pt");
    assert.equal(localeFromTelegram("in"), "id");
    assert.equal(localeFromTelegram("fa"), "fa");
    assert.equal(localeFromTelegram("de"), null);
    assert.equal(localeFromTelegram(undefined), null);
  });

  it("keeps every catalog on the same keys and pluralizes days", () => {
    assert.equal(catalogsShareKeys(), true);
    assert.equal(countPhrase("ru", 1, "day"), "1 день");
    assert.equal(countPhrase("ru", 2, "day"), "2 дня");
    assert.equal(countPhrase("ru", 5, "day"), "5 дней");
    assert.equal(countPhrase("ru", 11, "day"), "11 дней");
    assert.equal(countPhrase("ru", 21, "day"), "21 день");
    assert.equal(countPhrase("en", 1, "note"), "1 note");
    assert.equal(countPhrase("en", 2, "note"), "2 notes");
    assert.equal(translate("ru", "helloDev", { name: "Гость" }), "Привет, Гость · режим разработки");
    assert.equal(translate("en", "helloDev", { name: "Guest" }), "Hello, Guest · development mode");
    assert.equal(feelingLabel("en", "тревожно"), "anxious");
    assert.equal(feelingLabel("ru", "тревожно"), "тревожно");
  });

  it("keeps bot replies on the chosen language and the greeting on the device", () => {
    assert.equal(resolveBotLocale("en", "ru", "hi"), "en");
    assert.equal(resolveBotLocale(null, "hi", "en"), "hi");
    assert.equal(resolveBotLocale(null, null, "pt-BR"), "pt");
    assert.equal(resolveBotLocale(null, null, "de"), "ru");
    assert.equal(resolveGreetingLocale("en-US", "ru", "hi"), "en");
    assert.equal(resolveGreetingLocale(null, "id", "ru"), "id");
    assert.equal(resolveGreetingLocale(undefined, null, "de"), "ru");
    const help = translate("ru", "botHelp", { count: 10, price: "150 ⭐" });
    assert.match(help, /ИИ-компаньон/);
    assert.match(help, /в дневнике твоими словами/);
    assert.match(help, /настроение/);
    assert.match(help, /Первые 10 ответов бесплатны/);
    assert.doesNotMatch(help, /7 дней|по расписанию/i);
    assert.doesNotMatch(help, /Stars/);
    assert.match(help, /150 ⭐ в месяц/);
    assert.equal(translate("en", "botSessionOpen"), "Set the date");
    assert.equal(isBotCommand("/paysupport", "paysupport"), true);
    assert.equal(isBotCommand("/paysupport@BetweenJournalBot", "paysupport"), true);
    assert.equal(isBotCommand("/PaySupport refund", "paysupport"), true);
    assert.equal(isBotCommand("/premium", "paysupport"), false);
    assert.match(translate("ru", "botPaySupport"), /Stars/);
    assert.match(translate("ru", "botPaySupport"), /возврат/);
    assert.match(translate("en", "botPaySupport"), /refund/);
    assert.match(pollText("morning"), /утро/i);
    assert.match(pollText("morning", "en"), /morning/i);
    const board = feelingKeyboard("morning", "en");
    assert.equal(board.inline_keyboard[0][0].text, "😟 anxious");
    for (const button of board.inline_keyboard.flat()) {
      const parsed = parseFeelingCallback(button.callback_data)!;
      assert.match(button.text, /^\p{Extended_Pictographic}/u);
      const emoji = button.text.split(" ")[0];
      const feeling = feelingLabel("en", parsed.feeling);
      assert.ok(moodCheckinReply("en", parsed.feeling).startsWith(emoji + " Saved “" + feeling + "” in your journal.\n\n"));
    }
    assert.match(moodCheckinReply("ru", "грусть"), /Хочется рассказать, что случилось\?/);
    assert.equal(moodCheckinReply("ru", "радость"), "😊 Записал «радость» в дневник.\n\nКак приятно это слышать!");
    assert.equal(moodCheckinReply("ru", "спокойно"), "😌 Записал «спокойно» в дневник.\n\nПриятно поймать такой момент.");
    assert.equal(board.inline_keyboard[0][0].callback_data, "c:m:0");
    assert.equal(parseFeelingCallback("c:m:0")?.feeling, "тревожно");
    assert.deepEqual(
      blockedTelegramUser({
        chat: { id: 7, type: "private" },
        from: { id: 7, username: "@Aliatorovskaia" },
        old_chat_member: { status: "member" },
        new_chat_member: { status: "kicked" },
      }),
      { id: 7, username: "Aliatorovskaia" },
    );
    assert.deepEqual(
      blockedTelegramUser({
        chat: { id: 7, type: "private" },
        from: { id: 7 },
        old_chat_member: { status: "member" },
        new_chat_member: { status: "kicked" },
      }),
      { id: 7 },
    );
    assert.equal(
      blockedTelegramUser({
        chat: { id: 7, type: "private" },
        old_chat_member: { status: "kicked" },
        new_chat_member: { status: "kicked" },
      }),
      null,
    );
    assert.equal(
      blockedTelegramUser({
        chat: { id: 9, type: "group" },
        new_chat_member: { status: "kicked" },
      }),
      null,
    );
  });

  it("lets an explicit language choice win the header greeting", () => {
    assert.equal(resolveAppGreetingLocale("en", "ru"), "en");
    assert.equal(resolveAppGreetingLocale(null, "ru"), "ru");
    assert.equal(translate("en", "hello", { name: "Анастасия" }), "Hello, Анастасия");
    assert.equal(translate("ru", "hello", { name: "Анастасия" }), "Привет, Анастасия");
  });

  it("translates a rule brief only when copy is passed", () => {
    const input = {
      weekEntries: [note({ id: "a", body: "разговор с мамой", feelings: ["тревожно"], tags: ["мама"] })],
      prevEntries: [] as ReturnType<typeof note>[],
      talkNotes: "",
      todayKey: "2026-10-09",
    };
    const russian = buildRuleBrief(input);
    assert.match(russian, /тревожно — 1/);
    assert.match(russian, /Записи:\n/);
    const english = buildRuleBrief({
      ...input,
      copy: {
        empty: "empty",
        most: "Most often: {main}.",
        mostPast: "Most often: {main}. {compared}.",
        past: "{feeling} last week was {count}",
        themes: "Themes: {list}.",
        carried: "Carried: {list}.",
        entries: "Notes:",
        today: "today",
        say: "Say: {talk}",
        feeling: (feeling) => feelingLabel("en", feeling),
      },
    });
    assert.match(english, /Most often: anxious — 1/);
    assert.match(english, /Notes:\ntoday/);
    assert.equal(buildRuleBrief(input), russian);
  });
});

describe("digest", () => {
  it("nudges at 21:00 only when the day has no note", () => {
    const store = emptyStore();
    assert.equal(
      digestAction({ localHour: 21, dateKey: "2026-10-09", store, alreadySent: false }).type,
      "nudge",
    );
    store.entries = [note({ id: "n", body: "была заметка" })];
    assert.equal(
      digestAction({ localHour: 21, dateKey: "2026-10-09", store, alreadySent: false }).type,
      "skip",
    );
    store.notify = { moodPolls: false, eveningNudge: true, updatedAt: "1" };
    assert.equal(
      digestAction({ localHour: 9, dateKey: "2026-10-09", store, alreadySent: false }).type,
      "skip",
    );
    store.notify = { moodPolls: true, eveningNudge: true, updatedAt: "1" };
    const morning = digestAction({
      localHour: 9,
      dateKey: "2026-10-09",
      store,
      alreadySent: false,
    });
    assert.equal(morning.type, "poll");
    if (morning.type === "poll") assert.equal(morning.slot, "morning");
  });

  it("asks the latest missed mood question when the chat opens late", () => {
    const store = emptyStore();
    assert.equal(duePoll({ store, dateKey: "2026-10-09", hour: 8 }), null);
    assert.equal(duePoll({ store, dateKey: "2026-10-09", hour: 10 }), "morning");
    assert.equal(duePoll({ store, dateKey: "2026-10-09", hour: 18 }), "evening");
    store.entries = [note({ id: "e", body: "вечер", slot: "evening", feelings: ["спокойно"] })];
    assert.equal(duePoll({ store, dateKey: "2026-10-09", hour: 18 }), "day");
    store.notify = { moodPolls: false, eveningNudge: true, updatedAt: "1" };
    assert.equal(duePoll({ store, dateKey: "2026-10-09", hour: 18 }), null);
  });
});

function weeklyPlan(slots: { weekday: number; time: string }[]): SessionPlan {
  return {
    mode: "weekly",
    date: "",
    time: slots[0]?.time ?? "17:00",
    weekday: slots[0]?.weekday ?? 3,
    slots,
    updatedAt: "",
  };
}

function session(date: string, id = date): SessionNote {
  return {
    id,
    date,
    summary: "",
    insights: "",
    homework: "",
    weekKey: "",
    updatedAt: `${date}T12:00:00.000Z`,
  };
}

describe("therapy week", () => {
  it("starts the day after the last session, not on Monday", () => {
    const period = therapyWindow(
      [session("2026-10-08"), session("2026-10-01", "earlier")],
      [
        note({ id: "before", date: "2026-10-07", body: "до сеанса" }),
        note({ id: "after", date: "2026-10-09", body: "после сеанса" }),
        note({ id: "mon", date: "2026-10-12", body: "понедельник" }),
      ],
      "2026-10-14",
    );
    assert.equal(period.last?.date, "2026-10-08");
    assert.equal(period.days[0], "2026-10-09");
    assert.equal(period.days.at(-1), "2026-10-14");
    assert.equal(period.days.includes("2026-10-08"), false);
    assert.equal(period.days.includes("2026-10-12"), true);
    assert.equal(period.previousDays[0], "2026-10-02");
    assert.equal(period.previousDays.at(-1), "2026-10-08");
    assert.equal(period.weekKey, "since:2026-10-08");
    assert.equal(period.startsAfter, null);
    assert.equal(period.endsAt, null);
  });

  it("keeps the week through the session and turns it over an hour later", () => {
    const plan = weeklyPlan([{ weekday: 3, time: "17:00" }]);
    const morning = note({
      id: "am",
      date: "2026-10-08",
      createdAt: new Date(2026, 9, 8, 10, 0).toISOString(),
      body: "утро",
    });
    const exact = note({
      id: "exact",
      date: "2026-10-08",
      createdAt: new Date(2026, 9, 8, 17, 0).toISOString(),
      body: "ровно",
    });
    const during = note({
      id: "during",
      date: "2026-10-08",
      createdAt: new Date(2026, 9, 8, 17, 30).toISOString(),
      body: "на сеансе",
    });
    const evening = note({
      id: "pm",
      date: "2026-10-08",
      createdAt: new Date(2026, 9, 8, 18, 30).toISOString(),
      body: "вечер",
    });
    const notes = [morning, exact, during, evening];
    const before = therapyWindow([], notes, "2026-10-08", new Date(2026, 9, 8, 16, 0), plan);
    assert.equal(entryInWindow(morning, before), true);
    assert.equal(entryInWindow(exact, before), true);
    assert.equal(entryInWindow(during, before), true);
    assert.equal(entryInWindow(evening, before), false);
    assert.equal(before.endsAt?.getDate(), 8);
    assert.equal(before.endsAt?.getHours(), 18);
    assert.equal(before.weekKey, "since:2026-10-01T17:00");

    const inSession = therapyWindow([], notes, "2026-10-08", new Date(2026, 9, 8, 17, 0), plan);
    assert.equal(entryInWindow(morning, inSession), true);
    assert.equal(entryInWindow(exact, inSession), true);
    assert.equal(entryInWindow(during, inSession), true);
    assert.equal(inSession.weekKey, "since:2026-10-01T17:00");
    assert.equal(inSession.endsAt?.getHours(), 18);

    const opened = therapyWindow([], notes, "2026-10-08", new Date(2026, 9, 8, 18, 0), plan);
    assert.equal(entryInWindow(morning, opened), false);
    assert.equal(entryInWindow(exact, opened), false);
    assert.equal(entryInWindow(during, opened), false);
    assert.equal(entryInWindow(evening, opened), true);
    assert.equal(opened.weekKey, "since:2026-10-08T17:00");
    assert.equal(opened.endsAt?.getDate(), 15);
    assert.equal(opened.endsAt?.getHours(), 18);

    const after = therapyWindow(
      [session("2026-10-08")],
      notes,
      "2026-10-08",
      new Date(2026, 9, 8, 18, 30),
      plan,
    );
    assert.equal(entryInWindow(morning, after), false);
    assert.equal(entryInWindow(exact, after), false);
    assert.equal(entryInWindow(evening, after), true);
    assert.equal(after.weekKey, "since:2026-10-08T17:00");
  });

  it("splits a week that has Monday morning and Thursday evening", () => {
    const plan = weeklyPlan([
      { weekday: 0, time: "10:00" },
      { weekday: 3, time: "17:00" },
    ]);
    const mondayEarly = note({
      id: "mon-early",
      date: "2026-10-05",
      createdAt: new Date(2026, 9, 5, 9, 0).toISOString(),
      body: "до понедельника",
    });
    const mondayLate = note({
      id: "mon-late",
      date: "2026-10-05",
      createdAt: new Date(2026, 9, 5, 11, 30).toISOString(),
      body: "после понедельника",
    });
    const morning = note({
      id: "thu-am",
      date: "2026-10-08",
      createdAt: new Date(2026, 9, 8, 10, 0).toISOString(),
      body: "утро четверга",
    });
    const evening = note({
      id: "thu-pm",
      date: "2026-10-08",
      createdAt: new Date(2026, 9, 8, 18, 30).toISOString(),
      body: "вечер четверга",
    });
    const before = therapyWindow(
      [],
      [mondayEarly, mondayLate, morning, evening],
      "2026-10-08",
      new Date(2026, 9, 8, 16, 0),
      plan,
    );
    assert.equal(before.days[0], "2026-10-05");
    assert.equal(before.days.at(-1), "2026-10-08");
    assert.equal(entryInWindow(mondayEarly, before), false);
    assert.equal(entryInWindow(mondayLate, before), true);
    assert.equal(entryInWindow(morning, before), true);
    assert.equal(entryInWindow(evening, before), false);
    assert.equal(before.weekKey, "since:2026-10-05T10:00");

    const after = therapyWindow(
      [],
      [morning, evening],
      "2026-10-08",
      new Date(2026, 9, 8, 18, 0),
      plan,
    );
    assert.equal(entryInWindow(morning, after), false);
    assert.equal(entryInWindow(evening, after), true);
    assert.equal(after.endsAt?.getDate(), 12);
    assert.equal(after.endsAt?.getHours(), 11);
    assert.equal(after.weekKey, "since:2026-10-08T17:00");
  });

  it("keeps the current week when a session is logged before its close", () => {
    const plan = weeklyPlan([{ weekday: 3, time: "17:00" }]);
    const friday = note({
      id: "fri",
      date: "2026-10-09",
      createdAt: new Date(2026, 9, 9, 12, 0).toISOString(),
      body: "пятница",
    });
    const period = therapyWindow(
      [session("2026-10-09")],
      [friday],
      "2026-10-09",
      new Date(2026, 9, 9, 15, 0),
      plan,
    );
    assert.equal(period.days.includes("2026-10-09"), true);
    assert.equal(entryInWindow(friday, period), true);
    assert.equal(period.weekKey, "since:2026-10-08T17:00");
  });

  it("ignores a session dated after today", () => {
    const period = therapyWindow(
      [session("2026-10-20"), session("2026-10-08")],
      [],
      "2026-10-14",
    );
    assert.equal(period.last?.date, "2026-10-08");
    assert.equal(period.days[0], "2026-10-09");
  });

  it("starts from the first note when no session is saved", () => {
    const period = therapyWindow(
      [],
      [note({ id: "first", date: "2026-10-10", body: "первая" })],
      "2026-10-14",
    );
    assert.equal(period.last, null);
    assert.equal(period.days[0], "2026-10-10");
    assert.equal(period.days.at(-1), "2026-10-14");
    assert.deepEqual(period.previousDays, []);
  });
});

describe("summary copy", () => {
  it("includes every note after the session, not only the highlighted edges", () => {
    const long = "длинная запись ".repeat(20).trim();
    const bodies = ["один", "два", "три", "четыре", "пять", "шесть", long];
    const entries = bodies.map((body, index) =>
      note({
        id: `n${index}`,
        date: `2020-01-${String(index + 2).padStart(2, "0")}`,
        body,
        feelings: index === 0 ? ["радость"] : index === 3 ? ["тяжело"] : ["тревожно"],
      }),
    );
    entries.push(note({ id: "before", date: "2019-12-20", body: "до сеанса" }));
    const summary = buildPeriodSummary(entries, [session("2020-01-01")]);
    assert.ok(summary);
    assert.equal(summary.entries.length, 7);
    assert.ok(summary.highlights.length < summary.entries.length);
    for (const body of bodies) assert.equal(summary.plainText.includes(body), true);
    assert.equal(summary.plainText.includes("до сеанса"), false);
    assert.equal(summary.plainText.includes("…"), false);
  });
});

describe("entry calendar", () => {
  it("starts the month on Monday and names it in the nominative", () => {
    const cells = monthCells("2026-10-27");
    assert.equal(cells[0], null);
    assert.equal(cells[3], "2026-10-01");
    assert.equal(cells.filter((cell) => cell !== null).length, 31);
    assert.equal(cells.length % 7, 0);
    assert.equal(shiftMonth("2026-10-27", -1), "2026-09-01");
    assert.equal(shiftMonth("2026-01-15", -1), "2025-12-01");
    assert.equal(formatMonthTitle("2026-10-01"), "октябрь 2026");
    assert.equal(formatDayLabel("2026-10-01").startsWith("чт"), true);
  });
});
