import { TopicDetailView } from "@/components/topics/TopicDetailView";

export default async function TopicDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const topicId = Number(id);
  if (!Number.isInteger(topicId) || topicId <= 0) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Không tìm thấy chủ đề.
      </div>
    );
  }
  return <TopicDetailView topicId={topicId} />;
}
