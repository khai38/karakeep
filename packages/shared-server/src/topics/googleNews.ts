// Native TypeScript port of Google News article-link decoding (Batchexecute flow).
import { BRAND_USER_AGENT_BROWSER } from "@karakeep/shared/brand";
// Only talks to news.google.com; publisher URLs are returned as data.

const BATCHEXECUTE_URL =
  "https://news.google.com/_/DotsSplashUi/data/batchexecute";
const RSS_ARTICLE_URL = "https://news.google.com/rss/articles";
const SG_RE = /data-n-a-sg="([^"]+)"/;
const TS_RE = /data-n-a-ts="([^"]+)"/;

const GARTURLREQ_CTX: unknown[] = [
  [
    "X",
    "X",
    ["X", "X"],
    null,
    null,
    1,
    1,
    "US:en",
    null,
    1,
    null,
    null,
    null,
    null,
    null,
    0,
    1,
  ],
  "X",
  "X",
  1,
  [1, 1, 1],
  1,
  1,
  null,
  0,
  0,
  null,
  0,
];

export function isGoogleNewsArticleUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const parts = u.pathname.split("/");
    return (
      u.hostname.toLowerCase() === "news.google.com" &&
      parts.length > 1 &&
      ["articles", "read"].includes(parts[parts.length - 2] ?? "")
    );
  } catch {
    return false;
  }
}

export function googleNewsArticleId(raw: string): string | null {
  try {
    const u = new URL(raw);
    const parts = u.pathname.split("/");
    if (
      u.hostname.toLowerCase() === "news.google.com" &&
      parts.length > 1 &&
      ["articles", "read"].includes(parts[parts.length - 2] ?? "")
    ) {
      return parts[parts.length - 1] || null;
    }
  } catch {
    return null;
  }
  return null;
}

function paramsPageUrl(artId: string, sourceUrl: string): string {
  let hl = "en-US";
  let gl = "US";
  let ceid = "US:en";
  try {
    const qs = new URL(sourceUrl).searchParams;
    hl = qs.get("hl") ?? hl;
    gl = qs.get("gl") ?? gl;
    ceid = qs.get("ceid") ?? ceid;
  } catch {
    // keep defaults
  }
  return `${RSS_ARTICLE_URL}/${encodeURIComponent(artId)}?hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&ceid=${encodeURIComponent(ceid)}`;
}

function nextGoogleHop(
  current: string,
  location: string | null,
): string | null {
  if (!location) return null;
  try {
    const dest = new URL(location, current);
    return dest.hostname.toLowerCase() === "news.google.com"
      ? dest.toString()
      : null;
  } catch {
    return null;
  }
}

function parseSignature(
  html: string,
): { signature: string; timestamp: string } | null {
  const sg = html.match(SG_RE)?.[1];
  const ts = html.match(TS_RE)?.[1];
  if (sg && ts) return { signature: sg, timestamp: ts };
  return null;
}

async function fetchDecodingParams(
  fetchImpl: typeof fetch,
  artId: string,
  sourceUrl: string,
  timeoutMs: number,
): Promise<{ signature: string; timestamp: string } | null> {
  let current = paramsPageUrl(artId, sourceUrl);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetchImpl(current, {
      redirect: "manual",
      headers: { "user-agent": BRAND_USER_AGENT_BROWSER },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = nextGoogleHop(current, res.headers.get("location"));
      if (!next) return null;
      current = next;
      continue;
    }
    if (!res.ok) return null;
    return parseSignature(await res.text());
  }
  return null;
}

function buildBatchexecuteBody(
  items: {
    reqId: string;
    artId: string;
    timestamp: string;
    signature: string;
  }[],
): string {
  const envelopes = items.map((it) => {
    const inner = [
      "garturlreq",
      GARTURLREQ_CTX,
      it.artId,
      /^\d+$/.test(it.timestamp) ? Number(it.timestamp) : it.timestamp,
      it.signature,
    ];
    return ["Fbv4je", JSON.stringify(inner), null, it.reqId];
  });
  return `f.req=${encodeURIComponent(JSON.stringify([envelopes]))}`;
}

function parseBatchexecute(text: string): [string | null, string][] {
  let body = text;
  if (body.includes("\n\n")) body = body.split("\n\n", 2)[1] ?? "";
  body = body.trimStart();
  if (body.startsWith(")]}'")) {
    body = body.includes("\n")
      ? body.split("\n").slice(1).join("\n")
      : body.slice(4);
    body = body.trimStart();
  }
  let rows: unknown;
  try {
    rows = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  let list = rows as unknown[];
  const last = list[list.length - 1];
  if (Array.isArray(last) && (last[0] === "di" || last[0] === "e"))
    list = list.slice(0, -1);
  const pairs: [string | null, string][] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 3) continue;
    if (row[0] !== "wrb.fr" && row[1] !== "Fbv4je") continue;
    let payload: unknown = row[2];
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        continue;
      }
    }
    if (
      Array.isArray(payload) &&
      payload[0] === "garturlres" &&
      typeof payload[1] === "string"
    ) {
      let reqId: string | null = null;
      for (let i = row.length - 1; i >= 3; i--) {
        if (row[i] !== null && row[i] !== undefined) {
          reqId = String(row[i]);
          break;
        }
      }
      pairs.push([reqId, payload[1]]);
    }
  }
  return pairs;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

/**
 * Resolve Google News article URLs to publisher URLs. Non-Google URLs pass
 * through unchanged. Unresolvable links map to null (caller skips them).
 */
export async function resolveGoogleNewsUrls(
  urls: string[],
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<(string | null)[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const results: (string | null)[] = urls.map((u) =>
    isGoogleNewsArticleUrl(u) ? null : u,
  );
  const work = urls
    .map((url, index) => ({
      url,
      index,
      artId: isGoogleNewsArticleUrl(url) ? googleNewsArticleId(url) : null,
    }))
    .filter((x): x is { url: string; index: number; artId: string } =>
      Boolean(x.artId),
    );
  if (work.length === 0) return results;
  const params = await mapLimit(work, 6, async (w) => {
    try {
      return await fetchDecodingParams(fetchImpl, w.artId, w.url, timeoutMs);
    } catch {
      return null;
    }
  });
  const pending: {
    reqId: string;
    artId: string;
    timestamp: string;
    signature: string;
    index: number;
  }[] = [];
  work.forEach((w, i) => {
    const p = params[i];
    if (p)
      pending.push({
        reqId: String(w.index),
        artId: w.artId,
        timestamp: p.timestamp,
        signature: p.signature,
        index: w.index,
      });
  });
  if (pending.length === 0) return results;
  try {
    const res = await fetchImpl(BATCHEXECUTE_URL, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
        "user-agent": BRAND_USER_AGENT_BROWSER,
      },
      body: buildBatchexecuteBody(pending),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return results;
    const pairs = parseBatchexecute(await res.text());
    const byId = new Map<string, string>();
    for (const [id, url] of pairs) if (id !== null) byId.set(id, url);
    const ordered = pairs.map(([, url]) => url);
    pending.forEach((p, offset) => {
      const url =
        byId.get(p.reqId) ?? (byId.size === 0 ? ordered[offset] : undefined);
      if (url) results[p.index] = url;
    });
  } catch {
    // leave unresolved links as null
  }
  return results;
}
