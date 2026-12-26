import { activate, enabled } from "@/lib/npd-session";
import { mailConfigFromEnv } from "@/lib/otp-mail";

export const maxDuration=35;
export async function POST(req:Request) {
  const reply=(status:number)=>Response.json({ok:status===200},{status,headers:{"Cache-Control":"no-store"}});
  const size=Number(req.headers.get("content-length"));
  const signature=req.headers.get("x-between-signature");
  if (!enabled() || !signature || req.headers.get("content-type")!=="application/json" ||
      !(size>0 && size<=20000)) return reply(404);
  if (!mailConfigFromEnv()?.secure) return reply(503);
  try {
    const ok=await activate(await req.text(),signature);
    return reply(ok===null?409:ok?200:403);
  } catch {
    console.error("npd_activation_failed");
    return reply(502);
  }
}
