import { NextRequest, NextResponse } from "next/server";
import { messengerStartUrl } from "@/lib/acquisition";

/** The fixed destination also works before the landing's JS or Metrika has loaded. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ messenger: string }> }) {
  const { messenger } = await ctx.params;
  if (messenger !== "telegram" && messenger !== "max") return new NextResponse(null, { status: 404 });
  // Legacy links still open the bot, without attaching a website visit.
  const response = NextResponse.redirect(messengerStartUrl(messenger), 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
