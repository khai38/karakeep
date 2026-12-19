import dns from "node:dns/promises";
import net from "node:net";
import { Agent } from "undici";

import { BRAND_USER_AGENT_BROWSER } from "@karakeep/shared/brand";

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedUrlError";
  }
}

export function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 88 && c === 99) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase().split("%")[0];
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb")
    )
      return true;
    if (
      lower.startsWith("fec") ||
      lower.startsWith("fed") ||
      lower.startsWith("fee") ||
      lower.startsWith("fef")
    )
      return true;
    if (lower.startsWith("ff")) return true;
    if (lower.startsWith("2001:db8:") || lower === "2001:db8::") return true;
    if (lower.startsWith("64:ff9b:")) return true;
    if (lower.startsWith("100::")) return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (lower.startsWith("::ffff:")) {
      const hex = lower.slice(7);
      if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(hex)) {
        const [hi, lo] = hex.split(":").map((x) => parseInt(x, 16));
        const ipv4 = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
        return isPrivateIp(ipv4);
      }
    }
    return false;
  }
  return false;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface ResolvedPublicUrl {
  url: URL;
  addresses: ResolvedAddress[];
}

type LookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<{ address: string; family: number }[]>;

function validateUrlSyntax(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedUrlError("URL không hợp lệ");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError("Chỉ cho phép URL http/https");
  }
  return url;
}

// Resolves the hostname once and returns only the validated, public addresses
// so callers can pin the connection to one of them.
export async function resolvePublicUrl(
  rawUrl: string,
  opts: { lookup?: LookupFn } = {},
): Promise<ResolvedPublicUrl> {
  const url = validateUrlSyntax(rawUrl);
  const rawHost = url.hostname.toLowerCase().replace(/\.$/, "");
  const host =
    rawHost.startsWith("[") && rawHost.endsWith("]")
      ? rawHost.slice(1, -1)
      : rawHost;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    host === "instance-data"
  ) {
    throw new BlockedUrlError("Không cho phép truy cập địa chỉ nội bộ");
  }
  const literalFamily = net.isIP(host);
  if (literalFamily) {
    if (isPrivateIp(host))
      throw new BlockedUrlError("Không cho phép truy cập IP nội bộ");
    return { url, addresses: [{ address: host, family: literalFamily }] };
  }
  let addresses: { address: string; family?: number }[];
  try {
    const lookupFn: LookupFn =
      opts.lookup ?? (dns.lookup as unknown as LookupFn);
    addresses = await lookupFn(host, { all: true });
  } catch {
    throw new BlockedUrlError("Không phân giải được tên miền");
  }
  if (addresses.length === 0)
    throw new BlockedUrlError("Không phân giải được tên miền");
  const resolved: ResolvedAddress[] = [];
  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new BlockedUrlError("Tên miền trỏ tới địa chỉ nội bộ");
    }
    resolved.push({
      address: entry.address,
      family: entry.family ?? net.isIP(entry.address) ?? 4,
    });
  }
  return { url, addresses: resolved };
}

export async function assertPublicUrl(rawUrl: string): Promise<URL> {
  return (await resolvePublicUrl(rawUrl)).url;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  etag: string | null;
  lastModified: string | null;
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | ResolvedAddress[],
  family?: number,
) => void;

function makePinnedLookup(addresses: ResolvedAddress[]) {
  return (
    _hostname: string,
    options: { family?: number | string; all?: boolean } | number,
    callback: LookupCallback,
  ) => {
    const opts = typeof options === "number" ? { family: options } : options;
    const requestedFamily =
      opts.family === 4 || opts.family === 6
        ? opts.family
        : opts.family === "IPv4"
          ? 4
          : opts.family === "IPv6"
            ? 6
            : 0;
    const candidates =
      requestedFamily === 0
        ? addresses
        : addresses.filter((entry) => entry.family === requestedFamily);
    const chosen = candidates[0] ?? addresses[0];
    if (!chosen) {
      callback(
        Object.assign(new Error("No validated address available"), {
          code: "ENOTFOUND",
        }),
        "",
      );
      return;
    }
    if (opts.all) {
      callback(null, candidates.length > 0 ? candidates : [chosen]);
    } else {
      callback(null, chosen.address, chosen.family);
    }
  };
}

export async function safeFetchText(
  rawUrl: string,
  opts: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
    headers?: Record<string, string>;
    validateUrl?: boolean;
    isBlockedHost?: (host: string) => boolean;
    lookup?: LookupFn;
  } = {},
): Promise<SafeFetchResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const maxRedirects = opts.maxRedirects ?? 5;
  let current = rawUrl;
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    let resolved: ResolvedPublicUrl | null = null;
    if (opts.validateUrl !== false) {
      resolved = await resolvePublicUrl(current, { lookup: opts.lookup });
    } else {
      validateUrlSyntax(current);
    }
    if (opts.isBlockedHost) {
      const host = new URL(current).hostname.toLowerCase().replace(/\.$/, "");
      if (
        opts.isBlockedHost(host) ||
        opts.isBlockedHost(host.replace(/^www\./, ""))
      ) {
        throw new BlockedUrlError("Tên miền nằm trong danh sách chặn");
      }
    }
    const dispatcher = resolved
      ? new Agent({
          connect: {
            lookup: makePinnedLookup(resolved.addresses) as never,
          },
        })
      : undefined;
    try {
      const response = await fetchImpl(current, {
        redirect: "manual",
        headers: {
          "user-agent": BRAND_USER_AGENT_BROWSER,
          accept:
            "text/html,application/xhtml+xml,application/xml,application/json,text/plain;q=0.9,*/*;q=0.1",
          "accept-language": "vi,en;q=0.8",
          ...opts.headers,
        },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
        ...(dispatcher ? { dispatcher } : {}),
      } as RequestInit);
      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.status !== 304
      ) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location)
          throw new Error(`Redirect without location (${response.status})`);
        current = new URL(location, current).toString();
        continue;
      }
      const contentType = response.headers.get("content-type") ?? "";
      const reader = response.body?.getReader();
      let received = 0;
      const chunks: Uint8Array[] = [];
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > maxBytes) {
            await reader.cancel();
            throw new Error("Nội dung vượt quá giới hạn kích thước");
          }
          chunks.push(value);
        }
      }
      const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      return {
        finalUrl: current,
        status: response.status,
        contentType,
        body: buffer.toString("utf8"),
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
      };
    } finally {
      if (dispatcher) {
        await dispatcher.close().catch(() => undefined);
      }
    }
  }
  throw new Error("Quá nhiều chuyển hướng");
}
