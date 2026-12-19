"use client";

import Link from "next/link";
import { useTranslation } from "@/lib/i18n/client";
import { ExternalLink } from "lucide-react";

export default function BookmarkSavedToast({
  bookmarkId,
}: {
  bookmarkId: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1">
      {t("toasts.bookmarks.saved_again")}
      <Link
        className="flex underline-offset-4 hover:underline"
        href={`/dashboard/preview/${bookmarkId}`}
      >
        {t("toasts.bookmarks.open")} <ExternalLink className="ml-1 size-4" />
      </Link>
    </div>
  );
}
