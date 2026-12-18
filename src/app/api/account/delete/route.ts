import { NextResponse } from "next/server";
import { actorFromRequest } from "@/lib/account-actor";
import { accountReady, accountUnavailable, clearSession } from "@/lib/account-http";
import { eraseActorData } from "@/lib/erase-account";
import { journalCacheId } from "@/lib/redis";

/** Erase only the authenticated account, including linked journals and bot history. */
export async function POST(req: Request) {
  if (!accountReady()) return accountUnavailable();
  const actor = await actorFromRequest(req);
  if (!actor) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || !("confirm" in body) || body.confirm !== "erase") {
    return NextResponse.json({ ok: false, error: "confirm" }, { status: 400 });
  }
  try {
    const cacheId = await journalCacheId(actor.id);
    const erased = await eraseActorData(actor);
    if (!erased) return accountUnavailable();
    return clearSession(NextResponse.json({ ok: true, cacheId }));
  } catch {
    return NextResponse.json({ ok: false, error: "erase_fail" }, { status: 502 });
  }
}
