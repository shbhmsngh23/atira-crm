import { NextRequest, NextResponse } from "next/server";
import { cognitoClientId, cognitoRequest } from "@/lib/backend/cognito";
import { isAllowedAppOrigin } from "@/lib/backend/origin";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: "Origin is not allowed." }, { status: 403 });
  try {
    const { email, password, name } = await request.json();
    if (typeof email !== "string" || typeof password !== "string" || !email || password.length < 8) {
      return NextResponse.json({ error: "Use a valid email address and a password of at least 8 characters." }, { status: 400 });
    }
    await cognitoRequest("SignUp", {
      ClientId: await cognitoClientId(),
      Username: email.trim().toLowerCase(),
      Password: password,
      UserAttributes: [
        { Name: "email", Value: email.trim().toLowerCase() },
        ...(typeof name === "string" && name.trim() ? [{ Name: "name", Value: name.trim() }] : []),
      ],
    });
    return NextResponse.json({ needsConfirmation: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create your account.";
    return NextResponse.json({ error: message, code: (error as { code?: string })?.code }, { status: 400 });
  }
}
