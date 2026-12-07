import { createHmac, timingSafeEqual } from "node:crypto";

const minute = 60_000;
export const tickTopic = "between-notification-ticks";
export const lastQueueTickKey = "between:telegram-reminders:last-queue-tick";

function signature(at: number, secret: string) {
  return createHmac("sha256", secret).update(tickTopic + ":" + at).digest();
}

export function notificationTicks(now: number, secret: string) {
  const messages = [];
  const start = Math.floor(now / minute);
  for (let slot = start + 1; slot <= start + 65; slot++) {
    if (slot % 2 !== 0 && slot % 15 !== 0) continue;
    const at = slot * minute;
    messages.push({
      payload: { at, signature: signature(at, secret).toString("hex") },
      delaySeconds: Math.ceil((at - now) / 1000),
      retentionSeconds: 7200,
      idempotencyKey: tickTopic + "-" + slot,
    });
  }
  return messages;
}

export function validNotificationTick(payload: unknown, now: number, secret: string) {
  if (!secret || !payload || typeof payload !== "object" || !("at" in payload) || !("signature" in payload)) return false;
  const { at, signature: mac } = payload;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at % minute !== 0 ||
      now < at - 2000 || now - at >= 5 * minute || typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac)) return false;
  return timingSafeEqual(signature(at, secret), Buffer.from(mac, "hex"));
}
