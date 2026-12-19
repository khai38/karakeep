"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { signIn } from "@/lib/auth/client";
import { useClientConfig } from "@/lib/clientConfig";

export default function OAuthAutoRedirect({
  oauthProviderId,
  redirectUrl,
}: {
  oauthProviderId: string;
  redirectUrl: string;
}) {
  const clientConfig = useClientConfig();
  const searchParams = useSearchParams();
  const hasError = searchParams.has("error");

  const shouldRedirect =
    clientConfig.auth.oauthAutoRedirect &&
    clientConfig.auth.disablePasswordAuth &&
    !!oauthProviderId &&
    !hasError;

  useEffect(() => {
    if (shouldRedirect) {
      signIn(oauthProviderId, {
        callbackUrl: redirectUrl,
      });
    }
  }, [shouldRedirect, oauthProviderId, redirectUrl]);

  if (shouldRedirect) {
    return (
      <div className="flex justify-center p-8">
        <span className="text-muted-foreground">
          Đang chuyển hướng đến nhà cung cấp đăng nhập...
        </span>
      </div>
    );
  }
  return null;
}
