import "server-only";

import { cookies } from "next/headers";
import { authCookieNames, verifyCognitoAccessToken, verifyCognitoIdToken } from "./cognito";

export async function readCognitoSession() {
  const jar = await cookies();
  const accessToken = jar.get(authCookieNames.access)?.value;
  const idToken = jar.get(authCookieNames.id)?.value;
  if (!accessToken || !idToken) return null;
  const [{ claims: accessClaims }, { claims: idClaims, user }] = await Promise.all([
    verifyCognitoAccessToken(accessToken),
    verifyCognitoIdToken(idToken),
  ]);
  if (accessClaims.sub !== idClaims.sub) throw new Error("Cognito session tokens do not belong to the same user.");
  return { accessToken, idToken, accessClaims: { ...accessClaims, ...idClaims }, user };
}
