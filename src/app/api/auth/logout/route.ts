import { NextRequest, NextResponse } from "next/server";
import { authCookieNames, clearAuthCookies, cognitoRequest } from "@/lib/backend/cognito";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const accessToken = request.cookies.get(authCookieNames.access)?.value;
  if (accessToken) {
    try { await cognitoRequest("GlobalSignOut", { AccessToken: accessToken }); } catch { /* Local cookie removal still ends this browser session. */ }
  }
  const response = NextResponse.json({ signedOut: true });
  clearAuthCookies(response);
  return response;
}
