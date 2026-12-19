import { existsSync } from "node:fs";
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { schema } from "@karakeep/db";
import {
  ALERT_STATE_KEY,
  BUDGET_KEY,
  LLM_MODEL_KEY,
  auditLog,
  budgetStatusSync,
  getSettingSync,
  llmConfigured,
  monthBounds,
  monthKey,
  recordBudgetAlertSync,
  resolveModelPriceSync,
  setSetting,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";

import { createAdminScopedProcedure, router } from "../index";

const adminSystem = createAdminScopedProcedure("system");
const adminUsers = createAdminScopedProcedure("users");

export const topicAdminAppRouter = router({
  overview: adminSystem.query(({ ctx }) => {
    const topicsCount = Number(
      ctx.db.select({ c: count() }).from(schema.tsTopics).get()?.c ?? 0,
    );
    const scansCount = Number(
      ctx.db.select({ c: count() }).from(schema.tsScans).get()?.c ?? 0,
    );
    const docsCount = Number(
      ctx.db.select({ c: count() }).from(schema.tsDocuments).get()?.c ?? 0,
    );
    const usersCount = Number(
      ctx.db.select({ c: count() }).from(schema.users).get()?.c ?? 0,
    );
    const recentFailed = ctx.db
      .select({
        id: schema.tsScans.id,
        topicId: schema.tsScans.topicId,
        error: schema.tsScans.error,
        finishedAt: schema.tsScans.finishedAt,
      })
      .from(schema.tsScans)
      .where(eq(schema.tsScans.status, "failed"))
      .orderBy(desc(schema.tsScans.createdAt))
      .limit(10)
      .all();
    const { start, end } = monthBounds(new Date());
    const monthCost = ctx.db
      .select({
        total: sql<number>`coalesce(sum(${schema.tsUsage.costUsd}), 0)`,
        calls: count(),
      })
      .from(schema.tsUsage)
      .where(
        and(
          gte(schema.tsUsage.createdAt, start),
          lt(schema.tsUsage.createdAt, end),
        ),
      )
      .get();
    return {
      counts: {
        topics: topicsCount,
        scans: scansCount,
        documents: docsCount,
        users: usersCount,
      },
      budget: budgetStatusSync(ctx.db),
      monthUsage: {
        costUsd: Number(monthCost?.total ?? 0),
        rows: Number(monthCost?.calls ?? 0),
        month: monthKey(new Date()),
      },
      recentFailed,
    };
  }),

  users: adminUsers.query(({ ctx }) =>
    ctx.db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        role: schema.users.role,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .orderBy(schema.users.createdAt)
      .all()
      .map((u) => ({
        ...u,
        role: u.role === "admin" ? ("admin" as const) : ("member" as const),
      })),
  ),

  setUserRole: adminUsers
    .input(
      z.object({
        user_id: z.string().min(1),
        role: z.enum(["admin", "member"]),
      }),
    )
    .mutation(({ ctx, input }) => {
      const target = ctx.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, input.user_id))
        .get();
      if (!target)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Không tìm thấy người dùng",
        });
      const nextRole = input.role === "admin" ? "admin" : "user";
      if (target.role === "admin" && nextRole !== "admin") {
        const admins = ctx.db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.role, "admin"))
          .all();
        if (admins.length <= 1)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Không thể hạ quyền quản trị viên cuối cùng",
          });
      }
      ctx.db
        .update(schema.users)
        .set({ role: nextRole, updatedAt: new Date() })
        .where(eq(schema.users.id, input.user_id))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "user.set_role",
        resourceType: "user",
        resourceId: input.user_id,
        metadata: { role: input.role },
      });
      return { ok: true, role: input.role };
    }),

  budget: adminSystem.query(({ ctx }) => budgetStatusSync(ctx.db)),

  setBudget: adminSystem
    .input(
      z.object({ monthly_budget_usd: z.number().nonnegative().max(1_000_000) }),
    )
    .mutation(async ({ ctx, input }) => {
      await setSetting(
        ctx.db,
        BUDGET_KEY,
        input.monthly_budget_usd,
        ctx.user.id,
      );
      recordBudgetAlertSync(ctx.db, new Date(), "budget");
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "budget.set",
        resourceType: "setting",
        resourceId: BUDGET_KEY,
        metadata: { monthly_budget_usd: input.monthly_budget_usd },
      });
      return budgetStatusSync(ctx.db);
    }),

  llmSettings: adminSystem.query(({ ctx }) => {
    const model =
      getSettingSync<string>(ctx.db, LLM_MODEL_KEY) ??
      serverConfig.topics.llmModel ??
      null;
    const price = model ? resolveModelPriceSync(ctx.db, model) : null;
    return {
      model,
      envModel: serverConfig.topics.llmModel ?? null,
      configured: llmConfigured(),
      priced: price?.known ?? false,
    };
  }),

  setLlmModel: adminSystem
    .input(z.object({ model: z.string().trim().min(1).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const model = input.model.trim();
      const price = resolveModelPriceSync(ctx.db, model);
      if (!price.known) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Chưa cấu hình giá cho model "${model}". Hãy thêm giá model trước khi chọn.`,
        });
      }
      await setSetting(ctx.db, LLM_MODEL_KEY, model, ctx.user.id);
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "settings.llm_model_set",
        resourceType: "setting",
        resourceId: LLM_MODEL_KEY,
        metadata: { model },
      });
      return { ok: true, model };
    }),

  quotas: adminUsers.query(({ ctx }) => {
    const users = ctx.db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
      })
      .from(schema.users)
      .orderBy(schema.users.createdAt)
      .all();
    const quotas = new Map(
      ctx.db
        .select()
        .from(schema.tsUserQuotas)
        .all()
        .map((q) => [q.userId, q]),
    );
    return users.map((u) => {
      const q = quotas.get(u.id);
      return {
        userId: u.id,
        name: u.name,
        email: u.email,
        maxWatched: q?.maxWatched ?? 30,
        manualPerDay: q?.manualPerDay ?? 30,
        minFrequencyHours: q?.minFrequencyHours ?? 1,
        custom: Boolean(q),
      };
    });
  }),

  setQuota: adminUsers
    .input(
      z.object({
        user_id: z.string().min(1),
        max_watched: z.number().int().min(1).max(1000),
        manual_per_day: z.number().int().min(0).max(1000),
        min_frequency_hours: z.number().int().min(1).max(168),
      }),
    )
    .mutation(({ ctx, input }) => {
      const target = ctx.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, input.user_id))
        .get();
      if (!target)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Không tìm thấy người dùng",
        });
      ctx.db
        .insert(schema.tsUserQuotas)
        .values({
          userId: input.user_id,
          maxWatched: input.max_watched,
          manualPerDay: input.manual_per_day,
          minFrequencyHours: input.min_frequency_hours,
        })
        .onConflictDoUpdate({
          target: schema.tsUserQuotas.userId,
          set: {
            maxWatched: input.max_watched,
            manualPerDay: input.manual_per_day,
            minFrequencyHours: input.min_frequency_hours,
          },
        })
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "quota.set",
        resourceType: "user_quota",
        resourceId: input.user_id,
        metadata: {
          max_watched: input.max_watched,
          manual_per_day: input.manual_per_day,
          min_frequency_hours: input.min_frequency_hours,
        },
      });
      return { ok: true };
    }),

  deleteQuota: adminUsers
    .input(z.object({ user_id: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      ctx.db
        .delete(schema.tsUserQuotas)
        .where(eq(schema.tsUserQuotas.userId, input.user_id))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "quota.reset",
        resourceType: "user_quota",
        resourceId: input.user_id,
      });
      return { ok: true };
    }),

  alertState: adminSystem.query(({ ctx }) => {
    const row = ctx.db
      .select()
      .from(schema.tsAppSettings)
      .where(eq(schema.tsAppSettings.key, ALERT_STATE_KEY))
      .get();
    return row?.value ?? null;
  }),

  modelPrices: adminSystem.query(({ ctx }) =>
    ctx.db.select().from(schema.tsModelPrices).all(),
  ),

  setModelPrice: adminSystem
    .input(
      z.object({
        model: z.string().min(1).max(200),
        input_usd_per_1m: z.number().nonnegative(),
        output_usd_per_1m: z.number().nonnegative(),
        cached_input_usd_per_1m: z.number().nonnegative().nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const now = new Date();
      ctx.db
        .insert(schema.tsModelPrices)
        .values({
          model: input.model.trim(),
          inputUsdPer1m: input.input_usd_per_1m,
          outputUsdPer1m: input.output_usd_per_1m,
          cachedInputUsdPer1m: input.cached_input_usd_per_1m ?? null,
          updatedAt: now,
          updatedBy: ctx.user.id,
        })
        .onConflictDoUpdate({
          target: schema.tsModelPrices.model,
          set: {
            inputUsdPer1m: input.input_usd_per_1m,
            outputUsdPer1m: input.output_usd_per_1m,
            cachedInputUsdPer1m: input.cached_input_usd_per_1m ?? null,
            updatedAt: now,
            updatedBy: ctx.user.id,
          },
        })
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "price.model_set",
        resourceType: "model_price",
        resourceId: input.model,
        metadata: {
          input_usd_per_1m: input.input_usd_per_1m,
          output_usd_per_1m: input.output_usd_per_1m,
          cached_input_usd_per_1m: input.cached_input_usd_per_1m ?? null,
        },
      });
      return { ok: true };
    }),

  deleteModelPrice: adminSystem
    .input(z.object({ model: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      ctx.db
        .delete(schema.tsModelPrices)
        .where(eq(schema.tsModelPrices.model, input.model))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "price.model_delete",
        resourceType: "model_price",
        resourceId: input.model,
      });
      return { ok: true };
    }),

  sourcePrices: adminSystem.query(({ ctx }) =>
    ctx.db.select().from(schema.tsSourcePrices).all(),
  ),

  setSourcePrice: adminSystem
    .input(
      z.object({
        source: z.string().min(1).max(100),
        unit_cost_usd: z.number().nonnegative(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const now = new Date();
      ctx.db
        .insert(schema.tsSourcePrices)
        .values({
          source: input.source.trim(),
          unitCostUsd: input.unit_cost_usd,
          updatedAt: now,
          updatedBy: ctx.user.id,
        })
        .onConflictDoUpdate({
          target: schema.tsSourcePrices.source,
          set: {
            unitCostUsd: input.unit_cost_usd,
            updatedAt: now,
            updatedBy: ctx.user.id,
          },
        })
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "price.source_set",
        resourceType: "source_price",
        resourceId: input.source,
        metadata: { unit_cost_usd: input.unit_cost_usd },
      });
      return { ok: true };
    }),

  deleteSourcePrice: adminSystem
    .input(z.object({ source: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      ctx.db
        .delete(schema.tsSourcePrices)
        .where(eq(schema.tsSourcePrices.source, input.source))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "price.source_delete",
        resourceType: "source_price",
        resourceId: input.source,
      });
      return { ok: true };
    }),

  sourceHealth: adminSystem.query(({ ctx }) => {
    const configs = new Map(
      ctx.db
        .select()
        .from(schema.tsSourceConfigs)
        .all()
        .map((r) => [r.name, r]),
    );
    const ytdlpPath =
      process.env.YTDLP_PATH ??
      ["/usr/local/bin/yt-dlp", "/usr/bin/yt-dlp"].find(existsSync);
    const apifyPrice = ctx.db
      .select()
      .from(schema.tsSourcePrices)
      .where(eq(schema.tsSourcePrices.source, "apify"))
      .get();
    const channelCount = Number(
      ctx.db.select({ c: count() }).from(schema.tsYoutubeChannels).get()?.c ??
        0,
    );
    const rows = [
      {
        name: "google_news",
        enabled: configs.get("google_news")?.enabled ?? true,
        ready: true,
        detail: "RSS công khai",
      },
      {
        name: "searxng",
        enabled: configs.get("searxng")?.enabled ?? true,
        ready: Boolean(serverConfig.topics.searxngUrl),
        detail: serverConfig.topics.searxngUrl
          ? "Đã cấu hình SEARXNG_URL"
          : "Chưa cấu hình SEARXNG_URL",
      },
      {
        name: "reddit",
        enabled: configs.get("reddit")?.enabled ?? true,
        ready: true,
        detail: "Reddit JSON công khai",
      },
      {
        name: "medium",
        enabled: configs.get("medium")?.enabled ?? true,
        ready: true,
        detail: "RSS Medium",
      },
      {
        name: "youtube",
        enabled: configs.get("youtube")?.enabled ?? true,
        ready: Boolean(ytdlpPath),
        detail: `${channelCount} kênh · yt-dlp: ${ytdlpPath ?? "không tìm thấy"}`,
      },
      {
        name: "social",
        enabled: configs.get("social")?.enabled ?? true,
        ready: Boolean(serverConfig.topics.searxngUrl),
        detail: "Tìm kiếm mạng xã hội qua SearXNG",
      },
      {
        name: "apify",
        enabled: configs.get("apify")?.enabled ?? false,
        ready: Boolean(
          process.env.APIFY_ACTOR_ID &&
          apifyPrice &&
          apifyPrice.unitCostUsd > 0,
        ),
        detail: process.env.APIFY_ACTOR_ID
          ? apifyPrice && apifyPrice.unitCostUsd > 0
            ? "Đã cấu hình actor và đơn giá"
            : "Thiếu đơn giá Apify > 0"
          : "Chưa cấu hình APIFY_ACTOR_ID",
      },
    ];
    return rows;
  }),

  sourceConfigs: adminSystem.query(({ ctx }) => {
    const rows = ctx.db.select().from(schema.tsSourceConfigs).all();
    const map = new Map(rows.map((r) => [r.name, r]));
    return [
      "google_news",
      "searxng",
      "reddit",
      "medium",
      "youtube",
      "social",
      "apify",
    ].map((name) => ({
      name,
      enabled: map.get(name)?.enabled ?? !["apify"].includes(name),
      config: map.get(name)?.config ?? {},
      updatedAt: map.get(name)?.updatedAt ?? null,
    }));
  }),

  setSourceConfig: adminSystem
    .input(
      z.object({
        name: z.enum([
          "google_news",
          "searxng",
          "reddit",
          "medium",
          "youtube",
          "social",
          "apify",
        ]),
        enabled: z.boolean(),
        config: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .mutation(({ ctx, input }) => {
      const now = new Date();
      ctx.db
        .insert(schema.tsSourceConfigs)
        .values({
          name: input.name,
          enabled: input.enabled,
          config: input.config,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.tsSourceConfigs.name,
          set: { enabled: input.enabled, config: input.config, updatedAt: now },
        })
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "source.config_set",
        resourceType: "source_config",
        resourceId: input.name,
        metadata: { enabled: input.enabled },
      });
      return { ok: true };
    }),

  blocklist: adminSystem.query(({ ctx }) =>
    ctx.db
      .select()
      .from(schema.tsDomainBlocks)
      .orderBy(schema.tsDomainBlocks.domain)
      .all(),
  ),

  addBlock: adminSystem
    .input(z.object({ domain: z.string().min(1).max(253) }))
    .mutation(({ ctx, input }) => {
      const domain = input.domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^www\./, "")
        .replace(/\/.*$/, "");
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Tên miền không hợp lệ",
        });
      ctx.db
        .insert(schema.tsDomainBlocks)
        .values({ domain, createdAt: new Date() })
        .onConflictDoNothing()
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "blocklist.add",
        resourceType: "domain_block",
        resourceId: domain,
      });
      return { ok: true, domain };
    }),

  removeBlock: adminSystem
    .input(z.object({ domain: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      ctx.db
        .delete(schema.tsDomainBlocks)
        .where(eq(schema.tsDomainBlocks.domain, input.domain))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "blocklist.remove",
        resourceType: "domain_block",
        resourceId: input.domain,
      });
      return { ok: true };
    }),

  channels: adminSystem.query(({ ctx }) =>
    ctx.db
      .select()
      .from(schema.tsYoutubeChannels)
      .orderBy(schema.tsYoutubeChannels.title)
      .all(),
  ),

  addChannel: adminSystem
    .input(
      z.object({
        channel_id: z.string().min(1).max(128),
        title: z.string().min(1).max(200),
      }),
    )
    .mutation(({ ctx, input }) => {
      ctx.db
        .insert(schema.tsYoutubeChannels)
        .values({
          channelId: input.channel_id.trim(),
          title: input.title.trim(),
          createdAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.tsYoutubeChannels.channelId,
          set: { title: input.title.trim() },
        })
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "channel.add",
        resourceType: "youtube_channel",
        resourceId: input.channel_id,
        metadata: { title: input.title },
      });
      return { ok: true };
    }),

  removeChannel: adminSystem
    .input(z.object({ channel_id: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      ctx.db
        .delete(schema.tsYoutubeChannels)
        .where(eq(schema.tsYoutubeChannels.channelId, input.channel_id))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "channel.remove",
        resourceType: "youtube_channel",
        resourceId: input.channel_id,
      });
      return { ok: true };
    }),

  usage: adminSystem
    .input(
      z
        .object({
          month: z
            .string()
            .regex(/^\d{4}-\d{2}$/)
            .optional(),
          limit: z.number().int().min(1).max(500).default(200),
        })
        .optional(),
    )
    .query(({ ctx, input }) => {
      const month = input?.month ?? monthKey(new Date());
      const refDate = new Date(`${month}-15T12:00:00Z`);
      const { start, end } = monthBounds(refDate);
      const rows = ctx.db
        .select({
          id: schema.tsUsage.id,
          kind: schema.tsUsage.kind,
          provider: schema.tsUsage.provider,
          model: schema.tsUsage.model,
          step: schema.tsUsage.step,
          inputTokens: schema.tsUsage.inputTokens,
          outputTokens: schema.tsUsage.outputTokens,
          cachedTokens: schema.tsUsage.cachedTokens,
          costUsd: schema.tsUsage.costUsd,
          userId: schema.tsUsage.userId,
          topicId: schema.tsUsage.topicId,
          scanId: schema.tsUsage.scanId,
          createdAt: schema.tsUsage.createdAt,
        })
        .from(schema.tsUsage)
        .where(
          and(
            gte(schema.tsUsage.createdAt, start),
            lt(schema.tsUsage.createdAt, end),
          ),
        )
        .orderBy(desc(schema.tsUsage.createdAt), desc(schema.tsUsage.id))
        .limit(input?.limit ?? 200)
        .all();
      const totals = ctx.db
        .select({
          kind: schema.tsUsage.kind,
          provider: schema.tsUsage.provider,
          step: schema.tsUsage.step,
          cost: sql<number>`coalesce(sum(${schema.tsUsage.costUsd}), 0)`,
          calls: count(),
          inputTokens: sql<number>`coalesce(sum(${schema.tsUsage.inputTokens}), 0)`,
          outputTokens: sql<number>`coalesce(sum(${schema.tsUsage.outputTokens}), 0)`,
        })
        .from(schema.tsUsage)
        .where(
          and(
            gte(schema.tsUsage.createdAt, start),
            lt(schema.tsUsage.createdAt, end),
          ),
        )
        .groupBy(
          schema.tsUsage.kind,
          schema.tsUsage.provider,
          schema.tsUsage.step,
        )
        .all();
      return {
        month,
        rows,
        totals: totals.map((t) => ({ ...t, cost: Number(t.cost) })),
      };
    }),

  auditLogs: adminSystem
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(200).default(100),
          before_id: z.number().int().min(1).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.db
        .select()
        .from(schema.tsAuditLogs)
        .where(
          input?.before_id
            ? lt(schema.tsAuditLogs.id, input.before_id)
            : undefined,
        )
        .orderBy(
          desc(schema.tsAuditLogs.createdAt),
          desc(schema.tsAuditLogs.id),
        )
        .limit(input?.limit ?? 100)
        .all(),
    ),

  analyticsSummary: adminSystem.query(({ ctx }) => {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = ctx.db
      .select({ event: schema.tsAnalyticsEvents.event, count: count() })
      .from(schema.tsAnalyticsEvents)
      .where(gte(schema.tsAnalyticsEvents.createdAt, since))
      .groupBy(schema.tsAnalyticsEvents.event)
      .orderBy(desc(count()))
      .all();
    return rows.map((r) => ({ event: r.event, count: Number(r.count) }));
  }),

  health: adminSystem.query(({ ctx }) => {
    const checks: { name: string; ok: boolean; detail: string }[] = [];
    try {
      ctx.db.select({ c: count() }).from(schema.tsTopics).get();
      checks.push({
        name: "database",
        ok: true,
        detail: "SQLite phản hồi bình thường",
      });
    } catch (err) {
      checks.push({
        name: "database",
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    for (const table of [
      "ts_documents_fts",
      "ts_topics_fts",
      "ts_summaries_fts",
      "ts_annotations_fts",
    ]) {
      try {
        ctx.db.run(
          sql.raw(`INSERT INTO ${table}(${table}) VALUES('integrity-check')`),
        );
        checks.push({
          name: `fts:${table}`,
          ok: true,
          detail: "FTS nguyên vẹn",
        });
      } catch (err) {
        checks.push({
          name: `fts:${table}`,
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    checks.push({
      name: "llm",
      ok: llmConfigured(),
      detail: llmConfigured()
        ? "Đã cấu hình nhà cung cấp AI"
        : "Chưa cấu hình OPENAI_API_KEY/OPENAI_BASE_URL hoặc OLLAMA_BASE_URL",
    });
    checks.push({
      name: "searxng",
      ok: Boolean(serverConfig.topics.searxngUrl),
      detail: serverConfig.topics.searxngUrl
        ? "Đã cấu hình SearXNG"
        : "Chưa cấu hình SEARXNG_URL",
    });
    checks.push({
      name: "budget",
      ok: !budgetStatusSync(ctx.db).exceeded,
      detail: budgetStatusSync(ctx.db).exceeded
        ? "Ngân sách tháng đã hết"
        : "Ngân sách còn hiệu lực",
    });
    return {
      checks,
      timestamp: new Date().toISOString(),
      version: serverConfig.serverVersion,
    };
  }),
});
