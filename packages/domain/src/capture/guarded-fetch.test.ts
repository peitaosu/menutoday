import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanDisplayUrl,
  guardedFetchText,
  isBlockedIpAddress,
  isRedirectAllowed,
  validateOutboundUrl
} from "./guarded-fetch.js";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

vi.mock("undici", () => ({
  Agent: class {},
  fetch: fetchMock
}));

beforeEach(() => {
  fetchMock.mockReset();
});

describe("isBlockedIpAddress", () => {
  it("blocks loopback, private, CGNAT, link-local, multicast, and unspecified ranges", () => {
    for (const ip of [
      "127.0.0.1",
      "::1",
      "10.1.2.3",
      "172.16.0.9",
      "192.168.1.1",
      "100.64.0.1",
      "169.254.169.254",
      "224.0.0.1",
      "0.0.0.0",
      "fc00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "[::ffff:192.168.0.5]"
    ]) {
      expect(isBlockedIpAddress(ip), ip).toBe(true);
    }
  });

  it("allows public addresses and rejects malformed input", () => {
    expect(isBlockedIpAddress("8.8.8.8")).toBe(false);
    expect(isBlockedIpAddress("2606:4700::1111")).toBe(false);
    expect(isBlockedIpAddress("::ffff:8.8.8.8")).toBe(false);
    expect(isBlockedIpAddress("not-an-ip")).toBe(true);
  });
});

describe("validateOutboundUrl", () => {
  it("requires https and blocks local hostnames and IP literals", () => {
    expect(() => validateOutboundUrl("http://example.com/recipe")).toThrow(/Only https/);
    expect(() => validateOutboundUrl("ftp://example.com")).toThrow(/Only https/);
    expect(() => validateOutboundUrl("not a url")).toThrow(/Malformed/);
    expect(() => validateOutboundUrl("https://localhost/recipe")).toThrow(/Local hostnames/);
    expect(() => validateOutboundUrl("https://panel.foo.internal/")).toThrow(/Local hostnames/);
    expect(() => validateOutboundUrl("https://127.0.0.1/recipe")).toThrow(/blocked/);
    expect(() => validateOutboundUrl("https://[::1]/recipe")).toThrow(/blocked/);
    expect(validateOutboundUrl("https://example.com/recipe").hostname).toBe("example.com");
  });
});

describe("cleanDisplayUrl", () => {
  it("strips tracking and platform verification parameters, keeps the rest", () => {
    expect(
      cleanDisplayUrl("https://www.xiaohongshu.com/explore/abc?xsec_token=secret&xsec_source=app&spm=1&utm_content=x&feat=share")
    ).toBe("https://www.xiaohongshu.com/explore/abc?feat=share");
    expect(cleanDisplayUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
  });
});

describe("isRedirectAllowed", () => {
  it("permits same-host, subdomain, and allowlisted shortener hops", () => {
    const from = new URL("https://www.xiaohongshu.com/a");
    expect(isRedirectAllowed(from, new URL("https://www.xiaohongshu.com/b"))).toBe(true);
    expect(isRedirectAllowed(from, new URL("https://xiaohongshu.com/b"))).toBe(true);
    expect(isRedirectAllowed(new URL("https://xhslink.com/abc"), new URL("https://xiaohongshu.com/explore"))).toBe(true);
    expect(isRedirectAllowed(new URL("https://xhslink.com/abc"), new URL("https://evil.example.com"))).toBe(false);
    expect(isRedirectAllowed(from, new URL("https://evil.example.com"))).toBe(false);
  });
});

describe("guardedFetchText", () => {
  it("returns the final text with a cleaned display URL", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("<html><body>菜谱正文</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" }
      })
    );
    const res = await guardedFetchText("https://example.com/recipe?utm_source=x&id=7");
    expect(res.status).toBe(200);
    expect(res.finalUrl).toBe("https://example.com/recipe?utm_source=x&id=7");
    expect(res.displayUrl).toBe("https://example.com/recipe?id=7");
    expect(res.text).toContain("菜谱正文");
  });

  it("follows allowlisted redirect hops preserving security query tokens", async () => {
    fetchMock
      .mockImplementationOnce(async (url: string | URL) => {
        expect(String(url)).toBe("https://xhslink.com/abc?xsec_token=tok&xsec_source=app");
        return new Response(null, {
          status: 302,
          headers: { location: "https://www.xiaohongshu.com/explore?xsec_token=tok&xsec_source=app&appuid=9" }
        });
      })
      .mockResolvedValueOnce(
        new Response("正文", { status: 200 })
      );

    const res = await guardedFetchText("https://xhslink.com/abc?xsec_token=tok&xsec_source=app");
    expect(res.finalUrl).toBe("https://www.xiaohongshu.com/explore?xsec_token=tok&xsec_source=app&appuid=9");
    expect(res.displayUrl).toBe("https://www.xiaohongshu.com/explore");
    expect(res.text).toBe("正文");
  });

  it("rejects cross-host redirects outside the allowlist and caps redirect hops", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://evil.org/x" } })
    );
    await expect(guardedFetchText("https://example.com/a")).rejects.toThrow(/not allowed/);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://example.com/next" } })
    );
    await expect(guardedFetchText("https://example.com/a")).rejects.toThrow(/maximum redirect hops/);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("enforces the response byte cap", async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(64).fill(65), { status: 200 }));
    await expect(
      guardedFetchText("https://example.com/big", { maxBytes: 10 })
    ).rejects.toThrow(/2 MB limit/);
  });

  it("propagates pre-validation failures as FETCH_BLOCKED", async () => {
    await expect(guardedFetchText("http://example.com/")).rejects.toThrow(/Only https/);
    await expect(guardedFetchText("https://192.168.1.1/")).rejects.toThrow(/blocked/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
