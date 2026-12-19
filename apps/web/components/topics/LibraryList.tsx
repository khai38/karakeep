"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, FileText, Highlighter } from "lucide-react";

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
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { formatViDate } from "./utils";

export function LibraryList() {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const list = useQuery(trpc.library.listSaved.queryOptions({ limit: 50 }));

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <div className="space-y-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/dashboard/topics">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("topics.back")}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("library.title")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("library.subtitle")}
            </p>
          </div>
          <Button variant="outline" asChild>
            <Link href="/dashboard/topics">
              <BookOpen className="mr-2 h-4 w-4" />
              {t("topics.title")}
            </Link>
          </Button>
        </div>
      </div>

      {list.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}

      {list.isError ? (
        <p className="text-sm text-destructive">{list.error.message}</p>
      ) : null}

      {list.data && list.data.items.length === 0 ? (
        <Card>
          <CardHeader>
            <CardHeading className="text-base">
              {t("library.empty_title")}
            </CardHeading>
            <CardDescription>{t("library.empty_desc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/dashboard/topics">{t("library.empty_cta")}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-3">
        {(list.data?.items ?? []).map((item) => (
          <Card key={item.id}>
            <CardHeader className="space-y-1 pb-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge
                  variant={
                    item.visibility === "private" ? "outline" : "secondary"
                  }
                >
                  {item.visibility === "private"
                    ? t("community.badge_private")
                    : item.visibility === "community"
                      ? t("community.badge_community")
                      : t("community.badge_shared")}
                </Badge>
                <span>{item.domain}</span>
                {item.publishedAt ? (
                  <span>{formatViDate(item.publishedAt)}</span>
                ) : null}
                <span>
                  {t("library.notes_count", { count: item.annotationCount })}
                </span>
              </div>
              <CardHeading className="break-words text-base">
                <Link
                  href={`/dashboard/library/${item.id}`}
                  className="hover:underline"
                >
                  {item.title}
                </Link>
              </CardHeading>
              {item.note ? (
                <CardDescription className="line-clamp-2 break-words">
                  {item.note}
                </CardDescription>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-0">
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <FileText className="h-3.5 w-3.5" />
                <Highlighter className="h-3.5 w-3.5" />
                {item.author ? <span>{item.author}</span> : null}
              </div>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/dashboard/library/${item.id}`}>
                  {t("library.open")}
                </Link>
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
