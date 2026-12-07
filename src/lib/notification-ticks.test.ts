import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationTicks, validNotificationTick } from "./notification-ticks";

test("hourly publication covers all reminder and local evening slots including overlap", () => {
  const start = Date.parse("2026-12-07T23:00:05Z");
  const ticks = notificationTicks(start, "secret");
  for (let m = 1; m <= 65; m++) {
    const at = start - 5000 + m * 60_000;
    assert.equal(ticks.some(t => t.payload.at === at), m % 2 === 0 || m % 15 === 0);
  }
  const next = notificationTicks(start + 3600000, "secret");
  assert.deepEqual(ticks.at(-1)?.payload, next[1].payload);
  assert.equal(ticks.at(-1)?.idempotencyKey, next[1].idempotencyKey);
  for (const tick of ticks) assert.equal(start + tick.delaySeconds * 1000, tick.payload.at);
});

test("callbacks only run for authentic recent slots", () => {
  const { payload } = notificationTicks(Date.now(), "secret")[0];
  assert.ok(validNotificationTick(payload, payload.at + 500, "secret"));
  assert.equal(validNotificationTick(payload, payload.at, "other"), false);
  assert.equal(validNotificationTick({ ...payload, at: payload.at + 60000 }, payload.at + 60000, "secret"), false);
  assert.equal(validNotificationTick(payload, payload.at + 300000, "secret"), false);
  assert.equal(validNotificationTick(payload, payload.at - 5000, "secret"), false);
});
