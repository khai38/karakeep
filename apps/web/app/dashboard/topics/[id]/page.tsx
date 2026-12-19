import { TopicDetailView } from "@/components/topics/TopicDetailView";
import { useTranslation } from "@/lib/i18n/server";

export default async function TopicDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();
  const { id } = await params;
  const topicId = Number(id);
  if (!Number.isInteger(topicId) || topicId <= 0) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {t("topics.invalid_id")}
      </div>
    );
  }
  return <TopicDetailView topicId={topicId} />;
}
