import "server-only";

import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from "jose";
import { trustedClientIp } from "./workspace-privacy";
import { cookies, headers } from "next/headers";
import type { CrmUser } from "./types";

const REGION = process.env.AWS_REGION ?? "ap-south-1";
const POOL_ID = process.env.COGNITO_USER_POOL_ID;
const CLIENT_ID = process.env.COGNITO_APP_CLIENT_ID;
const ACCESS_COOKIE = "atira_access_token";
const ID_COOKIE = "atira_id_token";
const REFRESH_COOKIE = "atira_refresh_token";
const jwks = POOL_ID
  ? createRemoteJWKSet(new URL(`https://cognito-idp.${REGION}.amazonaws.com/${POOL_ID}/.well-known/jwks.json`))
  : null;

function config() {
  if (!POOL_ID || !CLIENT_ID) {
    throw new Error("Cognito is not configured. Set COGNITO_USER_POOL_ID and COGNITO_APP_CLIENT_ID.");
  }
  return { poolId: POOL_ID, clientId: CLIENT_ID, region: REGION };
}

function userFromClaims(claims: JWTPayload): CrmUser {
  if (!claims.sub || typeof claims.email !== "string") {
    throw new Error("Cognito token is missing required user claims.");
  }
  return {
    id: String(claims.sub),
    email: claims.email,
    user_metadata: {
      full_name: typeof claims.name === "string" ? claims.name : undefined,
      avatar_url: typeof claims.picture === "string" ? claims.picture : undefined,
    },
    app_metadata: {},
    created_at: typeof claims.iat === "number" ? new Date(claims.iat * 1000).toISOString() : new Date().toISOString(),
    email_confirmed_at: claims.email_verified === true ? new Date(0).toISOString() : null,
  };
}

export async function verifyCognitoAccessToken(token: string): Promise<{ claims: JWTPayload }> {
  const { poolId, clientId, region } = config();
  if (!jwks) throw new Error("Cognito verification keys are unavailable.");
  const issuer = `https://cognito-idp.${region}.amazonaws.com/${poolId}`;
  const { payload } = await jwtVerify(token, jwks, { issuer, algorithms: ["RS256"] });
  if (payload.token_use !== "access" || payload.client_id !== clientId) {
    throw new Error("Invalid Cognito access token.");
  }
  return { claims: payload };
}

export async function verifyCognitoIdToken(token: string): Promise<{ claims: JWTPayload; user: CrmUser }> {
  const { poolId, clientId, region } = config();
  if (!jwks) throw new Error("Cognito verification keys are unavailable.");
  const issuer = `https://cognito-idp.${region}.amazonaws.com/${poolId}`;
  const { payload } = await jwtVerify(token, jwks, { issuer, audience: clientId, algorithms: ["RS256"] });
  if (payload.token_use !== "id") throw new Error("Invalid Cognito ID token.");
  return { claims: payload, user: userFromClaims(payload) };
}

export async function issuePostgrestToken(claims: JWTPayload, role = "authenticated") {
  const secret = process.env.POSTGREST_JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error("POSTGREST_JWT_SECRET must contain at least 32 characters.");
  if (typeof claims.sub !== "string") throw new Error("Cognito token has no subject.");
  return new SignJWT({
    role,
    atira_ip: trustedClientIp((await headers()).get("x-forwarded-for"), process.env.ATIRA_TRUST_PROXY),
    email: claims.email,
    user_metadata: { name: claims.name },
    app_metadata: {},
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(secret));
}

export async function currentAccessToken() {
  return (await cookies()).get(ACCESS_COOKIE)?.value ?? null;
}

export async function currentUser() {
  const token = (await cookies()).get(ID_COOKIE)?.value;
  if (!token) return null;
  try {
    return (await verifyCognitoIdToken(token)).user;
  } catch {
    return null;
  }
}

export function setAuthCookies(response: Response, tokens: {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresIn?: number;
}) {
  const secure = process.env.NODE_ENV === "production";
  const common = `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  const maxAge = tokens.expiresIn ?? 3600;
  response.headers.append("Set-Cookie", `${ACCESS_COOKIE}=${encodeURIComponent(tokens.accessToken)}; ${common}; Max-Age=${maxAge}`);
  response.headers.append("Set-Cookie", `${ID_COOKIE}=${encodeURIComponent(tokens.idToken)}; ${common}; Max-Age=${maxAge}`);
  if (tokens.refreshToken) {
    response.headers.append("Set-Cookie", `${REFRESH_COOKIE}=${encodeURIComponent(tokens.refreshToken)}; ${common}; Max-Age=${30 * 24 * 3600}`);
  }
}

export function clearAuthCookies(response: Response) {
  const secure = process.env.NODE_ENV === "production";
  const common = `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=0`;
  for (const name of [ACCESS_COOKIE, ID_COOKIE, REFRESH_COOKIE]) {
    response.headers.append("Set-Cookie", `${name}=; ${common}`);
  }
}

export async function cognitoRequest<T>(target: string, payload: Record<string, unknown>): Promise<T> {
  const { region } = config();
  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof body.message === "string" ? body.message : "Cognito request failed.";
    throw Object.assign(new Error(message), { code: body.__type });
  }
  return body as T;
}

export async function cognitoClientId() {
  return config().clientId;
}

export const authCookieNames = { access: ACCESS_COOKIE, id: ID_COOKIE, refresh: REFRESH_COOKIE };
