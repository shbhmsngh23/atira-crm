import type { CrmAuthError, CrmSession, CrmUser } from "./types";

type AuthEvent = "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED" | "USER_UPDATED";
type AuthListener = (event: AuthEvent, session: CrmSession | null) => void;
const listeners = new Set<AuthListener>();

async function request<T>(path: string, body?: unknown): Promise<{ data: T | null; error: CrmAuthError | null }> {
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      return { data: null, error: { message: String(payload.error ?? "Authentication request failed."), code: String(payload.code ?? "") } };
    }
    return { data: payload as T, error: null };
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : "Network error" } };
  }
}

async function getSession() {
  const result = await request<{ user: CrmUser | null; session: CrmSession | null }>("/api/auth/session");
  return { data: { session: result.data?.session ?? null }, error: result.error };
}

async function getUser() {
  const result = await request<{ user: CrmUser | null }>("/api/auth/session");
  return { data: { user: result.data?.user ?? null }, error: result.error };
}

export function createAuthClient() {
  return {
    getSession,
    getUser,
    async signInWithPassword(credentials: { email: string; password: string }) {
      const result = await request<{ user: CrmUser; session: CrmSession }>("/api/auth/login", credentials);
      if (result.data) for (const listener of listeners) listener("SIGNED_IN", result.data.session);
      return { data: result.data ?? { user: null, session: null }, error: result.error };
    },
    async signUp(input: { email: string; password: string; options?: { data?: Record<string, unknown> } }) {
      const result = await request<{ user: CrmUser | null; needsConfirmation: boolean }>("/api/auth/signup", {
        email: input.email,
        password: input.password,
        name: input.options?.data?.full_name,
      });
      return { data: { user: result.data?.user ?? null, session: null }, error: result.error };
    },
    async signOut() {
      const result = await request("/api/auth/logout", {});
      for (const listener of listeners) listener("SIGNED_OUT", null);
      return { error: result.error };
    },
    async resetPasswordForEmail(email: string) {
      const result = await request("/api/auth/forgot-password", { email });
      return { data: result.data, error: result.error };
    },
    async confirmSignUp(email: string, code: string) {
      const result = await request<{ user: CrmUser | null }>("/api/auth/confirm-signup", { email, code });
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },
    async confirmPasswordReset(email: string, code: string, password: string) {
      const result = await request("/api/auth/confirm-password", { email, code, password });
      return { data: result.data, error: result.error };
    },
    async updateUser(attributes: { password?: string; current_password?: string; email?: string; data?: Record<string, unknown> }) {
      const result = await request<{ user: CrmUser }>("/api/auth/user", attributes);
      if (result.data) for (const listener of listeners) listener("USER_UPDATED", null);
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },
    async verifyOtp(input: { email: string; token: string; type: "signup" | "recovery" }) {
      const route = input.type === "recovery" ? "/api/auth/confirm-password" : "/api/auth/confirm-signup";
      const result = await request<{ user: CrmUser | null; session: CrmSession | null }>(route, {
        email: input.email,
        code: input.token,
      });
      if (result.data?.session) for (const listener of listeners) listener("SIGNED_IN", result.data.session);
      return { data: result.data ?? { user: null, session: null }, error: result.error };
    },
    async exchangeCodeForSession() {
      return { data: { user: null, session: null }, error: { message: "Cognito email verification uses a one-time code." } };
    },
    onAuthStateChange(callback: AuthListener) {
      listeners.add(callback);
      void getSession().then(({ data }) => callback("INITIAL_SESSION", data.session));
      return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
    },
  };
}
