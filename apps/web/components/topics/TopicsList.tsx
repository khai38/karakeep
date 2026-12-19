"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Bell, Globe, Lock, Plus, Search, Users } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { CardHeading } from "@/components/topics/CardHeading";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { safeHttpUrl } from "@/lib/safeUrl";

import { formatViDateTime, STATUS_VARIANT } from "./utils";

type SearchType = "all" | "topic" | "document" | "summary" | "annotation";

export function TopicsList() {
  const { t } = useTranslation();
  const tt = t as unknown as (k: string, o?: Record<string, unknown>) => string;
  const trpc = useTRPC();
  const [query, setQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [type, setType] = useState<SearchType>("all");
  const list = useQuery(trpc.topics.list.queryOptions());
  const unread = useQuery(trpc.notifications.unreadCount.queryOptions());
  const search = useQuery(
    trpc.topics.search.queryOptions(
      { q: searchTerm, type, limit: 30 },
      { enabled: searchTerm.trim().length > 0 },
    ),
  );

  const statusLabel = (status: string | null | undefined) =>
    status ? tt(`topics.status_${status}`) : t("topics.no_scan");

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("topics.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("topics.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            asChild
            aria-label={
              unread.data && unread.data.count > 0
                ? `${t("notifications.title")} (${unread.data.count})`
                : t("notifications.title")
            }
          >
            <Link href="/dashboard/notifications" className="relative">
              <Bell className="h-4 w-4" />
              {unread.data && unread.data.count > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] text-destructive-foreground">
                  {unread.data.count}
                </span>
              ) : null}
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

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearchTerm(query.trim());
        }}
      >
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("topics.search_placeholder")}
            className="pl-9"
            aria-label={t("topics.search")}
          />
        </div>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as SearchType)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          aria-label={t("topics.search")}
        >
          <option value="all">{t("topics.all")}</option>
          <option value="topic">{t("topics.title")}</option>
          <option value="document">{t("topics.documents")}</option>
          <option value="summary">{t("topics.summary_title")}</option>
          <option value="annotation">{t("library.annotations")}</option>
        </select>
        <Button type="submit" variant="secondary">
          {t("topics.search")}
        </Button>
      </form>

      {searchTerm ? (
        <Card>
          <CardHeader>
            <CardHeading className="text-base">
              {t("topics.search_results")}
            </CardHeading>
            <CardDescription>{searchTerm}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {search.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : search.data && search.data.length > 0 ? (
              search.data.map((hit) => (
                <div
                  key={`${hit.type}-${hit.id}-${hit.topicId}`}
                  className="rounded-md border p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                      {t(`topics.search_type_${hit.type}`, {
                        defaultValue: hit.type,
                      })}
                    </Badge>
                    {hit.savedSourceId ? (
                      <Link
                        href={`/dashboard/library/${hit.savedSourceId}`}
                        className="font-medium hover:underline"
                      >
                        {hit.title}
                      </Link>
                    ) : hit.topicId ? (
                      <Link
                        href={`/dashboard/topics/${hit.topicId}`}
                        className="font-medium hover:underline"
                      >
                        {hit.title}
                      </Link>
                    ) : (
                      <span className="font-medium">{hit.title}</span>
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {hit.snippet}
                  </p>
                  {hit.url ? (
                    <a
                      href={safeHttpUrl(hit.url)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-xs text-primary hover:underline"
                    >
                      {hit.domain} · {hit.url}
                    </a>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("topics.search_empty")}
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      {list.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : !list.data || list.data.length === 0 ? (
        <Card>
          <CardHeader>
            <CardHeading>{t("topics.empty_title")}</CardHeading>
            <CardDescription>{t("topics.empty_desc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>{t("topics.onboarding_1")}</li>
              <li>{t("topics.onboarding_2")}</li>
              <li>{t("topics.onboarding_3")}</li>
              <li>{t("topics.onboarding_4")}</li>
            </ol>
            <p className="text-xs text-muted-foreground">
              {t("topics.onboarding_budget")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link href="/dashboard/topics/new">
                  <Plus className="mr-2 h-4 w-4" />
                  {t("topics.empty_cta")}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/dashboard/community">
                  {t("topics.onboarding_community")}
                </Link>
              </Button>
              <Button asChild variant="ghost">
                <Link href="/source">{t("topics.onboarding_help")}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.data.map((topic) => (
            <Card key={topic.id} className="flex flex-col">
              <CardHeader className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CardHeading className="text-base">
                    <Link
                      href={`/dashboard/topics/${topic.id}`}
                      className="hover:underline"
                    >
                      {topic.title}
                    </Link>
                  </CardHeading>
                  <Badge variant={topic.isOwner ? "secondary" : "outline"}>
                    {topic.isOwner ? t("topics.mine") : t("topics.shared")}
                  </Badge>
                  {topic.newCount > 0 ? (
                    <Badge variant="default">
                      {t("topics.new_count", { count: topic.newCount })}
                    </Badge>
                  ) : null}
                  {topic.visibility === "community" &&
                  !topic.communityHiddenAt ? (
                    <Badge variant="outline" className="gap-1">
                      <Globe className="h-3 w-3" />
                      {t("community.badge_community")}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="gap-1">
                      <Lock className="h-3 w-3" />
                      {t("community.badge_private")}
                    </Badge>
                  )}
                </div>
                <CardDescription className="line-clamp-2">
                  {(topic.brief as { summary?: string })?.summary ?? ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="mt-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge
                  variant={
                    STATUS_VARIANT[topic.lastScanStatus ?? ""] ?? "outline"
                  }
                >
                  {statusLabel(topic.lastScanStatus)}
                </Badge>
                <Badge variant="outline">
                  {topic.mode === "watch"
                    ? t("topics.every_hours", {
                        hours: topic.frequencyHours ?? 6,
                      })
                    : t("topics.once")}
                </Badge>
                <Badge variant="outline">
                  {tt(`topics.window_${topic.timeWindow}`)}
                </Badge>
                {!topic.isOwner && topic.ownerName ? (
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3 w-3" /> {topic.ownerName}
                  </span>
                ) : null}
                <span className="ml-auto">
                  {topic.lastScanAt
                    ? formatViDateTime(topic.lastScanAt)
                    : t("topics.no_scan")}
                </span>
                <Button variant="ghost" size="sm" asChild className="ml-auto">
                  <Link href={`/dashboard/topics/${topic.id}`}>
                    {t("topics.view")}
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
