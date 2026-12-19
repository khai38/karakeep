"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Sparkles } from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { CardHeading } from "@/components/topics/CardHeading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

interface BriefForm {
  title: string;
  summary: string;
  entities: string;
  queries: string;
  exclude_terms: string;
}

export function NewTopicView() {
  const { t } = useTranslation();
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const bookmarkId = searchParams.get("bookmarkId");
  const prefilledRef = useRef(false);
  const [prefilledFromBookmark, setPrefilledFromBookmark] = useState(false);
  const [rawInput, setRawInput] = useState("");
  const [inputFetchFailed, setInputFetchFailed] = useState(false);
  const [brief, setBrief] = useState<BriefForm | null>(null);
  const [timeWindow, setTimeWindow] = useState<"24h" | "7d" | "30d" | "all">(
    "7d",
  );
  const [mode, setMode] = useState<"once" | "watch">("once");
  const [frequency, setFrequency] = useState<"1" | "6" | "24">("6");
  const [watchDays, setWatchDays] = useState<"3" | "7" | "30">("7");
  const [shareCommunity, setShareCommunity] = useState(true);
  const [enableRelated, setEnableRelated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bookmark = useQuery(
    trpc.bookmarks.getBookmark.queryOptions(
      { bookmarkId: bookmarkId ?? "" },
      { enabled: Boolean(bookmarkId) },
    ),
  );

  useEffect(() => {
    if (prefilledRef.current || !bookmark.data) return;
    prefilledRef.current = true;
    const content = bookmark.data.content;
    const link = content.type === "link" ? content : null;
    const textContent = content.type === "text" ? content : null;
    const asset = content.type === "asset" ? content : null;
    const title = bookmark.data.title ?? link?.title ?? asset?.fileName ?? "";
    const url = link?.url ?? textContent?.sourceUrl ?? asset?.sourceUrl ?? "";
    const excerpt =
      link?.description ??
      bookmark.data.summary ??
      textContent?.text?.slice(0, 2000) ??
      asset?.content?.slice(0, 2000) ??
      "";
    const raw = [title, url, excerpt]
      .map((x) => (x ?? "").trim())
      .filter(Boolean)
      .join("\n");
    if (raw) {
      // Prefill once when the source bookmark arrives from the query cache.
      // oxlint-disable-next-line react/set-state-in-effect
      setRawInput(raw);
      setPrefilledFromBookmark(true);
    }
  }, [bookmark.data]);

  const preview = useMutation(
    trpc.topics.preview.mutationOptions({
      onSuccess: (res) => {
        setInputFetchFailed(res.input_fetch_failed);
        setBrief({
          title: res.brief.title,
          summary: res.brief.summary,
          entities: res.brief.entities.join(", "),
          queries: res.brief.queries.join("\n"),
          exclude_terms: res.brief.exclude_terms.join(", "),
        });
        setError(null);
      },
      onError: (err) => setError(err.message),
    }),
  );

  const relatedUpsert = useMutation(
    trpc.related.upsertWatch.mutationOptions({
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  const create = useMutation(
    trpc.topics.create.mutationOptions({
      onSuccess: async (res) => {
        toast({ description: t("topics.created") });
        queryClient.invalidateQueries(trpc.topics.list.pathFilter());
        if (enableRelated) {
          try {
            await relatedUpsert.mutateAsync({
              subject_kind: "topic",
              subject_id: res.topic.id,
              enabled: true,
              frequency_hours: 24,
              lookback_days: 7,
            });
          } catch (err) {
            toast({
              description:
                err instanceof Error ? err.message : t("related.watch_failed"),
              variant: "destructive",
            });
          }
        }
        queryClient.invalidateQueries(trpc.related.get.pathFilter());
        router.push(`/dashboard/topics/${res.topic.id}`);
      },
      onError: (err) => setError(err.message),
    }),
  );

  const splitList = (value: string) =>
    value
      .split(/[,\n]/)
      .map((x) => x.trim())
      .filter(Boolean);

  const handlePreview = () => {
    if (!rawInput.trim()) {
      setError(t("topics.need_raw"));
      return;
    }
    setError(null);
    preview.mutate({ raw_input: rawInput });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!brief) return;
    if (!rawInput.trim()) {
      setError(t("topics.need_raw"));
      return;
    }
    if (!brief.title.trim()) {
      setError(t("topics.need_title"));
      return;
    }
    const queries = brief.queries
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
    if (!queries.some((q) => /^(vi|en)\s*:/i.test(q))) {
      setError(t("topics.need_query"));
      return;
    }
    setError(null);
    create.mutate({
      raw_input: rawInput,
      brief: {
        title: brief.title.trim(),
        summary: brief.summary.trim(),
        entities: splitList(brief.entities),
        queries,
        exclude_terms: splitList(brief.exclude_terms),
        input_fetch_failed: inputFetchFailed,
      },
      time_window: timeWindow,
      mode,
      frequency_hours:
        mode === "watch" ? (Number(frequency) as 1 | 6 | 24) : null,
      watch_days: mode === "watch" ? (Number(watchDays) as 3 | 7 | 30) : null,
      visibility: shareCommunity ? "community" : "private",
    });
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="space-y-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/dashboard/topics">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("topics.back")}
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("topics.new_title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("topics.new_desc")}</p>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardHeading className="text-base">
            {t("topics.raw_label")}
          </CardHeading>
          <CardDescription>{t("topics.onboarding_1")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            placeholder={t("topics.raw_placeholder")}
            rows={6}
            maxLength={200_000}
            aria-label={t("topics.raw_label")}
          />
          <ActionButton
            type="button"
            loading={preview.isPending}
            onClick={handlePreview}
            disabled={!rawInput.trim()}
          >
            <Sparkles className="mr-2 h-4 w-4" />
            {preview.isPending ? t("topics.previewing") : t("topics.preview")}
          </ActionButton>
        </CardContent>
      </Card>

      {prefilledFromBookmark ? (
        <Alert>
          <AlertDescription>
            {t("related.from_bookmark_prefilled")}
          </AlertDescription>
        </Alert>
      ) : null}

      {inputFetchFailed ? (
        <Alert>
          <AlertDescription>{t("topics.input_fetch_failed")}</AlertDescription>
        </Alert>
      ) : null}

      {brief ? (
        <form onSubmit={handleSubmit}>
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topics.new_title")}
              </CardHeading>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="topic-title">{t("topics.brief_title")}</Label>
                <Input
                  id="topic-title"
                  value={brief.title}
                  onChange={(e) =>
                    setBrief({ ...brief, title: e.target.value })
                  }
                  maxLength={200}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="topic-summary">
                  {t("topics.brief_summary")}
                </Label>
                <Textarea
                  id="topic-summary"
                  value={brief.summary}
                  onChange={(e) =>
                    setBrief({ ...brief, summary: e.target.value })
                  }
                  rows={3}
                  maxLength={2000}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="topic-entities">{t("topics.entities")}</Label>
                <Input
                  id="topic-entities"
                  value={brief.entities}
                  onChange={(e) =>
                    setBrief({ ...brief, entities: e.target.value })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="topic-queries">
                  {t("topics.queries_label")}
                </Label>
                <Textarea
                  id="topic-queries"
                  value={brief.queries}
                  onChange={(e) =>
                    setBrief({ ...brief, queries: e.target.value })
                  }
                  rows={8}
                  className="font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  {t("topics.queries_help")}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="topic-exclude">
                  {t("topics.exclude_terms")}
                </Label>
                <Input
                  id="topic-exclude"
                  value={brief.exclude_terms}
                  onChange={(e) =>
                    setBrief({ ...brief, exclude_terms: e.target.value })
                  }
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>{t("topics.time_window")}</Label>
                  <Select
                    value={timeWindow}
                    onValueChange={(v) => setTimeWindow(v as typeof timeWindow)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="24h">
                        {t("topics.window_24h")}
                      </SelectItem>
                      <SelectItem value="7d">
                        {t("topics.window_7d")}
                      </SelectItem>
                      <SelectItem value="30d">
                        {t("topics.window_30d")}
                      </SelectItem>
                      <SelectItem value="all">
                        {t("topics.window_all")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>{t("topics.mode")}</Label>
                  <Select
                    value={mode}
                    onValueChange={(v) => setMode(v as typeof mode)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="once">{t("topics.once")}</SelectItem>
                      <SelectItem value="watch">{t("topics.watch")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {mode === "watch" ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>{t("topics.frequency")}</Label>
                    <Select
                      value={frequency}
                      onValueChange={(v) => setFrequency(v as typeof frequency)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">1 {t("topics.hours")}</SelectItem>
                        <SelectItem value="6">6 {t("topics.hours")}</SelectItem>
                        <SelectItem value="24">
                          24 {t("topics.hours")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>{t("topics.watch_days")}</Label>
                    <Select
                      value={watchDays}
                      onValueChange={(v) => setWatchDays(v as typeof watchDays)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="3">3 {t("topics.days")}</SelectItem>
                        <SelectItem value="7">7 {t("topics.days")}</SelectItem>
                        <SelectItem value="30">
                          30 {t("topics.days")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              ) : null}
              <div className="space-y-1 rounded-md border p-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={shareCommunity}
                    onChange={(e) => setShareCommunity(e.target.checked)}
                  />
                  {t("community.topic_sharing_default")}
                </label>
                <p className="text-xs text-muted-foreground">
                  {shareCommunity
                    ? t("community.visibility_community_desc")
                    : t("community.visibility_private_desc")}{" "}
                  {t("community.topic_raw_input_note")}
                </p>
              </div>
              <div className="space-y-1 rounded-md border p-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={enableRelated}
                    onChange={(e) => setEnableRelated(e.target.checked)}
                  />
                  {t("related.related_watch_opt")}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t("related.watch_hint")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <ActionButton type="submit" loading={create.isPending}>
                  {create.isPending
                    ? t("topics.submitting")
                    : t("topics.submit")}
                </ActionButton>
                <Button type="button" variant="outline" asChild>
                  <Link href="/dashboard/topics">{t("topics.cancel")}</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      ) : null}
    </div>
  );
}
