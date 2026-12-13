import { NextRequest } from "next/server";
import type { JWTPayload } from "jose";
import { authCookieNames, issuePostgrestToken, verifyCognitoAccessToken, verifyCognitoIdToken } from "@/lib/backend/cognito";
import { isAllowedAppOrigin } from "@/lib/backend/origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const token = request.cookies.get(authCookieNames.access)?.value;
  const idToken = request.cookies.get(authCookieNames.id)?.value;
  if (!token || !idToken) return new Response(JSON.stringify({ message: "Unauthorized", code: "401" }), { status: 401, headers: { "content-type": "application/json" } });
  if (!isAllowedAppOrigin(request)) return new Response(JSON.stringify({ message: "Origin is not allowed." }), { status: 403, headers: { "content-type": "application/json" } });

  let claims: JWTPayload;
  try {
    const [{ claims: accessClaims }, { claims: idClaims }] = await Promise.all([
      verifyCognitoAccessToken(token),
      verifyCognitoIdToken(idToken),
    ]);
    if (accessClaims.sub !== idClaims.sub) throw new Error("Session token subjects do not match.");
    claims = { ...accessClaims, ...idClaims };
  } catch {
    return new Response(JSON.stringify({ message: "Unauthorized", code: "401" }), { status: 401, headers: { "content-type": "application/json" } });
  }

  try {
    const dbToken = await issuePostgrestToken(claims);
    const { path } = await context.params;
    const target = new URL(`/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`, process.env.POSTGREST_INTERNAL_URL ?? "http://127.0.0.1:3001");
    const headers = new Headers();
    for (const header of ["accept", "content-type", "prefer", "accept-profile", "content-profile", "range", "range-unit", "if-match", "if-none-match"]) {
      const value = request.headers.get(header);
      if (value) headers.set(header, value);
    }
    headers.set("authorization", `Bearer ${dbToken}`);
    headers.set("accept-profile", request.headers.get("accept-profile") ?? "public");
    headers.set("content-profile", request.headers.get("content-profile") ?? "public");
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer(),
      cache: "no-store",
    });
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    responseHeaders.set("cache-control", "no-store");
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
  } catch (error) {
    console.error("[AWS database proxy]", error);
    return new Response(JSON.stringify({ message: "Database service is unavailable.", code: "DATABASE_UNAVAILABLE" }), { status: 502, headers: { "content-type": "application/json" } });
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
