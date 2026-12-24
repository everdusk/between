import { actorFromRequest } from "@/lib/account-actor";
import { normalizeEmail } from "@/lib/account-validation";
import { billingView, changePlan, endRenewals, paymentBody, renewalDue, settleOrder, type Billing } from "@/lib/billing-test";
import { isPremiumPlan, RUB_PRICES } from "@/lib/premium-pricing";
import { readPrivateJson, sealPrivateRecord } from "@/lib/private-storage";
import { getRedis } from "@/lib/redis";
import { canPreviewPaywall, messengerAccessIdentity } from "@/lib/week-access";

const prefix = "between:billing-test:1578764:";
const schedule = prefix + "schedule";
const api = "https://api.yookassa.ru/v3/payments";
const error = (status: number) => Response.json({ ok: false }, { status });

function testAuth() {
  const key = process.env.YOOKASSA_TEST_SECRET_KEY?.trim();
  if (!key || !/^test_[\w-]{12,}$/.test(key)) return null;
  return "Basic " + Buffer.from("1578764:" + key).toString("base64");
}

async function run(key: string, auth: string, data: Record<string, unknown>) {
  const redis = getRedis();
  if (!redis) return error(503);
  const lock = key + ":lock";
  const nonce = crypto.randomUUID();
  if (!await redis.set(lock, nonce, { nx: true, ex: 45 })) return error(409);
  try {
    let raw = await redis.get<string>(key);
    if (!raw && data.action === "tick") {
      await redis.zrem(schedule, key);
      return Response.json({ ok: true });
    }
    let state = readPrivateJson<Billing>(key, raw) ?? {};
    const save = async () => {
      const sealed = sealPrivateRecord(key, JSON.stringify(state));
      const due = state.order ? Date.now() : state.subscription?.card ? Date.parse(state.subscription.until) : 0;
      const ok = await redis.eval(`
        if redis.call('GET',KEYS[1]) ~= ARGV[1] or (redis.call('GET',KEYS[2]) or '') ~= ARGV[2] then return 0 end
        if tonumber(ARGV[5]) > 0 then redis.call('ZADD',KEYS[3],ARGV[5],KEYS[2])
        else redis.call('ZREM',KEYS[3],KEYS[2]) end
        redis.call('SET',KEYS[2],ARGV[3],'EX',ARGV[4])
        return 1`, [lock, key, schedule], [nonce, raw ?? "", sealed, 400 * 86400, due]);
      if (!ok) throw new Error("Concurrent update");
      raw = sealed;
    };
    const now = new Date();
    const s = state.subscription;
    const plan = data.plan;
    if (data.action === "cancel") {
      if (!s?.card || data.until !== s.until) return error(409);
      // A sent renewal can still settle. Never issue or retry a charge after revocation.
      state = { subscription: endRenewals(s, "canceled"), order: state.order?.id ? state.order : undefined };
      await save();
    } else if (data.action === "change") {
      if (!s?.card || state.order || data.until !== s.until || Date.parse(s.until) <= +now ||
          !isPremiumPlan(plan) || data.rub !== RUB_PRICES[plan]) return error(409);
      state.subscription = changePlan(s, plan);
      await save();
    } else if (data.action === "start") {
      const email = normalizeEmail(data.email);
      const method = data.method;
      if (!isPremiumPlan(plan) || data.rub !== RUB_PRICES[plan] || !email ||
          (method !== "bank_card" && method !== "sbp") ||
          (method === "bank_card" && data.consent !== true)) return error(400);
      if (s?.card || state.order) return error(409);
      state.order = { key: crypto.randomUUID(), method, plan, email, started: now.toISOString(),
        renewal: false, rub: RUB_PRICES[plan] };
      await save();
    } else if (data.action === "abandon") {
      if (!state.order || state.order.renewal) return error(409);
      // An abandoned sandbox order can never create a binding later.
      state = { subscription: s };
      await save();
    } else if (data.action === "refresh" || data.action === "tick") {
      if (data.action === "tick" && !state.order && s?.card && Date.parse(s.until) <= +now) {
        state = renewalDue(s, now);
        await save();
      }
    } else return error(400);

    const order = state.order;
    if (order && data.action !== "cancel") {
      // YooKassa retains idempotency keys for 24 hours. Never recreate an ambiguous old request.
      if (!order.id && +now - Date.parse(order.started) > 23 * 3600000) return error(409);
      const response = await fetch(order.id ? api + "/" + order.id : api, {
        method: order.id ? "GET" : "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
        headers: { Authorization: auth, "Content-Type": "application/json", "Idempotence-Key": order.key },
        body: order.id ? undefined : JSON.stringify(paymentBody(order, state.subscription)),
      });
      if (!response.ok) {
        if ([400, 401, 403].includes(response.status) && !order.id) {
          state = { subscription: order.renewal && s ? endRenewals(s, "declined") : s };
          await save();
        }
        return error(502);
      }
      state = settleOrder(state, await response.json());
      await save();
    }
    return Response.json({ ok: true, view: billingView(state) }, { headers: { "Cache-Control": "no-store" } });
  } finally {
    await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", [lock], [nonce]);
  }
}

export async function POST(req: Request) {
  const auth = testAuth();
  if (!auth) return error(404);
  const actor = await actorFromRequest(req);
  if (!actor) return error(403);
  if (actor.messenger === "web" && (req.headers.get("origin") !== new URL(req.url).origin ||
      req.headers.get("content-type")?.split(";")[0] !== "application/json")) return error(403);
  if (!canPreviewPaywall(messengerAccessIdentity({
    telegramUserId: actor.telegramUserId, username: actor.telegramUsername,
    maxUserId: actor.messenger === "max" ? Number(actor.analyticsId) : actor.webMaxId ?? null,
  }), process.env.WEEK_EXEMPT_USER_IDS)) return error(403);
  const data = await req.json().catch(() => null);
  if (!data || typeof data !== "object") return error(400);
  return run(prefix + actor.id, auth, data).catch(() => error(503));
}

// Only the test merchant. A test payment never changes the real Premium ledger.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get("authorization") !== "Bearer " + secret) return error(401);
  const auth = testAuth();
  if (!auth) return Response.json({ enabled: false });
  const redis = getRedis();
  if (!redis) return error(503);
  const keys = await redis.zrange<string[]>(schedule, 0, Date.now(), { byScore: true, offset: 0, count: 10 });
  let failures = 0;
  for (const key of keys) {
    if (!key.startsWith(prefix) || key === schedule) continue;
    const response = await run(key, auth, { action: "tick" }).catch(() => error(503));
    if (!response.ok) failures++;
  }
  return Response.json({ failures }, { status: failures ? 503 : 200 });
}
