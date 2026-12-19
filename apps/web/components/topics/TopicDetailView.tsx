"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Globe,
  Lock,
  BookOpen,
  ChevronDown,
  Download,
  Play,
  RefreshCw,
  Share2,
  Square,
  Trash2,
  Users,
} from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { CardHeading } from "@/components/topics/CardHeading";
import { RelatedNewsSection } from "@/components/topics/RelatedNewsSection";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { safeHttpUrl } from "@/lib/safeUrl";

import {
  downloadText,
  formatViDate,
  formatViDateTime,
  STATUS_VARIANT,
} from "./utils";

interface Bullet {
  text: string;
  refs?: number[];
  section?: string;
  head?: string;
  labels?: string[];
}

interface KeyPointsContent {
  bullets?: Bullet[];
  new_since_last?: number[] | boolean;
  banner?: string;
}

type FormatKey = "timeline" | "viewpoints" | "article";
const FORMATS: FormatKey[] = ["timeline", "viewpoints", "article"];

function labelText(t: (k: string) => string, label: string): string {
  if (label === "unverified") return t("topics.label_unverified");
  if (label === "opinion") return t("topics.label_opinion");
  if (label === "number_mismatch") return t("topics.label_number_mismatch");
  return label;
}

function CitationText({
  text,
  onCite,
  className,
}: {
  text: string;
  onCite?: (refNo: number) => void;
  className?: string;
}) {
  const parts = text.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        const m = part.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
        if (!m) return <React.Fragment key={i}>{part}</React.Fragment>;
        const nums = m[1].split(",").map((x) => Number(x.trim()));
        return (
          <span key={i}>
            {nums.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => onCite?.(n)}
                className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1 align-baseline text-xs font-medium text-primary underline-offset-2 hover:bg-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`[${n}]`}
              >
                {n}
              </button>
            ))}
          </span>
        );
      })}
    </span>
  );
}

export function TopicDetailView({ topicId }: { topicId: number }) {
  const { t } = useTranslation();
  const tt = t as unknown as (k: string, o?: Record<string, unknown>) => string;
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [readerRef, setReaderRef] = useState<number | null>(null);
  const [pendingFormat, setPendingFormat] = useState<FormatKey | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareIds, setShareIds] = useState<string[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [queriesOpen, setQueriesOpen] = useState(false);
  const [selectedScanId, setSelectedScanId] = useState<number | null>(null);
  const [queriesText, setQueriesText] = useState("");
  const markedSeenRef = useRef<string | null>(null);

  const detail = useQuery(
    trpc.topics.get.queryOptions(
      { id: topicId },
      {
        refetchInterval: (q) => {
          const d = q.state.data;
          if (!d) return false;
          const s = d.latestScan?.status;
          return s === "queued" || s === "running" || pendingFormat
            ? 2500
            : false;
        },
      },
    ),
  );

  const summaryScanId = detail.data?.summaryScan?.id ?? null;
  const scanSummary = useQuery(
    trpc.topics.scanSummary.queryOptions(
      { scan_id: summaryScanId ?? 0 },
      { enabled: Boolean(summaryScanId) },
    ),
  );

  const scanHistory = useQuery(
    trpc.topics.scanHistory.queryOptions(
      { id: topicId },
      {
        refetchInterval:
          detail.data?.latestScan?.status === "running" ? 5000 : false,
      },
    ),
  );
  const scanResult = useQuery(
    trpc.topics.scanResult.queryOptions(
      { scan_id: selectedScanId ?? 0 },
      { enabled: selectedScanId !== null },
    ),
  );

  const markSeen = useMutation(trpc.topics.markSeen.mutationOptions());
  const scan = useMutation(
    trpc.topics.scan.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topics.signals") });
        queryClient.invalidateQueries(trpc.topics.get.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const update = useMutation(
    trpc.topics.update.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.topics.get.pathFilter());
        queryClient.invalidateQueries(trpc.topics.list.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const remove = useMutation(
    trpc.topics.delete.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topics.deleted") });
        queryClient.invalidateQueries(trpc.topics.list.pathFilter());
        router.push("/dashboard/topics");
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const copy = useMutation(
    trpc.topics.copy.mutationOptions({
      onSuccess: (res) => {
        queryClient.invalidateQueries(trpc.topics.list.pathFilter());
        router.push(`/dashboard/topics/${res.topic.id}`);
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const formatMutation = useMutation(
    trpc.topics.format.mutationOptions({
      onSuccess: (res) => {
        if (res.status === "done") {
          queryClient.invalidateQueries(trpc.topics.get.pathFilter());
          queryClient.invalidateQueries(trpc.topics.scanSummary.pathFilter());
        } else {
          setPendingFormat((prev) => prev);
        }
      },
      onError: (err) => {
        setPendingFormat(null);
        toast({
          description: `${t("topics.format_failed")} ${err.message}`,
          variant: "destructive",
        });
      },
    }),
  );
  const retryArchive = useMutation(
    trpc.topics.retryArchive.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.topics.get.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const saveSource = useMutation(
    trpc.library.createSaved.mutationOptions({
      onSuccess: (res) => {
        toast({
          description: res.created
            ? t("topics.saved")
            : t("topics.already_saved"),
        });
        router.push(`/dashboard/library/${res.saved.id}`);
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const shares = useQuery(
    trpc.topics.shares.queryOptions(
      { id: topicId },
      { enabled: shareOpen && Boolean(detail.data?.topic.isOwner) },
    ),
  );
  const shareableUsers = useQuery(
    trpc.topics.shareableUsers.queryOptions(undefined, { enabled: shareOpen }),
  );
  const setShares = useMutation(
    trpc.topics.setShares.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topics.share_saved") });
        setShareOpen(false);
        queryClient.invalidateQueries(trpc.topics.get.pathFilter());
        queryClient.invalidateQueries(trpc.topics.shares.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  useEffect(() => {
    if (shareOpen && shares.data) setShareIds(shares.data.map((s) => s.userId));
  }, [shareOpen, shares.data]);

  useEffect(() => {
    if (pendingFormat && scanSummary.data) {
      if (scanSummary.data.summaries.some((s) => s.format === pendingFormat)) {
        setPendingFormat(null);
        queryClient.invalidateQueries(trpc.topics.get.pathFilter());
      }
    }
  }, [pendingFormat, scanSummary.data, queryClient, trpc.topics.get]);

  useEffect(() => {
    if (
      !detail.data?.summaryScan ||
      detail.data.lastSeenScanId === detail.data.summaryScan.id
    )
      return;
    const key = `${topicId}:${detail.data.summaryScan.id}`;
    if (markedSeenRef.current === key) return;
    markedSeenRef.current = key;
    markSeen.mutate({ id: topicId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data?.summaryScan?.id, detail.data?.lastSeenScanId, topicId]);

  const docsByRef = useMemo(() => {
    const map = new Map<
      number,
      NonNullable<typeof detail.data>["documents"][number]
    >();
    const source = scanResult.data?.documents ?? detail.data?.documents ?? [];
    for (const d of source) map.set(d.refNo, d);
    return map;
  }, [detail.data?.documents, scanResult.data?.documents]);

  const readerDoc = readerRef != null ? docsByRef.get(readerRef) : undefined;
  const readerSnapshot = useQuery(
    trpc.topics.snapshot.queryOptions(
      {
        snapshot_id: readerDoc?.snapshotId ?? 0,
        document_id: readerDoc?.documentId ?? 0,
      },
      { enabled: Boolean(readerDoc) },
    ),
  );

  if (detail.isLoading) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <Alert variant="destructive">
          <AlertDescription>
            {detail.error?.message ?? t("topics.not_found")}
          </AlertDescription>
        </Alert>
        <Button variant="outline" asChild>
          <Link href="/dashboard/topics">{t("topics.back")}</Link>
        </Button>
      </div>
    );
  }

  const d = detail.data;
  const topic = d.topic;
  const isOwner = topic.isOwner;
  const latest = d.latestScan;
  const active = latest?.status === "queued" || latest?.status === "running";
  const viewingResult =
    selectedScanId !== null && scanResult.data?.scan.id === selectedScanId
      ? scanResult.data
      : null;
  const summaryScan = viewingResult?.scan ?? d.summaryScan;
  const keyPoints = viewingResult ? viewingResult.keyPoints : d.keyPoints;
  const displayDocs = viewingResult?.documents ?? d.documents;
  const kpContent = (keyPoints?.content ?? {}) as KeyPointsContent;
  const bullets = kpContent.bullets ?? [];
  const grouped = new Map<string, Bullet[]>();
  for (const b of bullets) {
    const sec = b.section?.trim() || t("topics.summary_title");
    if (!grouped.has(sec)) grouped.set(sec, []);
    grouped.get(sec)!.push(b);
  }
  const progress = (latest?.progress ?? {}) as {
    step?: string;
    total?: number;
    done?: number;
  };
  const progressText =
    progress.step === "searching"
      ? t("topics.progress_searching")
      : progress.step === "broadening"
        ? t("topics.progress_broadening")
        : progress.step === "fetching"
          ? t("topics.progress_fetching", {
              done: progress.done ?? 0,
              total: progress.total ?? 0,
            })
          : progress.step === "extracting"
            ? t("topics.progress_extracting", {
                done: progress.done ?? 0,
                total: progress.total ?? 0,
              })
            : progress.step === "summarizing"
              ? t("topics.progress_summarizing")
              : t("topics.scanning");
  const latestFailedAndShowingPrevious =
    latest &&
    latest.status === "failed" &&
    summaryScan &&
    summaryScan.id !== latest.id;
  const formatsList = viewingResult
    ? viewingResult.summaries
    : (scanSummary.data?.summaries ?? []);
  const formatSummary = (f: FormatKey) =>
    formatsList.find((s) => s.format === f);

  const triggerFormat = (f: FormatKey) => {
    if (!summaryScan) return;
    setPendingFormat(f);
    formatMutation.mutate({ scan_id: summaryScan.id, format: f });
  };

  const handleExport = async (fmt: "md" | "json") => {
    try {
      const res = await queryClient.fetchQuery(
        trpc.topics.export.queryOptions({ id: topicId, format: fmt }),
      );
      downloadText(res.filename, res.contentType, res.body);
    } catch (err) {
      toast({
        description:
          err instanceof Error ? err.message : t("topics.action_failed"),
        variant: "destructive",
      });
    }
  };

  const renderBullets = (
    items: Bullet[],
    opts: { showSection?: boolean } = {},
  ) => (
    <ul className="list-disc space-y-2 pl-5">
      {items.map((b, i) => (
        <li key={i} className="text-sm leading-relaxed">
          {opts.showSection && b.section ? (
            <span className="mr-1 font-medium">{b.section}:</span>
          ) : null}
          {b.head ? <span className="font-semibold">{b.head}: </span> : null}
          <CitationText
            text={b.text}
            onCite={(n) => docsByRef.get(n) && setReaderRef(n)}
          />
          {(b.labels ?? []).map((l) => (
            <Badge
              key={l}
              variant="outline"
              className="ml-1 align-middle text-[10px]"
            >
              {labelText(tt, l)}
            </Badge>
          ))}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <div className="space-y-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/dashboard/topics">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("topics.back")}
          </Link>
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="break-words text-2xl font-semibold tracking-tight">
              {topic.title}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {latest ? (
                <Badge variant={STATUS_VARIANT[latest.status] ?? "outline"}>
                  {tt(`topics.status_${latest.status}`)}
                </Badge>
              ) : null}
              <Badge variant="outline">
                {topic.mode === "watch" ? t("topics.watch") : t("topics.once")}
              </Badge>
              {topic.mode === "watch" ? (
                <Badge
                  variant={topic.status === "active" ? "default" : "secondary"}
                >
                  {topic.status === "active"
                    ? t("topics.active")
                    : t("topics.stopped")}
                </Badge>
              ) : null}
              <span>{tt(`topics.window_${topic.timeWindow}`)}</span>
              {topic.mode === "watch" && topic.frequencyHours ? (
                <span>
                  {t("topics.every_hours", { hours: topic.frequencyHours })}
                </span>
              ) : null}
              {latest?.finishedAt || latest?.createdAt ? (
                <span>
                  {t("topics.last_scan")}:{" "}
                  {formatViDateTime(latest.finishedAt ?? latest.createdAt)}
                </span>
              ) : null}
              <Badge variant="outline" className="gap-1">
                {topic.visibility === "community" &&
                !topic.communityHiddenAt ? (
                  <>
                    <Globe className="h-3 w-3" />
                    {t("community.badge_community")}
                  </>
                ) : (
                  <>
                    <Lock className="h-3 w-3" />
                    {t("community.badge_private")}
                  </>
                )}
              </Badge>
              {!isOwner ? (
                <span>
                  {t("topics.owner")}: {topic.ownerName ?? ""}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isOwner ? (
              <>
                <ActionButton
                  size="sm"
                  loading={scan.isPending || active}
                  disabled={active}
                  onClick={() => scan.mutate({ id: topicId })}
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  {active ? t("topics.scanning") : t("topics.scan_now")}
                </ActionButton>
                {topic.mode === "watch" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      update.mutate({
                        id: topicId,
                        status:
                          topic.status === "active" ? "stopped" : "active",
                      })
                    }
                  >
                    {topic.status === "active" ? (
                      <Square className="mr-2 h-3.5 w-3.5" />
                    ) : (
                      <Play className="mr-2 h-3.5 w-3.5" />
                    )}
                    {topic.status === "active"
                      ? t("topics.stop")
                      : t("topics.start")}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={update.isPending}
                  onClick={() =>
                    update.mutate({
                      id: topicId,
                      visibility:
                        topic.visibility === "community"
                          ? "private"
                          : "community",
                    })
                  }
                >
                  {topic.visibility === "community" ? (
                    <Lock className="mr-2 h-4 w-4" />
                  ) : (
                    <Globe className="mr-2 h-4 w-4" />
                  )}
                  {topic.visibility === "community"
                    ? t("community.toggle_to_private")
                    : t("community.toggle_to_community")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShareOpen(true)}
                >
                  <Share2 className="mr-2 h-4 w-4" />
                  {t("topics.share")}
                </Button>
              </>
            ) : (
              <ActionButton
                size="sm"
                variant="outline"
                loading={copy.isPending}
                onClick={() => copy.mutate({ id: topicId })}
              >
                {copy.isPending ? t("topics.copying") : t("topics.copy")}
              </ActionButton>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={t("topics.export_options")}
                >
                  <Download className="mr-2 h-4 w-4" />
                  <ChevronDown className="ml-1 h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void handleExport("md")}>
                  {t("topics.export_md")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleExport("json")}>
                  {t("topics.export_json")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {isOwner ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDeleteOpen(true)}
                aria-label={t("topics.delete")}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
        </div>
        {!isOwner ? (
          <Alert>
            <AlertDescription>{t("topics.read_only_shared")}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {active ? (
        <Alert>
          <AlertDescription className="flex items-center gap-2">
            <RefreshCw className="h-4 w-4 animate-spin" />
            {progressText}
          </AlertDescription>
        </Alert>
      ) : null}

      {latest?.status === "failed" ? (
        <Alert variant="destructive">
          <AlertDescription>
            {t("topics.scan_error")}: {latest.error ?? ""}
            {latestFailedAndShowingPrevious
              ? ` — ${t("topics.scan_showing_previous")}`
              : ""}
          </AlertDescription>
        </Alert>
      ) : null}
      {latest?.status === "insufficient_data" ? (
        <Alert>
          <AlertDescription>
            {t("topics.status_insufficient_data")}
          </AlertDescription>
        </Alert>
      ) : null}

      {topic.mode === "watch" ? (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {topic.watchUntil ? (
            <span>
              {t("topics.watch_days")}: {formatViDate(topic.watchUntil)}
            </span>
          ) : null}
          {isOwner ? (
            <>
              <label className="flex items-center gap-1">
                {t("topics.frequency")}:
                <select
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  value={String(topic.frequencyHours ?? 6)}
                  onChange={(e) =>
                    update.mutate(
                      {
                        id: topicId,
                        frequency_hours: Number(e.target.value) as 1 | 6 | 24,
                      },
                      {
                        onSuccess: () =>
                          toast({ description: t("topics.watch_saved") }),
                      },
                    )
                  }
                >
                  {[1, 6, 24].map((h) => (
                    <option key={h} value={h}>
                      {h} {t("topics.hours")}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                {t("topics.watch_days")}:
                <select
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    update.mutate(
                      {
                        id: topicId,
                        watch_days: Number(e.target.value) as 3 | 7 | 30,
                      },
                      {
                        onSuccess: () =>
                          toast({ description: t("topics.watch_saved") }),
                      },
                    );
                  }}
                >
                  <option value="">—</option>
                  {[3, 7, 30].map((d) => (
                    <option key={d} value={d}>
                      {d} {t("topics.days")}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {t("topics.scan_history")}:
          <select
            className="h-8 max-w-72 rounded-md border border-input bg-background px-2 text-xs"
            aria-label={t("topics.scan_history")}
            value={selectedScanId ?? ""}
            onChange={(e) =>
              setSelectedScanId(e.target.value ? Number(e.target.value) : null)
            }
          >
            <option value="">
              {t("topics.summary_title")} #{d.summaryScan?.id ?? "—"}
            </option>
            {(scanHistory.data?.scans ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                #{s.id} · {tt(`topics.status_${s.status}`)} ·{" "}
                {formatViDateTime(s.finishedAt ?? s.createdAt)}
              </option>
            ))}
          </select>
        </label>
        {(() => {
          const scans = scanHistory.data?.scans ?? [];
          const currentId = selectedScanId ?? d.summaryScan?.id ?? null;
          const idx = scans.findIndex((s) => s.id === currentId);
          const older = idx >= 0 ? scans[idx + 1] : undefined;
          const newer = idx > 0 ? scans[idx - 1] : undefined;
          return (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={!older}
                onClick={() => older && setSelectedScanId(older.id)}
              >
                {t("topics.older_scan")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!newer}
                onClick={() => newer && setSelectedScanId(newer.id)}
              >
                {t("topics.newer_scan")}
              </Button>
              {selectedScanId !== null &&
              selectedScanId !== d.summaryScan?.id ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedScanId(null)}
                >
                  {t("topics.viewing_scan")} #{selectedScanId} ✕
                </Button>
              ) : null}
            </>
          );
        })()}
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <div>
            <CardHeading className="text-base">
              {t("topics.summary_title")}
            </CardHeading>
            {summaryScan ? (
              <CardDescription>
                {t("topics.fetched_at")}:{" "}
                {formatViDateTime(
                  summaryScan.finishedAt ?? summaryScan.createdAt,
                )}{" "}
                · {t("topics.citation_help")}
              </CardDescription>
            ) : null}
          </div>
          {keyPoints?.model ? (
            <Badge variant="outline">{keyPoints.model}</Badge>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          {kpContent.banner === "truncated" ? (
            <Alert>
              <AlertDescription>
                {t("topics.summary_truncated")}
              </AlertDescription>
            </Alert>
          ) : null}
          {bullets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {active ? t("topics.scanning") : t("topics.summary_empty")}
            </p>
          ) : (
            [...grouped.entries()].map(([section, items]) => (
              <div key={section} className="space-y-2">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  {section}
                </h3>
                {renderBullets(items)}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {summaryScan ? (
        <Card>
          <CardHeader>
            <CardHeading className="text-base">
              {t("topics.formats")}
            </CardHeading>
          </CardHeader>
          <CardContent>
            {isOwner ? (
              <div className="mb-4 flex flex-wrap gap-2">
                {FORMATS.map((f) => {
                  const existing = formatSummary(f);
                  return (
                    <Button
                      key={f}
                      size="sm"
                      variant={existing ? "secondary" : "outline"}
                      disabled={pendingFormat === f && !existing}
                      onClick={() => {
                        if (!existing && pendingFormat !== f) triggerFormat(f);
                      }}
                    >
                      {tt(`topics.format_${f}`)}
                      {!existing && pendingFormat === f
                        ? ` · ${t("topics.generating")}`
                        : ""}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {FORMATS.map((f) => {
              const s = formatSummary(f);
              if (!s) return null;
              const c = s.content as Record<string, unknown>;
              const banner = c?.banner === "truncated";
              return (
                <div
                  key={f}
                  className="space-y-2 border-t py-3 first:border-t-0"
                >
                  <h3 className="text-sm font-semibold">
                    {tt(`topics.format_${f}`)}
                  </h3>
                  {banner ? (
                    <p className="text-xs text-muted-foreground">
                      {t("topics.summary_truncated")}
                    </p>
                  ) : null}
                  {f === "timeline"
                    ? renderBullets((c.bullets as Bullet[] | undefined) ?? [])
                    : null}
                  {f === "viewpoints"
                    ? (
                        (c.groups as
                          | { name: string; bullets: Bullet[] }[]
                          | undefined) ?? []
                      ).map((g, i) => (
                        <div key={i} className="space-y-1">
                          <p className="text-sm font-medium">{g.name}</p>
                          {renderBullets(g.bullets ?? [])}
                        </div>
                      ))
                    : null}
                  {f === "article" ? (
                    <div className="space-y-2">
                      {typeof c.title === "string" ? (
                        <p className="font-semibold">{c.title}</p>
                      ) : null}
                      {renderBullets(
                        (c.paragraphs as Bullet[] | undefined) ?? [],
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardHeading className="text-base">
            {t("topics.documents")}
          </CardHeading>
          <CardDescription>
            {summaryScan
              ? `${displayDocs.length} · ${t("topics.summary_title")} #${summaryScan.id}`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {displayDocs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("topics.docs_empty")}
            </p>
          ) : (
            [...displayDocs]
              .sort((a, b) => a.refNo - b.refNo)
              .map((doc) => (
                <div
                  key={doc.documentId}
                  className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="outline">[{doc.refNo}]</Badge>
                      <span>{doc.domain}</span>
                      {doc.publishedAt ? (
                        <span>{formatViDate(doc.publishedAt)}</span>
                      ) : null}
                      {!doc.corroborates ? (
                        <Badge variant="secondary">
                          {t("topics.label_opinion")}
                        </Badge>
                      ) : null}
                      {doc.cited ? <Badge>{t("topics.cited")}</Badge> : null}
                      <span>
                        {doc.readFull
                          ? t("topics.full_text")
                          : t("topics.snippet_only")}
                      </span>
                    </div>
                    <a
                      href={safeHttpUrl(doc.url)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="block break-words text-sm font-medium hover:underline"
                    >
                      {doc.title}
                    </a>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setReaderRef(doc.refNo)}
                      disabled={!doc.snapshotId}
                    >
                      <BookOpen className="mr-1.5 h-3.5 w-3.5" />
                      {t("topics.view_source")}
                    </Button>
                    <ActionButton
                      size="sm"
                      variant="outline"
                      loading={
                        saveSource.isPending &&
                        saveSource.variables?.document_id === doc.documentId
                      }
                      onClick={() =>
                        saveSource.mutate({
                          document_id: doc.documentId,
                          topic_id: topicId,
                          scan_id: summaryScan?.id ?? null,
                          snapshot_id: doc.snapshotId ?? null,
                        })
                      }
                    >
                      {t("topics.save_source")}
                    </ActionButton>
                  </div>
                </div>
              ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardHeading className="text-base">
            {t("topics.queries_title")}
          </CardHeading>
          <CardDescription>
            {t("topics.owner")}: {topic.ownerName ?? ""} ·{" "}
            {t("topics.queries_count")}: {topic.queries?.length ?? 0}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="space-y-1 font-mono text-sm">
            {(topic.queries ?? []).map((q, i) => (
              <li key={i} className="break-words rounded bg-muted px-2 py-1">
                {q}
              </li>
            ))}
          </ul>
          {isOwner ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setQueriesText((topic.queries ?? []).join("\n"));
                setQueriesOpen(true);
              }}
            >
              {t("topics.edit_queries")}
            </Button>
          ) : null}
          {topic.rawInput ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                {t("topics.raw_label")}
              </summary>
              {topic.visibility === "community" ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("community.topic_raw_input_note")}
                </p>
              ) : null}
              <p className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2">
                {topic.rawInput}
              </p>
            </details>
          ) : null}
        </CardContent>
      </Card>

      {d.inputArchives.length > 0 ? (
        <Card>
          <CardHeader>
            <CardHeading className="text-base">
              {t("topics.archive_title")}
            </CardHeading>
          </CardHeader>
          <CardContent className="space-y-2">
            {d.inputArchives.map((a) => (
              <div key={a.id} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{a.kind}</Badge>
                  {a.url ? <span className="break-all">{a.url}</span> : null}
                  <span>{formatViDateTime(a.archivedAt ?? a.createdAt)}</span>
                </div>
                {a.title ? <p className="mt-1 font-medium">{a.title}</p> : null}
                {a.text ? (
                  <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-muted-foreground">
                    {a.text.slice(0, 2000)}
                  </p>
                ) : a.error ? (
                  <p className="mt-1 text-muted-foreground">
                    {t("topics.archive_failed")}: {a.error}
                  </p>
                ) : a.status === "pending" ? (
                  <p className="mt-1 text-muted-foreground">
                    {t("topics.archive_pending")}
                  </p>
                ) : null}
                {isOwner &&
                (a.status === "failed" || a.status === "partial") ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2 h-7 gap-1.5 text-xs"
                    disabled={retryArchive.isPending}
                    onClick={() => retryArchive.mutate({ archiveId: a.id })}
                  >
                    <RefreshCw className="h-3 w-3" />
                    {retryArchive.isPending
                      ? t("topics.archive_retrying")
                      : t("topics.archive_retry")}
                  </Button>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <RelatedNewsSection subjectKind="topic" subjectId={topicId} />

      {isOwner && d.shares.length > 0 ? (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          {d.shares.map((s) => s.name).join(", ")}
        </p>
      ) : null}

      <Dialog
        open={readerRef != null}
        onOpenChange={(o) => !o && setReaderRef(null)}
      >
        <DialogContent size="lg" className="max-h-[85vh]">
          <DialogHeader>
            <DialogTitle>{t("topics.reader_title")}</DialogTitle>
            <DialogDescription>
              {readerDoc ? `[${readerDoc.refNo}] ${readerDoc.domain}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-3 overflow-auto pr-1">
            {readerSnapshot.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : null}
            {readerSnapshot.isError ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {readerSnapshot.error.message}
                </AlertDescription>
              </Alert>
            ) : null}
            {readerSnapshot.data ? (
              <>
                <div className="space-y-1">
                  <h3 className="text-base font-semibold">
                    {readerSnapshot.data.title}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {t("topics.snapshot_version", {
                      version: readerSnapshot.data.version,
                    })}{" "}
                    · {t("topics.fetched_at")}{" "}
                    {formatViDateTime(readerSnapshot.data.fetchedAt)}
                    {readerSnapshot.data.publishedAt
                      ? ` · ${t("topics.published_at")} ${formatViDate(readerSnapshot.data.publishedAt)}`
                      : ""}
                    {readerSnapshot.data.author
                      ? ` · ${t("topics.by_author")} ${readerSnapshot.data.author}`
                      : ""}
                  </p>
                  <a
                    href={safeHttpUrl(readerSnapshot.data.url)}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="break-all text-xs text-primary hover:underline"
                  >
                    {readerSnapshot.data.url}
                  </a>
                </div>
                <div className="whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 text-sm leading-relaxed">
                  {readerSnapshot.data.text}
                </div>
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReaderRef(null)}>
              {t("topics.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("topics.share_title")}</DialogTitle>
            <DialogDescription>{t("topics.share_desc")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-3 overflow-auto pr-1">
            <Alert>
              <AlertDescription>{t("topics.share_warning")}</AlertDescription>
            </Alert>
            {(shareableUsers.data ?? []).filter((u) => u.id !== topic.ownerId)
              .length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("topics.share_empty_users")}
              </p>
            ) : (
              (shareableUsers.data ?? [])
                .filter((u) => u.id !== topic.ownerId)
                .map((u) => (
                  <label
                    key={u.id}
                    className="flex cursor-pointer items-center gap-3 rounded-md border p-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={shareIds.includes(u.id)}
                      onChange={(e) =>
                        setShareIds((prev) =>
                          e.target.checked
                            ? [...prev, u.id]
                            : prev.filter((x) => x !== u.id),
                        )
                      }
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">{u.name}</span>
                    </span>
                  </label>
                ))
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShareOpen(false)}>
              {t("topics.cancel")}
            </Button>
            <ActionButton
              loading={setShares.isPending}
              onClick={() =>
                setShares.mutate({ id: topicId, user_ids: shareIds })
              }
            >
              {t("topics.share_save")}
            </ActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={queriesOpen} onOpenChange={setQueriesOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("topics.edit_queries")}</DialogTitle>
            <DialogDescription>{t("topics.queries_help")}</DialogDescription>
          </DialogHeader>
          <Textarea
            value={queriesText}
            onChange={(e) => setQueriesText(e.target.value)}
            rows={10}
            className="font-mono text-sm"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setQueriesOpen(false)}>
              {t("topics.cancel")}
            </Button>
            <ActionButton
              loading={update.isPending}
              onClick={() => {
                const queries = queriesText
                  .split("\n")
                  .map((x) => x.trim())
                  .filter(Boolean);
                update.mutate(
                  { id: topicId, queries },
                  { onSuccess: () => setQueriesOpen(false) },
                );
              }}
            >
              {t("topics.save")}
            </ActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("topics.delete_confirm")}</DialogTitle>
            <DialogDescription>{t("topics.delete_desc")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              {t("topics.cancel")}
            </Button>
            <ActionButton
              variant="destructive"
              loading={remove.isPending}
              onClick={() => remove.mutate({ id: topicId })}
            >
              {t("topics.delete")}
            </ActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
