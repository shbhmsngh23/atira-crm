import { afterEach, describe, expect, it } from "vitest";
import { isAllowedAppOrigin } from "./origin";

const originalAppUrl = process.env.APP_URL;

function request(origin: string | null, requestUrl = "http://10.0.0.12:3000/api/auth/login") {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  return { headers, nextUrl: new URL(requestUrl) } as never;
}

afterEach(() => {
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
});

describe("isAllowedAppOrigin", () => {
  it("accepts the configured public origin behind an internal HTTP proxy", () => {
    process.env.APP_URL = "https://chat.atiralabs.com";
    expect(isAllowedAppOrigin(request("https://chat.atiralabs.com"))).toBe(true);
  });

  it("rejects origins outside the configured app origin", () => {
    process.env.APP_URL = "https://chat.atiralabs.com";
    expect(isAllowedAppOrigin(request("https://evil.example"))).toBe(false);
  });

  it("rejects malformed origins and values containing a path", () => {
    process.env.APP_URL = "https://chat.atiralabs.com";
    expect(isAllowedAppOrigin(request("not an origin"))).toBe(false);
    expect(isAllowedAppOrigin(request("https://chat.atiralabs.com/path"))).toBe(false);
  });

  it("allows requests without an Origin header and falls back to the request origin locally", () => {
    delete process.env.APP_URL;
    expect(isAllowedAppOrigin(request(null))).toBe(true);
    expect(isAllowedAppOrigin(request("http://10.0.0.12:3000"))).toBe(true);
    expect(isAllowedAppOrigin(request("https://chat.atiralabs.com"))).toBe(false);
  });
});
