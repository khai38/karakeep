"use client";

import { useTranslation } from "@/lib/i18n/client";
import { useUserLocalSettings } from "@/lib/userLocalSettings/UserLocalSettingsProvider";
import { cn } from "@/lib/utils";
import { Globe } from "lucide-react";

import { langNameMappings } from "@karakeep/shared/langs";

export default function LanguageSwitcher({
  className,
}: {
  className?: string;
}) {
  const { t } = useTranslation();
  const { settings, updateSettings } = useUserLocalSettings();

  return (
    <label
      className={cn(
        "shadow-xs inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground",
        className,
      )}
    >
      <Globe className="size-4 text-muted-foreground" aria-hidden />
      <span className="sr-only">{t("settings.info.interface_lang")}</span>
      <select
        value={settings.lang}
        onChange={(event) => updateSettings({ lang: event.target.value })}
        aria-label={t("settings.info.interface_lang")}
        className="cursor-pointer bg-transparent text-sm outline-none"
      >
        {Object.entries(langNameMappings).map(([lang, name]) => (
          <option key={lang} value={lang}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
