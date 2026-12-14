import type { PostgrestClient, PostgrestError } from "@supabase/postgrest-js";
import type { CrmUser } from "./types";

export type DatabaseClient = PostgrestClient & {
  auth: AuthClient;
  channel: (topic: string) => RealtimeChannel;
  removeChannel: (channel: RealtimeChannel) => Promise<string>;
};

export interface RealtimePayload {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: unknown;
  old: unknown;
  schema: string;
  table: string;
}

export interface RealtimeChannel {
  on(eventName: string, filter: { event?: string; table?: string; filter?: string; schema?: string }, callback: (payload: RealtimePayload) => void): RealtimeChannel;
  subscribe(callback?: (status: string) => void): RealtimeChannel;
  unsubscribe(): Promise<string>;
  track(state: Record<string, unknown>): Promise<string>;
  presenceState(): Record<string, unknown[]>;
  topic: string;
}

export interface AuthClient {
  getSession(): Promise<{ data: { session: import("./types").CrmSession | null }; error: import("./types").CrmAuthError | null }>;
  getUser(): Promise<{ data: { user: import("./types").CrmUser | null }; error: import("./types").CrmAuthError | null }>;
  signInWithPassword(credentials: { email: string; password: string }): Promise<{ data: { user: import("./types").CrmUser | null; session: import("./types").CrmSession | null }; error: import("./types").CrmAuthError | null }>;
  signUp(input: { email: string; password: string; options?: { data?: Record<string, unknown> } }): Promise<{ data: { user: import("./types").CrmUser | null; session: import("./types").CrmSession | null }; error: import("./types").CrmAuthError | null }>;
  signOut(options?: { scope?: "local" | "global" | "others" }): Promise<{ error: import("./types").CrmAuthError | null }>;
  resetPasswordForEmail(email: string): Promise<{ data: unknown; error: import("./types").CrmAuthError | null }>;
  confirmSignUp(email: string, code: string): Promise<{ data: { user: import("./types").CrmUser | null }; error: import("./types").CrmAuthError | null }>;
  confirmPasswordReset(email: string, code: string, password: string): Promise<{ data: unknown; error: import("./types").CrmAuthError | null }>;
  updateUser(attributes: { password?: string; current_password?: string; email?: string; data?: Record<string, unknown> }): Promise<{ data: { user: import("./types").CrmUser | null }; error: import("./types").CrmAuthError | null }>;
  verifyOtp(input: { email: string; token: string; type: "signup" | "recovery" }): Promise<{ data: { user: import("./types").CrmUser | null; session: import("./types").CrmSession | null }; error: import("./types").CrmAuthError | null }>;
  exchangeCodeForSession(): Promise<{ data: { user: null; session: null }; error: import("./types").CrmAuthError }>;
  onAuthStateChange(callback: (event: "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED" | "USER_UPDATED", session: import("./types").CrmSession | null) => void): { data: { subscription: { unsubscribe(): boolean } } };
}

// Temporary source-compatibility aliases while the existing domain modules
// are moved from Supabase's combined client to the AWS/PostgREST adapter.
export type SupabaseClient = DatabaseClient;
export type User = CrmUser;
export type EmailOtpType = "signup" | "invite" | "magiclink" | "recovery" | "email_change" | "email" | "sms" | "phone_change";
export type { PostgrestError };
