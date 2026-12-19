"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Trash2 } from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import ActionConfirmingDialog from "@/components/ui/action-confirming-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { formatViDateTime } from "../topics/utils";

type Kind = "bookmark" | "topic" | "source";

function HiddenRow({
  kind,
  id,
  title,
  hiddenAt,
  hiddenReason,
  onUnhide,
  onDelete,
  unhiding,
  deleting,
}: {
  kind: Kind;
  id: string | number;
  title: string | null;
  hiddenAt: Date | string | null;
  hiddenReason: string | null;
  onUnhide: (reason: string) => void;
  onDelete: (reason: string) => void;
  unhiding: boolean;
  deleting: boolean;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b py-3 last:border-b-0">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="break-words text-sm font-medium">
          {title || `${kind} ${id}`}
        </div>
        <div className="text-xs text-muted-foreground">
          {kind} #{id} · {formatViDateTime(hiddenAt)}
          {hiddenReason ? ` · ${hiddenReason}` : ""}
        </div>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("community.reason_placeholder")}
          className="h-8 max-w-sm"
          aria-label={t("community.reason")}
        />
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={unhiding || deleting}
          onClick={() => onUnhide(reason)}
        >
          <Eye className="mr-1 h-4 w-4" />
          {t("community.unhide")}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={unhiding || deleting}
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 className="mr-1 h-4 w-4" />
          {t("community.delete_forever")}
        </Button>
      </div>
      <ActionConfirmingDialog
        open={confirmDelete}
        setOpen={setConfirmDelete}
        title={t("community.delete_confirm_title")}
        description={<p>{t("community.delete_confirm_desc")}</p>}
        actionButton={() => (
          <ActionButton
            type="button"
            variant="destructive"
            loading={deleting}
            onClick={() => {
              onDelete(reason);
              setConfirmDelete(false);
            }}
          >
            {t("community.delete_forever")}
          </ActionButton>
        )}
      />
    </div>
  );
}

export function CommunityModerationView() {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const list = useQuery(trpc.community.adminModerationList.queryOptions());

  const invalidate = () => {
    queryClient.invalidateQueries(
      trpc.community.adminModerationList.pathFilter(),
    );
    void queryClient.invalidateQueries();
  };
  const setHidden = useMutation(
    trpc.community.adminSetHidden.mutationOptions({
      onSuccess: () => {
        toast({ description: t("community.hidden_ok") });
        invalidate();
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const remove = useMutation(
    trpc.community.adminDelete.mutationOptions({
      onSuccess: () => {
        toast({ description: t("community.hidden_ok") });
        invalidate();
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  if (list.isLoading) {
    return <Skeleton className="h-40 w-full" />;
  }
  if (list.isError) {
    return <p className="text-sm text-destructive">{list.error.message}</p>;
  }
  const data = list.data;
  const empty =
    !data ||
    (data.hiddenBookmarks.length === 0 &&
      data.hiddenTopics.length === 0 &&
      data.hiddenSources.length === 0);

  return (
    <Card>
      <CardHeader>
        <CardDescription className="text-base font-medium text-foreground">
          {t("community.moderation_title")}
        </CardDescription>
        <CardDescription>{t("community.moderation_desc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {empty ? (
          <p className="text-sm text-muted-foreground">
            {t("community.no_hidden")}
          </p>
        ) : null}
        {data && data.hiddenBookmarks.length > 0 ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">
              {t("community.hidden_bookmarks")} ({data.hiddenBookmarks.length})
            </h3>
            {data.hiddenBookmarks.map((b) => (
              <HiddenRow
                key={`bookmark-${b.id}`}
                kind="bookmark"
                id={b.id}
                title={b.title ?? null}
                hiddenAt={b.hiddenAt}
                hiddenReason={b.hiddenReason}
                unhiding={setHidden.isPending}
                deleting={remove.isPending}
                onUnhide={(reason) =>
                  setHidden.mutate({
                    kind: "bookmark",
                    id: b.id,
                    hidden: false,
                    reason: reason || undefined,
                  })
                }
                onDelete={(reason) =>
                  remove.mutate({
                    kind: "bookmark",
                    id: b.id,
                    reason: reason || undefined,
                  })
                }
              />
            ))}
          </section>
        ) : null}
        {data && data.hiddenTopics.length > 0 ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">
              {t("community.hidden_topics")} ({data.hiddenTopics.length})
            </h3>
            {data.hiddenTopics.map((topic) => (
              <HiddenRow
                key={`topic-${topic.id}`}
                kind="topic"
                id={topic.id}
                title={topic.title}
                hiddenAt={topic.hiddenAt}
                hiddenReason={topic.hiddenReason}
                unhiding={setHidden.isPending}
                deleting={remove.isPending}
                onUnhide={(reason) =>
                  setHidden.mutate({
                    kind: "topic",
                    id: topic.id,
                    hidden: false,
                    reason: reason || undefined,
                  })
                }
                onDelete={(reason) =>
                  remove.mutate({
                    kind: "topic",
                    id: topic.id,
                    reason: reason || undefined,
                  })
                }
              />
            ))}
          </section>
        ) : null}
        {data && data.hiddenSources.length > 0 ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">
              {t("community.hidden_sources")} ({data.hiddenSources.length})
            </h3>
            {data.hiddenSources.map((s) => (
              <HiddenRow
                key={`source-${s.id}`}
                kind="source"
                id={s.id}
                title={s.title}
                hiddenAt={s.hiddenAt}
                hiddenReason={s.hiddenReason}
                unhiding={setHidden.isPending}
                deleting={remove.isPending}
                onUnhide={(reason) =>
                  setHidden.mutate({
                    kind: "source",
                    id: s.id,
                    hidden: false,
                    reason: reason || undefined,
                  })
                }
                onDelete={(reason) =>
                  remove.mutate({
                    kind: "source",
                    id: s.id,
                    reason: reason || undefined,
                  })
                }
              />
            ))}
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
