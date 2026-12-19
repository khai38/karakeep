"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

export function TopicQuickSwitcher() {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() === "k" &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey
      ) {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handle = window.setTimeout(() => setDebounced(query.trim()), 250);
    return () => window.clearTimeout(handle);
  }, [query, open]);

  const search = useQuery(
    trpc.topics.search.queryOptions(
      { q: debounced, type: "all", limit: 15 },
      { enabled: open && debounced.length > 0 },
    ),
  );

  const go = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="fixed bottom-4 right-4 z-40 shadow-md"
        onClick={() => setOpen(true)}
        aria-label={t("topics.quick_switch")}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search className="mr-2 h-4 w-4" />
        <span className="hidden sm:inline">{t("topics.quick_switch")}</span>
        <kbd className="ml-2 hidden rounded border px-1 text-[10px] text-muted-foreground sm:inline">
          Ctrl K
        </kbd>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("topics.quick_switch")}</DialogTitle>
            <DialogDescription>
              {t("topics.quick_switch_desc")}
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("topics.search_placeholder")}
            aria-label={t("topics.search")}
            maxLength={300}
          />
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {debounced.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("topics.quick_switch_hint")}
              </p>
            ) : search.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : search.data && search.data.length > 0 ? (
              search.data.map((hit) => {
                const href = hit.savedSourceId
                  ? `/dashboard/library/${hit.savedSourceId}`
                  : hit.topicId
                    ? `/dashboard/topics/${hit.topicId}`
                    : null;
                return (
                  <button
                    key={`${hit.type}-${hit.id}-${hit.topicId ?? ""}`}
                    type="button"
                    disabled={!href}
                    onClick={() => href && go(href)}
                    className="block w-full rounded-md border p-2 text-left text-sm hover:bg-muted disabled:cursor-default disabled:opacity-70"
                  >
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="rounded border px-1 text-[10px] uppercase text-muted-foreground">
                        {t(`topics.search_type_${hit.type}`, {
                          defaultValue: hit.type,
                        })}
                      </span>
                      {hit.title}
                    </span>
                    <span className="mt-1 line-clamp-1 block text-xs text-muted-foreground">
                      {hit.snippet}
                    </span>
                  </button>
                );
              })
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("topics.search_empty")}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
