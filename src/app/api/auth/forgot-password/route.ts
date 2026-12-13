import { NextRequest, NextResponse } from "next/server";
import { cognitoClientId, cognitoRequest } from "@/lib/backend/cognito";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const { email } = await request.json();
    if (typeof email !== "string" || !email) return NextResponse.json({ error: "Email is required." }, { status: 400 });
    await cognitoRequest("ForgotPassword", { ClientId: await cognitoClientId(), Username: email.trim().toLowerCase() });
    return NextResponse.json({ sent: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not send a reset code.";
    return NextResponse.json({ error: message, code: (error as { code?: string })?.code }, { status: 400 });
  }
}
