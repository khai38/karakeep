import { Trash2 } from "lucide-react";

import { useExtI18n } from "./utils/i18n";

export default function BookmarkDeletedPage() {
  const { t } = useExtI18n();
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <div className="flex size-10 items-center justify-center rounded-full bg-muted">
        <Trash2 className="size-5 text-muted-foreground" />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold">{t("deleted.title")}</p>
        <p className="text-sm text-muted-foreground">{t("deleted.body")}</p>
      </div>
    </div>
  );
}
