import { afterEach, describe, expect, it, vi } from "vitest";
import { getInstagramPageBinding, subscribeInstagramMessages } from "./meta";

afterEach(() => vi.unstubAllGlobals());

describe("Instagram Page messaging setup", () => {
  it("resolves the Instagram professional account linked to a Facebook Page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "page-123",
      instagram_business_account: { id: "ig-456", username: "example" },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const binding = await getInstagramPageBinding("page-123", "user-token");

    expect(binding.instagramAccount).toEqual({ id: "ig-456", username: "example" });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toContain("/page-123?");
    expect(url.searchParams.get("fields")).toBe("id,instagram_business_account{id,username},connected_instagram_account{id,username}");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer user-token");
  });

  it("supports the Page connected_instagram_account field", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "page-123",
      connected_instagram_account: { id: "ig-456", username: "example" },
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    const binding = await getInstagramPageBinding("page-123", "user-token");

    expect(binding.instagramAccount).toEqual({ id: "ig-456", username: "example" });
  });

  it("subscribes the Page (not the Instagram account ID) to messaging events", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await subscribeInstagramMessages("page-123", "page-token");

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toContain("/page-123/subscribed_apps?");
    expect(url.searchParams.get("subscribed_fields")).toBe("messages,messaging_postbacks");
    expect(init.method).toBe("POST");
  });
});
