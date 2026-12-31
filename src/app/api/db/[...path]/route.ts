import { containsMask, phoneAliases, redactPhones } from "@/lib/backend/workspace-privacy";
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
    const payload = ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer();
    if(payload?.byteLength && headers.get('content-type')?.includes('json')) {
      let parsed;
      try { parsed=JSON.parse(new TextDecoder().decode(payload)) }
      catch { return Response.json({message:'Invalid JSON'},{status:400}) }
      if(containsMask(parsed))return Response.json({message:'Remove masked values before saving.'},{status:422})
    }
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: payload,
      cache: "no-store",
    });
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    responseHeaders.set("cache-control", "no-store");
    const mask = responseHeaders.get('x-atira-mask');
    responseHeaders.delete('x-atira-mask');
    if (upstream.ok && process.env.ATIRA_TRUST_PROXY === 'alb-append' && mask !== 'yes' && mask !== 'no') {
      return Response.json({message:'Workspace policy unavailable'},{status:503});
    }
    if (!upstream.ok && mask !== 'no' && process.env.ATIRA_TRUST_PROXY === 'alb-append') {
      return Response.json({message:'Database request rejected'},{status:upstream.status});
    }
    if (mask === 'yes') {
      responseHeaders.delete('location');
      responseHeaders.delete('content-location');
    }
    if (mask === 'yes' && upstream.body && request.method !== 'HEAD') {
      const type = responseHeaders.get('content-type') ?? '';
      if (!type.includes('json')) return Response.json({message:'JSON required'},{status:403});
      const aliases = phoneAliases(request.nextUrl.searchParams.getAll('select'));
      const body = await upstream.text();
      return new Response(body ? JSON.stringify(redactPhones(JSON.parse(body), aliases)) : null,
        {status:upstream.status, headers:responseHeaders});
    }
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
