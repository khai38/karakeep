import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchMedium, fetchReddit } from "../sources";
import {
  fetchYoutubeVideoDetails,
  isYoutubeUrl,
  parseVtt,
  resolveYtdlpPath,
} from "../youtube";

function makeFakeYtdlp(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "svb-fake-ytdlp-"));
  const script = path.join(dir, "fake-ytdlp.mjs");
  writeFileSync(
    script,
    `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
if (args.some((a) => a.startsWith("ytsearch"))) process.exit(0);
const outIdx = args.indexOf("-o");
const out = args[outIdx + 1];
const dir = path.dirname(out);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  path.join(dir, "vid123.vi.vtt"),
  "WEBVTT\\n\\n00:00:00.000 --> 00:00:02.000\\nGiá vàng hôm nay tăng mạnh\\n\\n00:00:02.000 --> 00:00:04.000\\nGiá vàng hôm nay tăng mạnh\\n\\n00:00:04.000 --> 00:00:06.000\\nChuyên gia nhận định thị trường\\n",
);
fs.writeFileSync(
  path.join(dir, "vid123.en.vtt"),
  "WEBVTT\\n\\n00:00:00.000 --> 00:00:02.000\\nEnglish caption\\n",
);
console.log(
  JSON.stringify({
    id: "vid123",
    title: "Phân tích giá vàng SJC mới nhất",
    channel: "Kênh Vàng",
    upload_date: "20261218",
    description: "Mô tả video",
  }),
);
`,
  );
  chmodSync(script, 0o755);
  return script;
}

const savedEnv = {
  id: process.env.REDDIT_CLIENT_ID,
  secret: process.env.REDDIT_CLIENT_SECRET,
};
afterEach(() => {
  if (savedEnv.id === undefined) delete process.env.REDDIT_CLIENT_ID;
  else process.env.REDDIT_CLIENT_ID = savedEnv.id;
  if (savedEnv.secret === undefined) delete process.env.REDDIT_CLIENT_SECRET;
  else process.env.REDDIT_CLIENT_SECRET = savedEnv.secret;
});

describe("YouTube transcript helper", () => {
  it("parses VTT cue text, removes markup and collapses repeated auto-caption lines", () => {
    const vtt = `WEBVTT

NOTE comment
00:00:00.000 --> 00:00:02.000 align:start
<v Speaker>Giá vàng&nbsp;hôm nay</v>
Giá vàng hôm nay

00:00:02.500 --> 00:00:04.000
Giá vàng hôm nay
Tăng mạnh
`;
    expect(parseVtt(vtt)).toBe("Giá vàng hôm nay Tăng mạnh");
  });

  it("fetches metadata and prefers Vietnamese subtitles through yt-dlp", async () => {
    const ytdlp = makeFakeYtdlp();
    const details = await fetchYoutubeVideoDetails(
      "https://www.youtube.com/watch?v=vid123",
      { ytdlpPath: ytdlp },
    );
    expect(details.title).toBe("Phân tích giá vàng SJC mới nhất");
    expect(details.author).toBe("Kênh Vàng");
    expect(details.fromSubtitles).toBe(true);
    expect(details.subtitleFile).toBe("vid123.vi.vtt");
    expect(details.text).toBe(
      "Giá vàng hôm nay tăng mạnh Chuyên gia nhận định thị trường",
    );
    expect(details.publishedAt?.toISOString()).toBe("2026-12-18T00:00:00.000Z");
    expect(resolveYtdlpPath(ytdlp)).toBe(ytdlp);
    await expect(
      fetchYoutubeVideoDetails("https://evil.example/watch?v=x", {
        ytdlpPath: ytdlp,
      }),
    ).rejects.toThrow(/YouTube/);
    for (const candidate of [
      "https://youtube.com\\@127.0.0.1/watch?v=x",
      "https://youtube.com%5c@127.0.0.1/watch?v=x",
      "https://www.youtube.com/watch?v=x\n--exec=evil",
    ]) {
      expect(isYoutubeUrl(candidate)).toBe(false);
    }
    expect(isYoutubeUrl("https://www.youtube.com/watch?v=vid123")).toBe(true);
  });
});

describe("Reddit and Medium fallbacks", () => {
  it("Reddit uses OAuth when credentials are configured", async () => {
    process.env.REDDIT_CLIENT_ID = "client-id";
    process.env.REDDIT_CLIENT_SECRET = "client-secret";
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const authHeaders = (init?.headers ?? {}) as Record<string, string>;
        if (url.includes("/api/v1/access_token")) {
          expect(init?.method).toBe("POST");
          expect(String(authHeaders.authorization)).toMatch(/^Basic /);
          return new Response(JSON.stringify({ access_token: "tok-123" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.startsWith("https://oauth.reddit.com/search.json")) {
          expect(authHeaders.authorization).toBe("Bearer tok-123");
          return new Response(
            JSON.stringify({
              data: {
                children: [
                  {
                    data: {
                      title: "Giá vàng Reddit",
                      permalink: "/r/gold/comments/abc123/gia_vang/",
                      selftext: "Bài viết về giá vàng",
                      is_self: true,
                      created_utc: 1700000000,
                      author: "goldfan",
                    },
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    );
    const outcome = await fetchReddit(["vi:giá vàng"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      searxngUrl: "https://searx.test",
    });
    expect(outcome.candidates).toHaveLength(1);
    expect(outcome.candidates[0].title).toBe("Giá vàng Reddit");
    expect(outcome.candidates[0].source).toBe("reddit");
    expect(outcome.candidates[0].isSocial).toBe(true);
    expect(outcome.errors).toEqual([]);
  });

  it("Reddit falls back to SearXNG discovery and hydrates posts via Arctic Shift", async () => {
    delete process.env.REDDIT_CLIENT_ID;
    delete process.env.REDDIT_CLIENT_SECRET;
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://www.reddit.com/search.json")) {
        return new Response("blocked", { status: 403 });
      }
      if (url.startsWith("https://searx.test/search")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                url: "https://www.reddit.com/r/gold/comments/abc123/gia_vang/",
                title: "SearXNG title",
                content: "Snippet from SearXNG",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url.startsWith("https://arctic-shift.photon-reddit.com/api/posts/ids")
      ) {
        expect(url).toContain("ids=abc123");
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "abc123",
                title: "Arctic Shift title",
                selftext: "Nội dung đầy đủ từ Arctic Shift",
                permalink: "/r/gold/comments/abc123/gia_vang/",
                created_utc: 1700000000,
                author: "u/arctic",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });
    const outcome = await fetchReddit(["vi:giá vàng"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      searxngUrl: "https://searx.test",
    });
    expect(outcome.candidates).toHaveLength(1);
    expect(outcome.candidates[0].title).toBe("Arctic Shift title");
    expect(outcome.candidates[0].snippet).toContain(
      "Nội dung đầy đủ từ Arctic Shift",
    );
    expect(outcome.candidates[0].url).toContain(
      "https://www.reddit.com/r/gold/comments/abc123",
    );
    expect(outcome.errors).toEqual([]);
  });

  it("Medium falls back to SearXNG when the tag RSS feed fails", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://medium.com/feed/tag/")) {
        return new Response("not found", { status: 404 });
      }
      if (url.startsWith("https://searx.test/search")) {
        expect(url).toContain("site%3Amedium.com");
        return new Response(
          JSON.stringify({
            results: [
              {
                url: "https://medium.com/@writer/bai-viet-hay",
                title: "Bài viết Medium",
                content: "Đoạn trích Medium",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });
    const outcome = await fetchMedium(["vi:giá vàng"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      searxngUrl: "https://searx.test",
    });
    expect(outcome.candidates).toHaveLength(1);
    expect(outcome.candidates[0].title).toBe("Bài viết Medium");
    expect(outcome.candidates[0].source).toBe("medium");
    expect(outcome.errors).toEqual([]);
  });
});
