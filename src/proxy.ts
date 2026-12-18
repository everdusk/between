import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requestsBrowserJournal, webJournalHost } from "@/lib/landing";
import { SESSION_COOKIE, sessionSecret } from "@/lib/web-account";
import { accountFromSession } from "@/lib/web-account-store";

/** Marks the journal tab that MAX itself opened, so the page can stay in Russian. */
export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const { pathname, hostname } = request.nextUrl;
  // A standalone landing deployment never hosts accounts, bot callbacks or checkout.
  if (process.env.BETWEEN_LANDING_ONLY === "1" || hostname === "feelbetween.app" || hostname === "www.feelbetween.app") {
    if (pathname === "/" || pathname === "/api/acquisition") return response;
    if (pathname.startsWith("/api/")) return new NextResponse(null, { status: 404 });
    return NextResponse.redirect(new URL("/", request.url));
  }
  const backup = webJournalHost(hostname);
  if (pathname === "/subscribe" || pathname.startsWith("/journal/")) return response;
  if (pathname.startsWith("/api/")) {
    // Only browser sign-in routes are restricted here. Messenger APIs keep their own authentication.
    const browserLogin = ["/login", "/register", "/otp", "/oauth", "/password/forgot", "/password/reset",
      "/max/start", "/max/wait", "/telegram/start", "/telegram/wait"]
      .some(path => pathname === "/api/account" + path || pathname.startsWith("/api/account" + path + "/"));
    return browserLogin && !backup ? new NextResponse(null, { status: 404 }) : response;
  }
  if (pathname === "/delete" || pathname === "/reset") {
    return backup ? response : NextResponse.redirect(new URL("/", request.url));
  }
  if (pathname === "/") {
    if (!backup) return response;
    if (requestsBrowserJournal(request.nextUrl.search)) {
      response.headers.set("X-Robots-Tag", "noindex, follow");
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
  matcher: [
    "/", "/journal/:path*", "/reset", "/delete", "/subscribe", "/api/:path*",
  ],
};
