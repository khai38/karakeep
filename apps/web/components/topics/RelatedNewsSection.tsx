"use client";

import React, { useId, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookmarkPlus,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  Loader2,
  RefreshCw,
} from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { safeHttpUrl } from "@/lib/safeUrl";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { formatViDate, formatViDateTime } from "./utils";

type SubjectKind = "topic" | "saved_source" | "bookmark";

const RUN_ACTIVE = new Set(["queued", "running"]);

export function RelatedNewsSection({
  subjectKind,
  subjectId,
}: {
  subjectKind: SubjectKind;
  subjectId: number | string;
}) {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const headingId = useId();
  const [selectedSnapshot, setSelectedSnapshot] = useState<{
    id: number;
    snapshotId: number;
    documentId: number;
    ref: string;
  } | null>(null);
  const [savePrivate, setSavePrivate] = useState(false);
  const [savedLocal, setSavedLocal] = useState<Record<number, number>>({});

  const view = useQuery(
    trpc.related.get.queryOptions(
      { subject_kind: subjectKind, subject_id: subjectId },
      {
        refetchInterval: (query) => {
          const data = query.state.data;
          return data?.latestRun && RUN_ACTIVE.has(data.latestRun.status)
            ? 2500
            : false;
        },
      },
    ),
  );

  const snapshot = useQuery(
    trpc.topics.snapshot.queryOptions(
      {
        snapshot_id: selectedSnapshot?.snapshotId ?? 0,
        document_id: selectedSnapshot?.documentId ?? 0,
      },
      { enabled: selectedSnapshot !== null },
    ),
  );

  const invalidate = () => {
    queryClient.invalidateQueries(trpc.related.get.pathFilter());
    queryClient.invalidateQueries(trpc.related.history.pathFilter());
  };

  const upsert = useMutation(
    trpc.related.upsertWatch.mutationOptions({
      onSuccess: () => {
        invalidate();
        toast({ description: t("related.watch_updated") });
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  const runNow = useMutation(
    trpc.related.runNow.mutationOptions({
      onSuccess: () => {
        invalidate();
        toast({ description: t("related.run_started") });
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  const saveItem = useMutation(
    trpc.related.saveItem.mutationOptions({
      onSuccess: (res) => {
        setSavedLocal((prev) => ({
          ...prev,
          [res.item_id]: res.saved.id,
        }));
        invalidate();
        toast({ description: t("related.saved_toast") });
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  const dismiss = useMutation(
    trpc.related.dismissItem.mutationOptions({
      onSuccess: invalidate,
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  if (view.isLoading) {
    return (
      <section aria-labelledby={headingId} className="space-y-3">
        <h2 id={headingId} className="text-lg font-semibold">
          {t("related.title")}
        </h2>
        <Skeleton className="h-24 w-full" />
      </section>
    );
  }

  if (view.isError) {
    return (
      <section aria-labelledby={headingId} className="space-y-3">
        <h2 id={headingId} className="text-lg font-semibold">
          {t("related.title")}
        </h2>
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {t("related.load_error")}
            <Button size="sm" variant="outline" onClick={() => view.refetch()}>
              {t("related.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const data = view.data;
  if (!data) return null;
  const { watch, items, latestRun, canWrite, limits } = data;
  if (!watch && !canWrite) return null;

  const enabled = watch?.enabled ?? false;
  const frequencyHours = (watch?.frequencyHours ?? 24) as 6 | 24 | 72;
  const lookbackDays = (watch?.lookbackDays ?? 7) as 1 | 7 | 30;
  const running =
    runNow.isPending ||
    (latestRun !== null && RUN_ACTIVE.has(latestRun.status));
  const quotaReached = limits.manualRunsToday >= limits.manualDailyLimit;
  const newCount =
    latestRun &&
    typeof (latestRun.counts as { items?: unknown }).items === "number"
      ? Number((latestRun.counts as { items: number }).items)
      : 0;

  const updateWatch = (patch: {
    enabled?: boolean;
    frequency_hours?: 6 | 24 | 72;
    lookback_days?: 1 | 7 | 30;
  }) => {
    upsert.mutate({
      subject_kind: subjectKind,
      subject_id: subjectId,
      enabled: patch.enabled ?? enabled,
      frequency_hours: patch.frequency_hours ?? frequencyHours,
      lookback_days: patch.lookback_days ?? lookbackDays,
    });
  };

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={headingId} className="text-lg font-semibold">
            {t("related.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("related.subtitle")}
          </p>
        </div>
        {watch && latestRun ? (
          <p className="text-xs text-muted-foreground">
            {t("related.latest_run")}: {t(`related.status_${latestRun.status}`)}
            {latestRun.finishedAt
              ? ` · ${formatViDateTime(latestRun.finishedAt)}`
              : ""}
          </p>
        ) : null}
      </div>

      {canWrite ? (
        <div className="space-y-3 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch
                id={`${headingId}-toggle`}
                checked={enabled}
                disabled={upsert.isPending}
                onCheckedChange={(checked) => updateWatch({ enabled: checked })}
              />
              <Label htmlFor={`${headingId}-toggle`}>
                {t("related.watch_toggle")}
              </Label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-xs text-muted-foreground">
                {t("related.frequency")}:
                <select
                  aria-label={t("related.frequency")}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  disabled={upsert.isPending}
                  value={String(frequencyHours)}
                  onChange={(e) =>
                    updateWatch({
                      frequency_hours: Number(e.target.value) as 6 | 24 | 72,
                    })
                  }
                >
                  {([6, 24, 72] as const).map((h) => (
                    <option key={h} value={h}>
                      {t(`related.hours_${h}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1 text-xs text-muted-foreground">
                {t("related.lookback")}:
                <select
                  aria-label={t("related.lookback")}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  disabled={upsert.isPending}
                  value={String(lookbackDays)}
                  onChange={(e) =>
                    updateWatch({
                      lookback_days: Number(e.target.value) as 1 | 7 | 30,
                    })
                  }
                >
                  {([1, 7, 30] as const).map((d) => (
                    <option key={d} value={d}>
                      {t(`related.days_${d}`)}
                    </option>
                  ))}
                </select>
              </label>
              <ActionButton
                size="sm"
                variant="outline"
                disabled={!watch || running || quotaReached}
                loading={runNow.isPending}
                onClick={() => watch && runNow.mutate({ watch_id: watch.id })}
              >
                {running ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="mr-2 h-4 w-4" />
                )}
                {running ? t("related.running") : t("related.run_now")}
              </ActionButton>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("related.watch_hint")}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={savePrivate}
                onChange={(e) => setSavePrivate(e.target.checked)}
              />
              {t("community.save_private")}
            </label>
            <span className="text-xs text-muted-foreground">
              {t("related.daily_quota", {
                count: limits.manualRunsToday,
                limit: limits.manualDailyLimit,
              })}
            </span>
          </div>
          {quotaReached ? (
            <p className="text-xs text-muted-foreground" role="status">
              {t("related.daily_limit", {
                count: limits.manualRunsToday,
                limit: limits.manualDailyLimit,
              })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("related.sharee_hint")}
        </p>
      )}

      {latestRun?.status === "budget_blocked" ? (
        <Alert>
          <AlertDescription role="status">
            {t("related.budget_blocked")}
          </AlertDescription>
        </Alert>
      ) : null}
      {latestRun?.status === "failed" && latestRun.error && canWrite ? (
        <Alert variant="destructive">
          <AlertDescription role="status">
            {t("related.status_failed")}: {latestRun.error}
          </AlertDescription>
        </Alert>
      ) : null}
      {latestRun &&
      (latestRun.status === "done" || latestRun.status === "partial") ? (
        <p className="text-xs text-muted-foreground" role="status">
          {newCount > 0
            ? t("related.new_items", { count: newCount })
            : t("related.no_new")}
        </p>
      ) : null}
      {running ? (
        <p
          className="flex items-center gap-2 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          {t("related.running_hint")}
        </p>
      ) : null}

      {!watch && canWrite ? (
        <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">
            {t("related.none_title")}
          </p>
          <p className="mt-1">{t("related.none_desc")}</p>
        </div>
      ) : null}

      {watch && items.length === 0 && !running ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("related.empty")}
        </p>
      ) : null}

      {items.length > 0 ? (
        <ul className="space-y-3">
          {items.map((item) => {
            const href = safeHttpUrl(item.url);
            const savedId =
              item.status === "saved" && item.savedSourceId
                ? item.savedSourceId
                : savedLocal[item.id];
            const relevanceKey =
              item.relevance >= 3
                ? "relevance_3"
                : item.relevance === 2
                  ? "relevance_2"
                  : "relevance_1";
            return (
              <li
                key={item.id}
                className="rounded-md border bg-card p-3 text-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono text-xs">
                        {item.ref}
                      </Badge>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium underline-offset-2 hover:underline"
                        >
                          {item.title}
                        </a>
                      ) : (
                        <span className="font-medium">{item.title}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{item.domain}</span>
                      {item.publishedAt ? (
                        <>
                          <span aria-hidden>·</span>
                          <span>{formatViDate(item.publishedAt)}</span>
                        </>
                      ) : null}
                      <Badge
                        variant={
                          item.relevance >= 3
                            ? "default"
                            : item.relevance === 2
                              ? "secondary"
                              : "outline"
                        }
                        className="text-[11px]"
                      >
                        {t(`related.${relevanceKey}`)}
                      </Badge>
                    </div>
                    <p className="text-sm">
                      <span className="text-muted-foreground">
                        {t("related.reason_label")}:{" "}
                      </span>
                      {item.reason}
                    </p>
                    {item.evidenceQuote ? (
                      <blockquote className="border-l-2 pl-2 text-xs italic text-muted-foreground">
                        {t("related.quote_label")}: “{item.evidenceQuote}”
                      </blockquote>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setSelectedSnapshot({
                          id: item.id,
                          snapshotId: item.snapshotId,
                          documentId: item.documentId,
                          ref: item.ref,
                        })
                      }
                    >
                      <Eye className="mr-1 h-4 w-4" />
                      {t("related.read_snapshot")}
                    </Button>
                    {savedId ? (
                      <Button size="sm" variant="secondary" asChild>
                        <Link href={`/dashboard/library/${savedId}`}>
                          <Check className="mr-1 h-4 w-4" />
                          {t("related.saved")}
                        </Link>
                      </Button>
                    ) : (
                      <ActionButton
                        size="sm"
                        variant="outline"
                        loading={
                          saveItem.isPending &&
                          saveItem.variables?.item_id === item.id
                        }
                        onClick={() =>
                          saveItem.mutate({
                            item_id: item.id,
                            visibility: savePrivate ? "private" : "community",
                          })
                        }
                      >
                        <BookmarkPlus className="mr-1 h-4 w-4" />
                        {t("related.save_source")}
                      </ActionButton>
                    )}
                    {item.canDismiss ? (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        loading={
                          dismiss.isPending &&
                          dismiss.variables?.item_id === item.id
                        }
                        onClick={() => dismiss.mutate({ item_id: item.id })}
                      >
                        <EyeOff className="mr-1 h-4 w-4" />
                        {t("related.dismiss")}
                      </ActionButton>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <Dialog
        open={selectedSnapshot !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedSnapshot(null);
        }}
      >
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {selectedSnapshot
                ? t("related.snapshot_title", { ref: selectedSnapshot.ref })
                : ""}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-1 text-xs">
                {snapshot.data ? (
                  <>
                    <div>{snapshot.data.domain}</div>
                    <div>
                      {snapshot.data.publishedAt
                        ? formatViDate(snapshot.data.publishedAt)
                        : formatViDateTime(snapshot.data.fetchedAt)}
                    </div>
                  </>
                ) : null}
              </div>
            </DialogDescription>
          </DialogHeader>
          {snapshot.isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : snapshot.isError ? (
            <Alert variant="destructive">
              <AlertDescription>{snapshot.error.message}</AlertDescription>
            </Alert>
          ) : snapshot.data ? (
            <article className="space-y-3 text-sm">
              <h3 className="font-semibold">{snapshot.data.title}</h3>
              {safeHttpUrl(snapshot.data.url) ? (
                <a
                  href={safeHttpUrl(snapshot.data.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                >
                  {t("related.read_external")}
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
              <div className="whitespace-pre-wrap text-sm leading-relaxed">
                {snapshot.data.text}
              </div>
            </article>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
