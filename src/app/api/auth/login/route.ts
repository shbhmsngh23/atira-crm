import { NextRequest, NextResponse } from "next/server";
import { cognitoClientId, cognitoRequest, setAuthCookies, verifyCognitoAccessToken, verifyCognitoIdToken } from "@/lib/backend/cognito";
import { createAdminClient } from "@/lib/backend/server";
import { isAllowedAppOrigin } from "@/lib/backend/origin";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: "Origin is not allowed." }, { status: 403 });
  try {
    const { email, password } = await request.json();
    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }
    const auth = await cognitoRequest<{ AuthenticationResult?: { AccessToken?: string; IdToken?: string; RefreshToken?: string; ExpiresIn?: number }; ChallengeName?: string }>("InitiateAuth", {
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: await cognitoClientId(),
      AuthParameters: { USERNAME: email.trim().toLowerCase(), PASSWORD: password },
    });
    const result = auth.AuthenticationResult;
    if (!result?.AccessToken || !result.IdToken) {
      return NextResponse.json({ error: "Additional sign-in verification is not configured yet." }, { status: 401 });
    }
    const [{ claims: accessClaims }, { user }] = await Promise.all([
      verifyCognitoAccessToken(result.AccessToken),
      verifyCognitoIdToken(result.IdToken),
    ]);
    const expiresAt = typeof accessClaims.exp === "number" ? accessClaims.exp : Math.floor(Date.now() / 1000) + (result.ExpiresIn ?? 3600);
    const session = {
      user,
      access_token: "cookie-session",
      token_type: "bearer" as const,
      expires_at: expiresAt,
      expires_in: Math.max(0, expiresAt - Math.floor(Date.now() / 1000)),
    };
    const response = NextResponse.json({ user, session });
    setAuthCookies(response, { accessToken: result.AccessToken, idToken: result.IdToken, refreshToken: result.RefreshToken, expiresIn: result.ExpiresIn });
    try {
      const db = await createAdminClient();
      await db.rpc("bootstrap_cognito_user", { p_user_id: user.id, p_email: user.email, p_full_name: user.user_metadata.full_name ?? "" });
    } catch (error) {
      console.error("[Cognito login] profile bootstrap deferred:", error);
    }
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not sign in.";
    return NextResponse.json({ error: message, code: (error as { code?: string })?.code }, { status: 401 });
  }
}
