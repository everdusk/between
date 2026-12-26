// Offline checkout-to-email test. No production variables or external calls.
const { readFileSync }=require("node:fs");
const { resolve }=require("node:path");
const Module=require("node:module");
const ts=require("typescript");
const assert=require("node:assert/strict");
const old=Module._resolveFilename;
Module._resolveFilename=function(id,...args){
  return old.call(this,id.startsWith("@/")?resolve(__dirname,"../src",id.slice(2)):id,...args);
};
require.extensions[".ts"]=(m,path)=>m._compile(ts.transpileModule(readFileSync(path,"utf8"),{
  compilerOptions:{module:ts.ModuleKind.Node16,target:ts.ScriptTarget.ES2022}
}).outputText,path);
const {generateKeyPairSync,sign,randomUUID}=require("node:crypto");
const {publicKey,privateKey}=generateKeyPairSync("ed25519");
const inn="100000000000";
Object.assign(process.env,{VERCEL_ENV:"production",NPD_SELLER_INN:inn,NPD_MODE:"auto",
  NPD_LOGIN_PUBLIC_KEY:publicKey.export({format:"der",type:"spki"}).toString("base64"),
  NPD_REVIEW_EMAIL:"",NPD_ALERT_EMAIL:"",NPD_REVIEW_PAYMENT:"payment-test",
  NPD_ISSUE_FROM:"2025-01-01T00:00:00Z",NPD_COLLECT_FROM:"2025-01-01T00:00:00Z",
  BETWEEN_STORAGE_KEYRING:JSON.stringify({active:"test",keys:{test:Buffer.alloc(32,7).toString("base64url")}})});
const stub=(name,exports)=>{require.cache[require.resolve("@/lib/"+name)]={loaded:true,exports};};
global.fetch=()=>{throw Error("unexpected network");};
const rows=new Map(), due=new Map(), payments=new Map(), mail=[];
let failMail=true, time=Date.now();
Date.now=()=>time;
stub("redis",{getRedis:()=>({
  get:k=>rows.get(k),
  set:(k,v,o)=>{if(o?.nx && rows.has(k))return null;rows.set(k,v);return "OK";},
  zscore:(_,id)=>due.get(id)??null,
  zrange:()=>[...due].filter(([,at])=>at<=time).map(([id])=>id),
  zrem:(_,id)=>due.delete(id),
  eval:(script,[k],[a,b,c,d])=>{
    if(script.includes("redis.call('DEL'"))return rows.get(k)===a && rows.delete(k);
    if(script.includes('"NX"')) {
      if(!rows.has(k)){rows.set(k,a);due.set(c,b);}
      return;
    }
    if(rows.get(k)!==a)return 0;
    rows.set(k,b);
    if(c==="-")due.delete(d);else due.set(d,c);
    return 1;
  }
})});
stub("sbp-live",{fetchSbpPayment:id=>payments.get(id)});
stub("otp-mail",{mailConfigFromEnv:()=>({secure:true}),smtpSend:async(_,m)=>{
  if(failMail)throw Error("unavailable");
  mail.push(m);
}});
const {POST}=require("@/app/api/npd/connect/route");
const {runReceipts}=require("@/lib/npd-run");
const {newSale,collectLegacy,loadSale}=require("@/lib/npd-queue");
const owner="self@example.org",buyer="person@example.org";
let profile=inn, income=0, refresh=0, drop=false;
global.fetch=async(url,opt)=>{
  assert.equal(new URL(url).origin,"https://lknpd.nalog.ru");
  assert.equal(opt.redirect,"error");
  if(url.endsWith("/user"))return Response.json({inn:profile});
  if(url.endsWith("/auth/token")){
    refresh++;
    return Response.json({token:"second-access-token",refreshToken:"new-refresh-token",
      tokenExpireIn:new Date(time+3600000).toISOString()});
  }
  assert.ok(url.endsWith("/income"));
  const body=JSON.parse(opt.body);
  assert.equal(body.totalAmount,"416.00");
  assert.equal(body.paymentType,"ACCOUNT");
  assert.ok(!opt.body.includes("@"));
  assert.equal(Date.parse(body.operationTime),time);
  if(!income)assert.equal(body.operationTime,"2025-01-02T02:43:19.000+03:00");
  income++;
  if(drop)throw Error("timeout");
  return Response.json({approvedReceiptUuid:"receipt1234"});
};
const open=async(data,invalid=false)=>{
  const text=JSON.stringify(data);
  const signature=sign(null,Buffer.from(text),privateKey).toString("base64url");
  return (await POST(new Request("https://example.org/api/npd/connect",{
    method:"POST",body:text,headers:{"content-length":String(Buffer.byteLength(text)),
      "content-type":"application/json","x-between-signature":invalid?"bad":signature}}))).status;
};
async function seed(id,email=buyer,extra={}){
  const p={id,status:"succeeded",paid:true,test:false,captured_at:new Date(time).toISOString(),
    amount:{currency:"RUB",value:"416.00"},payment_method:{type:"sbp"},...extra};
  payments.set(id,p);
  await collectLegacy(newSale(p,email,"week"));
}
async function run(){
  time=Date.parse("2025-01-01T23:43:18Z");
  await seed("prior-1234");
  await runReceipts();
  assert.equal(income,0);
  time+=1000;
  const info={at:time,deviceId:randomUUID(),owner,token:"never-persist-plain",refreshToken:"other-sensitive-value",expires:time+100000};
  assert.equal(await open(info,true),403);
  assert.equal(await open({...info,at:0}),403);
  profile="200000000000";
  assert.equal(await open({...info,deviceId:randomUUID()}),502);
  profile=inn;
  assert.equal(await open(info),200);
  assert.equal(await open(info),403);
  assert.ok(!JSON.stringify([...rows]).includes(info.token));
  failMail=false;
  await seed("test-own-123",owner);
  await seed("refund-123",buyer,{refunded_amount:{currency:"RUB",value:"416.00"}});
  await runReceipts();
  assert.equal(income,0);
  assert.equal(mail.length,3);
  assert.ok(mail.every(m=>m.to===owner && !m.text.includes(buyer)));
  failMail=true;
  await seed("sale-1234");
  await Promise.all([runReceipts(),runReceipts()]);
  assert.equal(income,1);
  assert.equal((await loadSale("sale-1234")).sale.stage,"mail");
  time+=200000;
  failMail=false;
  await runReceipts();
  assert.equal(mail.at(-1).to,buyer);
  assert.ok(mail.at(-1).text.includes("/receipt/"+inn+"/receipt1234/print"));
  await seed("sale-1234");
  await runReceipts();
  assert.equal(income,1);
  drop=true;
  await seed("sale-2222");
  await runReceipts();
  assert.equal(refresh,1);
  assert.equal(income,2);
  time+=400000;
  await runReceipts();
  assert.equal(income,2);
  assert.equal((await loadSale("sale-2222")).sale.reason,"unknown");
  assert.equal(mail.at(-1).to,owner);
  assert.equal(due.size,0);
  console.log("OK activation, replay, owner, cutoff, refund, duplicate, refresh, SMTP and FNS failures");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
