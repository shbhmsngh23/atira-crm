import "server-only";
import { observePolicy } from "./response-privacy";

import { createHmac } from "node:crypto";
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@/lib/backend/db-types";
import { issuePostgrestToken } from "./cognito";
import { createAuthClient } from "./auth-client";
import { readCognitoSession } from "./cognito-tokens";

const POSTGREST_URL = process.env.POSTGREST_INTERNAL_URL ?? "http://127.0.0.1:3001";

async function createServerDatabaseClient(session: Awaited<ReturnType<typeof readCognitoSession>>, role = "authenticated") {
  if (!session) return null;
  try {
    const token = await issuePostgrestToken(session.accessClaims, role);
    return new PostgrestClient(POSTGREST_URL, { fetch: async (input,init) => {
      const response = await fetch(input,{...init,cache:'no-store'});
      observePolicy(response.headers.get('x-atira-mask'));
      return response;
    }, headers: { Authorization: `Bearer ${token}` } });
  } catch {
    return null;
  }
}

export async function createClient() {
  const session = await readCognitoSession().catch(() => null);
  const db = await createServerDatabaseClient(session);
  const auth = {
    async getUser() { return { data: { user: session?.user ?? null }, error: null }; },
    async getSession() {
      const expires = typeof session?.accessClaims.exp === "number" ? session.accessClaims.exp : 0;
      return { data: { session: session ? { user: session.user, access_token: "cookie-session", token_type: "bearer", expires_at: expires, expires_in: Math.max(0, expires - Math.floor(Date.now() / 1000)) } : null }, error: null };
    },
    async signOut() { return { error: null }; },
  };
  if (!db) {
    return Object.assign(new PostgrestClient(POSTGREST_URL), { auth: { ...createAuthClient(), ...auth } }) as unknown as SupabaseClient;
  }
  return Object.assign(db, { auth: { ...createAuthClient(), ...auth } }) as unknown as SupabaseClient;
}

export function createAdminClient() {
  const secret = process.env.POSTGREST_JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error("POSTGREST_JWT_SECRET is not configured.");
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  // The worker reuses this client across webhook and billing requests.
  // Issue a short-lived credential at dispatch, including for delayed queries.
  return new PostgrestClient(POSTGREST_URL, {
    fetch: async (input, init) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      if (target.origin !== new URL(POSTGREST_URL).origin) throw new Error("Unexpected database host");
      const headers = new Headers(init?.headers);
      const signingInput = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ role: "service_role", sub: "00000000-0000-0000-0000-000000000000", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })}`;
      const token = `${signingInput}.${createHmac("sha256", secret).update(signingInput).digest("base64url")}`;
      headers.set("Authorization", "Bearer " + token);
      return fetch(input, { ...init, headers, redirect: "error", cache: "no-store" });
    },
  });
}
