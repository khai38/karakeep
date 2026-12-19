"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Save } from "lucide-react";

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
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { safeHttpUrl } from "@/lib/safeUrl";

import { useTRPC } from "@karakeep/shared-react/trpc";

import AuthorLine from "./AuthorLine";
import { formatViDate, formatViDateTime } from "../topics/utils";

export function CommunitySourceView({ savedId }: { savedId: number }) {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const detail = useQuery(
    trpc.community.getSource.queryOptions({ id: savedId }),
  );
  const [savePrivate, setSavePrivate] = React.useState(false);
  const saveCopy = useMutation(
    trpc.community.saveSource.mutationOptions({
      onSuccess: () => {
        toast({ description: t("community.source_saved") });
        void queryClient.invalidateQueries();
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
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
            : t("community.source_not_found")}
        </p>
        <Button variant="outline" asChild>
          <Link href="/dashboard/community">{t("community.back")}</Link>
        </Button>
      </div>
    );
  }
  const d = detail.data;
  const snap = d.snapshot;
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
            {snap.title}
          </h1>
          <Badge variant="secondary">{t("community.badge_community")}</Badge>
        </div>
        <AuthorLine author={d.owner} createdAt={d.createdAt} />
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{snap.domain}</span>
          {snap.publishedAt ? (
            <span>· {formatViDate(snap.publishedAt)}</span>
          ) : null}
          <span>· {formatViDateTime(snap.fetchedAt)}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <a
              href={safeHttpUrl(snap.url)}
              target="_blank"
              rel="noreferrer noopener"
            >
              <ExternalLink className="mr-2 h-4 w-4" />
              {t("community.read_source")}
            </a>
          </Button>
          {d.isOwner ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={`/dashboard/library/${d.id}`}>
                {t("community.open_in_library")}
              </Link>
            </Button>
          ) : (
            <>
              <ActionButton
                size="sm"
                loading={saveCopy.isPending}
                onClick={() =>
                  saveCopy.mutate({
                    id: d.id,
                    visibility: savePrivate ? "private" : "community",
                  })
                }
              >
                <Save className="mr-2 h-4 w-4" />
                {t("community.save_source")}
              </ActionButton>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={savePrivate}
                  onChange={(e) => setSavePrivate(e.target.checked)}
                />
                {t("community.save_source_private")}
              </label>
            </>
          )}
        </div>
      </div>

      {!d.isOwner ? (
        <Alert>
          <AlertDescription>
            {t("community.read_only_community")}
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardDescription className="font-medium text-foreground">
            {t("topics.snapshot_version", { version: snap.version })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {snap.text}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
