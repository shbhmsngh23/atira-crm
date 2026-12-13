import { NextRequest, NextResponse } from "next/server";
import { cognitoClientId, cognitoRequest } from "@/lib/backend/cognito";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const { email, code, password } = await request.json();
    if (typeof email !== "string" || typeof code !== "string" || typeof password !== "string" || !email || !code || password.length < 8) {
      return NextResponse.json({ error: "Email, reset code, and a password of at least 8 characters are required." }, { status: 400 });
    }
    await cognitoRequest("ConfirmForgotPassword", { ClientId: await cognitoClientId(), Username: email.trim().toLowerCase(), ConfirmationCode: code.trim(), Password: password });
    return NextResponse.json({ updated: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not reset your password.";
    return NextResponse.json({ error: message, code: (error as { code?: string })?.code }, { status: 400 });
  }
}
