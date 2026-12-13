import "server-only";

import { createHmac } from "node:crypto";
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@/lib/backend/db-types";
import { cookies } from "next/headers";
import { issuePostgrestToken } from "./cognito";
import { createAuthClient } from "./auth-client";
import { readCognitoSession } from "./cognito-tokens";

const POSTGREST_URL = process.env.POSTGREST_INTERNAL_URL ?? "http://127.0.0.1:3001";

async function createServerDatabaseClient(role = "authenticated") {
  const session = await readCognitoSession();
  if (!session) return null;
  try {
    const token = await issuePostgrestToken(session.accessClaims, role);
    return new PostgrestClient(POSTGREST_URL, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    return null;
  }
}

export async function createClient() {
  const db = await createServerDatabaseClient();
  const session = await readCognitoSession().catch(() => null);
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
  const signingInput = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ role: "service_role", sub: "00000000-0000-0000-0000-000000000000", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })}`;
  const token = `${signingInput}.${createHmac("sha256", secret).update(signingInput).digest("base64url")}`;
  return new PostgrestClient(POSTGREST_URL, { headers: { Authorization: `Bearer ${token}` } });
}
