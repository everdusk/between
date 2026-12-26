import { createPublicKey, verify } from "node:crypto";
import { getRedis } from "./redis";
import { sealPrivateRecord, readPrivateJson } from "./private-storage";
import { normalizeEmail } from "./account-validation";

const sessionKey = "between:npd:auth:v1";
const guard = sessionKey+":lock";
export type TaxSession = {
  deviceId:string; refreshToken:string; token:string; expires:number; since:number; owner:string;
};
export const seller = () => process.env.NPD_SELLER_INN?.trim() ?? "";
export const enabled = () => process.env.VERCEL_ENV === "production" &&
  process.env.NPD_MODE === "auto" && /^\d{12}$/.test(seller()) &&
  !!process.env.NPD_LOGIN_PUBLIC_KEY;

export async function locked<T>(handler:()=>Promise<T>) {
  const redis = getRedis()!;
  const nonce = crypto.randomUUID();
  if (!await redis.set(guard,nonce,{nx:true,ex:90})) return null;
  try { return await handler(); }
  finally {
    await redis.eval("if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",[guard],[nonce]);
  }
}

export async function current() {
  const raw = await getRedis()!.get<string>(sessionKey);
  if (!raw?.startsWith("between:encrypted:")) return null;
  return readPrivateJson<TaxSession>(sessionKey,raw);
}

async function save(session:TaxSession) {
  const raw = sealPrivateRecord(sessionKey,JSON.stringify(session));
  if (!raw.startsWith("between:encrypted:")) throw Error("encryption");
  if (!await getRedis()!.set(sessionKey,raw,{ex:86400*365})) throw Error("storage");
}

// Limited to the three operations used by this service. Never retry a write
// after a transport error and never log provider responses or request bodies.
export async function taxRequest(path:"auth/token"|"user"|"income",token?:string,body?:object) {
  const r = await fetch("https://lknpd.nalog.ru/api/v1/"+path,{
    method:body?"POST":"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8500),
    headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
    body:body?JSON.stringify(body):undefined,
  });
  if (!r.ok) throw Error("tax provider");
  return await r.json();
}

function valid(value:unknown):value is string {
  return typeof value === "string" && /^[!-~]{12,8192}$/.test(value);
}
async function check(session:TaxSession) {
  if (!valid(session.token) || !valid(session.refreshToken) ||
      !Number.isFinite(session.expires) || session.expires <= Date.now()+30000 ||
      !Number.isFinite(session.since) || session.since <= 0 ||
      (await taxRequest("user",session.token)).inn !== seller()) throw Error("profile");
  await save(session);
  return session;
}

export async function fresh(session:TaxSession) {
  if (session.expires > Date.now()+60000) return session;
  const result = await taxRequest("auth/token",undefined,{
    refreshToken:session.refreshToken, deviceInfo:{
      sourceDeviceId:session.deviceId, sourceType:"WEB", appVersion:"1.0.0",
      metaDetails:{userAgent:"Between NPD/1.0"},
    },
  });
  return check({...session,token:result.token,refreshToken:result.refreshToken,
    expires:Date.parse(result.tokenExpireIn)});
}

// Only the owner-held launcher can authorize a session. No password or SMS
// code is accepted here. The signed request expires and can only be used once.
export async function activate(text:string,signature:string) {
  if (!enabled() || text.length>20000 || !/^[a-zA-Z0-9_-]{86}$/.test(signature)) return false;
  const key = createPublicKey({key:Buffer.from(process.env.NPD_LOGIN_PUBLIC_KEY!,"base64"),format:"der",type:"spki"});
  if (!verify(null,Buffer.from(text),key,Buffer.from(signature,"base64url"))) return false;
  const data = JSON.parse(text);
  const owner=normalizeEmail(data.owner);
  if (!owner || /[<>,;\s\p{Cc}]/u.test(owner)) return false;
  if (!Number.isSafeInteger(data.at) || Math.abs(Date.now()-data.at)>120000 ||
      !/^[a-f0-9-]{36}$/.test(data.deviceId) || !valid(data.token) || !valid(data.refreshToken)) return false;
  return locked(async()=>{
    const redis=getRedis()!;
    if (!await redis.set(sessionKey+":used:"+data.deviceId,"1",{nx:true,ex:360})) return false;
    const prev = await current();
    const since = prev?.since ?? Date.now();
    await check({since,owner,deviceId:data.deviceId,token:data.token,refreshToken:data.refreshToken,expires:data.expires});
    return true;
  });
}
