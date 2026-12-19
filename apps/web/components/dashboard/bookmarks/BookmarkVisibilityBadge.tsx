"use client";

import { useSession } from "@/lib/auth/client";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { Globe, Lock } from "lucide-react";

import type { ZBookmark } from "@karakeep/shared/types/bookmarks";

export default function BookmarkVisibilityBadge({
  bookmark,
  className,
}: {
  bookmark: ZBookmark;
  className?: string;
}) {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const visibility = bookmark.visibility ?? "private";
  const isOtherAuthor =
    !!bookmark.author && bookmark.author.id !== session?.user?.id;
  const label =
    visibility === "community"
      ? t("community.badge_community")
      : t("community.badge_private");

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium",
        visibility === "community"
          ? "bg-primary/10 text-primary"
          : "bg-muted text-muted-foreground",
        className,
      )}
      title={
        isOtherAuthor && bookmark.author
          ? t("community.author_by", {
              name: bookmark.author.name ?? t("common.untitled"),
            })
          : label
      }
    >
      {visibility === "community" ? (
        <Globe aria-hidden className="size-3" />
      ) : (
        <Lock aria-hidden className="size-3" />
      )}
      <span>
        {label}
        {isOtherAuthor && bookmark.author?.name
          ? ` · ${bookmark.author.name}`
          : ""}
      </span>
    </span>
  );
}
