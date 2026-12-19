import { CommunityTopicView } from "@/components/community/CommunityTopicView";

export default async function CommunityTopicPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CommunityTopicView topicId={Number(id)} />;
}
