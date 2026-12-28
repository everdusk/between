import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requestsBrowserJournal } from "@/lib/landing";
import { movedPage } from "@/lib/public-move";
import { SESSION_COOKIE, sessionSecret } from "@/lib/web-account";
import { accountFromSession } from "@/lib/web-account-store";

export async function proxy(request: NextRequest) {
  if (request.method === "GET" || request.method === "HEAD") {
    const target = movedPage(request.nextUrl.pathname, request.nextUrl.search);
    if (target) return NextResponse.redirect(target, 301);
  }
  const response = NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, follow");
  if (request.nextUrl.pathname === "/") {
    if (requestsBrowserJournal(request.nextUrl.search)) {
      return response;
    }
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    const secret = token && sessionSecret();
    if (token && secret) {
      try {
        if (await accountFromSession(token, secret)) {
          const journal = request.nextUrl.clone();
          journal.searchParams.set("tab", "week");
          const redirect = NextResponse.redirect(journal, 307);
          redirect.headers.set("Cache-Control", "private, no-store");
          return redirect;
        }
      } catch {
        // Keep the public home available if the account store cannot be reached.
      }
    }
    return response;
  }
  if (request.nextUrl.pathname !== "/journal") return response;
  const requested = request.headers.get("x-requested-with") ?? "";
  const referer = request.headers.get("referer") ?? "";
  let fromMax = /oneme/i.test(requested);
  if (!fromMax && referer) {
    try {
      const host = new URL(referer).hostname;
      fromMax = host === "max.ru" || host.endsWith(".max.ru");
    } catch {
      fromMax = false;
    }
  }
  if (fromMax) {
    response.cookies.set("between-max", "1", {
      path: "/journal",
      sameSite: "lax",
      httpOnly: false,
    });
  }
  return response;
}

export const config = {
  matcher: ["/", "/journal", "/about", "/guides/:path*", "/privacy", "/terms", "/personal-data", "/open", "/sitemap.xml"],
};
