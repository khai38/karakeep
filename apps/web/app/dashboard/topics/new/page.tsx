import { Suspense } from "react";

import { NewTopicView } from "@/components/topics/NewTopicView";

export default function NewTopicPage() {
  return (
    <Suspense>
      <NewTopicView />
    </Suspense>
  );
}
