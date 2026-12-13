export interface CrmUser {
  id: string;
  email: string;
  user_metadata: { full_name?: string; avatar_url?: string };
  app_metadata: Record<string, unknown>;
  created_at: string;
  email_confirmed_at?: string | null;
}

export interface CrmSession {
  user: CrmUser;
  access_token: string;
  token_type: "bearer";
  expires_at: number;
  expires_in: number;
}

export interface CrmAuthError {
  message: string;
  code?: string;
}
