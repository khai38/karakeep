import dns from "node:dns/promises";
import net from "node:net";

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
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb")
    )
      return true;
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

export async function assertPublicUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedUrlError("URL không hợp lệ");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError("Chỉ cho phép URL http/https");
  }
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
  if (net.isIP(host)) {
    if (isPrivateIp(host))
      throw new BlockedUrlError("Không cho phép truy cập IP nội bộ");
    return url;
  }
  let addresses: { address: string }[];
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new BlockedUrlError("Không phân giải được tên miền");
  }
  if (addresses.length === 0)
    throw new BlockedUrlError("Không phân giải được tên miền");
  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new BlockedUrlError("Tên miền trỏ tới địa chỉ nội bộ");
    }
  }
  return url;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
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
  } = {},
): Promise<SafeFetchResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const maxRedirects = opts.maxRedirects ?? 5;
  let current = rawUrl;
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    if (opts.validateUrl !== false) await assertPublicUrl(current);
    if (opts.isBlockedHost) {
      const host = new URL(current).hostname.toLowerCase().replace(/\.$/, "");
      if (
        opts.isBlockedHost(host) ||
        opts.isBlockedHost(host.replace(/^www\./, ""))
      ) {
        throw new BlockedUrlError("Tên miền nằm trong danh sách chặn");
      }
    }
    const response = await fetchImpl(current, {
      redirect: "manual",
      headers: {
        "user-agent":
          "Mozilla/5.0 (compatible; TopicScanner/6.0; +https://topic.aisaoviet.com)",
        accept:
          "text/html,application/xhtml+xml,application/xml,application/json,text/plain;q=0.9,*/*;q=0.1",
        "accept-language": "vi,en;q=0.8",
        ...opts.headers,
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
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
    };
  }
  throw new Error("Quá nhiều chuyển hướng");
}
