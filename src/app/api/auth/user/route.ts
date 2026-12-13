import { NextRequest, NextResponse } from "next/server";
import { authCookieNames, cognitoRequest, verifyCognitoIdToken } from "@/lib/backend/cognito";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const accessToken = request.cookies.get(authCookieNames.access)?.value;
  const idToken = request.cookies.get(authCookieNames.id)?.value;
  if (!accessToken || !idToken) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const updates = await request.json() as { password?: string; current_password?: string; email?: string; data?: { full_name?: string } };
    if (updates.password) {
      if (!updates.current_password) return NextResponse.json({ error: "Current password is required." }, { status: 400 });
      await cognitoRequest("ChangePassword", { AccessToken: accessToken, PreviousPassword: updates.current_password, ProposedPassword: updates.password });
    }
    const attributes = [
      ...(updates.email ? [{ Name: "email", Value: updates.email.trim().toLowerCase() }] : []),
      ...(updates.data?.full_name ? [{ Name: "name", Value: updates.data.full_name }] : []),
    ];
    if (attributes.length) await cognitoRequest("UpdateUserAttributes", { AccessToken: accessToken, UserAttributes: attributes });
    const { user } = await verifyCognitoIdToken(idToken);
    return NextResponse.json({ user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update account.";
    return NextResponse.json({ error: message, code: (error as { code?: string })?.code }, { status: 400 });
  }
}
