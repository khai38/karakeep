"use client";

import { useTranslation } from "@/lib/i18n/client";

export default function BookmarkFormattedCreatedAt(prop: { createdAt: Date }) {
  const { i18n } = useTranslation();
  const isVi = i18n.language.startsWith("vi");
  if (isVi) {
    return (
      <>
        {new Intl.DateTimeFormat("vi-VN", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "Asia/Ho_Chi_Minh",
        }).format(prop.createdAt)}
      </>
    );
  }
  return (
    <>
      {new Intl.DateTimeFormat(i18n.language || undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Ho_Chi_Minh",
      }).format(prop.createdAt)}
    </>
  );
}
