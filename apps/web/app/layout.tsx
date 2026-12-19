import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { NuqsAdapter } from "nuqs/adapters/next/app";

import "@karakeep/tailwind-config/globals.css";

import type { Viewport } from "next";
import React from "react";
import { Toaster } from "@/components/ui/sonner";
import Providers from "@/lib/providers";
import { THEME_COLORS } from "@/lib/themeColors";
import { getUserLocalSettings } from "@/lib/userLocalSettings/userLocalSettings";
import { getServerAuthSession } from "@/server/auth";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

import {
  BRAND_DESCRIPTION,
  BRAND_NAME,
  BRAND_SHORT_NAME,
  BRAND_URL,
} from "@karakeep/shared/brand";
import { clientConfig } from "@karakeep/shared/config";

const inter = Inter({
  subsets: ["latin"],
  fallback: ["sans-serif"],
});

export const metadata: Metadata = {
  metadataBase: new URL(BRAND_URL),
  title: BRAND_NAME,
  applicationName: BRAND_NAME,
  description: BRAND_DESCRIPTION,
  icons: {
    // No media queries: crawlers (e.g. Google's favicon fetcher) skip icons
    // that are conditional on one. favicon.svg adapts to dark mode itself.
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-icon.png",
  },
  openGraph: {
    type: "website",
    siteName: BRAND_NAME,
    title: BRAND_NAME,
    description: BRAND_DESCRIPTION,
    url: BRAND_URL,
    locale: "vi_VN",
    images: [
      {
        url: "/icons/logo-512.png",
        width: 512,
        height: 512,
        alt: BRAND_NAME,
      },
    ],
  },
  twitter: {
    card: "summary",
    title: BRAND_NAME,
    description: BRAND_DESCRIPTION,
    images: ["/icons/logo-512.png"],
  },
  appleWebApp: {
    capable: true,
    title: BRAND_SHORT_NAME,
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Values match the `--background` token in tooling/tailwind/globals.css.
  // These cover the pre-hydration and no-JavaScript cases; once mounted,
  // <ThemeColorSync /> updates them to follow an in-app theme override.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getServerAuthSession();
  const userSettings = await getUserLocalSettings();
  const isRTL = userSettings.lang === "ar";
  return (
    <html
      lang={userSettings.lang}
      dir={isRTL ? "rtl" : "ltr"}
      suppressHydrationWarning
    >
      <body className={inter.className}>
        <NuqsAdapter>
          <Providers
            session={session}
            clientConfig={clientConfig}
            userLocalSettings={userSettings}
          >
            {children}
            <ReactQueryDevtools initialIsOpen={false} />
            <Toaster />
          </Providers>
        </NuqsAdapter>
      </body>
    </html>
  );
}
