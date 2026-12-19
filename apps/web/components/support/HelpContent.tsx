"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useTranslation } from "@/lib/i18n/client";

const SECTIONS = [
  "capture",
  "organize",
  "ai",
  "sharing",
  "backup",
  "account",
] as const;

export default function HelpContent() {
  const { t } = useTranslation();

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">{t("support.help.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("support.help.intro")}
        </p>
      </div>
      {SECTIONS.map((section) => (
        <Card key={section}>
          <CardHeader>
            <CardTitle className="text-lg">
              {t(`support.help.sections.${section}.title`)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm leading-relaxed">
            <p>{t(`support.help.sections.${section}.body`)}</p>
            {section === "backup" && (
              <p>
                <Link className="underline" href="/settings/import">
                  {t("support.help.open_import")}
                </Link>
              </p>
            )}
            {section === "ai" && (
              <p>
                <Link className="underline" href="/settings/ai">
                  {t("support.help.open_ai_settings")}
                </Link>
              </p>
            )}
          </CardContent>
        </Card>
      ))}
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <Link href="/downloads">{t("support.common.downloads")}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/source">{t("support.common.source")}</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link href="/">{t("support.common.back")}</Link>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("support.common.agpl_note")}
      </p>
    </main>
  );
}
