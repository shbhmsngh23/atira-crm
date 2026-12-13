import type { NextRequest } from "next/server";

/**
 * Validate browser Origin headers against the public app URL.
 *
 * In production, Next.js sits behind an HTTPS load balancer and may see an
 * internal HTTP request URL. APP_URL is set by the deployment to the public
 * HTTPS origin, so comparing Origin to request.nextUrl.origin breaks sign-in
 * and other same-origin API requests behind the proxy.
 */
export function isAllowedAppOrigin(request: Pick<NextRequest, "headers" | "nextUrl">): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  let allowedOrigin: string;
  try {
    allowedOrigin = new URL(process.env.APP_URL?.trim() || request.nextUrl.origin).origin;
  } catch {
    return false;
  }

  try {
    const parsedOrigin = new URL(origin);
    // Origin headers are serialized origins (scheme + host + optional port),
    // with no path, credentials, query, or fragment.
    if (parsedOrigin.origin !== origin || parsedOrigin.username || parsedOrigin.password) return false;
    return parsedOrigin.origin === allowedOrigin;
  } catch {
    return false;
  }
}
