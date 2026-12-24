import { NextRequest, NextResponse } from "next/server";
import { createAcquisition } from "@/lib/acquisition-store";
import { landingQrSvg } from "@/lib/landing-qr";
import { getRedis } from "@/lib/redis";

const LANDING = "https://feelbetween.app";
const cors = {
  "Access-Control-Allow-Origin": LANDING,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin",
};

export async function OPTIONS(req: NextRequest) {
  if (req.headers.get("origin") !== LANDING) return new NextResponse(null, { status: 403 });
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  const headers = { "Cache-Control": "no-store", ...cors };
  if (origin !== LANDING) return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return NextResponse.json({ error: "bad_input" }, { status: 415, headers });
  }
  if (Number(req.headers.get("content-length")) > 2048) return NextResponse.json({ error: "too_large" }, { status: 413, headers });
  try {
    const text = await req.text();
    if (text.length > 2048) return NextResponse.json({ error: "too_large" }, { status: 413, headers });
    const input = JSON.parse(text) as { clientId?: unknown; yclid?: unknown; ref?: unknown; tags?: unknown };
    if (!input || typeof input !== "object" || Array.isArray(input)) return NextResponse.json({ error: "bad_input" }, { status: 400, headers });
    const redis = getRedis();
    if (!redis) return NextResponse.json({ ref: null }, { headers });
    const ref = await createAcquisition(redis, {
      clientId: input.clientId, yclid: input.yclid,
      ref: input.ref, tags: input.tags,
    });
    const openUrl = new URL(LANDING + "/open/");
    if (ref) openUrl.searchParams.set("ref", ref);
    const response = NextResponse.json({ ref, qr: ref ? await landingQrSvg(openUrl.toString()) : null }, { headers });
    return response;
  } catch {
    // Attribution must never stop the visitor opening a messenger.
    return NextResponse.json({ ref: null }, { headers });
  }
}
