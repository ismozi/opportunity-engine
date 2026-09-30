import { NextResponse, type NextRequest } from "next/server";

/**
 * Localhost only (SPEC section 5). The server binds 127.0.0.1; this also rejects any request whose Host header is
 * not a loopback name, which blocks DNS-rebinding attacks from web pages you visit.
 */
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  if (!LOOPBACK.test(host)) return new NextResponse("Forbidden: the dashboard only serves localhost.", { status: 403 });
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
