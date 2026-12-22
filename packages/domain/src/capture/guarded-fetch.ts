import dns from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch as undiciFetch } from "undici";

export class GuardedFetchError extends Error {
  readonly code: "FETCH_BLOCKED" | "FETCH_TIMEOUT";

  constructor(code: "FETCH_BLOCKED" | "FETCH_TIMEOUT", message: string) {
    super(message);
    this.code = code;
  }
}

const BLOCKED_RANGES = new Set([
  "unspecified",
  "broadcast",
  "multicast",
  "linkLocal",
  "loopback",
  "private",
  "carrierGradeNat",
  "reserved",
  "uniqueLocal",
  "ipv4Mapped"
]);

const ALLOWED_CROSS_HOST_REDIRECTS: Record<string, string[]> = {
  "xhslink.com": ["xiaohongshu.com", "www.xiaohongshu.com"]
};

const TRACKING_QUERY_KEYS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "spm",
  "fbclid",
  "gclid",
  "xsec_token",
  "xsec_source",
  "share_from_user_hidden",
  "xhsshare",
  "appuid",
  "apptime"
]);

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (!ipaddr.isValid(cleaned)) {
    return true;
  }
  let parsed = ipaddr.parse(cleaned);
  if (parsed.kind() === "ipv6") {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) {
      parsed = v6.toIPv4Address();
    }
  }
  const range = parsed.range();
  return BLOCKED_RANGES.has(range);
}

export function validateOutboundUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new GuardedFetchError("FETCH_BLOCKED", "Malformed URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new GuardedFetchError("FETCH_BLOCKED", "Only https:// URLs are permitted.");
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new GuardedFetchError("FETCH_BLOCKED", "Local hostnames are blocked.");
  }

  const strippedHost = host.replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(strippedHost) && isBlockedIpAddress(strippedHost)) {
    throw new GuardedFetchError("FETCH_BLOCKED", "Target IP address is blocked.");
  }

  return parsed;
}

export function cleanDisplayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_KEYS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function isRedirectAllowed(fromUrl: URL, toUrl: URL): boolean {
  const fromHost = fromUrl.hostname.toLowerCase();
  const toHost = toUrl.hostname.toLowerCase();
  if (fromHost === toHost) return true;
  if (toHost.endsWith(`.${fromHost}`) || fromHost.endsWith(`.${toHost}`)) return true;
  const allowlist = ALLOWED_CROSS_HOST_REDIRECTS[fromHost];
  if (allowlist?.some((h) => toHost === h || toHost.endsWith(`.${h}`))) {
    return true;
  }
  return false;
}

export function createGuardedAgent(): Agent {
  return new Agent({
    connect: {
      timeout: 5000,
      lookup: (hostname, options, callback) => {
        dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) {
            callback(err, []);
            return;
          }
          const list = Array.isArray(addresses) ? addresses : [];
          if (list.length === 0) {
            callback(new GuardedFetchError("FETCH_BLOCKED", "DNS resolution returned no addresses."), []);
            return;
          }
          for (const entry of list) {
            if (isBlockedIpAddress(entry.address)) {
              callback(
                new GuardedFetchError(
                  "FETCH_BLOCKED",
                  `Resolved IP ${entry.address} is in a blocked range.`
                ),
                []
              );
              return;
            }
          }
          callback(null, list);
        });
      }
    }
  });
}

const sharedAgent = createGuardedAgent();

export interface GuardedFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  method?: string;
  body?: string;
}

export async function guardedFetchText(
  rawUrl: string,
  options?: GuardedFetchOptions
): Promise<{ finalUrl: string; displayUrl: string; status: number; text: string }> {
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const maxBytes = options?.maxBytes ?? 2 * 1024 * 1024;
  const maxRedirects = options?.maxRedirects ?? 3;

  let currentUrl = validateOutboundUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response = await undiciFetch(currentUrl.toString(), {
        method: options?.method ?? "GET",
        headers: {
          "User-Agent": "menutoday/0.1 (+household recipe clipper)",
          ...options?.headers
        },
        body: options?.body,
        redirect: "manual",
        dispatcher: sharedAgent,
        signal: controller.signal
      });

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get("location")
      ) {
        if (hop === maxRedirects) {
          throw new GuardedFetchError("FETCH_BLOCKED", "Exceeded maximum redirect hops.");
        }
        const location = response.headers.get("location")!;
        const nextUrl = validateOutboundUrl(new URL(location, currentUrl).toString());
        if (!isRedirectAllowed(currentUrl, nextUrl)) {
          throw new GuardedFetchError(
            "FETCH_BLOCKED",
            `Cross-host redirect from ${currentUrl.hostname} to ${nextUrl.hostname} is not allowed.`
          );
        }
        currentUrl = nextUrl;
        continue;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        return {
          finalUrl: currentUrl.toString(),
          displayUrl: cleanDisplayUrl(currentUrl.toString()),
          status: response.status,
          text: ""
        };
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new GuardedFetchError("FETCH_BLOCKED", "Response body exceeded 2 MB limit.");
          }
          chunks.push(value);
        }
      }

      const text = Buffer.concat(chunks).toString("utf8");
      return {
        finalUrl: currentUrl.toString(),
        displayUrl: cleanDisplayUrl(currentUrl.toString()),
        status: response.status,
        text
      };
    }

    throw new GuardedFetchError("FETCH_BLOCKED", "Redirect loop terminated.");
  } catch (err) {
    if (err instanceof GuardedFetchError) {
      throw err;
    }
    if ((err as { name?: string })?.name === "AbortError") {
      throw new GuardedFetchError("FETCH_TIMEOUT", "Upstream fetch timed out.");
    }
    const cause = (err as { cause?: unknown })?.cause;
    if (cause instanceof GuardedFetchError) {
      throw cause;
    }
    throw new GuardedFetchError(
      "FETCH_BLOCKED",
      err instanceof Error ? err.message : "Outbound fetch failed."
    );
  } finally {
    clearTimeout(timer);
  }
}
