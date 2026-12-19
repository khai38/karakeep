"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useTranslation } from "@/lib/i18n/client";

export interface DownloadAvailability {
  chrome: boolean;
  firefox: boolean;
  cli: boolean;
  mobileApk: boolean;
}

function DownloadButton({
  href,
  available,
  label,
  unavailableLabel,
}: {
  href: string;
  available: boolean;
  label: string;
  unavailableLabel: string;
}) {
  if (!available) {
    return <p className="text-sm text-muted-foreground">{unavailableLabel}</p>;
  }
  return (
    <Button asChild>
      <a href={href} download>
        {label}
      </a>
    </Button>
  );
}

export default function DownloadsContent({
  availability,
}: {
  availability: DownloadAvailability;
}) {
  const { t } = useTranslation();

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">
          {t("support.downloads.title")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("support.downloads.intro")}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {t("support.downloads.chrome_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          <p>{t("support.downloads.chrome_body")}</p>
          <DownloadButton
            href="/downloads/saoviet-bookmark-extension-chrome.zip"
            available={availability.chrome}
            label={t("support.downloads.chrome_download")}
            unavailableLabel={t("support.downloads.not_available")}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {t("support.downloads.firefox_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          <p>{t("support.downloads.firefox_body")}</p>
          <DownloadButton
            href="/downloads/saoviet-bookmark-extension-firefox.zip"
            available={availability.firefox}
            label={t("support.downloads.firefox_download")}
            unavailableLabel={t("support.downloads.not_available")}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {t("support.downloads.cli_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          <p>{t("support.downloads.cli_body")}</p>
          <DownloadButton
            href="/downloads/saoviet-bookmark-cli.tar.gz"
            available={availability.cli}
            label={t("support.downloads.cli_download")}
            unavailableLabel={t("support.downloads.not_available")}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {t("support.downloads.mobile_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          <p>{t("support.downloads.mobile_body")}</p>
          <DownloadButton
            href="/downloads/saoviet-bookmark-mobile.apk"
            available={availability.mobileApk}
            label={t("support.downloads.mobile_download")}
            unavailableLabel={t("support.downloads.mobile_unavailable")}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {t("support.downloads.api_title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          <p>{t("support.downloads.api_body")}</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="outline">
              <Link href="/settings/api-keys">
                {t("support.downloads.api_keys_link")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <a href="/api/openapi.json" target="_blank" rel="noreferrer">
                OpenAPI JSON
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <Link href="/help">{t("support.common.help")}</Link>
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
