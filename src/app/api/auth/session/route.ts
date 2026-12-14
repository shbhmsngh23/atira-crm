import { NextRequest, NextResponse } from "next/server";
import { authCookieNames, cognitoClientId, cognitoRequest, setAuthCookies, verifyCognitoAccessToken, verifyCognitoIdToken } from "@/lib/backend/cognito";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const accessToken = request.cookies.get(authCookieNames.access)?.value;
  const idToken = request.cookies.get(authCookieNames.id)?.value;
  const refreshToken = request.cookies.get(authCookieNames.refresh)?.value;
  try {
    if (!accessToken || !idToken) throw new Error("Refresh required");
    const [{ claims: accessClaims }, { claims: idClaims, user }] = await Promise.all([verifyCognitoAccessToken(accessToken), verifyCognitoIdToken(idToken)]);
    if (!accessClaims.sub || accessClaims.sub !== idClaims.sub) return NextResponse.json({ user: null, session: null }, { status: 401 });
    const expiresAt = typeof accessClaims.exp === "number" ? accessClaims.exp : 0;
    if (refreshToken && expiresAt < Date.now() / 1000 + 310) throw new Error("Refresh due");
    const session = { user, access_token: "cookie-session", token_type: "bearer", expires_at: expiresAt, expires_in: Math.max(0, expiresAt - Math.floor(Date.now() / 1000)) };
    return NextResponse.json({ user, session }, { headers: { "cache-control": "no-store" } });
  } catch {
    if (!refreshToken) return NextResponse.json({ user: null, session: null }, { headers: { "cache-control": "no-store" } });
    try {
      const refreshed = await cognitoRequest<{ AuthenticationResult?: { AccessToken?: string; IdToken?: string; ExpiresIn?: number } }>("InitiateAuth", {
        AuthFlow: "REFRESH_TOKEN_AUTH",
        ClientId: await cognitoClientId(),
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      });
      const result = refreshed.AuthenticationResult;
      if (!result?.AccessToken || !result.IdToken) throw new Error("Cognito did not refresh the session.");
      const [{ claims: accessClaims }, { claims: idClaims, user }] = await Promise.all([verifyCognitoAccessToken(result.AccessToken), verifyCognitoIdToken(result.IdToken)]);
      if (!accessClaims.sub || accessClaims.sub !== idClaims.sub) throw new Error("Mismatched session");
      const response = NextResponse.json({ user, session: { user, access_token: "cookie-session", token_type: "bearer", expires_at: accessClaims.exp, expires_in: result.ExpiresIn ?? 3600 } }, { headers: { "cache-control": "no-store" } });
      setAuthCookies(response, { accessToken: result.AccessToken, idToken: result.IdToken, expiresIn: result.ExpiresIn });
      return response;
    } catch {
      return NextResponse.json({ user: null, session: null }, { headers: { "cache-control": "no-store" } });
    }
  }
}
