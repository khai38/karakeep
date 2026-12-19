"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { formatViDateTime } from "@/components/topics/utils";

export default function AuthorLine({
  author,
  createdAt,
  className,
}: {
  author: { id: string; name: string | null; image: string | null } | null;
  createdAt?: Date | null;
  className?: string;
}) {
  const name = author?.name ?? "Thành viên";
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <div
      className={
        className ??
        "flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
      }
    >
      <Avatar className="size-6">
        {author?.image ? <AvatarImage src={author.image} alt={name} /> : null}
        <AvatarFallback className="text-[10px]">{initial}</AvatarFallback>
      </Avatar>
      <span className="font-medium text-foreground">{name}</span>
      {createdAt ? <span>· {formatViDateTime(createdAt)}</span> : null}
    </div>
  );
}
