import { rememberPurchase } from "./return-activity";
import { getRedis } from "./redis";
import { readPrivateJson, sealPrivateRecord } from "./private-storage";
import { normalizeEmail } from "./account-validation";
import { normalizeWeekAccess, type WeekAccessRecord } from "./week-access";
import { isPremiumPlan, RUB_PRICES } from "./premium-pricing";
import { recordSbpPaid } from "./analytics";
import { billingView, changePlan, declined, due, paymentBody, settle, stop, type Billing, type Payment } from "./subscription";
import type { SbpMessenger } from "./sbp";
import { newSale, receiptDue, saleArgs, type Sale } from "./npd-queue";

const schedule = "between:billing:due";
export const lastBillingTickKey = "between:billing:last-tick";
const orderKey = (id:string) => "between:billing:order:"+id;
const endpoint = "https://api.yookassa.ru/v3/payments";
const fail = (status:number,error:string) => Response.json({error},{status});
const ownerPattern = /^web:w[a-f0-9]{32}$/;
function authorization() {
  const shop = process.env.YOOKASSA_SHOP_ID?.trim();
  const key = process.env.YOOKASSA_SECRET_KEY?.trim();
  if (process.env.VERCEL_ENV!=="production" || !shop || !/^\d+$/.test(shop) || !key?.startsWith("live_")) return null;
  return "Basic "+Buffer.from(shop+":"+key).toString("base64");
}

// Compare the lock and both original values. A concurrent access grant or deletion
// must never be replaced by a stale snapshot. Release the order only with its grant.
export const saveBilling = `
if redis.call("GET", KEYS[1]) ~= ARGV[1] or (redis.call("GET",KEYS[2]) or "") ~= ARGV[2] then return 0 end
if ARGV[6] ~= "" and (redis.call("GET",KEYS[4]) or "") ~= ARGV[5] then return 0 end
if ARGV[10] ~= "" and redis.call("SET",KEYS[6],ARGV[10],"NX","EX",34560000) then
  redis.call("ZADD",KEYS[7],ARGV[11],ARGV[12])
end
if tonumber(ARGV[4]) > 0 then redis.call("ZADD",KEYS[3],ARGV[4],ARGV[7])
else redis.call("ZREM",KEYS[3],ARGV[7]) end
if ARGV[8] == "open" then redis.call("SET",KEYS[5],ARGV[7],"EX",2592000)
elseif ARGV[8] == "done" then redis.call("DEL",KEYS[5]) end
redis.call("SET",KEYS[2],ARGV[3],"EX",ARGV[9])
if ARGV[6] ~= "" and ARGV[6] ~= "-" then redis.call("SET",KEYS[4],ARGV[6]) end
return 1`;

export async function billingAction(owner:string, data:Record<string,unknown>, messenger?:SbpMessenger, notice?:Payment) {
  const redis=getRedis();
  if (!redis || !ownerPattern.test(owner)) return fail(503,"unavailable");
  const key="between:user:"+owner+":billing", accessKey="between:user:"+owner+":week-access";
  const lock=key+":lock", nonce=crypto.randomUUID();
  if (!await redis.set(lock,nonce,{nx:true,ex:45})) return fail(409,"busy");
  try {
    let raw=await redis.get<string>(key);
    const tick=data.action==="tick";
    if (!raw && tick) {
      await redis.zrem(schedule,owner);
      return Response.json({ok:true});
    }
    let state=readPrivateJson<Billing>(key,raw)??{};
    if (notice && (!state.order || state.order.key!==notice.metadata?.betweenOrder)) return Response.json({ok:true});
    const oldOrder=state.order;
    const wrapped=await redis.eval<string[],string>('return "v:"..(redis.call("GET",KEYS[1]) or "")',[accessKey],[]);
    const original=wrapped.slice(2);
    const access=normalizeWeekAccess(original ? JSON.parse(original) : null);
    const now=new Date();
    const save=async (grant?:WeekAccessRecord,checkAccess=false,sale?:Sale) => {
      const sealed=sealPrivateRecord(key,JSON.stringify(state));
      const s=state.subscription, o=state.order;
      const at=o?.review ? 0 : o ? Date.now()+120000 : s?.binding ? Math.max(Date.now()+60000,Date.parse(s.until)) : 0;
      const ttl=Math.max(34560000,Math.ceil((at-Date.now())/1000)+2592000);
      const receipt=saleArgs(sale);
      const updated=await redis.eval(saveBilling,[lock,key,schedule,accessKey,orderKey(o?.key??oldOrder?.key??"unused"),receipt.key,receiptDue],
        [nonce,raw??"",sealed,at,original,grant?JSON.stringify(grant):checkAccess?"-":"",owner,o?"open":oldOrder?"done":"",ttl,...receipt.args]);
      if (updated!==1) throw new Error("Billing conflict");
      raw=sealed;
    };
    const s=state.subscription;
    const plan=data.plan;
    const auth=authorization();
    if (data.action==="cancel") {
      if (!s?.binding || s.until!==data.until) return fail(409,"outdated");
      state.subscription=stop(s,"canceled");
      if (state.order) {
        state.order.recurring=false;
        if (!state.order.id) state.order.review=true;
      }
      await save();
    } else if (data.action==="change") {
      if (!s?.binding || state.order || s.until!==data.until || Date.parse(s.until)<=+now ||
          !isPremiumPlan(plan) || data.rub!==RUB_PRICES[plan]) return fail(409,"outdated");
      state.subscription=changePlan(s,plan,now);
      await save();
    } else if (data.action==="start") {
      if (!auth || !messenger || messenger==="web") return fail(503,"unavailable");
      const email=normalizeEmail(data.email);
      const method=data.method;
      if (!email || !isPremiumPlan(plan) || data.rub!==RUB_PRICES[plan] ||
          (method!=="bank_card" && method!=="sbp") || (data.consent!==true && data.consent!==false) ||
          (method==="sbp" && !data.consent)) return fail(400,"invalid");
      if (s?.binding || oldOrder || access.pausedAt) return fail(409,"outdated");
      state={...state,failed:false,messenger,order:{method,email,plan,rub:RUB_PRICES[plan],started:now.toISOString(),
        maxReturn:messenger==="max" ? true : undefined,
        renewal:false,recurring:data.consent,key:crypto.randomUUID()}};
      await save(undefined,true);
    } else if (data.action==="revoke") {
      if (!oldOrder || oldOrder.renewal || oldOrder.started!==data.started) return fail(409,"outdated");
      oldOrder.recurring=false;
      if (!oldOrder.id) oldOrder.review=true;
      await save();
    } else if (tick || data.action==="refresh") {
      if (tick && !oldOrder && auth) {
        state=due(state,access,now);
        await save(undefined,true);
      }
    } else return fail(400,"invalid");

    const order=state.order;
    if (order && (tick || data.action==="refresh" || data.action==="start")) {
      if (!auth) return fail(503,"unavailable");
      let payment=notice;
      if (!payment && !order.id && (order.review || (!order.recurring && order.renewal) ||
          +now-Date.parse(order.started)>23*3600000)) {
        // An unknown POST must never become a second debit, including after unlinking.
        order.review=true;
        await save();
        return Response.json({ok:true,...billingView(state)});
      }
      if (!payment) {
        const response=await fetch(endpoint+(order.id?"/"+order.id:""),{
          method:order.id?"GET":"POST",cache:"no-store",signal:AbortSignal.timeout(9000),
          headers:{Authorization:auth,"Content-Type":"application/json","Idempotence-Key":order.key},
          body:order.id?undefined:JSON.stringify(paymentBody(order,state.subscription)),
        });
        if (!response.ok) {
          if (!order.id && [400,401,403].includes(response.status)) state=declined(state);
          await save();
          return fail(502,"provider");
        }
        payment=await response.json() as Payment;
      }
      const result=settle(state,payment,access);
      state=result.state;
      await save(result.access,false,result.access ? newSale(payment,order.email,order.plan) : undefined);
      // Every capture extends access and queues a receipt. Only checkout is a conversion.
      if (result.access && !order.renewal) {
        await rememberPurchase(owner, state.messenger, +now);
        await recordSbpPaid({userId:owner,messenger:state.messenger??"web",
          plan:order.plan,paymentId:payment.id,step:"paid",at:new Date(payment.captured_at!)}).catch(()=>{});
      }
    }
    return Response.json({ok:true,...billingView(state)},{headers:{"Cache-Control":"no-store"}});
  } finally {
    await redis.eval("if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",[lock],[nonce]);
  }
}

// Only pass an authenticated GET response, never the incoming webhook payload.
export async function settleNotice(payment:Payment) {
  const ref=payment.metadata?.betweenOrder;
  if (!ref || !/^[a-f0-9-]{36}$/.test(ref)) return null;
  const owner=await getRedis()?.get<string>(orderKey(ref));
  if (!owner) return true;
  return (await billingAction(owner,{action:"refresh"},undefined,payment)).ok;
}

export async function processSubscriptions() {
  const redis=getRedis();
  if (!redis || !authorization()) throw new Error("Billing unavailable");
  const owners=await redis.zrange<string[]>(schedule,0,Date.now(),{byScore:true,offset:0,count:12});
  let failed=0;
  for (let i=0;i<owners.length;i+=4) {
    await Promise.all(owners.slice(i,i+4).map(async owner=>{
      const response=await billingAction(owner,{action:"tick"}).catch(()=>null);
      if (!response?.ok) {
        failed++;
        await redis.zadd(schedule,{xx:true,gt:true},{score:Date.now()+300000,member:owner}).catch(()=>{});
      }
    }));
  }
  if (!failed) await redis.set(lastBillingTickKey,new Date().toISOString(),{ex:86400});
  return {processed:owners.length,failed};
}
