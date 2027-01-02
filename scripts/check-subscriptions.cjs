// Offline integration check. Stub YooKassa and storage, not the checkout logic.
const { readFileSync } = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const root = path.resolve(__dirname, "..", "src");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.resolve(root, id.slice(2)) : id, ...args);
};
require.extensions[".ts"] = (mod, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  mod._compile(outputText, filename);
};
Object.assign(process.env, {
  MAX_BOT_TOKEN: "offline", MAX_BOT_USERNAME: "@between_test_bot",
  BOT_TOKEN: "offline", YOOKASSA_SHOP_ID: "12345", YOOKASSA_SECRET_KEY: "live_offline_test_only",
  WEEK_RUB_PRICE: "350", WEEK_STAR_PRICE: "200", NEXT_PUBLIC_APP_URL: "https://between.invalid",
});
function init(id, start_param) {
  const user = JSON.stringify({ id });
  const auth_date = String(Math.floor(Date.now() / 1000));
  const secret = createHmac("sha256", "WebAppData").update("offline").digest();
  const launch = "auth_date=" + auth_date + (start_param ? "\nstart_param=" + start_param : "") + "\nuser=" + user;
  const hash = createHmac("sha256", secret).update(launch).digest("hex");
  return new URLSearchParams({ user, auth_date, hash, ...(start_param && { start_param }) }).toString();
}
Object.assign(process.env, {
  VERCEL_ENV: "production", CRON_SECRET: "cron",
  BETWEEN_STORAGE_KEYRING: JSON.stringify({ active: "a", keys: { a: Buffer.alloc(32, 1).toString("base64url") } }),
});
const stub = (id, exports) => { require.cache[require.resolve(id)] = { loaded: true, exports }; };

const owner = "web:w" + "a".repeat(32);
const key = "between:user:" + owner + ":billing";
const access = "between:user:" + owner + ":week-access";
const rows = new Map(), due = new Map(), payments = new Map(), attempts = [];
const npd = new Map();
process.env.NPD_COLLECT_FROM = "2024-01-01T00:00:00Z";
process.env.NPD_REVIEW_EMAIL = "owner@example.org";
stub("@/lib/web-account-store", {
  ensureMaxAccount: async () => ({ id: owner.slice(4) }),
  resolveJournalId: async () => owner,
});
const conversions = [], purchaseActivity = [];
stub("@/lib/return-activity", { rememberPurchase: async id => purchaseActivity.push(id) });
stub("@/lib/analytics", { recordSbpPaid: async event => conversions.push(event), trackIntent: async () => {} });
const redis = {
  set(k,v) { if (rows.has(k)) return null; rows.set(k,v); return "OK"; },
  get: k => rows.get(k) ?? null,
  zrange: (_,min,max) => [...due].filter(([,n])=>min<=n && n<=max).map(([k])=>k),
  zrem: (_,k) => due.delete(k),
  zadd: async () => {},
  eval(script,[lock,k,,a,ref,receipt,dueKey],[nonce,raw,sealed,at,original,grant,id,action,,sale,when,pid]) {
    if (script.startsWith('return "v:')) return "v:"+(rows.get(lock)??"");
    if (rows.get(lock)!==nonce) return 0;
    if (!k) return rows.delete(lock);
    if ((rows.get(k)??"")!==raw || (grant && (rows.get(a)??"")!==original)) return 0;
    if (sale && !rows.has(receipt)) {
      assert.equal(dueKey,"between:npd:due");
      assert.equal(receipt,"between:npd:payment:"+pid);
      assert.ok(sale.startsWith("between:encrypted:"));
      assert.ok(!sale.includes("receipt@example.org"));
      rows.set(receipt,sale);
      npd.set(pid,when);
    }
    if (at) due.set(id,at); else due.delete(id);
    if (action==="open") rows.set(ref,id);
    if (action==="done") rows.delete(ref);
    if (grant && grant!=="-") rows.set(a,grant);
    rows.set(k,sealed);
    return 1;
  },
};
stub("@/lib/redis", { getRedis:()=>redis,redisConfigured:()=>true });
const RealDate = Date;
let clock = Date.now(), drop = false, channel, method;
global.Date = class extends RealDate {
  constructor(...args){ super(...(args.length?args:[clock])); }
  static now() { return clock; }
};
let last;
function pay(p,saved=true) {
  Object.assign(p,{status:"succeeded",paid:true,captured_at:new Date().toISOString(),
    payment_method:{type:method,saved,id:"private-binding",card:{last4:"6789"}}});
  delete p.confirmation;
}
global.fetch = async (url,options)=>{
  assert.ok(url.startsWith("https://api.yookassa.ru/v3/payments"));
  if (options.method!=="POST") return Response.json(payments.get(url.split("/").pop())??{});
  const body=JSON.parse(options.body), ref=options.headers["Idempotence-Key"];
  assert.equal(ref,body.metadata.betweenOrder);
  attempts.push({body,ref});
  const id="payment-"+ref;
  if (!payments.has(id)) {
    last={id,test:false,status:"pending",amount:body.amount,metadata:body.metadata,
      confirmation:{confirmation_url:"https://yoomoney.ru/checkout/"+id}};
    payments.set(id,last);
    if (body.payment_method_id) pay(last);
  }
  if (drop) {drop=false;throw Error("response dropped");}
  return Response.json(payments.get(id));
};
const route=require("@/app/api/subscription/route");
const notice=require("@/app/api/sbp/webhook/route");
const {settle,due:whenDue}=require("@/lib/subscription");
const {readPrivateJson}=require("@/lib/private-storage");
const {newSale,receiptKey}=require("@/lib/npd-queue");
const queued=()=>readPrivateJson(receiptKey(last.id),rows.get(receiptKey(last.id)));
const state=()=>readPrivateJson(key,rows.get(key));
const request=(data,signed=true)=>new Request("https://example.org/api/subscription",{
  method:"POST",headers:{"content-type":"application/json",...(signed?{["x-"+channel+"-init-data"]:init(42)}:{})},
  body:JSON.stringify(data),
});
const post=async (action,extra={},expected=200)=>{
  const response=await route.POST(request({action,...extra}));
  const data=await response.json();
  assert.equal(response.status,expected,action+" "+JSON.stringify(data));
  assert.doesNotMatch(JSON.stringify(data),/private-binding|receipt@example/);
  return data;
};
const tick=async(status=200)=>{
  const r=await route.GET(new Request("https://example.org/api/subscription",{headers:{authorization:"Bearer cron"}}));
  assert.equal(r.status,status);
  return r.json();
};
const webhook=async()=>assert.equal((await notice.POST(request({object:{id:last.id,status:"succeeded"}}))).status,200);
const buy=()=>({method,consent:true,plan:"week",rub:416,email:"receipt@example.org"});
const week=7*86400000;
async function check(){
  assert.equal((await route.GET(request({}))).status,401);
  assert.equal((await route.POST(request({action:"start"},false))).status,403);
  for (channel of ["telegram","max"]) for (method of ["bank_card","sbp"]) {
    conversions.length=0;
    purchaseActivity.length=0;
    npd.clear();
    rows.clear();due.clear();attempts.length=0;
    await post("start",{...buy(),rub:1},400);
    await post("start",{...buy(),consent:null},400);
    assert.equal(attempts.length,0);
    const start=await post("start",buy());
    assert.equal(start.pending.method,method);
    const {body}=attempts[0];
    assert.equal(body.save_payment_method,true);
    assert.equal(body.payment_method_data.type,method);
    assert.equal(body.receipt.customer.email,buy().email);
    assert.equal(body.confirmation.type,"redirect");
    assert.equal(body.confirmation.return_url,channel==="max"
      ? "https://app.feelbetween.app/billing-return"
      : "https://www.between-journal.ru/billing-return");
    await post("start",buy(),409);
    await webhook();
    assert.ok(!rows.has(access));
    assert.equal(npd.size,0);
    assert.equal(conversions.length,0);
    pay(last);
    for (const bad of [{test:true},{paid:false},{status:"canceled"},{captured_at:"2020-05-01T09:00:00Z"}])
      assert.equal(newSale({...last,...bad},buy().email,"week"),undefined);
    assert.equal(newSale(last,"owner@example.org","week").stage,"review");
    for(const bad of [{id:"invalid00"},{test:true},{paid:false},{amount:{currency:"RUB",value:"1.00"}},{metadata:{}},{payment_method:{type:"other"}}])
      assert.throws(()=>settle(state(),{...last,...bad},{}));
    await webhook();await webhook();
    assert.equal(npd.size,1);
    const purchaseId=last.id;
    assert.deepEqual(conversions.map(c=>[c.messenger,c.paymentId]),[[channel,purchaseId]]);
    assert.deepEqual(queued(),{id:last.id,email:buy().email,amount:"416.00",plan:"week",stage:"pending",at:last.captured_at});
    const view=await post("refresh");
    assert.equal(view.subscription.method,method);
    assert.ok(!rows.get(key).includes("private-binding"));
    const until=new Date(clock+week).toISOString();
    assert.equal(view.subscription.until,until);
    assert.equal(JSON.parse(rows.get(access)).paidUntil,until);
    const snapshot=state();
    snapshot.subscription.binding.rub=333;
    assert.equal(whenDue(snapshot,JSON.parse(rows.get(access)),new Date(until)).subscription.ended,"price_changed");
    await post("change",{plan:"month",until,rub:416},409);
    await post("change",{plan:"month",until,rub:1249});
    assert.equal((await tick()).processed,0);
    clock+=week;
    drop=true;
    await tick(503);
    clock+=360000;
    await tick();
    assert.equal(attempts.length,3);
    assert.deepEqual(attempts[1],attempts[2]);
    assert.equal(attempts[1].body.payment_method_id,"private-binding");
    assert.equal(attempts[1].body.amount.value,"1249.00");
    assert.equal(npd.size,2);
    assert.equal(queued().amount,"1249.00");
    assert.equal(queued().email,buy().email);
    assert.ok(!attempts[1].body.confirmation);
    const expiry=new Date(clock-360000+30*86400000).toISOString();
    await webhook();
    assert.equal(JSON.parse(rows.get(access)).paidUntil,expiry);
    assert.deepEqual(conversions.map(c=>c.paymentId),[purchaseId]);
    assert.deepEqual(purchaseActivity,[owner]);
    await post("cancel",{until},409);
    await post("cancel",{until:expiry});
    assert.equal(state().subscription.binding,undefined);
    assert.equal(JSON.parse(rows.get(access)).paidUntil,expiry);
    clock+=31*86400000;
    assert.equal((await tick()).processed,0);
    assert.equal(attempts.length,3);
    const next=await post("start",buy());
    await post("revoke",{started:next.pending.started});
    pay(last);await webhook();
    assert.equal(state().subscription.binding,undefined);
    assert.equal(due.size,0);
    clock+=1000;
    await post("start",buy());
    pay(last,false);await webhook();
    assert.equal(state().subscription.ended,"not_saved");
    assert.equal(JSON.parse(rows.get(access)).paidUntil,new Date(clock-1000+2*week).toISOString());
    await post("start",buy());
    last.status="canceled";await webhook();
    assert.equal(queued(),null);
    assert.equal(conversions.length,3);
    assert.equal(state().failed,true);
    assert.equal(due.size,0);
    console.log("OK",channel,method,"consent, replay, renewal, lost response, plan change, unlink, revoke, unsaved, canceled");
  }
  method="bank_card";
  await post("start",{...buy(),consent:false});
  assert.equal(attempts.at(-1).body.save_payment_method,false);
  pay(last);await webhook();
  assert.equal(queued().stage,"pending");
  assert.equal(conversions.at(-1).paymentId,last.id);
  assert.equal(state().subscription.binding,undefined);
  console.log("OK one-time card payment");
}
check().catch(e=>{console.error(e);process.exitCode=1;});
