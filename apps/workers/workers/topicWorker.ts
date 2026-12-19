import cron from "node-cron";
import { and, eq, lte } from "drizzle-orm";

import { db } from "@karakeep/db";
import { schema } from "@karakeep/db";
import {
  TopicFormatQueue,
  TopicScanQueue,
  topics,
  zTopicFormatRequestSchema,
  zTopicScanRequestSchema,
} from "@karakeep/shared-server";
import type {
  ZTopicFormatRequest,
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
      const due = db
        .select()
        .from(schema.tsTopics)
        .where(
          and(
            eq(schema.tsTopics.status, "active"),
            lte(schema.tsTopics.nextScanAt, now),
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
