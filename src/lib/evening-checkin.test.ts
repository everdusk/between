import assert from "node:assert/strict";
import { test } from "node:test";
import { eveningCheckinDate, wroteSinceYesterday } from "./evening-checkin";
import { translate } from "./messages";

test("evening is local, including fractional offsets and daylight-saving time", () => {
  for (const [time, zone] of [["14:15", "Asia/Kathmandu"], ["14:30", "Asia/Kolkata"], ["18:00", "Europe/Berlin"]]) {
    const now = new Date("2026-07-07T" + time + ":00Z");
    assert.equal(eveningCheckinDate(now, zone), "2026-07-07");
    assert.equal(eveningCheckinDate(new Date(+now - 60_000), zone), null);
    assert.equal(eveningCheckinDate(new Date(+now + 5 * 60_000), zone), null);
  }
  assert.equal(eveningCheckinDate(new Date(), null), null);
});

test("silence spans two calendar dates in the user's zone across the year boundary", () => {
  const recent = (at?: string) => wroteSinceYesterday(at, "2027-01-01", "Asia/Kathmandu");
  assert.equal(recent("2026-12-30T18:14:59Z"), false);
  assert.equal(recent("2026-12-30T18:15:00Z"), true);
  assert.equal(recent("2027-01-01T04:00:00Z"), true);
  assert.equal(recent(), false);
  assert.equal(translate("ru", "eveningChatGreeting", { name: ", Енот" }), "Привет, Енот! Как твои дела? Как настроение?");
  assert.equal(translate("ru", "eveningChatGreeting", { name: "" }), "Привет! Как твои дела? Как настроение?");
});
