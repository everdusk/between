import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const response = NextResponse.redirect(new URL("/journal", req.url), 307);
  response.headers.set("Cache-Control", "private, no-store");
  response.cookies.set("between_demo_25", "unlink", {
    path: "/journal", maxAge: 1800, sameSite: "lax", secure: true,
  });
  return response;
}
