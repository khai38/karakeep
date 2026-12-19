import type { Metadata } from "next";
import HelpContent from "@/components/support/HelpContent";
import { BRAND_NAME } from "@karakeep/shared/brand";

export const metadata: Metadata = {
  title: `Trợ giúp · ${BRAND_NAME}`,
  description: "Hướng dẫn sử dụng Sao Việt Bookmark.",
};

export default function HelpPage() {
  return <HelpContent />;
}
