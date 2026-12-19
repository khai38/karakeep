"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ExternalLink,
  FileText,
  Globe,
  Newspaper,
  Plus,
  Search,
} from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTranslation } from "@/lib/i18n/client";
import { safeHttpUrl } from "@/lib/safeUrl";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { getBookmarkDisplayTitle } from "@karakeep/shared/utils/bookmarkUtils";

import AuthorLine from "./AuthorLine";
import { formatViDate, STATUS_VARIANT } from "../topics/utils";

type Kind = "all" | "bookmark" | "topic" | "source";

export function CommunityFeedView() {
  const { t } = useTranslation();
  const tt = t as unknown as (k: string, o?: Record<string, unknown>) => string;
  const trpc = useTRPC();
  const [kind, setKind] = useState<Kind>("all");
  const [qInput, setQInput] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [sinceDays, setSinceDays] = useState<number | undefined>(undefined);
  const [applied, setApplied] = useState<{
    q?: string;
    tag?: string;
    sinceDays?: number;
  }>({});

  const feed = useInfiniteQuery(
    trpc.community.feed.infiniteQueryOptions(
      {
        kind,
        q: applied.q,
        tag: applied.tag,
        sinceDays: applied.sinceDays,
        limit: 20,
      },
      {
        initialCursor: 0,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
    ),
  );

  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  const hasFilters = Boolean(applied.q || applied.tag || applied.sinceDays);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("community.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("community.subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link href="/dashboard/topics">
              <Newspaper className="mr-2 h-4 w-4" />
              {t("topics.title")}
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/dashboard/library">
              <BookOpen className="mr-2 h-4 w-4" />
              {t("library.title")}
            </Link>
          </Button>
          <Button asChild>
            <Link href="/dashboard/topics/new">
              <Plus className="mr-2 h-4 w-4" />
              {t("topics.new")}
            </Link>
          </Button>
        </div>
      </div>

      <Tabs value={kind} onValueChange={(v) => setKind(v as Kind)}>
        <TabsList>
          <TabsTrigger value="all">{t("community.tab_all")}</TabsTrigger>
          <TabsTrigger value="bookmark">
            {t("community.tab_bookmark")}
          </TabsTrigger>
          <TabsTrigger value="topic">{t("community.tab_topic")}</TabsTrigger>
          <TabsTrigger value="source">{t("community.tab_source")}</TabsTrigger>
        </TabsList>
      </Tabs>

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({
            q: qInput.trim() || undefined,
            tag: tagInput.trim() || undefined,
            sinceDays,
          });
        }}
      >
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder={t("community.search_placeholder")}
            className="pl-9"
            aria-label={t("community.search_placeholder")}
            maxLength={200}
          />
        </div>
        <Input
          value={tagInput}
          onChange={(e) => setTagInput(e.target.value)}
          placeholder={t("community.tag_placeholder")}
          className="w-40"
          aria-label={t("community.tag_placeholder")}
          maxLength={120}
        />
        <select
          value={sinceDays ?? ""}
          onChange={(e) =>
            setSinceDays(e.target.value ? Number(e.target.value) : undefined)
          }
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          aria-label={t("community.since_label")}
        >
          <option value="">{t("community.since_all")}</option>
          <option value="1">{t("community.since_1")}</option>
          <option value="7">{t("community.since_7")}</option>
          <option value="30">{t("community.since_30")}</option>
        </select>
        <Button type="submit" variant="secondary">
          {t("community.filter")}
        </Button>
        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setQInput("");
              setTagInput("");
              setSinceDays(undefined);
              setApplied({});
            }}
          >
            {t("community.clear_filters")}
          </Button>
        ) : null}
      </form>

      {feed.isError ? (
        <p className="text-sm text-destructive">{feed.error.message}</p>
      ) : null}

      {feed.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : !feed.isLoading && items.length === 0 ? (
        <Card>
          <CardHeader>
            <CardDescription className="font-medium text-foreground">
              {t("community.empty_title")}
            </CardDescription>
            <CardDescription>{t("community.empty_desc")}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            if (item.type === "bookmark") {
              const b = item.bookmark;
              const title = getBookmarkDisplayTitle(b) ?? t("common.untitled");
              const url = b.content.type === "link" ? b.content.url : undefined;
              const description =
                b.content.type === "link" ? b.content.description : null;
              const textPreview =
                b.content.type === "text" ? b.content.text.slice(0, 240) : null;
              return (
                <Card key={`bookmark-${b.id}`}>
                  <CardHeader className="space-y-2 pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <AuthorLine
                        author={b.author ?? null}
                        createdAt={b.createdAt}
                      />
                      <Badge variant="outline" className="gap-1">
                        <FileText className="h-3 w-3" />
                        {t("community.tab_bookmark")}
                      </Badge>
                    </div>
                    <Link
                      href={`/dashboard/preview/${b.id}`}
                      className="text-base font-semibold hover:underline"
                    >
                      {title}
                    </Link>
                    {description ? (
                      <CardDescription className="line-clamp-2">
                        {description}
                      </CardDescription>
                    ) : null}
                    {textPreview ? (
                      <CardDescription className="line-clamp-3 whitespace-pre-wrap">
                        {textPreview}
                      </CardDescription>
                    ) : null}
                    {b.tags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {b.tags.slice(0, 6).map((tag) => (
                          <Badge key={tag.id} variant="secondary">
                            {tag.name}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-0 text-xs text-muted-foreground">
                    <span className="truncate">
                      {url ? new URL(url).hostname : null}
                    </span>
                    <div className="flex gap-2">
                      {url ? (
                        <Button size="sm" variant="outline" asChild>
                          <a
                            href={safeHttpUrl(url)}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            <ExternalLink className="mr-1 h-3.5 w-3.5" />
                            {t("community.read_source")}
                          </a>
                        </Button>
                      ) : null}
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/dashboard/preview/${b.id}`}>
                          {t("community.view_detail")}
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            }
            if (item.type === "topic") {
              const topic = item.topic;
              return (
                <Card key={`topic-${topic.id}`}>
                  <CardHeader className="space-y-2 pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <AuthorLine
                        author={topic.author}
                        createdAt={topic.createdAt}
                      />
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="gap-1">
                          <Globe className="h-3 w-3" />
                          {t("community.topic_eyebrow")}
                        </Badge>
                        {topic.latestScanStatus ? (
                          <Badge
                            variant={
                              STATUS_VARIANT[topic.latestScanStatus] ??
                              "outline"
                            }
                          >
                            {tt(`topics.status_${topic.latestScanStatus}`)}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    <Link
                      href={`/dashboard/community/topics/${topic.id}`}
                      className="text-base font-semibold hover:underline"
                    >
                      {topic.title}
                    </Link>
                    {topic.summary ? (
                      <CardDescription className="line-clamp-3">
                        {topic.summary}
                      </CardDescription>
                    ) : null}
                    {topic.entities.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {topic.entities.slice(0, 8).map((entity) => (
                          <Badge key={entity} variant="secondary">
                            {entity}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </CardHeader>
                  <CardContent className="flex justify-end pt-0">
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/dashboard/community/topics/${topic.id}`}>
                        {t("community.open_topic")}
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              );
            }
            const source = item.source;
            return (
              <Card key={`source-${source.id}`}>
                <CardHeader className="space-y-2 pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <AuthorLine
                      author={source.author}
                      createdAt={source.createdAt}
                    />
                    <Badge variant="outline" className="gap-1">
                      <BookOpen className="h-3 w-3" />
                      {t("community.source_eyebrow")}
                    </Badge>
                  </div>
                  <Link
                    href={`/dashboard/community/sources/${source.id}`}
                    className="text-base font-semibold hover:underline"
                  >
                    {source.title}
                  </Link>
                  <CardDescription>
                    {source.domain}
                    {source.publishedAt
                      ? ` · ${formatViDate(source.publishedAt)}`
                      : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex justify-end gap-2 pt-0">
                  <Button size="sm" variant="outline" asChild>
                    <a
                      href={safeHttpUrl(source.url)}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      <ExternalLink className="mr-1 h-3.5 w-3.5" />
                      {t("community.read_source")}
                    </a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/dashboard/community/sources/${source.id}`}>
                      {t("community.view_detail")}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {feed.hasNextPage ? (
        <div className="flex justify-center">
          <ActionButton
            ignoreDemoMode
            variant="ghost"
            loading={feed.isFetchingNextPage}
            onClick={() => feed.fetchNextPage()}
          >
            {t("community.load_more")}
          </ActionButton>
        </div>
      ) : null}
    </div>
  );
}
