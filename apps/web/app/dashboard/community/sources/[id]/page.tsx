import { CommunitySourceView } from "@/components/community/CommunitySourceView";

export default async function CommunitySourcePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CommunitySourceView savedId={Number(id)} />;
}
