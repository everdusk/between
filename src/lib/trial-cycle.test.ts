import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionPlan } from "./types";
import { dueCycle, pingsReduced, quietHour } from "./trial-cycle";
import { emptyWeekAccess, grantStackedPlan, openWeekAccess, pauseWeek, resumeWeek } from "./week-access";

const TZ = "Europe/Moscow";

function weekly(weekday: number, time = "18:00"): SessionPlan {
  return {
    mode: "weekly",
    date: "",
    time,
    weekday,
    slots: [{ weekday, time }],
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

function access(openedAt: string) {
  return { ...openWeekAccess(emptyWeekAccess(), new Date(openedAt)), openedAt };
}

describe("trial cycle", () => {
  const start = "2026-11-02T12:00:00.000Z";

  it("sends a full sheet two hours before on a weekly session and a short one inside three days", () => {
    const full = dueCycle({
      record: access(start),
      status: "free",
      plan: weekly(3),
      dateKey: "2026-11-05",
      hour: 16,
      now: new Date("2026-11-05T13:00:00.000Z"),
      timeZone: TZ,
      onboardingOpen: false,
    });
    assert.equal(full.some((item) => item.kind === "digest-full"), true);

    const mini = dueCycle({
      record: access(start),
      status: "free",
      plan: {
        ...weekly(0),
        slots: [
          { weekday: 0, time: "18:00" },
          { weekday: 2, time: "18:00" },
        ],
      },
      dateKey: "2026-11-04",
      hour: 16,
      now: new Date("2026-11-04T13:00:00.000Z"),
      timeZone: TZ,
      onboardingOpen: false,
    });
    assert.equal(mini.some((item) => item.kind === "digest-mini"), true);
    assert.equal(mini.some((item) => item.kind === "digest-full"), false);
  });

  it("never sends a timed diary paywall, even for an old record with a paywall timestamp", () => {
    for (const status of ["free", "trial", "locked"] as const) {
      for (const dateKey of ["2026-11-07", "2026-11-09", "2026-11-12"]) {
        const messages = dueCycle({
          record: { ...access(start), paywallAt: "2026-11-09T09:00:00Z" },
          status, plan: null, dateKey, hour: 12, now: new Date(dateKey + "T09:00:00Z"),
          timeZone: TZ, onboardingOpen: false,
        });
        assert.deepEqual(messages, []);
      }
    }
  });

  it("does not send pings while paused and stacks a new purchase onto the current end", () => {
    const paid = grantStackedPlan(emptyWeekAccess(), "month", new Date(start));
    const paused = pauseWeek(paid, new Date("2026-11-10T12:00:00.000Z"));
    assert.ok(paused);
    const quiet = dueCycle({
      record: paused,
      status: "paid",
      plan: weekly(3),
      dateKey: "2026-11-12",
      hour: 16,
      now: new Date("2026-11-12T13:00:00.000Z"),
      timeZone: TZ,
      onboardingOpen: false,
    });
    assert.equal(quiet.length, 0);
    const resumed = resumeWeek(paused, new Date("2026-11-12T12:00:00.000Z"));
    const stacked = grantStackedPlan(resumed, "month", new Date("2026-11-12T12:00:00.000Z"));
    assert.ok(Date.parse(stacked.paidUntil ?? "") > Date.parse(resumed.paidUntil ?? ""));
    assert.equal(quietHour(8), true);
    assert.equal(quietHour(9), false);
    assert.equal(pingsReduced(start, [], new Date("2026-11-06T12:00:00.000Z")), true);
    assert.equal(
      pingsReduced(start, [{ createdAt: "2026-11-05T12:00:00.000Z" }], new Date("2026-11-06T12:00:00.000Z")),
      false,
    );
  });
});
