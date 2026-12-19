import { and, desc, eq } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { callLlmJson } from "./llm";
import type { LlmDeps, LlmUsageContext } from "./llm";
import { FORMAT_INSTRUCTIONS, FORMAT_SYSTEM } from "./prompts";
import {
  buildReduceUserMessage,
  selectClaims,
  verifyBullets,
  applyLabels,
} from "./summarize";
import { searchNorm, stripDelimiters } from "./text";
import type { Brief, Claim, RefInfo, SummaryBullet } from "./types";

export const FORMATS = ["timeline", "viewpoints", "article"] as const;
export type FormatName = (typeof FORMATS)[number];

export class FormatError extends Error {
  constructor(
    message: string,
    public code: "NOT_FOUND" | "BAD_STATE" | "LLM" = "LLM",
  ) {
    super(message);
    this.name = "FormatError";
  }
}

function parseItems(items: unknown): SummaryBullet[] {
  if (!Array.isArray(items))
    throw new FormatError("Phản hồi AI thiếu danh sách mục");
  const out: SummaryBullet[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.text !== "string" || !rec.text.trim()) continue;
    const text = rec.text.trim();
    const refs = new Set<number>();
    if (Array.isArray(rec.refs)) {
      for (const r of rec.refs)
        if (typeof r === "number" && Number.isInteger(r)) refs.add(r);
    }
    for (const m of text.matchAll(/\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]/g)) {
      for (const p of m[1].split(",")) refs.add(Number(p.trim()));
    }
    out.push({
      text,
      refs: [...refs].sort((a, b) => a - b),
      section: "",
      head: "",
      labels: [],
    });
  }
  return out;
}

function loadScanRefs(
  db: DB,
  scanId: number,
): { refs: Record<number, RefInfo>; claims: Record<number, Claim[]> } {
  const scan = db
    .select()
    .from(schema.tsScans)
    .where(eq(schema.tsScans.id, scanId))
    .get();
  if (!scan) return { refs: {}, claims: {} };
  const rows = db
    .select({
      doc: schema.tsDocuments,
      link: schema.tsTopicDocuments,
    })
    .from(schema.tsScanDocuments)
    .innerJoin(
      schema.tsDocuments,
      eq(schema.tsDocuments.id, schema.tsScanDocuments.documentId),
    )
    .leftJoin(
      schema.tsTopicDocuments,
      and(
        eq(schema.tsTopicDocuments.topicId, scan.topicId),
        eq(schema.tsTopicDocuments.documentId, schema.tsDocuments.id),
      ),
    )
    .where(eq(schema.tsScanDocuments.scanId, scanId))
    .all();
  const refs: Record<number, RefInfo> = {};
  const claims: Record<number, Claim[]> = {};
  for (const { doc, link } of rows) {
    if (!link) continue;
    const extraction = db
      .select()
      .from(schema.tsExtractions)
      .where(eq(schema.tsExtractions.contentHash, doc.contentHash))
      .orderBy(desc(schema.tsExtractions.id))
      .all()
      .find((row) => ["v3", "v2", "v1"].includes(row.promptVersion));
    const docClaims = (extraction?.claims ?? []) as unknown as Claim[];
    if (docClaims.length === 0) continue;
    const domain = doc.domain.toLowerCase();
    refs[link.refNo] = {
      refNo: link.refNo,
      domain,
      isSocial:
        ["reddit", "social", "apify"].includes(doc.source) ||
        /(facebook|tiktok|threads|reddit)\.com$/.test(domain),
      isVideo:
        doc.source === "youtube" ||
        domain.endsWith("youtube.com") ||
        domain.endsWith("youtu.be"),
      evidence: docClaims.flatMap((c) => c.evidence ?? []),
      publishedAt: doc.publishedAt,
      firstSeenAt: link.firstSeenAt ?? new Date(),
      dateOnly: doc.publishedDateOnly,
    };
    claims[link.refNo] = docClaims;
  }
  return { refs, claims };
}

function flattenContent(content: Record<string, unknown>): string {
  const strings: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object")
      Object.values(value).forEach(walk);
  };
  walk(content);
  return strings.join(" ");
}

export async function generateFormat(
  db: DB,
  input: {
    scanId: number;
    format: FormatName;
    userId: string | null;
    deps?: LlmDeps;
    ctx?: LlmUsageContext;
  },
): Promise<{
  id: number;
  format: FormatName;
  content: Record<string, unknown>;
  verifyReport: Record<string, unknown>;
  model: string;
  createdBy: string | null;
  createdAt: Date;
}> {
  const existing = db
    .select()
    .from(schema.tsSummaries)
    .where(
      and(
        eq(schema.tsSummaries.scanId, input.scanId),
        eq(schema.tsSummaries.format, input.format),
      ),
    )
    .get();
  if (existing) {
    return {
      id: existing.id,
      format: input.format,
      content: existing.content,
      verifyReport: existing.verifyReport,
      model: existing.model,
      createdBy: existing.createdBy,
      createdAt: existing.createdAt ?? new Date(),
    };
  }
  const scan = db
    .select()
    .from(schema.tsScans)
    .where(eq(schema.tsScans.id, input.scanId))
    .get();
  if (!scan) throw new FormatError("Không tìm thấy lần quét", "NOT_FOUND");
  const keyPoints = db
    .select()
    .from(schema.tsSummaries)
    .where(
      and(
        eq(schema.tsSummaries.scanId, input.scanId),
        eq(schema.tsSummaries.format, "key_points"),
      ),
    )
    .get();
  if (!keyPoints || !["done", "partial"].includes(scan.status)) {
    throw new FormatError("Lần quét chưa có bản tóm tắt chính", "BAD_STATE");
  }
  const topic = db
    .select()
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.id, scan.topicId))
    .get();
  if (!topic) throw new FormatError("Không tìm thấy chủ đề", "NOT_FOUND");
  const { refs, claims } = loadScanRefs(db, scan.id);
  if (Object.keys(claims).length === 0)
    throw new FormatError(
      "Không có dữ liệu trích xuất để tạo định dạng",
      "BAD_STATE",
    );
  const brief = topic.brief as unknown as Brief;
  const selected = selectClaims(claims, refs, topic.timeWindow);
  const userMessage = buildReduceUserMessage(brief, selected, refs);
  const result = await callLlmJson<Record<string, unknown>>(
    db,
    "format",
    `${FORMAT_SYSTEM}\n\n${FORMAT_INSTRUCTIONS[input.format]}`,
    userMessage,
    {
      ctx: input.ctx ?? {
        userId: input.userId,
        topicId: topic.id,
        scanId: scan.id,
      },
      deps: input.deps,
      maxTokens: 6000,
      route: "format",
    },
  );
  const data = result.data ?? {};
  let content: Record<string, unknown>;
  let flatItems: SummaryBullet[] = [];
  if (input.format === "timeline") {
    let items = parseItems(data.bullets);
    items = items.slice(0, 15);
    const checked = verifyBullets(items, refs);
    const bad = new Set(
      checked
        .filter((p) => p.kind === "missing_ref" || p.kind === "unknown_ref")
        .map((p) => p.bullet),
    );
    items = applyLabels(
      items.filter((_, i) => !bad.has(i)),
      refs,
      verifyBullets(
        items.filter((_, i) => !bad.has(i)),
        refs,
      ),
    );
    if (items.length === 0)
      throw new FormatError("Không có mục nào được nguồn trích dẫn xác nhận");
    content = {
      bullets: items,
      ...(result.truncated ? { banner: "truncated" } : {}),
    };
    flatItems = items;
  } else if (input.format === "viewpoints") {
    const groupsRaw = Array.isArray(data.groups) ? data.groups : [];
    const groups: { name: string; bullets: ReturnType<typeof applyLabels> }[] =
      [];
    for (const group of groupsRaw.slice(0, 4)) {
      if (!group || typeof group !== "object") continue;
      const rec = group as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      if (!name) continue;
      let items = parseItems(rec.bullets).slice(0, 6);
      const checked = verifyBullets(items, refs);
      const bad = new Set(
        checked
          .filter((p) => p.kind === "missing_ref" || p.kind === "unknown_ref")
          .map((p) => p.bullet),
      );
      items = items.filter((_, i) => !bad.has(i));
      const labelled = applyLabels(items, refs, verifyBullets(items, refs));
      if (labelled.length > 0) {
        groups.push({ name, bullets: labelled });
        flatItems.push(...labelled);
      }
    }
    if (groups.length === 0)
      throw new FormatError("Không có mục nào được nguồn trích dẫn xác nhận");
    content = { groups, ...(result.truncated ? { banner: "truncated" } : {}) };
  } else {
    let paragraphs = parseItems(data.paragraphs).slice(0, 8);
    const checked = verifyBullets(paragraphs, refs);
    const bad = new Set(
      checked
        .filter((p) => p.kind === "missing_ref" || p.kind === "unknown_ref")
        .map((p) => p.bullet),
    );
    paragraphs = paragraphs.filter((_, i) => !bad.has(i));
    if (paragraphs.length === 0)
      throw new FormatError("Không có đoạn nào được nguồn trích dẫn xác nhận");
    const title =
      typeof data.title === "string"
        ? stripDelimiters(data.title).slice(0, 300)
        : brief.title;
    content = {
      title,
      paragraphs: applyLabels(
        paragraphs,
        refs,
        verifyBullets(paragraphs, refs),
      ),
      ...(result.truncated ? { banner: "truncated" } : {}),
    };
    flatItems = paragraphs;
  }
  const verifyReport = {
    problems: verifyBullets(flatItems, refs),
    model: result.model,
  };
  const now = new Date();
  const inserted = db
    .insert(schema.tsSummaries)
    .values({
      scanId: scan.id,
      format: input.format,
      content,
      verifyReport,
      model: result.model,
      createdBy: input.userId,
      searchNorm: searchNorm(flattenContent(content)).slice(0, 200_000),
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning()
    .get();
  if (!inserted) {
    const winner = db
      .select()
      .from(schema.tsSummaries)
      .where(
        and(
          eq(schema.tsSummaries.scanId, scan.id),
          eq(schema.tsSummaries.format, input.format),
        ),
      )
      .get()!;
    return {
      id: winner.id,
      format: input.format,
      content: winner.content,
      verifyReport: winner.verifyReport,
      model: winner.model,
      createdBy: winner.createdBy,
      createdAt: winner.createdAt ?? now,
    };
  }
  return {
    id: inserted.id,
    format: input.format,
    content,
    verifyReport,
    model: result.model,
    createdBy: inserted.createdBy,
    createdAt: now,
  };
}
