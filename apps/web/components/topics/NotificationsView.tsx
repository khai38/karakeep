"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bell, BellRing, CheckCheck } from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { CardHeading } from "@/components/topics/CardHeading";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { formatViDateTime } from "./utils";

export function NotificationsView() {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useQuery(
    trpc.notifications.list.queryOptions(
      { unread_only: unreadOnly, limit: 100 },
      { refetchInterval: 30000 },
    ),
  );
  const markRead = useMutation(
    trpc.notifications.markRead.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.notifications.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.notifications.unreadCount.pathFilter(),
        );
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const markAll = useMutation(
    trpc.notifications.markAllRead.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.notifications.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.notifications.unreadCount.pathFilter(),
        );
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  const describe = (n: NonNullable<typeof list.data>[number]) => {
    const p = (n.payload ?? {}) as Record<string, unknown>;
    if (n.kind === "budget_alert") {
      return t("notifications.budget_message", {
        month: String(p.month ?? ""),
        percent: String(p.percent ?? ""),
        level: String(p.level ?? ""),
      });
    }
    if (typeof p.related_count === "number") {
      return `${t("notifications.kind_related")} · ${t("notifications.related_new", { count: p.related_count })}`;
    }
    if (n.kind === "new_points" || typeof p.new_count === "number") {
      const count = typeof p.new_count === "number" ? p.new_count : 0;
      return `${t(`notifications.kind_${n.kind}`)} · ${t("notifications.scan_new", { count })}`;
    }
    return t(`notifications.kind_${n.kind}`);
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
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("notifications.title")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("notifications.subtitle")}
            </p>
          </div>
          <ActionButton
            size="sm"
            variant="outline"
            loading={markAll.isPending}
            disabled={(list.data?.length ?? 0) === 0}
            onClick={() => markAll.mutate()}
          >
            <CheckCheck className="mr-2 h-4 w-4" />
            {t("notifications.mark_all_read")}
          </ActionButton>
        </div>
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />
          {t("notifications.unread_only")}
        </label>
      </div>

      {list.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : null}

      {list.isError ? (
        <p className="text-sm text-destructive">{list.error.message}</p>
      ) : null}

      {list.data && list.data.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
            <Bell className="h-8 w-8" />
            <p className="text-sm">{t("notifications.empty")}</p>
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-3">
        {(list.data ?? []).map((n) => {
          const unread = !n.readAt;
          return (
            <Card
              key={n.id}
              className={unread ? "border-primary/40" : undefined}
            >
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {unread ? (
                      <BellRing className="h-4 w-4 text-primary" />
                    ) : (
                      <Bell className="h-4 w-4 text-muted-foreground" />
                    )}
                    <CardHeading className="text-sm font-semibold">
                      {t(`notifications.kind_${n.kind}`)}
                    </CardHeading>
                    {unread ? (
                      <Badge variant="default">
                        {t("notifications.unread")}
                      </Badge>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {formatViDateTime(n.createdAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {n.topicId ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/dashboard/topics/${n.topicId}`}>
                          {t("notifications.open_topic")}
                        </Link>
                      </Button>
                    ) : (n.payload as Record<string, unknown>)
                        ?.saved_source_id ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          href={`/dashboard/library/${String((n.payload as Record<string, unknown>).saved_source_id)}`}
                        >
                          {t("notifications.open_source")}
                        </Link>
                      </Button>
                    ) : (n.payload as Record<string, unknown>)?.bookmark_id ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          href={`/dashboard/preview/${encodeURIComponent(String((n.payload as Record<string, unknown>).bookmark_id))}`}
                        >
                          {t("notifications.open_bookmark")}
                        </Link>
                      </Button>
                    ) : null}
                    {unread ? (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        loading={
                          markRead.isPending && markRead.variables?.id === n.id
                        }
                        onClick={() =>
                          markRead.mutate({ id: n.id, read: true })
                        }
                      >
                        {t("notifications.mark_read")}
                      </ActionButton>
                    ) : null}
                  </div>
                </div>
                <CardDescription className="break-words text-sm text-foreground">
                  {describe(n)}
                </CardDescription>
              </CardHeader>
              {n.topicId ? (
                <CardContent className="pt-0 text-xs text-muted-foreground">
                  {typeof (n.payload as Record<string, unknown>)
                    ?.topic_title === "string"
                    ? String((n.payload as Record<string, unknown>).topic_title)
                    : ""}
                </CardContent>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
