import { trackIntent } from "@/lib/analytics";
import { actorFromRequest } from "@/lib/account-actor";
import { ensureTelegramAccount } from "@/lib/web-account-store";
import { webStorageId } from "@/lib/web-account";
import { billingAction, processSubscriptions } from "@/lib/subscription-server";

export const maxDuration=60;
const fail=(status:number)=>Response.json({ok:false},{status});

export async function POST(req:Request) {
  if (req.headers.get("content-type")?.split(";")[0]!=="application/json") return fail(400);
  const data=await req.json().catch(()=>null);
  if (!data || !["start","refresh","cancel","change","revoke"].includes(data.action)) return fail(400);
  const actor=await actorFromRequest(req);
  if (!actor || (actor.messenger==="web" && (data.action==="start" || req.headers.get("origin")!==new URL(req.url).origin))) return fail(403);
  let owner=actor.id;
  if (actor.messenger==="telegram" && !owner.startsWith("web:") && actor.telegramUserId) {
    if (data.action==="refresh") return Response.json({ok:true});
    const account=await ensureTelegramAccount(actor.telegramUserId,actor.telegramUsername??undefined);
    if (!account) return fail(503);
    owner=webStorageId(account.id);
  }
  const result=await billingAction(owner,data,actor.messenger).catch(()=>fail(503));
  if (data.action==="start" && result.ok) await trackIntent(actor.messenger,actor.analyticsId,"checkout");
  return result;
}

export async function GET(req:Request) {
  const secret=process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get("authorization")!=="Bearer "+secret) return fail(401);
  return processSubscriptions().then(result=>Response.json(result,{status:result.failed?503:200})).catch(()=>fail(503));
}
