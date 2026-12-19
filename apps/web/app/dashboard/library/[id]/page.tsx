import { LibraryDetailView } from "@/components/topics/LibraryDetailView";

export default async function LibraryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const savedId = Number(id);
  if (!Number.isInteger(savedId) || savedId <= 0) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Không tìm thấy nguồn đã lưu.
      </div>
    );
  }
  return <LibraryDetailView savedId={savedId} />;
}
