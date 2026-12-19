import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const SUBTITLE_RANK = (name: string): number => {
  const lower = name.toLowerCase();
  if (/\.(vi|vi-orig)\./.test(lower)) return 1;
  if (/\.(en|en-orig)\./.test(lower)) return 2;
  return 3;
};

export function resolveYtdlpPath(configured?: string | null): string | null {
  if (configured) return configured;
  if (process.env.YTDLP_PATH) return process.env.YTDLP_PATH;
  return (
    ["/usr/local/bin/yt-dlp", "/usr/bin/yt-dlp"].find((p) => existsSync(p)) ??
    null
  );
}

function normalizeYoutubeUrl(raw: string): string | null {
  // Reject whitespace/control characters and backslashes so yt-dlp and URL
  // parsers can never disagree about the host.
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) return null;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
      return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const ok =
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtu.be" ||
      host.endsWith(".youtube.com");
    return ok ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function isYoutubeUrl(raw: string): boolean {
  return normalizeYoutubeUrl(raw) !== null;
}

/** Convert WebVTT/SRT cue text into a plain transcript. Consecutive repeated
 * lines (common in auto captions) are collapsed and cue markup removed. */
export function parseVtt(input: string): string {
  const out: string[] = [];
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith("WEBVTT") ||
      line.startsWith("NOTE") ||
      line.startsWith("Kind:") ||
      line.startsWith("Language:") ||
      /^\d+$/.test(line) ||
      line.includes("-->")
    ) {
      continue;
    }
    const clean = line
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;|&#160;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean || clean === out[out.length - 1]) continue;
    out.push(clean);
  }
  return out.join(" ");
}

function parseUploadDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface YoutubeVideoDetails {
  title?: string;
  text: string;
  author: string | null;
  publishedAt: Date | null;
  fromSubtitles: boolean;
  subtitleFile: string | null;
}

/** Fetch YouTube metadata and (auto) subtitles via a bounded yt-dlp run. */
export async function fetchYoutubeVideoDetails(
  url: string,
  opts: { ytdlpPath: string; timeoutMs?: number },
): Promise<YoutubeVideoDetails> {
  const safeUrl = normalizeYoutubeUrl(url);
  if (!safeUrl) throw new Error("URL không phải YouTube");
  const dir = await mkdtemp(path.join(os.tmpdir(), "svb-yt-"));
  try {
    const { stdout } = await execFileAsync(
      opts.ytdlpPath,
      [
        "--skip-download",
        "--no-warnings",
        "--no-playlist",
        "--dump-json",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "vi,vi-orig,en,en-orig",
        "--sub-format",
        "vtt",
        "-o",
        path.join(dir, "%(id)s.%(ext)s"),
        safeUrl,
      ],
      { timeout: opts.timeoutMs ?? 20_000, maxBuffer: 4_000_000 },
    );
    const firstLine = stdout.split("\n").find((line) => line.trim());
    let meta: Record<string, unknown> = {};
    if (firstLine) {
      try {
        meta = JSON.parse(firstLine) as Record<string, unknown>;
      } catch {
        meta = {};
      }
    }
    const files = (await readdir(dir))
      .filter((name) => /\.(vtt|srt)$/i.test(name))
      .sort((a, b) => SUBTITLE_RANK(a) - SUBTITLE_RANK(b));
    let text = "";
    let subtitleFile: string | null = null;
    for (const file of files) {
      const raw = await readFile(path.join(dir, file), "utf8");
      const parsed = parseVtt(raw);
      if (parsed.length > text.length) {
        text = parsed;
        subtitleFile = file;
      }
      if (text) break;
    }
    const fromSubtitles = text.length > 0;
    if (!text && typeof meta.description === "string") {
      text = meta.description;
    }
    return {
      title: typeof meta.title === "string" ? meta.title : undefined,
      text: text.slice(0, 100_000),
      author:
        typeof meta.channel === "string"
          ? meta.channel
          : typeof meta.uploader === "string"
            ? meta.uploader
            : null,
      publishedAt: parseUploadDate(meta.upload_date),
      fromSubtitles,
      subtitleFile,
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
