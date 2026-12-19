import crypto from "node:crypto";

const OLD_TO_NEW_TONE: Record<string, string> = {
  oá: "óa",
  oà: "òa",
  oả: "ỏa",
  oã: "õa",
  oạ: "ọa",
  oé: "óe",
  oè: "òe",
  oẻ: "ỏe",
  oẽ: "õe",
  oẹ: "ọe",
  uý: "úy",
  uỳ: "ùy",
  uỷ: "ủy",
  uỹ: "ũy",
  uỵ: "ụy",
};

function fixWordTone(word: string): string {
  const lower = word.toLowerCase();
  const tail = lower.slice(-2);
  const replacement = OLD_TO_NEW_TONE[tail];
  if (!replacement) return word;
  if (tail.startsWith("u") && lower.slice(0, -2).endsWith("q")) return word;
  const newTail = replacement
    .split("")
    .map((ch, i) =>
      word[word.length - 2 + i] === word[word.length - 2 + i].toUpperCase() &&
      word[word.length - 2 + i] !== word[word.length - 2 + i].toLowerCase()
        ? ch.toUpperCase()
        : ch,
    )
    .join("");
  return word.slice(0, -2) + newTail;
}

export function normalizeVi(input: string): string {
  const text = input.normalize("NFC").replace(/\S+/g, (w) => fixWordTone(w));
  return text.replace(/\s+/g, " ").trim();
}

/** Case- and diacritic-insensitive Vietnamese search form (đ -> d). */
export function searchNorm(input: string): string {
  return normalizeVi(input)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const UNTRUSTED_MARKER_RE = /<<<|>>>|UNTRUSTED_(?:START|END)_[A-Za-z0-9_]+/gi;

export function sanitizeUntrustedText(input: string): string {
  return (
    input
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(UNTRUSTED_MARKER_RE, "")
      // Strip ASCII/C1 control characters while preserving tabs/newlines.
      // oxlint-disable-next-line eslint/no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
      .trim()
  );
}

export function stripDelimiters(input: string): string {
  return sanitizeUntrustedText(input).replace(/\s+/g, " ").trim();
}

export function makeUntrustedDelimiters(): {
  open: string;
  close: string;
} {
  const nonce = crypto.randomBytes(8).toString("hex");
  return {
    open: `<<<UNTRUSTED_START_${nonce}>>>`,
    close: `<<<UNTRUSTED_END_${nonce}>>>`,
  };
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function domainOf(url: string): string {
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    return host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function parsesAsUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

const TRACKING = new Set(["fbclid", "gclid", "ref"]);
const DEFAULT_PORTS: Record<string, string> = { http: "80", https: "443" };

export function canonicalUrl(url: string): string {
  if (!parsesAsUrl(url)) return url.trim().toLowerCase();
  const parsed = new URL(url.trim());
  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const port =
    parsed.port && parsed.port !== DEFAULT_PORTS[scheme]
      ? `:${parsed.port}`
      : "";
  const path = parsed.pathname.replace(/\/+$/, "");
  const params = [...parsed.searchParams.entries()]
    .filter(([key]) => !key.startsWith("utm_") && !TRACKING.has(key))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = new URLSearchParams(params).toString();
  return `${scheme}://${host}${port}${path}${query ? `?${query}` : ""}`;
}

export interface ExtractedHtml {
  title: string;
  text: string;
  author?: string;
  publishedAt?: Date;
  siteName?: string;
}

function decodeEntities(input: string): string {
  return input
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    );
}

export function extractReadableHtml(html: string): ExtractedHtml {
  const meta = (name: string): string | undefined => {
    const patterns = [
      new RegExp(
        `<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']+)["']`,
        "i",
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name}["']`,
        "i",
      ),
    ];
    for (const p of patterns) {
      const m = html.match(p);
      if (m) return decodeEntities(m[1]).trim();
    }
    return undefined;
  };
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const title =
    meta("og:title") ?? decodeEntities(titleTag).replace(/\s+/g, " ").trim();
  const author = meta("author") ?? meta("article:author");
  const dateRaw =
    meta("article:published_time") ?? meta("datePublished") ?? meta("pubdate");
  const publishedAt = dateRaw ? new Date(dateRaw) : undefined;

  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  let body = articleMatch?.[1] ?? html;
  body = body
    .replace(
      /<(script|style|noscript|svg|nav|header|footer|aside|form)[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(/<\/(p|div|br|li|h[1-6]|tr|section|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
  return {
    title: title || "",
    text,
    author: author?.trim() || undefined,
    publishedAt:
      publishedAt && !Number.isNaN(publishedAt.getTime())
        ? publishedAt
        : undefined,
    siteName: meta("og:site_name"),
  };
}

export function isUrlLike(input: string): boolean {
  return /^https?:\/\/\S+$/i.test(input.trim());
}

export function parseDateSafe(value: string | undefined | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const MONTHS_VI: Record<string, number> = {
  "thg 1": 1,
  "thg 2": 2,
  "thg 3": 3,
  "thg 4": 4,
  "thg 5": 5,
  "thg 6": 6,
  "thg 7": 7,
  "thg 8": 8,
  "thg 9": 9,
  "thg 10": 10,
  "thg 11": 11,
  "thg 12": 12,
};

/** Parse Vietnamese/English date-only strings from RSS/HTML ("17 thg 11, 2026"). */
export function parseLooseDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  const vi = normalized.match(/(\d{1,2})\s+(thg\s+\d{1,2}),?\s+(\d{4})/i);
  if (vi) {
    const month = MONTHS_VI[vi[2].toLowerCase().replace(/\s+/g, " ")];
    if (month)
      return new Date(Date.UTC(Number(vi[3]), month - 1, Number(vi[1]), 12));
  }
  const direct = new Date(normalized);
  if (!Number.isNaN(direct.getTime())) return direct;
  const dmy = normalized.match(/(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
  if (dmy)
    return new Date(
      Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), 12),
    );
  return null;
}

export function formatDateVi(
  date: Date | null | undefined,
  timezone = "Asia/Ho_Chi_Minh",
): string {
  if (!date) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

/**
 * Check every number in `text` is present in the evidence quotes (or publish
 * dates, for dates). Citations [n] are stripped first. Conservative: any
 * unmatched numeric token is reported.
 */
export function unsupportedNumbers(text: string, evidence: string[]): string[] {
  const clean = text.replace(/\[\d+(?:[\s,;]+\d+)*\]/g, " ");
  const tokens = extractNumbers(clean);
  const pool = evidence.join(" \n ");
  const poolTokens = new Set(extractNumbers(pool).map(canonicalNumber));
  const poolDigits = new Set(
    (pool.match(/\d+/g) ?? []).map((d) => d.replace(/^0+/, "") || "0"),
  );
  const unmatched: string[] = [];
  for (const token of tokens) {
    const canonical = canonicalNumber(token);
    if (poolTokens.has(canonical)) continue;
    // Dates: allow day/month/year components when the evidence contains the
    // same date in another separator or states all parts.
    const parts = token.raw.match(/\d+/g) ?? [];
    if (
      parts.length >= 2 &&
      parts.every((p) => poolDigits.has(p.replace(/^0+/, "") || "0"))
    )
      continue;
    // Fractions: allow plain integer if the evidence states same scaled unit.
    unmatched.push(token.raw);
  }
  return [...new Set(unmatched)];
}

interface NumToken {
  raw: string;
  value: number;
  suffix: string;
}

const MULTIPLIERS: Record<string, number> = {
  nghìn: 1e3,
  ngàn: 1e3,
  triệu: 1e6,
  tỷ: 1e9,
  k: 1e3,
  m: 1e6,
  bn: 1e9,
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
};

function parseNumberText(raw: string): number | null {
  let s = raw.replace(/\s/g, "");
  if (s.includes(",") && s.includes(".")) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (s.includes(",")) {
    const parts = s.split(",");
    if (parts.length === 2 && parts[1].length !== 3) s = parts.join(".");
    else s = s.replace(/,/g, "");
  } else if (s.includes(".")) {
    const parts = s.split(".");
    if (parts.length === 2 && parts[1].length !== 3) {
      // 2.100 could be decimal or thousands; Vietnamese news uses "." as
      // thousands unless value is small like 2.1.
      s = parts[0] === "0" || parts[1].length !== 3 ? s : parts.join("");
    } else {
      s = s.replace(/\./g, "");
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function extractNumbers(text: string): NumToken[] {
  const re =
    /(?<![\w])(\d+(?:[.,]\d+)*)(?:\s*(nghìn|ngàn|triệu|tỷ|thousand|million|billion|k|m|bn)\b)?/gi;
  const out: NumToken[] = [];
  for (const m of text.matchAll(re)) {
    const raw = m[0];
    const base = parseNumberText(m[1]);
    if (base === null) continue;
    const suffix = (m[2] ?? "").toLowerCase();
    const mult = suffix ? (MULTIPLIERS[suffix] ?? 1) : 1;
    out.push({ raw, value: base * mult, suffix });
  }
  return out;
}

function canonicalNumber(token: NumToken): string {
  // Keep scaled value and suffix so "2 tấn" is not confirmed by "2 triệu".
  const rounded = Math.round(token.value * 1000) / 1000;
  return `${rounded}|${token.suffix}`;
}
