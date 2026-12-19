import cron from "node-cron";
import { and, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";

import { db } from "@karakeep/db";
import { schema } from "@karakeep/db";
import {
  TopicArchiveQueue,
  TopicFormatQueue,
  TopicRelatedQueue,
  TopicScanQueue,
  related,
  topics,
  zTopicArchiveRequestSchema,
  zTopicFormatRequestSchema,
  zTopicRelatedRequestSchema,
  zTopicScanRequestSchema,
} from "@karakeep/shared-server";
import type {
  ZTopicArchiveRequest,
  ZTopicFormatRequest,
  ZTopicRelatedRequest,
  ZTopicScanRequest,
} from "@karakeep/shared-server";
import logger from "@karakeep/shared/logger";
import { DequeuedJob, getQueueClient } from "@karakeep/shared/queueing";

import { workerStatsCounter } from "../metrics";
import { withWorkerEventLog, withWorkerTracing } from "../workerTracing";

async function runTopicScan(job: DequeuedJob<ZTopicScanRequest>) {
  const outcome = await topics.runScan(db, job.data.scanId);
  logger.info(
    `[topics] scan ${job.data.scanId} finished with status ${outcome.status}`,
  );
}

export class TopicScanWorker {
  static async build() {
    logger.info("Starting TopicScanner scan worker ...");
    return (await getQueueClient())!.createRunner<ZTopicScanRequest>(
      TopicScanQueue,
      {
        run: withWorkerTracing(
          "topicScanWorker.run",
          withWorkerEventLog("topicScanWorker.run", runTopicScan),
        ),
        onComplete: async (job) => {
          workerStatsCounter.labels("topics", "completed").inc();
          logger.info(`[topics][${job.id}] scan job completed`);
        },
        onError: async (job) => {
          workerStatsCounter.labels("topics", "failed").inc();
          logger.error(`[topics][${job.id}] scan job failed: ${job.error}`);
        },
      },
      {
        concurrency: 2,
        pollIntervalMs: 1000,
        timeoutSecs: 900,
        validator: zTopicScanRequestSchema,
      },
    );
  }
}

async function runTopicFormat(job: DequeuedJob<ZTopicFormatRequest>) {
  try {
    await topics.generateFormat(db, {
      scanId: job.data.scanId,
      format: job.data.format,
      userId: job.data.userId ?? null,
    });
  } catch (err) {
    if (
      err instanceof topics.FormatError &&
      (err.code === "NOT_FOUND" || err.code === "BAD_STATE")
    ) {
      logger.warn(
        `[topics][${job.id}] format ${job.data.format} skipped: ${err.message}`,
      );
      return;
    }
    throw err;
  }
}

async function runTopicArchive(job: DequeuedJob<ZTopicArchiveRequest>) {
  const outcome = await topics.processTopicArchive(db, job.data.archiveId);
  logger.info(
    `[topics] archive ${job.data.archiveId} finished with status ${outcome}`,
  );
}

export class TopicArchiveWorker {
  static async build() {
    logger.info("Starting TopicScanner input archive worker ...");
    return (await getQueueClient())!.createRunner<ZTopicArchiveRequest>(
      TopicArchiveQueue,
      {
        run: withWorkerTracing(
          "topicArchiveWorker.run",
          withWorkerEventLog("topicArchiveWorker.run", runTopicArchive),
        ),
        onComplete: async (job) => {
          workerStatsCounter.labels("topics", "completed").inc();
          logger.info(`[topics][${job.id}] archive job completed`);
        },
        onError: async (job) => {
          workerStatsCounter.labels("topics", "failed").inc();
          logger.error(`[topics][${job.id}] archive job failed: ${job.error}`);
        },
      },
      {
        concurrency: 2,
        pollIntervalMs: 1000,
        timeoutSecs: 120,
        validator: zTopicArchiveRequestSchema,
      },
    );
  }
}

export class TopicFormatWorker {
  static async build() {
    logger.info("Starting TopicScanner format worker ...");
    return (await getQueueClient())!.createRunner<ZTopicFormatRequest>(
      TopicFormatQueue,
      {
        run: withWorkerTracing(
          "topicFormatWorker.run",
          withWorkerEventLog("topicFormatWorker.run", runTopicFormat),
        ),
        onComplete: async (job) => {
          workerStatsCounter.labels("topics", "completed").inc();
          logger.info(`[topics][${job.id}] format job completed`);
        },
        onError: async (job) => {
          workerStatsCounter.labels("topics", "failed").inc();
          logger.error(`[topics][${job.id}] format job failed: ${job.error}`);
        },
      },
      {
        concurrency: 1,
        pollIntervalMs: 1000,
        timeoutSecs: 300,
        validator: zTopicFormatRequestSchema,
      },
    );
  }
}

export const TopicSchedulerWorker = cron.schedule(
  "* * * * *",
  async () => {
    try {
      const now = new Date();
      db.update(schema.tsTopics)
        .set({ status: "stopped", nextScanAt: null, updatedAt: now })
        .where(
          and(
            eq(schema.tsTopics.status, "active"),
            isNotNull(schema.tsTopics.watchUntil),
            lte(schema.tsTopics.watchUntil, now),
          ),
        )
        .run();
      const due = db
        .select()
        .from(schema.tsTopics)
        .where(
          and(
            eq(schema.tsTopics.status, "active"),
            lte(schema.tsTopics.nextScanAt, now),
            or(
              isNull(schema.tsTopics.watchUntil),
              gt(schema.tsTopics.watchUntil, now),
            ),
          ),
        )
        .all()
        .filter((topic) => topic.nextScanAt !== null);
      for (const topic of due) {
        const created = db.transaction((tx) => {
          const fresh = tx
            .select()
            .from(schema.tsTopics)
            .where(eq(schema.tsTopics.id, topic.id))
            .get();
          if (
            !fresh ||
            fresh.status !== "active" ||
            (fresh.watchUntil && fresh.watchUntil.getTime() <= now.getTime()) ||
            !fresh.nextScanAt ||
            fresh.nextScanAt.getTime() > now.getTime()
          )
            return null;
          const scan = tx
            .insert(schema.tsScans)
            .values({
              topicId: topic.id,
              trigger: "schedule",
              requestedBy: topic.ownerId,
              status: "queued",
              createdAt: now,
            })
            .returning()
            .get();
          tx.update(schema.tsTopics)
            .set({ nextScanAt: new Date(now.getTime() + 15 * 60_000) })
            .where(eq(schema.tsTopics.id, topic.id))
            .run();
          return scan;
        });
        if (!created) continue;
        await TopicScanQueue.enqueue(
          { scanId: created.id },
          { idempotencyKey: `topic-scan-${created.id}` },
        );
        logger.info(
          `[topics] scheduled scan ${created.id} for topic ${topic.id}`,
        );
      }
    } catch (err) {
      logger.error(
        `[topics] scheduler failed: ${err instanceof Error ? err.stack : String(err)}`,
      );
    }
  },
  { runOnInit: false, scheduled: false },
);

async function runTopicRelated(job: DequeuedJob<ZTopicRelatedRequest>) {
  const outcome = await related.runRelatedExpansion(db, job.data.runId);
  logger.info(
    `[topics] related run ${job.data.runId} finished with status ${outcome.status}`,
  );
}

export class TopicRelatedWorker {
  static async build() {
    logger.info("Starting TopicScanner related-news worker ...");
    return (await getQueueClient())!.createRunner<ZTopicRelatedRequest>(
      TopicRelatedQueue,
      {
        run: withWorkerTracing(
          "topicRelatedWorker.run",
          withWorkerEventLog("topicRelatedWorker.run", runTopicRelated),
        ),
        onComplete: async (job) => {
          workerStatsCounter.labels("topics", "completed").inc();
          logger.info(`[topics][${job.id}] related job completed`);
        },
        onError: async (job) => {
          workerStatsCounter.labels("topics", "failed").inc();
          logger.error(`[topics][${job.id}] related job failed: ${job.error}`);
        },
      },
      {
        concurrency: 1,
        pollIntervalMs: 1000,
        timeoutSecs: 600,
        validator: zTopicRelatedRequestSchema,
      },
    );
  }
}

export const TopicRelatedSchedulerWorker = cron.schedule(
  "* * * * *",
  async () => {
    try {
      const due = related.relatedWatchSchedulerTick(db, new Date());
      for (const entry of due) {
        try {
          await TopicRelatedQueue.enqueue(
            { runId: entry.runId },
            { idempotencyKey: `topic-related-${entry.runId}` },
          );
          logger.info(
            `[topics] scheduled related run ${entry.runId} for watch ${entry.watchId}`,
          );
        } catch (err) {
          db.update(schema.tsRelatedRuns)
            .set({
              status: "failed",
              error: "Không xếp được hàng đợi tin liên quan",
              finishedAt: new Date(),
            })
            .where(eq(schema.tsRelatedRuns.id, entry.runId))
            .run();
          logger.error(
            `[topics] failed to enqueue related run ${entry.runId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } catch (err) {
      logger.error(
        `[topics] related scheduler failed: ${err instanceof Error ? err.stack : String(err)}`,
      );
    }
  },
  { runOnInit: false, scheduled: false },
);
