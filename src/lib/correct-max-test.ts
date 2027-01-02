import { createHash } from "node:crypto";
import type { Redis } from "@upstash/redis";
import { analyticsDedupToken } from "./analytics";
import { analyticsCounterKey } from "./analytics-model";
import { landingKey, prefix } from "./landing-funnel";
import { loadAccount, resolveMaxJournalId } from "./web-account-store";
import { listUserIds } from "./redis";

// Temporary owner-only correction. No payment, account or date is taken from the request.
const booked = "between:analytics:sbp-booked";
const dedup = "between:analytics:dedup:paid";
const audit = "between:analytics:adjusted:owner-max-20270102";
const fingerprints = [
  "a7f2da2a43f7eb9976946a862b1e2a3bc037846d97a0169c54cdcc6a6d53273b",
  "29554acef89745b8a01b1d6adde9148e0d0f15aec58ae8b1038d287f9bb54054",
];

const adjust = `
if redis.call("EXISTS",KEYS[1])==1 then return "already" end
if redis.call("HGET",KEYS[2],"day")~=ARGV[1] or redis.call("HGET",KEYS[2],"paid")~="1" or
   redis.call("SISMEMBER",KEYS[3],KEYS[2])~=1 then return "cohort changed" end
for i=1,tonumber(ARGV[2]) do
  if redis.call("SISMEMBER",KEYS[5],ARGV[2+i])~=1 then return "missing charge" end
end
for _,k in ipairs({KEYS[4],KEYS[6],KEYS[7]}) do
  if k and not string.match(redis.call("GET",k) or "", "^[1-9]%d*$") then return "counter mismatch" end
end
local prior="bot_start"
for _,stage in ipairs({"paywall","onboarding_complete","goal","onboarding_therapy","onboarding_age","onboarding_name","onboarding_gender","adult","onboarding_welcome"}) do
  if redis.call("HEXISTS",KEYS[2],stage)==1 then prior=stage; break end
end
local last=redis.call("HGET",KEYS[2],"last")
local blocked=redis.call("HGET",KEYS[2],"blockedAfter")
redis.call("SET",KEYS[1],cjson.encode({cohort=ARGV[1],payments=ARGV[2],last=last,blocked=blocked,member=KEYS[2]}),"EX",2592000)
redis.call("HDEL",KEYS[2],"paid")
if last=="paid" then redis.call("HSET",KEYS[2],"last",prior) end
if blocked=="paid" then redis.call("HSET",KEYS[2],"blockedAfter",prior) end
redis.call("DECR",KEYS[4])
redis.call("DECR",KEYS[6])
if KEYS[7] then redis.call("DECR",KEYS[7]) end
return "corrected"
`;

export async function correctTest(redis:Redis, write:boolean) {
  if(process.env.VERCEL_ENV!=="production" || Date.now()>Date.parse("2027-01-03T21:00:00Z")) return "expired";
  if(await redis.exists(audit)) return "already";
  const pepper=process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
  if(!pepper) return "configuration";
  const payments=await redis.smembers<string[]>(booked);
  const [renewal,first]=fingerprints.map(hash=>payments.find(id=>createHash("sha256").update(String(id)).digest("hex")===hash));
  if(!renewal) return "unmatched renewal";
  const tokens=new Set(await redis.smembers<string[]>(dedup));
  const token=(id:string,owner:string)=>analyticsDedupToken(pepper,"max:"+owner+":paid:"+id);
  const active=await redis.zrange<string[]>("between:billing:due",0,100);
  let owner=active.find(id=>tokens.has(token(renewal,id)));
  if(!owner) {
    for(const chat of await listUserIds()){
      if(!/^max:\d+$/.test(chat)) continue;
      const member=landingKey("max",chat.slice(4),pepper);
      if(!await redis.hexists(member,"paid"))continue;
      const candidate=await resolveMaxJournalId(Number(chat.slice(4)));
      if(tokens.has(token(renewal,candidate))){owner=candidate;break;}
    }
  }
  if(!owner?.startsWith("web:")) return "unmatched account";
  const actor=(await loadAccount(owner.slice(4)))?.maxUserId;
  if(!actor)return "unlinked";
  const matched=owner;
  if(payments.some(id=>id!==renewal && id!==first && tokens.has(token(id,matched))))return "other purchase";
  const key=landingKey("max",actor,pepper);
  const day=await redis.hget<string>(key,"day");
  if(!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day>"2027-01-02" || !await redis.hexists(key,"paid"))return "unmatched cohort";
  const charges=[token(renewal,owner)];
  const counters=[analyticsCounterKey("2027-01-02","paid","max")];
  if(first && tokens.has(token(first,owner))){
    charges.push(token(first,owner));
    counters.push(analyticsCounterKey("2026-12-26","paid","max"));
  }
  const cohort=prefix("max")+day;
  const keys=[audit,key,cohort+":members",cohort+":paid",dedup,...counters];
  if(!write) return "verified "+charges.length+" / "+day;
  return redis.eval<string[],string>(adjust,keys,[day,String(charges.length),...charges]);
}
