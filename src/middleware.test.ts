import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

const SESSION_COOKIES = {
  atira_access_token: "access-token",
  atira_id_token: "id-token",
};

function request(path: string, authenticated = false) {
  const req = new NextRequest(`https://app.test${path}`);
  if (authenticated) {
    req.cookies.set("atira_access_token", SESSION_COOKIES.atira_access_token);
    req.cookies.set("atira_id_token", SESSION_COOKIES.atira_id_token);
  }
  return req;
}

describe("middleware — AWS Cognito cookie sessions", () => {
  it("redirects an authenticated user away from login", async () => {
    const response = await middleware(request("/login", true));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/dashboard");
  });

  it("sends an authenticated invite visitor to the invite", async () => {
    const response = await middleware(request("/login?invite=abc123", true));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/join/abc123");
  });

  it("redirects a visitor without both session cookies to login", async () => {
    const response = await middleware(request("/dashboard"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");

    const partial = new NextRequest("https://app.test/dashboard");
    partial.cookies.set("atira_access_token", SESSION_COOKIES.atira_access_token);
    const partialResponse = await middleware(partial);
    expect(new URL(partialResponse.headers.get("location")!).pathname).toBe("/login");
  });

  it("passes through an authenticated dashboard request", async () => {
    const response = await middleware(request("/dashboard", true));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("requires a session for each dashboard route group", async () => {
    const paths = [
      "/dashboard", "/inbox", "/contacts", "/pipelines", "/broadcasts",
      "/automations", "/flows", "/agents", "/notifications", "/settings", "/admin",
    ];
    for (const path of paths) {
      const response = await middleware(request(path));
      expect(new URL(response.headers.get("location")!).pathname, path).toBe("/login");
    }
  });
});
