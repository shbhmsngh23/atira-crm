import { NextRequest, NextResponse } from "next/server";
import { cognitoClientId, cognitoRequest } from "@/lib/backend/cognito";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const { email, code } = await request.json();
    if (typeof email !== "string" || typeof code !== "string" || !email || !code) return NextResponse.json({ error: "Email and confirmation code are required." }, { status: 400 });
    await cognitoRequest("ConfirmSignUp", { ClientId: await cognitoClientId(), Username: email.trim().toLowerCase(), ConfirmationCode: code.trim() });
    return NextResponse.json({ user: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not confirm your account.";
    return NextResponse.json({ error: message, code: (error as { code?: string })?.code }, { status: 400 });
  }
}
