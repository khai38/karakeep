import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import DownloadsContent from "@/components/support/DownloadsContent";
import type { DownloadAvailability } from "@/components/support/DownloadsContent";
import { BRAND_NAME } from "@karakeep/shared/brand";

export const metadata: Metadata = {
  title: `Tải xuống · ${BRAND_NAME}`,
  description:
    "Tiện ích trình duyệt, CLI và ứng dụng di động Sao Việt Bookmark.",
};

export const dynamic = "force-dynamic";

function artifactExists(fileName: string): boolean {
  const roots = [
    path.join(process.cwd(), "public", "downloads"),
    path.join(process.cwd(), "apps", "web", "public", "downloads"),
  ];
  return roots.some((root) => fs.existsSync(path.join(root, fileName)));
}

export default function DownloadsPage() {
  const availability: DownloadAvailability = {
    chrome: artifactExists("saoviet-bookmark-extension-chrome.zip"),
    firefox: artifactExists("saoviet-bookmark-extension-firefox.zip"),
    cli: artifactExists("saoviet-bookmark-cli.tar.gz"),
    mobileApk: artifactExists("saoviet-bookmark-mobile.apk"),
  };
  return <DownloadsContent availability={availability} />;
}
