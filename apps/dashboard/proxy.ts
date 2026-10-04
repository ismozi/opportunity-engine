import { NextResponse, type NextRequest } from "next/server";
import { decideAccess, isPagePath, PAIR_COOKIE, PAIR_COOKIE_MAX_AGE, PAIR_PARAM } from "./lib/lan";

/**
 * Localhost only (SPEC section 5), unless LAN access is on (`OE_DASHBOARD_LAN=1`, see lib/lan.ts): then devices on
 * your network get in after pairing once. Requests whose Host header is neither a loopback name nor a private LAN
 * address are always refused, which blocks DNS-rebinding attacks from web pages you visit.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  const access = decideAccess(
    { host, path: request.nextUrl.pathname, pairParam: request.nextUrl.searchParams.get(PAIR_PARAM), cookie: request.cookies.get(PAIR_COOKIE)?.value },
    process.env.OE_DASHBOARD_TOKEN || undefined,
  );
  if (access.kind === "deny") return new NextResponse(access.message, { status: access.status });
  if (access.kind === "pair") {
    const url = new URL(request.nextUrl.pathname + request.nextUrl.search, `http://${host}`);
    url.searchParams.delete(PAIR_PARAM);
    const response = NextResponse.redirect(url);
    response.cookies.set(PAIR_COOKIE, process.env.OE_DASHBOARD_TOKEN!, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: PAIR_COOKIE_MAX_AGE,
    });
    return response;
  }
  const response = NextResponse.next();
  // Dashboard pages are never framed: a sandboxed preview that navigates its frame to a dashboard URL gets nothing
  // rendered (agent pages set their own frame-ancestors, so the dashboard can frame them).
  if (!isPagePath(request.nextUrl.pathname)) {
    response.headers.set("content-security-policy", "frame-ancestors 'none'");
    response.headers.set("x-frame-options", "DENY");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
