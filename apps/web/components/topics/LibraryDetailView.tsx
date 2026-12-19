"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, Globe, Lock, Save, Trash2 } from "lucide-react";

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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { safeHttpUrl } from "@/lib/safeUrl";

import { downloadText, formatViDateTime } from "./utils";

interface Annotation {
  id: number;
  kind: string;
  body: string;
  quote: string | null;
  charStart: number | null;
  charEnd: number | null;
}

function HighlightedText({
  text,
  highlights,
}: {
  text: string;
  highlights: Annotation[];
}) {
  const ranges = highlights
    .filter(
      (a) =>
        a.charStart != null && a.charEnd != null && a.charEnd > a.charStart,
    )
    .map((a) => ({
      start: a.charStart!,
      end: Math.min(a.charEnd!, text.length),
      id: a.id,
      quote: a.quote ?? "",
    }))
    .sort((a, b) => a.start - b.start);
  if (ranges.length === 0) return <>{text}</>;
  const segments: { start: number; end: number; ids: number[] }[] = [];
  const bounds = new Set<number>([0, text.length]);
  for (const r of ranges) {
    bounds.add(Math.max(0, Math.min(text.length, r.start)));
    bounds.add(Math.max(0, Math.min(text.length, r.end)));
  }
  const sorted = [...bounds].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (end <= start) continue;
    const ids = ranges
      .filter((r) => r.start <= start && r.end >= end)
      .map((r) => r.id);
    segments.push({ start, end, ids });
  }
  return (
    <>
      {segments.map((seg) =>
        seg.ids.length > 0 ? (
          <mark
            key={seg.start}
            className="rounded-sm bg-yellow-200/70 px-0.5 text-foreground dark:bg-yellow-500/30"
          >
            {text.slice(seg.start, seg.end)}
          </mark>
        ) : (
          <React.Fragment key={seg.start}>
            {text.slice(seg.start, seg.end)}
          </React.Fragment>
        ),
      )}
    </>
  );
}

export function LibraryDetailView({ savedId }: { savedId: number }) {
  const { t, i18n } = useTranslation();
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const textRef = useRef<HTMLDivElement>(null);

  const [selection, setSelection] = useState<{
    start: number;
    end: number;
    quote: string;
  } | null>(null);
  const [highlightNote, setHighlightNote] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editBody, setEditBody] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);

  const detail = useQuery(trpc.library.getSaved.queryOptions({ id: savedId }));
  const updateSaved = useMutation(
    trpc.library.updateSaved.mutationOptions({
      onSuccess: () => {
        toast({ description: t("library.note_saved") });
        queryClient.invalidateQueries(trpc.library.getSaved.pathFilter());
        queryClient.invalidateQueries(trpc.library.listSaved.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const createAnnotation = useMutation(
    trpc.library.createAnnotation.mutationOptions({
      onSuccess: () => {
        setNoteBody("");
        setHighlightNote("");
        setSelection(null);
        window.getSelection()?.removeAllRanges();
        queryClient.invalidateQueries(trpc.library.getSaved.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const updateAnnotation = useMutation(
    trpc.library.updateAnnotation.mutationOptions({
      onSuccess: () => {
        setEditingId(null);
        queryClient.invalidateQueries(trpc.library.getSaved.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const deleteAnnotation = useMutation(
    trpc.library.deleteAnnotation.mutationOptions({
      onSuccess: () => {
        toast({ description: t("library.annotation_deleted") });
        queryClient.invalidateQueries(trpc.library.getSaved.pathFilter());
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const setVisibility = useMutation(
    trpc.library.setSavedVisibility.mutationOptions({
      onSuccess: () => {
        toast({ description: t("community.updated") });
        queryClient.invalidateQueries(trpc.library.getSaved.pathFilter());
        queryClient.invalidateQueries(trpc.library.listSaved.pathFilter());
        void queryClient.invalidateQueries();
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const saveCopy = useMutation(
    trpc.library.saveCopy.mutationOptions({
      onSuccess: (res) => {
        toast({ description: t("community.source_saved") });
        queryClient.invalidateQueries(trpc.library.listSaved.pathFilter());
        void queryClient.invalidateQueries();
        router.push(`/dashboard/library/${res.saved.id}`);
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );
  const deleteSaved = useMutation(
    trpc.library.deleteSaved.mutationOptions({
      onSuccess: () => {
        toast({ description: t("library.deleted") });
        queryClient.invalidateQueries(trpc.library.listSaved.pathFilter());
        router.push("/dashboard/library");
      },
      onError: (err) =>
        toast({ description: err.message, variant: "destructive" }),
    }),
  );

  const annotations = detail.data?.annotations ?? [];
  const highlights = useMemo(
    () => annotations.filter((a) => a.kind === "highlight"),
    [annotations],
  );

  const handleSelection = () => {
    const container = textRef.current;
    const sel = window.getSelection();
    if (
      !container ||
      !sel ||
      sel.isCollapsed ||
      !sel.anchorNode ||
      !sel.focusNode
    ) {
      setSelection(null);
      return;
    }
    if (
      !container.contains(sel.anchorNode) ||
      !container.contains(sel.focusNode)
    ) {
      setSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const pre = document.createRange();
    pre.selectNodeContents(container);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const quote = range.toString();
    if (!quote.trim()) {
      setSelection(null);
      return;
    }
    setSelection({ start, end: start + quote.length, quote });
  };

  if (detail.isLoading) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4">
        <Alert variant="destructive">
          <AlertDescription>
            {detail.error?.message ?? t("library.not_found")}
          </AlertDescription>
        </Alert>
        <Button variant="outline" asChild>
          <Link href="/dashboard/library">{t("library.back")}</Link>
        </Button>
      </div>
    );
  }

  const d = detail.data;
  const snap = d.snapshot;
  const isOwner = d.isOwner;

  const exportSaved = async (format: "md" | "json") => {
    try {
      const result = await queryClient.fetchQuery(
        trpc.library.exportSaved.queryOptions({ id: d.id, format }),
      );
      downloadText(result.filename, result.contentType, result.body);
    } catch (err) {
      toast({
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <div className="space-y-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/dashboard/library">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("library.back")}
          </Link>
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="break-words text-2xl font-semibold tracking-tight">
              {snap.title}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge
                variant={d.visibility === "private" ? "outline" : "secondary"}
              >
                {d.visibility === "private"
                  ? t("community.badge_private")
                  : d.visibility === "community"
                    ? t("community.badge_community")
                    : t("community.badge_shared")}
              </Badge>
              {!isOwner ? (
                <span>
                  {t("community.saved_by_author", {
                    name: d.owner?.name ?? "",
                  })}
                </span>
              ) : null}
              <span>{snap.domain}</span>
              <span>
                {t("topics.snapshot_version", { version: snap.version })}
              </span>
              <span>
                {t("topics.fetched_at")} {formatViDateTime(snap.fetchedAt)}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void exportSaved("md")}
            >
              <Download className="mr-2 h-4 w-4" />
              {t("library.export_md")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void exportSaved("json")}
            >
              <Download className="mr-2 h-4 w-4" />
              {t("library.export_json", { defaultValue: "JSON" })}
            </Button>
            {isOwner ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={setVisibility.isPending}
                  onClick={() =>
                    setVisibility.mutate({
                      id: d.id,
                      visibility:
                        d.visibility === "community" ? "private" : "community",
                    })
                  }
                >
                  {d.visibility === "community" ? (
                    <Lock className="mr-2 h-4 w-4" />
                  ) : (
                    <Globe className="mr-2 h-4 w-4" />
                  )}
                  {d.visibility === "community"
                    ? t("community.toggle_to_private")
                    : t("community.toggle_to_community")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t("library.delete_source")}
                </Button>
              </>
            ) : (
              <ActionButton
                size="sm"
                loading={saveCopy.isPending}
                onClick={() => saveCopy.mutate({ id: d.id })}
              >
                <Save className="mr-2 h-4 w-4" />
                {t("community.save_source")}
              </ActionButton>
            )}
          </div>
        </div>
        {!isOwner ? (
          <Alert>
            <AlertDescription>
              {t("community.read_only_community")}
            </AlertDescription>
          </Alert>
        ) : null}
      </div>

      <RelatedNewsSection subjectKind="saved_source" subjectId={savedId} />

      <Card>
        <CardHeader>
          <CardHeading className="text-base">
            {t("library.saved_note")}
          </CardHeading>
          {snap.author ? (
            <CardDescription>
              {t("topics.by_author")}: {snap.author}
            </CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-2">
          {isOwner ? (
            <>
              <Textarea
                value={noteDraft !== "" ? noteDraft : d.note}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder={t("library.note_placeholder")}
                rows={3}
                maxLength={5000}
              />
              <ActionButton
                size="sm"
                loading={updateSaved.isPending}
                onClick={() => {
                  updateSaved.mutate(
                    { id: d.id, note: noteDraft !== "" ? noteDraft : d.note },
                    { onSuccess: () => setNoteDraft("") },
                  );
                }}
              >
                <Save className="mr-2 h-4 w-4" />
                {t("library.save_note")}
              </ActionButton>
            </>
          ) : d.note ? (
            <p className="whitespace-pre-wrap text-sm">{d.note}</p>
          ) : (
            <p className="text-sm text-muted-foreground">—</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardHeading className="text-base">
                {t("library.snapshot")}
              </CardHeading>
              <CardDescription>
                {new Intl.NumberFormat(i18n.language || "vi").format(
                  snap.text.length,
                )}{" "}
                · {snap.url}
              </CardDescription>
            </div>
            <Button size="sm" variant="outline" asChild>
              <a
                href={safeHttpUrl(snap.url)}
                target="_blank"
                rel="noreferrer noopener"
              >
                {t("library.article_original")}
              </a>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {isOwner ? (
            <p className="text-xs text-muted-foreground">
              {t("library.highlight_hint")}
            </p>
          ) : null}
          <div
            ref={textRef}
            role="textbox"
            aria-readonly="true"
            aria-multiline="true"
            aria-label={t("library.article_original")}
            tabIndex={isOwner ? 0 : undefined}
            onMouseUp={isOwner ? handleSelection : undefined}
            onKeyUp={isOwner ? handleSelection : undefined}
            className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 text-sm leading-relaxed"
          >
            <HighlightedText text={snap.text} highlights={highlights} />
          </div>
          {isOwner && selection ? (
            <div className="space-y-2 rounded-md border p-3">
              <p className="text-xs font-medium text-muted-foreground">
                {t("library.selection")}
              </p>
              <blockquote className="border-l-2 pl-2 text-sm italic">
                {selection.quote.slice(0, 600)}
              </blockquote>
              <Textarea
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
                placeholder={t("library.highlight_note_placeholder")}
                rows={2}
                maxLength={10000}
              />
              <ActionButton
                size="sm"
                loading={createAnnotation.isPending}
                onClick={() =>
                  createAnnotation.mutate({
                    saved_source_id: d.id,
                    document_id: d.documentId,
                    snapshot_id: d.snapshotId,
                    kind: "highlight",
                    body: highlightNote,
                    quote: selection.quote,
                    char_start: selection.start,
                    char_end: selection.end,
                  })
                }
              >
                {t("library.create_highlight")}
              </ActionButton>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardHeading className="text-base">
            {t("library.annotations")}
          </CardHeading>
        </CardHeader>
        <CardContent className="space-y-4">
          {isOwner ? (
            <div className="space-y-2 rounded-md border p-3">
              <p className="text-sm font-medium">{t("library.add_note")}</p>
              <Textarea
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder={t("library.note_body_placeholder")}
                rows={2}
                maxLength={10000}
              />
              <ActionButton
                size="sm"
                loading={createAnnotation.isPending}
                disabled={!noteBody.trim()}
                onClick={() =>
                  createAnnotation.mutate({
                    saved_source_id: d.id,
                    document_id: d.documentId,
                    snapshot_id: d.snapshotId,
                    kind: "note",
                    body: noteBody,
                  })
                }
              >
                {t("library.add_note_submit")}
              </ActionButton>
            </div>
          ) : null}
          {annotations.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            annotations.map((a) => (
              <div key={a.id} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge
                      variant={a.kind === "highlight" ? "default" : "secondary"}
                    >
                      {a.kind === "highlight"
                        ? t("library.highlight")
                        : t("library.note")}
                    </Badge>
                    <span>
                      {formatViDateTime(
                        (a as { createdAt?: Date | string }).createdAt,
                      )}
                    </span>
                  </div>
                  {isOwner ? (
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(a.id);
                          setEditBody(a.body);
                        }}
                      >
                        {t("library.edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (
                            window.confirm(
                              t("library.annotation_delete_confirm"),
                            )
                          ) {
                            deleteAnnotation.mutate({ id: a.id });
                          }
                        }}
                      >
                        {t("library.delete_annotation")}
                      </Button>
                    </div>
                  ) : null}
                </div>
                {a.kind === "highlight" && a.quote ? (
                  <blockquote className="border-l-2 pl-2 text-sm italic">
                    {a.quote}
                  </blockquote>
                ) : null}
                {editingId === a.id ? (
                  <div className="space-y-2">
                    <Textarea
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      rows={2}
                      maxLength={10000}
                    />
                    <div className="flex gap-2">
                      <ActionButton
                        size="sm"
                        loading={updateAnnotation.isPending}
                        onClick={() =>
                          updateAnnotation.mutate({ id: a.id, body: editBody })
                        }
                      >
                        {t("library.save")}
                      </ActionButton>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditingId(null)}
                      >
                        {t("library.cancel")}
                      </Button>
                    </div>
                  </div>
                ) : a.body ? (
                  <p className="whitespace-pre-wrap text-sm">{a.body}</p>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("library.delete_confirm")}</DialogTitle>
            <DialogDescription>{t("library.delete_desc")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              {t("library.cancel")}
            </Button>
            <ActionButton
              variant="destructive"
              loading={deleteSaved.isPending}
              onClick={() => deleteSaved.mutate({ id: d.id })}
            >
              {t("library.delete_source")}
            </ActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
