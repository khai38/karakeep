"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Globe } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation } from "@/lib/i18n/client";
import { safeHttpUrl } from "@/lib/safeUrl";

import { useTRPC } from "@karakeep/shared-react/trpc";

import AuthorLine from "./AuthorLine";
import {
  formatViDate,
  formatViDateTime,
  STATUS_VARIANT,
} from "../topics/utils";

function KeyPointsBody({ content }: { content: Record<string, unknown> }) {
  const bullets = Array.isArray(content.bullets) ? content.bullets : null;
  if (bullets) {
    return (
      <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
        {bullets.map((raw, i) => {
          const b = (raw ?? {}) as {
            head?: string;
            text?: string;
            section?: string;
          };
          return (
            <li key={i}>
              {b.section ? (
                <span className="mr-1 font-medium">{b.section}:</span>
              ) : null}
              {b.head ? (
                <span className="font-semibold">{b.head}: </span>
              ) : null}
              {b.text ?? ""}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
      {JSON.stringify(content, null, 2)}
    </pre>
  );
}

export function CommunityTopicView({ topicId }: { topicId: number }) {
  const { t } = useTranslation();
  const tt = t as unknown as (k: string, o?: Record<string, unknown>) => string;
  const trpc = useTRPC();
  const detail = useQuery(
    trpc.community.getTopic.queryOptions({ id: topicId }),
  );

  if (detail.isLoading) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-3">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (detail.isError || !detail.data) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-3">
        <p className="text-sm text-destructive">
          {detail.isError
            ? detail.error.message
            : t("community.topic_not_found")}
        </p>
        <Button variant="outline" asChild>
          <Link href="/dashboard/community">{t("community.back")}</Link>
        </Button>
      </div>
    );
  }

  const { topic, latestScan, keyPoints, documents } = detail.data;
  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <Button variant="ghost" size="sm" asChild>
        <Link href="/dashboard/community">
          <ArrowLeft className="mr-2 h-4 w-4" />
          {t("community.back")}
        </Link>
      </Button>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-2xl font-semibold tracking-tight">
            {topic.title}
          </h1>
          <Badge variant="outline" className="gap-1">
            <Globe className="h-3 w-3" />
            {t("community.topic_eyebrow")}
          </Badge>
        </div>
        <AuthorLine author={topic.author} createdAt={topic.createdAt} />
        {topic.summary ? (
          <p className="text-sm text-muted-foreground">{topic.summary}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline">
            {topic.mode === "watch" ? t("topics.watch") : t("topics.once")}
          </Badge>
          {latestScan ? (
            <Badge variant={STATUS_VARIANT[latestScan.status] ?? "outline"}>
              {tt(`topics.status_${latestScan.status}`)}
            </Badge>
          ) : null}
          {latestScan ? (
            <span>
              {t("community.latest_scan")}:{" "}
              {formatViDateTime(latestScan.finishedAt ?? latestScan.createdAt)}
            </span>
          ) : null}
        </div>
        {topic.entities.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {topic.entities.map((entity) => (
              <Badge key={entity} variant="secondary">
                {entity}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <CardDescription className="font-medium text-foreground">
            {t("community.key_points")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {keyPoints ? (
            <KeyPointsBody content={keyPoints.content} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("community.no_summary")}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription className="font-medium text-foreground">
            {t("community.documents")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            <ul className="space-y-2">
              {documents.map((doc, i) => (
                <li
                  key={`${doc.url}-${i}`}
                  className="flex flex-wrap items-start justify-between gap-2 border-b pb-2 last:border-b-0"
                >
                  <div className="min-w-0">
                    <a
                      href={safeHttpUrl(doc.url)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-sm font-medium hover:underline"
                    >
                      {doc.refNo ? `[${doc.refNo}] ` : ""}
                      {doc.title}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <div className="text-xs text-muted-foreground">
                      {doc.domain}
                      {doc.publishedAt
                        ? ` · ${formatViDate(doc.publishedAt)}`
                        : ""}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
