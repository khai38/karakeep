import { execFile } from "node:child_process";
import { BRAND_USER_AGENT_BROWSER } from "@karakeep/shared/brand";
import { promisify } from "node:util";

import { eq } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";

import {
  BudgetExhaustedError,
  recordUsageSync,
  requireBudgetSync,
  sourceCostSync,
} from "./budget";
import { isDomainBlocked } from "./documents";
import { resolveGoogleNewsUrls } from "./googleNews";
import { canonicalUrl, domainOf, parseLooseDate, searchNorm } from "./text";
import { resolveYtdlpPath } from "./youtube";

const execFileAsync = promisify(execFile);

export interface Candidate {
  url: string;
  canonical: string;
  title: string;
  snippet: string;
  source: string;
  domain: string;
  publishedAt: Date | null;
  author?: string | null;
  isSocial?: boolean;
  isVideo?: boolean;
}

export interface SourceOutcome {
  source: string;
  candidates: Candidate[];
  errors: string[];
  /** Billable units consumed (e.g. paid Apify runs attempted). */
  units?: number;
  budgetBlocked?: boolean;
}

export interface SourceDeps {
  fetchImpl?: typeof fetch;
  searxngUrl?: string | null;
  apifyToken?: string | null;
  ytdlpPath?: string | null;
  timeoutMs?: number;
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .trim();
}

function tag(block: string, name: string): string | undefined {
  const m = block.match(
    new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"),
  );
  return m ? decodeXml(m[1]) : undefined;
}

export function parseRssItems(xml: string): {
  title?: string;
  link?: string;
  description?: string;
  pubDate?: string;
  author?: string;
  source?: string;
}[] {
  const blocks =
    xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) ??
    [];
  return blocks.map((block) => {
    let link = tag(block, "link");
    if (!link) {
      const atom = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      link = atom ? decodeXml(atom[1]) : undefined;
    }
    return {
      title: tag(block, "title"),
      link,
      description:
        tag(block, "description") ??
        tag(block, "summary") ??
        tag(block, "content"),
      pubDate:
        tag(block, "pubDate") ??
        tag(block, "published") ??
        tag(block, "updated"),
      author: tag(block, "author") ?? tag(block, "dc:creator"),
      source: tag(block, "source"),
    };
  });
}

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanQuery(q: string): { lang: "vi" | "en"; text: string } {
  const m = q.match(/^(vi|en):\s*(.+)$/i);
  if (m) return { lang: m[1].toLowerCase() as "vi" | "en", text: m[2].trim() };
  return { lang: "vi", text: q.trim() };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>,
) {
  return fetchImpl(url, {
    headers: {
      "user-agent": BRAND_USER_AGENT_BROWSER,
      accept:
        "application/rss+xml,application/xml,application/json,text/html;q=0.8,*/*;q=0.1",
      ...headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export async function fetchGoogleNews(
  queries: string[],
  deps: SourceDeps = {},
): Promise<SourceOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const errors: string[] = [];
  interface Entry {
    link: string;
    title: string;
    snippet: string;
    sourceName: string;
    publishedAt: Date | null;
  }
  const entries: Entry[] = [];
  const seenLinks = new Set<string>();
  for (const rawQuery of queries) {
    if (entries.length >= 24) break;
    const { lang, text } = cleanQuery(rawQuery);
    const params = new URLSearchParams({
      q: lang === "vi" ? text : `${text} when:14d`,
      hl: lang === "vi" ? "vi" : "en-US",
      gl: lang === "vi" ? "VN" : "US",
      ceid: lang === "vi" ? "VN:vi" : "US:en",
    });
    const url = `https://news.google.com/rss/search?${params.toString()}`;
    try {
      const res = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      if (!res.ok) {
        errors.push(`google_news: HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      for (const item of parseRssItems(xml).slice(0, 15)) {
        if (!item.link || !item.title || seenLinks.has(item.link)) continue;
        seenLinks.add(item.link);
        const sourceName = item.source ? stripHtml(item.source) : "Google News";
        const title = item.title.replace(
          new RegExp(
            `\\s+-\\s+${sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
          ),
          "",
        );
        entries.push({
          link: item.link,
          title,
          snippet: stripHtml(item.description ?? "").slice(0, 500),
          sourceName,
          publishedAt: parseLooseDate(item.pubDate),
        });
        if (entries.length >= 24) break;
      }
    } catch (err) {
      errors.push(
        `google_news: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (entries.length === 0)
    return { source: "google_news", candidates: [], errors };
  const resolved = await resolveGoogleNewsUrls(
    entries.map((e) => e.link),
    { fetchImpl, timeoutMs },
  );
  const candidates: Candidate[] = [];
  entries.forEach((e, i) => {
    const target = resolved[i];
    if (!target || !/^https?:\/\//i.test(target)) return;
    candidates.push({
      url: target,
      canonical: canonicalUrl(target),
      title: e.title,
      snippet: e.snippet,
      source: "google_news",
      domain: domainOf(target) || e.sourceName.toLowerCase(),
      publishedAt: e.publishedAt,
      author: e.sourceName,
    });
  });
  if (resolved.some((r) => r === null)) {
    errors.push(
      `google_news: ${resolved.filter((r) => r === null).length}/${entries.length} links unresolved`,
    );
  }
  return { source: "google_news", candidates, errors };
}

export async function fetchSearxng(
  queries: string[],
  deps: SourceDeps = {},
  opts: { extra?: string; sourceName?: string; socialOnly?: boolean } = {},
): Promise<SourceOutcome> {
  const base = deps.searxngUrl ?? serverConfig.topics.searxngUrl;
  if (!base)
    return { source: opts.sourceName ?? "searxng", candidates: [], errors: [] };
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  for (const rawQuery of queries) {
    const { lang, text } = cleanQuery(rawQuery);
    const q = opts.extra ? `${text} ${opts.extra}` : text;
    const params = new URLSearchParams({
      q,
      format: "json",
      language: lang === "vi" ? "vi-VN" : "en-US",
      safesearch: "1",
    });
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `${base.replace(/\/+$/, "")}/search?${params.toString()}`,
        timeoutMs,
      );
      if (!res.ok) {
        errors.push(`searxng: HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as {
        results?: Record<string, unknown>[];
      };
      for (const item of (json.results ?? []).slice(0, 15)) {
        const link = typeof item.url === "string" ? item.url : "";
        if (!link || !/^https?:\/\//i.test(link)) continue;
        const domain = domainOf(link);
        if (opts.socialOnly && !isSocialDomain(domain)) continue;
        candidates.push({
          url: link,
          canonical: canonicalUrl(link),
          title: typeof item.title === "string" ? item.title.trim() : link,
          snippet:
            typeof item.content === "string" ? item.content.slice(0, 500) : "",
          source: opts.sourceName ?? "searxng",
          domain,
          publishedAt: parseLooseDate(
            typeof item.publishedDate === "string"
              ? item.publishedDate
              : undefined,
          ),
          author: typeof item.author === "string" ? item.author : null,
          isSocial: isSocialDomain(domain),
        });
      }
    } catch (err) {
      errors.push(
        `searxng: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { source: opts.sourceName ?? "searxng", candidates, errors };
}

export function isSocialDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return (
    d.endsWith("facebook.com") ||
    d.endsWith("fb.com") ||
    d.endsWith("tiktok.com") ||
    d.endsWith("threads.net") ||
    d.endsWith("threads.com") ||
    d.endsWith("reddit.com") ||
    d.endsWith("x.com") ||
    d.endsWith("twitter.com")
  );
}

interface RedditPostRaw {
  title?: unknown;
  permalink?: unknown;
  selftext?: unknown;
  url?: unknown;
  is_self?: unknown;
  created_utc?: unknown;
  author?: unknown;
}

function redditCandidatesFromPosts(posts: RedditPostRaw[]): Candidate[] {
  const candidates: Candidate[] = [];
  for (const post of posts.slice(0, 10)) {
    const permalink = typeof post.permalink === "string" ? post.permalink : "";
    if (!permalink || typeof post.title !== "string") continue;
    const title = post.title;
    const link =
      post.url &&
      typeof post.url === "string" &&
      !post.is_self &&
      /^https?:\/\//i.test(post.url)
        ? post.url
        : `https://www.reddit.com${permalink}`;
    const domain = domainOf(link);
    candidates.push({
      url: link,
      canonical: canonicalUrl(link),
      title,
      snippet:
        typeof post.selftext === "string" ? post.selftext.slice(0, 500) : "",
      source: "reddit",
      domain,
      publishedAt:
        typeof post.created_utc === "number"
          ? new Date(post.created_utc * 1000)
          : null,
      author: typeof post.author === "string" ? post.author : null,
      isSocial: true,
    });
  }
  return candidates;
}

async function getRedditOAuthToken(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  errors: string[],
): Promise<string | null> {
  const clientId = process.env.REDDIT_CLIENT_ID;
  const clientSecret = process.env.REDDIT_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  try {
    const res = await fetchImpl("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        "user-agent": BRAND_USER_AGENT_BROWSER,
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      errors.push(`reddit oauth: HTTP ${res.status}`);
      return null;
    }
    const json = (await res.json()) as { access_token?: unknown };
    return typeof json.access_token === "string" ? json.access_token : null;
  } catch (err) {
    errors.push(
      `reddit oauth: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

async function fetchRedditJson(
  queries: string[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
  errors: string[],
  oauthToken?: string,
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  for (const rawQuery of queries) {
    const { text } = cleanQuery(rawQuery);
    const base = oauthToken
      ? "https://oauth.reddit.com/search.json"
      : "https://www.reddit.com/search.json";
    const url = `${base}?q=${encodeURIComponent(text)}&limit=10&sort=relevance&t=month&raw_json=1`;
    try {
      const res = oauthToken
        ? await fetchImpl(url, {
            headers: {
              "user-agent": BRAND_USER_AGENT_BROWSER,
              authorization: `Bearer ${oauthToken}`,
              accept: "application/json",
            },
            signal: AbortSignal.timeout(timeoutMs),
          })
        : await fetchWithTimeout(fetchImpl, url, timeoutMs);
      if (!res.ok) {
        errors.push(`reddit: HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as {
        data?: { children?: { data?: RedditPostRaw }[] };
      };
      candidates.push(
        ...redditCandidatesFromPosts(
          (json.data?.children ?? []).map((child) => child.data ?? {}),
        ),
      );
    } catch (err) {
      errors.push(
        `reddit: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return candidates;
}

const REDDIT_POST_URL_RE =
  /^https?:\/\/(?:www\.|old\.|new\.)?reddit\.com\/r\/[^/]+\/comments\/([a-z0-9]+)/i;

async function hydrateRedditPosts(
  candidates: Candidate[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Candidate[]> {
  const idByCanonical = new Map<string, string>();
  for (const c of candidates) {
    const match = c.url.match(REDDIT_POST_URL_RE);
    if (match) idByCanonical.set(c.canonical, match[1].toLowerCase());
  }
  const ids = [...new Set(idByCanonical.values())].slice(0, 10);
  if (ids.length === 0) return candidates;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `https://arctic-shift.photon-reddit.com/api/posts/ids?ids=${encodeURIComponent(ids.join(","))}`,
      timeoutMs,
    );
    if (!res.ok) return candidates;
    const json = (await res.json()) as {
      data?: (RedditPostRaw & { id?: unknown })[];
    };
    const posts = Array.isArray(json.data) ? json.data : [];
    const byId = new Map<string, RedditPostRaw>();
    for (const post of posts) {
      if (typeof post.id === "string") byId.set(post.id.toLowerCase(), post);
    }
    return candidates.map((c) => {
      const match = c.url.match(REDDIT_POST_URL_RE);
      const id = match?.[1]?.toLowerCase();
      const post = id ? byId.get(id) : undefined;
      if (!post) return c;
      const selftext =
        typeof post.selftext === "string" ? post.selftext.trim() : "";
      const title = typeof post.title === "string" ? post.title : c.title;
      const permalink =
        typeof post.permalink === "string"
          ? `https://www.reddit.com${post.permalink}`
          : c.url;
      return {
        ...c,
        title,
        url: permalink,
        canonical: canonicalUrl(permalink),
        snippet: selftext ? selftext.slice(0, 500) : c.snippet,
        publishedAt:
          typeof post.created_utc === "number"
            ? new Date(post.created_utc * 1000)
            : c.publishedAt,
        author: typeof post.author === "string" ? post.author : c.author,
      };
    });
  } catch {
    return candidates;
  }
}

export async function fetchReddit(
  queries: string[],
  deps: SourceDeps = {},
): Promise<SourceOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const errors: string[] = [];
  const oauthErrors: string[] = [];
  const token = await getRedditOAuthToken(
    fetchImpl,
    Math.min(timeoutMs, 10_000),
    oauthErrors,
  );
  let candidates = await fetchRedditJson(
    queries,
    fetchImpl,
    timeoutMs,
    errors,
    token ?? undefined,
  );
  let usedOAuthFallback = false;
  if (token && candidates.length === 0) {
    // OAuth token obtained but search failed/empty; try the public JSON lane.
    usedOAuthFallback = true;
    candidates = await fetchRedditJson(queries, fetchImpl, timeoutMs, errors);
  }
  if (candidates.length === 0) {
    const fallback = await fetchSearxng(queries, deps, {
      extra: "site:reddit.com",
      sourceName: "reddit",
    });
    if (fallback.candidates.length > 0) {
      candidates = await hydrateRedditPosts(
        fallback.candidates,
        fetchImpl,
        timeoutMs,
      );
      errors.length = 0;
    } else {
      errors.push(...fallback.errors);
      if (oauthErrors.length > 0 && !usedOAuthFallback) {
        errors.unshift(...oauthErrors);
      }
    }
  }
  return { source: "reddit", candidates, errors };
}

export async function fetchMedium(
  queries: string[],
  deps: SourceDeps = {},
): Promise<SourceOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const rawQuery of queries) {
    const { text } = cleanQuery(rawQuery);
    const tagSlug = searchNorm(text)
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9-]/g, "");
    if (!tagSlug || seen.has(tagSlug)) continue;
    seen.add(tagSlug);
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `https://medium.com/feed/tag/${tagSlug}`,
        timeoutMs,
      );
      if (!res.ok) {
        errors.push(`medium: HTTP ${res.status}`);
        continue;
      }
      for (const item of parseRssItems(await res.text()).slice(0, 10)) {
        if (!item.link || !item.title) continue;
        candidates.push({
          url: item.link,
          canonical: canonicalUrl(item.link),
          title: item.title,
          snippet: stripHtml(item.description ?? "").slice(0, 500),
          source: "medium",
          domain: domainOf(item.link) || "medium.com",
          publishedAt: parseLooseDate(item.pubDate),
          author: item.author ?? null,
        });
      }
    } catch (err) {
      errors.push(
        `medium: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (candidates.length === 0) {
    const fallback = await fetchSearxng(queries, deps, {
      extra: "site:medium.com",
      sourceName: "medium",
    });
    if (fallback.candidates.length > 0) {
      return {
        source: "medium",
        candidates: fallback.candidates,
        errors: fallback.errors,
      };
    }
    errors.push(...fallback.errors);
  }
  return { source: "medium", candidates, errors };
}

export async function fetchYoutubeChannels(
  db: DB,
  deps: SourceDeps = {},
  queries: string[] = [],
): Promise<SourceOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const channels = db.select().from(schema.tsYoutubeChannels).all();
  const queryTokens = [
    ...new Set(
      queries
        .flatMap((q) => cleanQuery(q).text.split(/\s+/))
        .map((t) => searchNorm(t).replace(/[^a-z0-9]/g, ""))
        .filter((t) => t.length >= 3),
    ),
  ];
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  for (const channel of channels) {
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channel.channelId)}`,
        timeoutMs,
      );
      if (!res.ok) {
        errors.push(`youtube: HTTP ${res.status}`);
        continue;
      }
      for (const item of parseRssItems(await res.text()).slice(0, 10)) {
        if (!item.link || !item.title) continue;
        if (queryTokens.length > 0) {
          const hay = searchNorm(
            `${item.title} ${stripHtml(item.description ?? "")}`,
          );
          if (!queryTokens.some((tok) => hay.includes(tok))) continue;
        }
        candidates.push({
          url: item.link,
          canonical: canonicalUrl(item.link),
          title: item.title,
          snippet: stripHtml(item.description ?? "").slice(0, 500),
          source: "youtube",
          domain: "youtube.com",
          publishedAt: parseLooseDate(item.pubDate),
          author: item.author ?? channel.title,
          isVideo: true,
        });
      }
    } catch (err) {
      errors.push(
        `youtube: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { source: "youtube", candidates, errors };
}

export async function fetchYoutubeSearch(
  queries: string[],
  deps: SourceDeps = {},
): Promise<SourceOutcome> {
  const ytdlp = resolveYtdlpPath(deps.ytdlpPath);
  if (!ytdlp) return { source: "youtube", candidates: [], errors: [] };
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  for (const rawQuery of queries.slice(0, 4)) {
    const { text } = cleanQuery(rawQuery);
    try {
      const { stdout } = await execFileAsync(
        ytdlp,
        [
          `ytsearch5:${text}`,
          "--flat-playlist",
          "--dump-json",
          "--skip-download",
          "--no-warnings",
        ],
        { timeout: 25_000, maxBuffer: 4_000_000 },
      );
      for (const line of stdout.split("\n").filter(Boolean)) {
        try {
          const item = JSON.parse(line) as Record<string, unknown>;
          const id = typeof item.id === "string" ? item.id : "";
          if (!id) continue;
          const url = `https://www.youtube.com/watch?v=${id}`;
          candidates.push({
            url,
            canonical: canonicalUrl(url),
            title: typeof item.title === "string" ? item.title : url,
            snippet: "",
            source: "youtube",
            domain: "youtube.com",
            publishedAt: null,
            author:
              typeof item.channel === "string"
                ? item.channel
                : typeof item.uploader === "string"
                  ? item.uploader
                  : null,
            isVideo: true,
          });
        } catch {
          // skip malformed line
        }
      }
    } catch (err) {
      errors.push(
        `youtube: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { source: "youtube", candidates, errors };
}

export async function fetchSocialSearxng(
  queries: string[],
  deps: SourceDeps = {},
): Promise<SourceOutcome> {
  const sites =
    "(site:facebook.com OR site:tiktok.com OR site:threads.net OR site:reddit.com)";
  return fetchSearxng(queries, deps, {
    extra: sites,
    sourceName: "social",
    socialOnly: true,
  });
}

export async function fetchApifySocial(
  db: DB,
  queries: string[],
  deps: SourceDeps = {},
): Promise<SourceOutcome> {
  const token = deps.apifyToken ?? serverConfig.topics.apifyToken;
  if (!token) return { source: "apify", candidates: [], errors: [] };
  const fetchImpl = deps.fetchImpl ?? fetch;
  const actorId = process.env.APIFY_ACTOR_ID;
  if (!actorId)
    return {
      source: "apify",
      candidates: [],
      errors: ["apify: APIFY_ACTOR_ID chưa cấu hình"],
    };
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  let units = 0;
  let budgetBlocked = false;
  for (const rawQuery of queries.slice(0, 3)) {
    const { text } = cleanQuery(rawQuery);
    // Paid run: enforce the monthly cap before each request; the caller
    // records one unit per attempted run even when it returns no items.
    try {
      requireBudgetSync(db, "scan");
    } catch (err) {
      if (err instanceof BudgetExhaustedError) {
        budgetBlocked = true;
        break;
      }
      throw err;
    }
    units++;
    try {
      const res = await fetchImpl(
        `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/run-sync-get-dataset-items`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ searchQueries: [text], maxItems: 10 }),
          signal: AbortSignal.timeout(60_000),
        },
      );
      if (!res.ok) {
        errors.push(`apify: HTTP ${res.status}`);
        continue;
      }
      const items = (await res.json()) as Record<string, unknown>[];
      for (const item of Array.isArray(items) ? items.slice(0, 20) : []) {
        const link =
          typeof item.url === "string"
            ? item.url
            : typeof item.postUrl === "string"
              ? item.postUrl
              : "";
        if (!link) continue;
        const title =
          typeof item.text === "string"
            ? item.text.slice(0, 140)
            : typeof item.title === "string"
              ? item.title
              : link;
        const domain = domainOf(link);
        candidates.push({
          url: link,
          canonical: canonicalUrl(link),
          title,
          snippet: typeof item.text === "string" ? item.text.slice(0, 500) : "",
          source: "apify",
          domain,
          publishedAt: parseLooseDate(
            typeof item.time === "string" ? item.time : undefined,
          ),
          author: typeof item.userName === "string" ? item.userName : null,
          isSocial: true,
        });
      }
    } catch (err) {
      errors.push(`apify: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { source: "apify", candidates, errors, units, budgetBlocked };
}

export function sourceEnabled(db: DB, name: string): boolean {
  const row = db
    .select()
    .from(schema.tsSourceConfigs)
    .where(eq(schema.tsSourceConfigs.name, name))
    .get();
  if (!row) return !["apify"].includes(name);
  return row.enabled;
}

export function filterCandidates(db: DB, candidates: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const candidate of candidates) {
    if (!candidate.canonical || seen.has(candidate.canonical)) continue;
    if (isDomainBlocked(db, candidate.domain)) continue;
    seen.add(candidate.canonical);
    out.push(candidate);
  }
  return out;
}

export function recordSourceUsage(
  db: DB,
  source: string,
  units: number,
  ctx: {
    userId?: string | null;
    topicId?: number | null;
    scanId?: number | null;
  },
): void {
  if (units <= 0) return;
  const unitCost = sourceCostSync(db, source);
  recordUsageSync(db, {
    kind: "source",
    provider: source,
    step: "source",
    costUsd: unitCost * units,
    userId: ctx.userId ?? null,
    topicId: ctx.topicId ?? null,
    scanId: ctx.scanId ?? null,
  });
}
