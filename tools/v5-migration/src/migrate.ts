/**
 * Migrate a V5 Postgres JSON dump (see export-v5.sh) into the V6 SQLite
 * database. Idempotent: rows already identical are left untouched.
 *
 * Dry-run by default. Pass --apply to write (after an automatic backup).
 * Usage: node --import tsx src/migrate.ts --dump dump.json [--db data/db.db]
 *        [--apply] [--no-backup] [--report report.json]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import {
  ANALYTICS_EVENTS,
  sanitizeAnalyticsProps,
} from "@karakeep/shared-server/topics/analyticsAllowlist";
import { searchNorm } from "@karakeep/shared-server/topics/text";

type Src = Record<string, unknown>;
type SqlValue = string | number | null;
type SqlRow = Record<string, SqlValue>;

type Dump = {
  version: number;
  exported_at: string;
  tables: Record<string, Src[]>;
};

type MappedRow = { pk: string; row: SqlRow };

type TableJob = {
  name: string;
  target: string;
  mode: "upsert" | "insert";
  columns: string[];
  lookup: string[];
  rows: MappedRow[];
  sourceCount: number;
  skipped: number;
};

type TableResult = {
  table: string;
  source: number;
  skipped: number;
  target: number;
  inserted: number;
  updated: number;
  unchanged: number;
  conflicts: number;
  sourceChecksum: string;
  targetChecksum: string;
  checksumMatch: boolean;
};

const ADMIN_ROLE = "admin";

function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function ms(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function msOr(value: unknown, fallback: number): number {
  return ms(value) ?? fallback;
}

function str(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  return String(value);
}

function nullableStr(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function jsonText(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function boolInt(value: unknown): number {
  return value ? 1 : 0;
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asObject(value: unknown): Src {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Src)
    : {};
}

function flattenContent(content: unknown): string {
  const strings: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      Object.values(value as Record<string, unknown>).forEach(walk);
    }
  };
  walk(content);
  return strings.join(" ");
}

type Ctx = {
  exportedAtMs: number;
  userMap: Map<number, string>;
  rowsById: (table: string) => Map<number, Src>;
  warn: (message: string) => void;
};

function mapUserId(ctx: Ctx, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const mapped = ctx.userMap.get(num(value, -1));
  if (!mapped) {
    ctx.warn(`unknown V5 user id ${str(value)} mapped to null`);
    return null;
  }
  return mapped;
}

function requiredUserId(ctx: Ctx, value: unknown, table: string): string {
  const mapped = mapUserId(ctx, value);
  if (!mapped) throw new Error(`${table}: missing owner user id ${str(value)}`);
  return mapped;
}

function userIdCandidates(dump: Dump): Src[] {
  return [...(dump.tables.users ?? [])].sort((a, b) => num(a.id) - num(b.id));
}

function stableId(prefix: string, email: string): string {
  return `${prefix}${sha256(email.trim().toLowerCase()).slice(0, 24)}`;
}

type UsersPlan = {
  jobs: TableJob[];
  userMap: Map<number, string>;
  matchedExisting: number;
  priorMigrated: number;
  skippedAccounts: number;
  warnings: string[];
};

const USER_COLUMNS = [
  "id",
  "name",
  "email",
  "emailVerified",
  "image",
  "role",
  "createdAt",
  "updatedAt",
];

const ACCOUNT_COLUMNS = [
  "id",
  "accountId",
  "providerId",
  "userId",
  "password",
  "createdAt",
  "updatedAt",
];

function planUsers(db: Database.Database, dump: Dump): UsersPlan {
  const userMap = new Map<number, string>();
  const warnings: string[] = [];
  let matchedExisting = 0;
  let priorMigrated = 0;
  let skippedAccounts = 0;
  const userRows: MappedRow[] = [];
  const accountRows: MappedRow[] = [];
  const seenEmails = new Set<string>();
  const findByEmail = db.prepare(
    `SELECT ${USER_COLUMNS.map((c) => `"${c}"`).join(", ")} FROM "user" WHERE lower(email) = lower(?)`,
  );

  for (const src of userIdCandidates(dump)) {
    const v5Id = num(src.id);
    const email = str(src.email).trim();
    if (!email || !email.includes("@")) {
      warnings.push(`user ${v5Id}: invalid email, skipped`);
      continue;
    }
    const emailKey = email.toLowerCase();
    if (seenEmails.has(emailKey)) {
      warnings.push(`user ${v5Id}: duplicate email in dump, skipped`);
      continue;
    }
    seenEmails.add(emailKey);

    const existing = findByEmail.get(email) as SqlRow | undefined;
    const v5Role =
      str(src.role).toLowerCase() === ADMIN_ROLE ? "admin" : "user";
    const createdAt = msOr(src.created_at, Date.now());
    const updatedAt = msOr(src.updated_at, createdAt);
    const userId = stableId("v5u", email);
    const isPriorMigration =
      existing !== undefined && str(existing.id) === userId;

    if (existing && !isPriorMigration) {
      const existingId = str(existing.id);
      userMap.set(v5Id, existingId);
      matchedExisting++;
      if (str(existing.role) !== v5Role) {
        warnings.push(
          `user ${v5Id}: existing Karakeep user kept role ${str(existing.role)} (V5 role was ${v5Role})`,
        );
      }
      userRows.push({
        pk: JSON.stringify([existingId]),
        row: {
          id: existingId,
          name: str(existing.name),
          email: str(existing.email),
          emailVerified: num(existing.emailVerified),
          image: existing.image ?? null,
          role: str(existing.role),
          createdAt: num(existing.createdAt),
          updatedAt: num(existing.updatedAt),
        },
      });
      continue;
    }

    if (isPriorMigration) priorMigrated++;
    userMap.set(v5Id, userId);
    const name = str(src.full_name).trim() || email.split("@")[0] || email;
    const row: SqlRow = {
      id: userId,
      name,
      email,
      emailVerified: 0,
      image: null,
      role: v5Role,
      createdAt,
      updatedAt,
    };
    userRows.push({ pk: JSON.stringify([userId]), row });

    const hash = nullableStr(src.hashed_password);
    if (hash && /^\$2[aby]\$\d{2}\$/.test(hash)) {
      const accountId = stableId("v5a", email);
      accountRows.push({
        pk: JSON.stringify([accountId]),
        row: {
          id: accountId,
          accountId: userId,
          providerId: "credential",
          userId,
          password: hash,
          createdAt,
          updatedAt,
        },
      });
    } else {
      skippedAccounts++;
      warnings.push(
        `user ${v5Id}: password hash is not bcrypt; account not created, password reset required`,
      );
    }
  }

  const jobs: TableJob[] = [
    {
      name: "users",
      target: "user",
      mode: "upsert",
      columns: USER_COLUMNS,
      lookup: ["id"],
      rows: userRows,
      sourceCount: userIdCandidates(dump).length,
      skipped: userIdCandidates(dump).length - userRows.length,
    },
    {
      name: "accounts",
      target: "account",
      mode: "insert",
      columns: ACCOUNT_COLUMNS,
      lookup: ["id"],
      rows: accountRows,
      sourceCount: accountRows.length,
      skipped: skippedAccounts,
    },
  ];
  return {
    jobs,
    userMap,
    matchedExisting,
    priorMigrated,
    skippedAccounts,
    warnings,
  };
}

function mapAnalyticsEvent(
  event: string,
  rawProps: unknown,
): { event: string; props: Record<string, unknown> } | null {
  const nameMap: Record<string, string> = {
    topic_created: "topic_created",
    scan_done: "scan_finished",
    share_set: "share_set",
    source_saved: "saved_source_created",
  };
  const mapped = nameMap[event];
  if (!mapped || !ANALYTICS_EVENTS.has(mapped)) return null;
  const clean = sanitizeAnalyticsProps(asObject(rawProps));
  if (event === "scan_done") {
    return {
      event: mapped,
      props: {
        status: typeof clean.status === "string" ? clean.status : "done",
      },
    };
  }
  return { event: mapped, props: clean };
}

function buildJobs(dump: Dump, ctx: Ctx): TableJob[] {
  const tables = dump.tables;
  const src = (name: string) => tables[name] ?? [];
  const byId = ctx.rowsById;
  const topics = byId("topics");
  const scans = byId("scans");
  const fallback = ctx.exportedAtMs;

  const jobs: TableJob[] = [];

  // ts_topics
  jobs.push({
    name: "topics",
    target: "ts_topics",
    mode: "upsert",
    columns: [
      "id",
      "owner_id",
      "title",
      "raw_input",
      "brief",
      "queries",
      "time_window",
      "mode",
      "frequency_hours",
      "watch_until",
      "status",
      "next_scan_at",
      "last_youtube_scan_at",
      "search_norm",
      "created_at",
      "updated_at",
    ],
    lookup: ["id"],
    sourceCount: src("topics").length,
    skipped: 0,
    rows: src("topics").map((r) => {
      const brief = asObject(r.brief);
      const title = str(brief.title, str(r.title));
      const summary = str(brief.summary);
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          owner_id: requiredUserId(ctx, r.owner_id, "topics"),
          title: str(r.title),
          raw_input: nullableStr(r.raw_input),
          brief: jsonText(brief),
          queries: jsonText(Array.isArray(r.queries) ? r.queries : []),
          time_window: str(r.time_window, "7d") || "7d",
          mode: str(r.mode, "once") || "once",
          frequency_hours: nullableNum(r.frequency_hours),
          watch_until: ms(r.watch_until),
          status: str(r.status, "active") || "active",
          next_scan_at: ms(r.next_scan_at),
          last_youtube_scan_at: ms(r.last_youtube_scan_at),
          search_norm: searchNorm(`${title} ${summary}`).slice(0, 4000),
          created_at: msOr(r.created_at, fallback),
          updated_at: msOr(r.updated_at, msOr(r.created_at, fallback)),
        },
      };
    }),
  });

  // ts_documents
  jobs.push({
    name: "documents",
    target: "ts_documents",
    mode: "upsert",
    columns: [
      "id",
      "canonical_url",
      "url",
      "source",
      "domain",
      "title",
      "text",
      "published_at",
      "published_date_only",
      "author",
      "content_hash",
      "full_text",
      "etag",
      "last_modified",
      "fetched_at",
      "search_norm",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("documents").length,
    skipped: 0,
    rows: src("documents").map((r) => {
      const id = num(r.id);
      const title = str(r.title);
      const text = str(r.text);
      const fetchedAt = msOr(r.fetched_at, fallback);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          canonical_url: str(r.canonical_url),
          url: str(r.url),
          source: str(r.source),
          domain: str(r.domain),
          title,
          text,
          published_at: ms(r.published_at),
          published_date_only: boolInt(r.published_date_only),
          author: nullableStr(r.author),
          content_hash: str(r.content_hash),
          full_text: boolInt(r.full_text),
          etag: nullableStr(r.etag),
          last_modified: nullableStr(r.last_modified),
          fetched_at: fetchedAt,
          search_norm: searchNorm(`${title} ${text}`).slice(0, 240_000),
          created_at: fetchedAt,
        },
      };
    }),
  });

  // ts_document_snapshots (immutable; insert-only)
  jobs.push({
    name: "document_snapshots",
    target: "ts_document_snapshots",
    mode: "insert",
    columns: [
      "id",
      "document_id",
      "version",
      "content_hash",
      "url",
      "source",
      "domain",
      "title",
      "author",
      "published_at",
      "published_date_only",
      "text",
      "full_text",
      "fetched_at",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("document_snapshots").length,
    skipped: 0,
    rows: src("document_snapshots").map((r) => {
      const id = num(r.id);
      const createdAt = msOr(r.created_at, fallback);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          document_id: num(r.document_id),
          version: num(r.version, 1),
          content_hash: str(r.content_hash),
          url: str(r.url),
          source: str(r.source),
          domain: str(r.domain),
          title: str(r.title),
          author: nullableStr(r.author),
          published_at: ms(r.published_at),
          published_date_only: boolInt(r.published_date_only),
          text: str(r.text),
          full_text: boolInt(r.full_text),
          fetched_at: msOr(r.fetched_at, createdAt),
          created_at: createdAt,
        },
      };
    }),
  });

  // ts_topic_documents (firstSeenAt is stored in SQL column created_at)
  jobs.push({
    name: "topic_documents",
    target: "ts_topic_documents",
    mode: "upsert",
    columns: ["id", "topic_id", "document_id", "ref_no", "created_at"],
    lookup: ["id"],
    sourceCount: src("topic_documents").length,
    skipped: 0,
    rows: src("topic_documents").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          topic_id: num(r.topic_id),
          document_id: num(r.document_id),
          ref_no: num(r.ref_no),
          created_at: msOr(r.first_seen_at, fallback),
        },
      };
    }),
  });

  // ts_topic_seen_urls (firstSeenAt is stored in SQL column created_at)
  jobs.push({
    name: "topic_seen_urls",
    target: "ts_topic_seen_urls",
    mode: "upsert",
    columns: ["id", "topic_id", "canonical_url", "created_at"],
    lookup: ["id"],
    sourceCount: src("topic_seen_urls").length,
    skipped: 0,
    rows: src("topic_seen_urls").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          topic_id: num(r.topic_id),
          canonical_url: str(r.canonical_url),
          created_at: msOr(r.first_seen_at, fallback),
        },
      };
    }),
  });

  // ts_scans
  jobs.push({
    name: "scans",
    target: "ts_scans",
    mode: "upsert",
    columns: [
      "id",
      "topic_id",
      "trigger",
      "requested_by",
      "status",
      "progress",
      "counts",
      "error",
      "created_at",
      "started_at",
      "finished_at",
    ],
    lookup: ["id"],
    sourceCount: src("scans").length,
    skipped: 0,
    rows: src("scans").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          topic_id: num(r.topic_id),
          trigger: str(r.trigger, "manual") || "manual",
          requested_by: mapUserId(ctx, r.requested_by),
          status: str(r.status, "queued") || "queued",
          progress: jsonText(asObject(r.progress)),
          counts: jsonText(asObject(r.counts)),
          error: nullableStr(r.error),
          created_at: msOr(r.created_at, fallback),
          started_at: ms(r.started_at),
          finished_at: ms(r.finished_at),
        },
      };
    }),
  });

  // ts_topic_shares
  jobs.push({
    name: "topic_shares",
    target: "ts_topic_shares",
    mode: "upsert",
    columns: ["topic_id", "user_id", "created_at"],
    lookup: ["topic_id", "user_id"],
    sourceCount: src("topic_shares").length,
    skipped: 0,
    rows: src("topic_shares").map((r) => {
      const topicId = num(r.topic_id);
      const userId = requiredUserId(ctx, r.user_id, "topic_shares");
      const topic = topics.get(topicId);
      return {
        pk: JSON.stringify([topicId, userId]),
        row: {
          topic_id: topicId,
          user_id: userId,
          created_at: msOr(topic?.created_at, fallback),
        },
      };
    }),
  });

  // ts_topic_views
  jobs.push({
    name: "topic_views",
    target: "ts_topic_views",
    mode: "upsert",
    columns: ["user_id", "topic_id", "last_seen_scan_id", "updated_at"],
    lookup: ["user_id", "topic_id"],
    sourceCount: src("topic_views").length,
    skipped: 0,
    rows: src("topic_views").map((r) => {
      const topicId = num(r.topic_id);
      const userId = requiredUserId(ctx, r.user_id, "topic_views");
      const scanId = nullableNum(r.last_seen_scan_id);
      const scan = scanId === null ? undefined : scans.get(scanId);
      const topic = topics.get(topicId);
      const updatedAt =
        ms(scan?.finished_at) ??
        ms(scan?.created_at) ??
        ms(topic?.updated_at) ??
        fallback;
      return {
        pk: JSON.stringify([topicId, userId]),
        row: {
          user_id: userId,
          topic_id: topicId,
          last_seen_scan_id: scanId,
          updated_at: updatedAt,
        },
      };
    }),
  });

  // ts_scan_documents (V6 id is autoincrement; keyed by scan_id + document_id)
  jobs.push({
    name: "scan_documents",
    target: "ts_scan_documents",
    mode: "upsert",
    columns: [
      "scan_id",
      "document_id",
      "relevance",
      "read_full",
      "content_hash",
      "change_kind",
      "date_verified",
      "snapshot_id",
    ],
    lookup: ["scan_id", "document_id"],
    sourceCount: src("scan_documents").length,
    skipped: 0,
    rows: src("scan_documents").map((r) => {
      const scanId = num(r.scan_id);
      const documentId = num(r.document_id);
      return {
        pk: JSON.stringify([scanId, documentId]),
        row: {
          scan_id: scanId,
          document_id: documentId,
          relevance: num(r.relevance),
          read_full: boolInt(r.read_full),
          content_hash: str(r.content_hash),
          change_kind: str(r.change_kind, "new") || "new",
          date_verified: boolInt(r.date_verified),
          snapshot_id: nullableNum(r.snapshot_id),
        },
      };
    }),
  });

  // ts_summaries
  jobs.push({
    name: "summaries",
    target: "ts_summaries",
    mode: "upsert",
    columns: [
      "id",
      "scan_id",
      "format",
      "content",
      "verify_report",
      "model",
      "created_by",
      "search_norm",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("summaries").length,
    skipped: 0,
    rows: src("summaries").map((r) => {
      const id = num(r.id);
      const scanId = num(r.scan_id);
      const scan = scans.get(scanId);
      const content = asObject(r.content);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          scan_id: scanId,
          format: str(r.format),
          content: jsonText(content),
          verify_report: jsonText(asObject(r.verify_report)),
          model: str(r.model, "unknown") || "unknown",
          created_by: mapUserId(ctx, r.created_by),
          search_norm: searchNorm(flattenContent(content)).slice(0, 200_000),
          created_at: ms(scan?.finished_at) ?? ms(scan?.created_at) ?? fallback,
        },
      };
    }),
  });

  // ts_extractions (cache; insert-only)
  jobs.push({
    name: "extractions",
    target: "ts_extractions",
    mode: "insert",
    columns: ["id", "content_hash", "prompt_version", "model", "claims"],
    lookup: ["id"],
    sourceCount: src("extractions").length,
    skipped: 0,
    rows: src("extractions").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          content_hash: str(r.content_hash),
          prompt_version: str(r.prompt_version),
          model: str(r.model),
          claims: jsonText(Array.isArray(r.claims) ? r.claims : []),
        },
      };
    }),
  });

  // ts_extraction_attempts
  jobs.push({
    name: "extraction_attempts",
    target: "ts_extraction_attempts",
    mode: "upsert",
    columns: [
      "id",
      "content_hash",
      "prompt_version",
      "model",
      "attempts",
      "last_error",
      "updated_at",
    ],
    lookup: ["id"],
    sourceCount: src("extraction_attempts").length,
    skipped: 0,
    rows: src("extraction_attempts").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          content_hash: str(r.content_hash),
          prompt_version: str(r.prompt_version),
          model: str(r.model),
          attempts: num(r.attempts),
          last_error: nullableStr(r.last_error),
          updated_at: msOr(r.updated_at, fallback),
        },
      };
    }),
  });

  // ts_usage (ledger; insert-only)
  jobs.push({
    name: "usage",
    target: "ts_usage",
    mode: "insert",
    columns: [
      "id",
      "kind",
      "provider",
      "model",
      "step",
      "input_tokens",
      "output_tokens",
      "cached_tokens",
      "cost_usd",
      "user_id",
      "topic_id",
      "scan_id",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("usage").length,
    skipped: 0,
    rows: src("usage").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          kind: str(r.kind, "llm") || "llm",
          provider: str(r.provider, "unknown") || "unknown",
          model: nullableStr(r.model),
          step: str(r.step, "unknown") || "unknown",
          input_tokens: num(r.input_tokens),
          output_tokens: num(r.output_tokens),
          cached_tokens: num(r.cached_tokens),
          cost_usd: num(r.cost_usd),
          user_id: mapUserId(ctx, r.user_id),
          topic_id: nullableNum(r.topic_id),
          scan_id: nullableNum(r.scan_id),
          created_at: msOr(r.created_at, fallback),
        },
      };
    }),
  });

  // ts_app_settings
  jobs.push({
    name: "app_settings",
    target: "ts_app_settings",
    mode: "upsert",
    columns: ["key", "value", "updated_at", "updated_by"],
    lookup: ["key"],
    sourceCount: src("app_settings").length,
    skipped: 0,
    rows: src("app_settings").map((r) => {
      const key = str(r.key);
      return {
        pk: JSON.stringify([key]),
        row: {
          key,
          value: JSON.stringify(r.value ?? null),
          updated_at: fallback,
          updated_by: null,
        },
      };
    }),
  });

  // ts_source_configs
  jobs.push({
    name: "source_configs",
    target: "ts_source_configs",
    mode: "upsert",
    columns: ["name", "enabled", "config", "updated_at"],
    lookup: ["name"],
    sourceCount: src("source_configs").length,
    skipped: 0,
    rows: src("source_configs").map((r) => {
      const name = str(r.name);
      return {
        pk: JSON.stringify([name]),
        row: {
          name,
          enabled: boolInt(r.enabled ?? true),
          config: jsonText(asObject(r.config)),
          updated_at: fallback,
        },
      };
    }),
  });

  // ts_domain_blocks
  jobs.push({
    name: "domain_blocks",
    target: "ts_domain_blocks",
    mode: "upsert",
    columns: ["domain", "created_at"],
    lookup: ["domain"],
    sourceCount: src("domain_blocks").length,
    skipped: 0,
    rows: src("domain_blocks").map((r) => {
      const domain = str(r.domain);
      return {
        pk: JSON.stringify([domain]),
        row: { domain, created_at: fallback },
      };
    }),
  });

  // ts_youtube_channels
  jobs.push({
    name: "youtube_channels",
    target: "ts_youtube_channels",
    mode: "upsert",
    columns: ["channel_id", "title", "created_at"],
    lookup: ["channel_id"],
    sourceCount: src("youtube_channels").length,
    skipped: 0,
    rows: src("youtube_channels").map((r) => {
      const channelId = str(r.channel_id);
      return {
        pk: JSON.stringify([channelId]),
        row: {
          channel_id: channelId,
          title: str(r.title),
          created_at: fallback,
        },
      };
    }),
  });

  // ts_user_quotas
  jobs.push({
    name: "user_quotas",
    target: "ts_user_quotas",
    mode: "upsert",
    columns: [
      "user_id",
      "max_watched",
      "manual_per_day",
      "min_frequency_hours",
    ],
    lookup: ["user_id"],
    sourceCount: src("user_quotas").length,
    skipped: 0,
    rows: src("user_quotas").map((r) => {
      const userId = requiredUserId(ctx, r.user_id, "user_quotas");
      return {
        pk: JSON.stringify([userId]),
        row: {
          user_id: userId,
          max_watched: num(r.max_watched, 30),
          manual_per_day: num(r.manual_per_day, 30),
          min_frequency_hours: num(r.min_frequency_hours, 1),
        },
      };
    }),
  });

  // ts_input_archives
  jobs.push({
    name: "input_archives",
    target: "ts_input_archives",
    mode: "upsert",
    columns: [
      "id",
      "topic_id",
      "position",
      "input_url",
      "url",
      "platform",
      "kind",
      "status",
      "error",
      "title",
      "author",
      "published_at",
      "text",
      "attempts",
      "archived_at",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("input_archives").length,
    skipped: 0,
    rows: src("input_archives").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          topic_id: num(r.topic_id),
          position: num(r.position),
          input_url: str(r.input_url),
          url: str(r.url),
          platform: nullableStr(r.platform),
          kind: str(r.kind),
          status: str(r.status, "pending") || "pending",
          error: nullableStr(r.error),
          title: nullableStr(r.title),
          author: nullableStr(r.author),
          published_at: ms(r.published_at),
          text: str(r.text),
          attempts: num(r.attempts),
          archived_at: ms(r.archived_at),
          created_at: msOr(r.created_at, fallback),
        },
      };
    }),
  });

  // ts_saved_sources
  jobs.push({
    name: "saved_sources",
    target: "ts_saved_sources",
    mode: "upsert",
    columns: [
      "id",
      "owner_id",
      "document_id",
      "snapshot_id",
      "shared_topic_id",
      "note",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    lookup: ["id"],
    sourceCount: src("saved_sources").length,
    skipped: 0,
    rows: src("saved_sources").map((r) => {
      const id = num(r.id);
      let sharedTopicId = nullableNum(r.shared_topic_id);
      if (str(r.visibility) === "shared_via_topic" && sharedTopicId === null) {
        ctx.warn(
          `saved_source ${id}: visibility shared_via_topic without shared_topic_id; kept private`,
        );
        sharedTopicId = null;
      }
      const createdAt = msOr(r.created_at, fallback);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          owner_id: requiredUserId(ctx, r.owner_id, "saved_sources"),
          document_id: num(r.document_id),
          snapshot_id: num(r.snapshot_id),
          shared_topic_id: sharedTopicId,
          note: str(r.note),
          created_at: createdAt,
          updated_at: msOr(r.updated_at, createdAt),
          deleted_at: ms(r.deleted_at),
        },
      };
    }),
  });

  // ts_annotations
  jobs.push({
    name: "annotations",
    target: "ts_annotations",
    mode: "upsert",
    columns: [
      "id",
      "owner_id",
      "saved_source_id",
      "document_id",
      "snapshot_id",
      "kind",
      "body",
      "quote",
      "char_start",
      "char_end",
      "search_norm",
      "created_at",
      "updated_at",
    ],
    lookup: ["id"],
    sourceCount: src("annotations").length,
    skipped: 0,
    rows: src("annotations").map((r) => {
      const id = num(r.id);
      const body = str(r.body);
      const quote = nullableStr(r.quote);
      const createdAt = msOr(r.created_at, fallback);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          owner_id: requiredUserId(ctx, r.owner_id, "annotations"),
          saved_source_id: nullableNum(r.saved_source_id),
          document_id: num(r.document_id),
          snapshot_id: num(r.snapshot_id),
          kind: str(r.kind, "note") || "note",
          body,
          quote,
          char_start: nullableNum(r.char_start),
          char_end: nullableNum(r.char_end),
          search_norm: searchNorm(`${body} ${quote ?? ""}`).slice(0, 200_000),
          created_at: createdAt,
          updated_at: msOr(r.updated_at, createdAt),
        },
      };
    }),
  });

  // ts_notifications
  jobs.push({
    name: "notifications",
    target: "ts_notifications",
    mode: "upsert",
    columns: [
      "id",
      "user_id",
      "topic_id",
      "scan_id",
      "kind",
      "payload",
      "dedupe_key",
      "read_at",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("notifications").length,
    skipped: 0,
    rows: src("notifications").map((r) => {
      const id = num(r.id);
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          user_id: requiredUserId(ctx, r.user_id, "notifications"),
          topic_id: nullableNum(r.topic_id),
          scan_id: nullableNum(r.scan_id),
          kind: str(r.kind),
          payload: jsonText(asObject(r.payload)),
          dedupe_key: nullableStr(r.dedupe_key),
          read_at: ms(r.read_at),
          created_at: msOr(r.created_at, fallback),
        },
      };
    }),
  });

  // ts_audit_logs (append-only; insert-only)
  jobs.push({
    name: "audit_logs",
    target: "ts_audit_logs",
    mode: "insert",
    columns: [
      "id",
      "actor_user_id",
      "action",
      "resource_type",
      "resource_id",
      "metadata",
      "request_id",
      "created_at",
    ],
    lookup: ["id"],
    sourceCount: src("audit_logs").length,
    skipped: 0,
    rows: src("audit_logs").map((r) => {
      const id = num(r.id);
      const resourceId = r.resource_id;
      return {
        pk: JSON.stringify([id]),
        row: {
          id,
          actor_user_id: mapUserId(ctx, r.actor_user_id),
          action: str(r.action),
          resource_type: str(r.resource_type),
          resource_id:
            resourceId === null || resourceId === undefined
              ? null
              : String(resourceId),
          metadata: jsonText(asObject(r.metadata)),
          request_id: nullableStr(r.request_id),
          created_at: msOr(r.created_at, fallback),
        },
      };
    }),
  });

  // ts_analytics_events (allowlist + event rename; PII props dropped)
  const analyticsRows: MappedRow[] = [];
  let droppedAnalytics = 0;
  for (const r of src("analytics_events")) {
    const mapped = mapAnalyticsEvent(str(r.event), r.props);
    if (!mapped) {
      droppedAnalytics++;
      continue;
    }
    const id = num(r.id);
    analyticsRows.push({
      pk: JSON.stringify([id]),
      row: {
        id,
        user_id: mapUserId(ctx, r.user_id),
        event: mapped.event,
        props: jsonText(sanitizeAnalyticsProps(mapped.props)),
        created_at: msOr(r.created_at, fallback),
      },
    });
  }
  jobs.push({
    name: "analytics_events",
    target: "ts_analytics_events",
    mode: "insert",
    columns: ["id", "user_id", "event", "props", "created_at"],
    lookup: ["id"],
    rows: analyticsRows,
    sourceCount: src("analytics_events").length,
    skipped: droppedAnalytics,
  });

  return jobs;
}

function checksumOf(rows: SqlRow[], columns: string[]): string {
  return sha256(JSON.stringify(rows.map((r) => columns.map((c) => r[c]))));
}

function processJob(
  db: Database.Database,
  job: TableJob,
  apply: boolean,
): TableResult {
  const q = (name: string) => `"${name}"`;
  const lookupKey = (row: SqlRow) =>
    JSON.stringify(job.lookup.map((c) => row[c] ?? null));

  const allExisting = db
    .prepare(`SELECT ${job.columns.map(q).join(", ")} FROM ${q(job.target)}`)
    .all() as SqlRow[];
  const existingByKey = new Map<string, SqlRow>();
  for (const existing of allExisting) {
    existingByKey.set(lookupKey(existing), existing);
  }

  const insertSql = `INSERT INTO ${q(job.target)} (${job.columns.map(q).join(", ")}) VALUES (${job.columns.map(() => "?").join(", ")})`;
  const updateCols = job.columns.filter((c) => !job.lookup.includes(c));
  const updateSql =
    updateCols.length > 0
      ? `UPDATE ${q(job.target)} SET ${updateCols.map((c) => `${q(c)} = ?`).join(", ")} WHERE ${job.lookup.map((c) => `${q(c)} = ?`).join(" AND ")}`
      : null;
  const insertStmt = db.prepare(insertSql);
  const updateStmt = updateSql ? db.prepare(updateSql) : null;

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let conflicts = 0;
  const merged = new Map<string, SqlRow>();

  for (const mapped of job.rows) {
    const key = lookupKey(mapped.row);
    const existing = existingByKey.get(key);
    if (!existing) {
      if (apply) {
        insertStmt.run(...job.columns.map((c) => mapped.row[c] ?? null));
      }
      inserted++;
      merged.set(key, mapped.row);
      continue;
    }
    const differs = job.columns.some(
      (c) => (existing[c] ?? null) !== (mapped.row[c] ?? null),
    );
    if (!differs) {
      unchanged++;
      merged.set(key, existing);
      continue;
    }
    if (job.mode === "insert") {
      conflicts++;
      merged.set(key, existing);
      continue;
    }
    if (apply && updateStmt) {
      updateStmt.run(
        ...updateCols.map((c) => mapped.row[c] ?? null),
        ...job.lookup.map((c) => mapped.row[c] ?? null),
      );
    }
    updated++;
    merged.set(key, mapped.row);
  }

  const sourceRows = job.rows
    .map((m) => m.row)
    .sort((a, b) => {
      const ka = lookupKey(a);
      const kb = lookupKey(b);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  const mergedRows = [...merged.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => row);

  const sourceChecksum = checksumOf(sourceRows, job.columns);
  const targetChecksum = checksumOf(mergedRows, job.columns);

  return {
    table: job.name,
    source: job.sourceCount,
    skipped: job.skipped,
    target: mergedRows.length,
    inserted,
    updated,
    unchanged,
    conflicts,
    sourceChecksum,
    targetChecksum,
    checksumMatch: sourceChecksum === targetChecksum,
  };
}

function readbackChecksum(
  db: Database.Database,
  job: TableJob,
): { count: number; checksum: string } {
  const q = (name: string) => `"${name}"`;
  const rows = db
    .prepare(`SELECT ${job.columns.map(q).join(", ")} FROM ${q(job.target)}`)
    .all() as SqlRow[];
  const keySet = new Set(
    job.rows.map((m) =>
      JSON.stringify(job.lookup.map((c) => m.row[c] ?? null)),
    ),
  );
  const lookupKey = (row: SqlRow) =>
    JSON.stringify(job.lookup.map((c) => row[c] ?? null));
  const selected = rows
    .filter((r) => keySet.has(lookupKey(r)))
    .sort((a, b) => {
      const ka = lookupKey(a);
      const kb = lookupKey(b);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  return {
    count: selected.length,
    checksum: checksumOf(selected, job.columns),
  };
}

function checkFts(db: Database.Database, table: string): boolean {
  try {
    db.exec(`INSERT INTO "${table}"("${table}") VALUES('integrity-check')`);
    return true;
  } catch {
    return false;
  }
}

function parseArgs(argv: string[]): {
  dumpPath: string;
  dbPath: string;
  apply: boolean;
  backup: boolean;
  reportPath: string | null;
} {
  const readFlag = (name: string): string | undefined => {
    const index = argv.indexOf(name);
    if (index < 0) return undefined;
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`missing value for ${name}`);
    }
    return value;
  };
  const dumpPath =
    readFlag("--dump") ?? process.env.V5_DUMP ?? "data/v5-dump.json";
  const dbPath =
    readFlag("--db") ?? path.join(process.env.DATA_DIR ?? "data", "db.db");
  return {
    dumpPath,
    dbPath,
    apply: argv.includes("--apply"),
    backup: !argv.includes("--no-backup"),
    reportPath: readFlag("--report") ?? null,
  };
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.dumpPath)) {
    throw new Error(`dump not found: ${opts.dumpPath}`);
  }
  if (!fs.existsSync(opts.dbPath)) {
    throw new Error(`database not found: ${opts.dbPath}`);
  }
  const dump = JSON.parse(fs.readFileSync(opts.dumpPath, "utf8")) as Dump;
  if (dump.version !== 5 || typeof dump.tables !== "object") {
    throw new Error(`unsupported dump format (expected version 5)`);
  }
  const exportedAtMs = msOr(dump.exported_at, Date.now());

  const db = opts.apply
    ? new Database(opts.dbPath)
    : new Database(opts.dbPath, { readonly: true });
  const requiredTables = [
    "user",
    "account",
    "ts_topics",
    "ts_documents",
    "ts_document_snapshots",
    "ts_scans",
    "ts_summaries",
    "ts_usage",
    "ts_saved_sources",
    "ts_notifications",
    "ts_audit_logs",
    "ts_analytics_events",
  ];
  const present = new Set(
    (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]
    ).map((r) => r.name),
  );
  const missing = requiredTables.filter((t) => !present.has(t));
  if (missing.length > 0) {
    db.close();
    throw new Error(
      `target database missing tables: ${missing.join(", ")} (run migrations first)`,
    );
  }
  if (opts.apply) db.pragma("foreign_keys = ON");

  let backupPath: string | null = null;
  if (opts.apply && opts.backup) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    backupPath = `${opts.dbPath}.v5migrate-${stamp}.bak`;
    db.prepare("VACUUM INTO ?").run(backupPath);
  }

  const warnings: string[] = [];
  const rowsByIdCache = new Map<string, Map<number, Src>>();
  const ctx: Ctx = {
    exportedAtMs,
    userMap: new Map(),
    rowsById: (table: string) => {
      const cached = rowsByIdCache.get(table);
      if (cached) return cached;
      const map = new Map<number, Src>();
      for (const row of dump.tables[table] ?? []) {
        map.set(num(row.id, -1), row);
      }
      rowsByIdCache.set(table, map);
      return map;
    },
    warn: (message: string) => warnings.push(message),
  };

  const usersPlan = planUsers(db, dump);
  ctx.userMap = usersPlan.userMap;
  warnings.push(...usersPlan.warnings);

  const jobs = [...usersPlan.jobs, ...buildJobs(dump, ctx)];

  const byteSize = (n: number) =>
    n >= 1024 * 1024
      ? `${(n / 1024 / 1024).toFixed(2)} MiB`
      : `${(n / 1024).toFixed(1)} KiB`;

  let results: TableResult[] = [];
  let readbackFailures: string[] = [];
  let ftsChecks: Record<string, boolean> = {};
  let foreignKeyProblems: unknown[] = [];

  const run = () => {
    const out: TableResult[] = [];
    for (const job of jobs) {
      out.push(processJob(db, job, opts.apply));
    }
    return out;
  };

  if (opts.apply) {
    const trx = db.transaction(() => run());
    results = trx();
    readbackFailures = [];
    for (const job of jobs) {
      const result = results.find((r) => r.table === job.name);
      const back = readbackChecksum(db, job);
      if (
        !result ||
        back.count !== result.target ||
        back.checksum !== result.targetChecksum
      ) {
        readbackFailures.push(job.name);
      }
    }
    ftsChecks = {
      ts_topics_fts: checkFts(db, "ts_topics_fts"),
      ts_documents_fts: checkFts(db, "ts_documents_fts"),
      ts_summaries_fts: checkFts(db, "ts_summaries_fts"),
      ts_annotations_fts: checkFts(db, "ts_annotations_fts"),
    };
    foreignKeyProblems = db.pragma("foreign_key_check") as unknown[];
  } else {
    results = run();
  }
  db.close();

  const totals = results.reduce(
    (acc, r) => ({
      source: acc.source + r.source,
      skipped: acc.skipped + r.skipped,
      inserted: acc.inserted + r.inserted,
      updated: acc.updated + r.updated,
      unchanged: acc.unchanged + r.unchanged,
      conflicts: acc.conflicts + r.conflicts,
    }),
    {
      source: 0,
      skipped: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      conflicts: 0,
    },
  );
  const checksumFailures = results
    .filter((r) => !r.checksumMatch)
    .map((r) => r.table);
  const ftsFailed = Object.entries(ftsChecks)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);

  const report = {
    mode: opts.apply ? "apply" : "dry-run",
    dump: {
      path: opts.dumpPath,
      exported_at: dump.exported_at,
      bytes: fs.statSync(opts.dumpPath).size,
      size: byteSize(fs.statSync(opts.dumpPath).size),
    },
    database: opts.dbPath,
    backup: backupPath,
    users: {
      matched_existing: usersPlan.matchedExisting,
      prior_migrated: usersPlan.priorMigrated,
      skipped_accounts: usersPlan.skippedAccounts,
    },
    totals,
    tables: results,
    checksumFailures,
    readbackFailures,
    ftsChecks,
    ftsFailed,
    foreignKeyProblems: foreignKeyProblems.length,
    warnings,
  };

  if (opts.reportPath) {
    fs.writeFileSync(opts.reportPath, JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify(report, null, 2));

  const failed =
    totals.conflicts > 0 ||
    checksumFailures.length > 0 ||
    readbackFailures.length > 0 ||
    ftsFailed.length > 0 ||
    foreignKeyProblems.length > 0;
  if (failed) {
    process.exitCode = 1;
  }
}

main();
