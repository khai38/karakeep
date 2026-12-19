import { LibraryDetailView } from "@/components/topics/LibraryDetailView";
import { useTranslation } from "@/lib/i18n/server";

export default async function LibraryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();
  const { id } = await params;
  const savedId = Number(id);
  if (!Number.isInteger(savedId) || savedId <= 0) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {t("library.invalid_id")}
      </div>
    );
  }
  return <LibraryDetailView savedId={savedId} />;
}
