import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOCALES } from "./i18n";
import { freeAnswers } from "./companion-credits";
import { loadWelcomeImage } from "./welcome-photo";
import { welcomeCaption } from "./welcome-text";
import { landingReport } from "./landing-funnel";
import {
  emptyBotFunnel,
  formatBotFunnel,
  funnelCounterKey,
  loadBotFunnel,
  marksForChoice,
  recordBotFunnel,
  type BotFunnelCounts,
  type BotFunnelReport,
} from "./bot-funnel";

function memoryRedis() {
  const keys = new Map<string, number>();
  const sets = new Map<string, Set<string>>();
  return {
    keys,
    async eval(_script: string, [dedup, ...counters]: string[], [token]: string[]) {
      if (!await this.sadd(dedup, token)) return 0;
      for (const key of counters) await this.incr(key);
      return 1;
    },
    async sadd(key: string, member: string) {
      const set = sets.get(key) ?? new Set<string>();
      const before = set.size;
      set.add(member);
      sets.set(key, set);
      return set.size - before;
    },
    async expire() {
      return 1;
    },
    async incr(key: string) {
      const next = (keys.get(key) ?? 0) + 1;
      keys.set(key, next);
      return next;
    },
    async mget(...names: string[]) {
      return names.map((name) => keys.get(name) ?? null);
    },
  };
}

function filled(): BotFunnelCounts {
  const counts = emptyBotFunnel();
  counts.start = 20;
  counts.yes = 11;
  counts.no = 5;
  counts.days = 10;
  counts.weekdays[0] = 8;
  counts.weekdays[2] = 6;
  counts.time = 10;
  counts.hours[8] = 4;
  counts.hours[9] = 6;
  counts.mood = 14;
  counts.feelings[0] = 5;
  counts.feelings[1] = 4;
  counts.note = 9;
  return counts;
}

describe("bot funnel", () => {
  it("names the committed answers and skips a second tap", () => {
    assert.deepEqual(marksForChoice({ step: "yes" }), ["yes"]);
    assert.deepEqual(marksForChoice({ step: "days", days: [2, 0, 2] }), ["days", "wd0", "wd2"]);
    assert.deepEqual(marksForChoice({ step: "time", hour: 18 }), ["time", "h18"]);
    assert.deepEqual(marksForChoice({ step: "mood", feeling: "тревожно" }), ["mood", "f0"]);
    assert.deepEqual(marksForChoice({ step: "time", hour: 3 }), ["time"]);
  });

  it("counts one person once per day and keeps the id out of the keys", async () => {
    const redis = memoryRedis();
    const input = {
      userId: 424242,
      messenger: "telegram" as const,
      day: "2026-11-13",
      pepper: "pepper",
      choice: { step: "days" as const, days: [0, 3] },
    };
    await recordBotFunnel(redis, input);
    await recordBotFunnel(redis, input);
    await recordBotFunnel(redis, { ...input, userId: 7, choice: { step: "no" } });
    assert.equal(redis.keys.get(funnelCounterKey("2026-11-13", "telegram", "days")), 1);
    assert.equal(redis.keys.get(funnelCounterKey("2026-11-13", "telegram", "wd0")), 1);
    assert.equal(redis.keys.get(funnelCounterKey("2026-11-13", "telegram", "wd3")), 1);
    assert.equal(redis.keys.get(funnelCounterKey("2026-11-13", "telegram", "no")), 1);
    assert.equal([...redis.keys.keys()].some((key) => key.includes("424242")), false);
    await recordBotFunnel(redis, { ...input, userId: 9, day: "2026-11-12", choice: { step: "yes" } });

    const report = await loadBotFunnel(redis, new Date("2026-11-13T12:00:00.000Z"));
    assert.equal(report.windowDays, 1);
    assert.equal(report.totals.yes, 0);
    assert.equal(report.totals.days, 1);
    assert.equal(report.totals.weekdays[0], 1);
    assert.equal(report.totals.weekdays[3], 1);
    assert.equal(report.totals.no, 1);
    assert.equal(report.messengers.max.days, 0);
  });

  it("counts the first answer per intake question, only in fixed categories", async () => {
    const redis = memoryRedis();
    const day = "2026-12-18";
    const record = (mark: import("./bot-funnel").IntakeMark, messenger: "telegram" | "max" = "telegram") =>
      recordBotFunnel(redis, { userId: 424242, day, pepper: "test", messenger, choice: { step: "intake", mark } });
    for (const key of ["hello","female","named","age25","withPsychologist","connect","male","age35","withoutPsychologist","write"] as const)
      await record(key);
    await record("withoutPsychologist", "max");
    await record("текст ответа" as never);
    const report = await loadBotFunnel(redis, new Date(day + "T12:00:00.000Z"));
    assert.deepEqual(Object.entries(report.totals.intake).filter(([,n]) => n).map(([k]) => k).sort(),
      ["hello","female","named","age25","withPsychologist","withoutPsychologist","request","connect"].sort());
    assert.equal(report.messengers.telegram.intake.withoutPsychologist, 0);
    assert.equal(report.totals.intake.request, 1);
    assert.match(formatBotFunnel(report), /психологом · да 1, нет 1/);
    assert.match(formatBotFunnel(report), /Первый запрос 1 .*поделиться 1/);
    assert.doesNotMatch([...redis.keys.keys()].join(" "), /424242|текст ответа/);
  });

  it("emits question keys only once, regardless of the choice or repeated clicks", async () => {
    const redis = memoryRedis();
    for (const messenger of ["telegram", "max"] as const) {
      const base = { day: "2026-12-24", messenger, pepper: "test", userId: 999 };
      const start = () => recordBotFunnel(redis, { ...base, choice: { step: "start" } });
      assert.equal(await start(), "bot_start");
      assert.equal(await start(), undefined);
      for (const [mark, event] of [
        ["hello", "welcome"], ["tour", "tour"], ["how", "methods"], ["profile", "profile"],
        ["female", "gender"], ["named", "name"], ["age18", "age"],
        ["withoutPsychologist", "therapy"], ["witness", "complete"],
      ] as const) {
        const answer = () => recordBotFunnel(redis, { ...base, choice: { step: "intake", mark } });
        assert.equal(await answer(), "onboarding_" + event);
        assert.equal(await answer(), undefined);
      }
      for (const mark of ["male", "age45", "withPsychologist", "connect"] as const) {
        assert.equal(await recordBotFunnel(redis, { ...base, choice: { step: "intake", mark } }), undefined);
      }
    }
  });

  it("keeps landing totals by date of attributed start and messenger", async () => {
    const redis = memoryRedis();
    assert.equal(await landingReport(redis, "2026-12-24"), "");
    redis.keys.set("between:landing:cohort:telegram:2026-11-24:bot_start", 200);
    redis.keys.set("between:landing:cohort:telegram:2026-11-25:bot_start", 2);
    redis.keys.set("between:landing:cohort:telegram:2026-12-24:bot_start", 3);
    redis.keys.set("between:landing:cohort:max:2026-12-24:bot_start", 1);
    redis.keys.set("between:landing:cohort:max:2026-12-24:paid", 1);
    const report = await landingReport(redis, "2026-12-24");
    assert.match(report, /Запуск 5 \/ 1/);
    assert.match(report, /Оплата 0 \/ 1/);
  });

  it("prints the quiz as one funnel", () => {
    const totals = filled();
    const today = emptyBotFunnel();
    today.start = 2;
    today.note = 1;
    const telegram = emptyBotFunnel();
    telegram.start = 14;
    const max = emptyBotFunnel();
    max.start = 6;
    const report: BotFunnelReport = {
      windowDays: 7,
      totals,
      today,
      messengers: { telegram, max },
    };
    const text = formatBotFunnel(report);
    assert.match(text, /^Воронка бота, 7 дн\./);
    assert.match(text, /Старт 20/);
    assert.match(text, /Терапевт 16 — да 11, нет 5/);
    assert.match(text, /Дни 10 — пн 8, ср 6/);
    assert.match(text, /Время 10 — 17:00 ×4, 18:00 ×6/);
    assert.match(text, /Настроение 14 — тревожно 5, спокойно 4/);
    assert.match(text, /Заметка 9/);
    assert.match(text, /Сегодня: старт 2, заметка 1/);
    assert.match(text, /Telegram 14 · MAX 6/);
    assert.equal(formatBotFunnel({ ...report, totals: emptyBotFunnel() }), "");
  });

  it("keeps the welcome caption inside a photo and reads the picture", async () => {
    for (const locale of LOCALES) {
      const telegram = welcomeCaption(locale.id);
      const max = welcomeCaption(locale.id, "max");
      for (const caption of [telegram, max]) {
        assert.ok(caption.length <= 1024, locale.id);
        assert.ok(caption.includes(String(freeAnswers)), locale.id);
        assert.doesNotMatch(caption, /\{\w+\}/);
      }
      assert.match(telegram, /714 ⭐/);
      assert.equal(max, telegram.replace("714 ⭐", "1249 ₽"));
    }
    const previousStars = process.env.WEEK_STAR_PRICE;
    const previousRub = process.env.WEEK_RUB_PRICE;
    process.env.WEEK_STAR_PRICE = "300";
    process.env.WEEK_RUB_PRICE = "350";
    try {
      assert.match(welcomeCaption("ru"), /714 ⭐/);
      assert.doesNotMatch(welcomeCaption("ru"), /₽/);
      assert.match(welcomeCaption("ru", "max"), /1249 ₽/);
      assert.doesNotMatch(welcomeCaption("ru", "max"), /⭐/);
    } finally {
      if (previousStars === undefined) delete process.env.WEEK_STAR_PRICE;
      else process.env.WEEK_STAR_PRICE = previousStars;
      if (previousRub === undefined) delete process.env.WEEK_RUB_PRICE;
      else process.env.WEEK_RUB_PRICE = previousRub;
    }
    const bytes = await loadWelcomeImage();
    assert.ok(bytes);
    assert.equal(bytes[0], 0x89);
    assert.equal(bytes[1], 0x50);
    assert.ok(bytes.byteLength > 10_000);
  });
});
