"use client";
import LanguageSwitcher from "@/components/LanguageSwitcher";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { sendVerificationEmail, verifyEmail } from "@/lib/auth/client";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle, Loader2, XCircle } from "lucide-react";

import {
  isMobileAppRedirect,
  validateRedirectUrl,
} from "@karakeep/shared/utils/redirectUrl";

export default function VerifyEmailPage() {
  const { t } = useTranslation();
  const clientConfig = useClientConfig();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState<"loading" | "success" | "error">(
    "loading",
  );
  const [message, setMessage] = useState("");

  const token = searchParams.get("token");
  const email = searchParams.get("email");
  const redirectUrl =
    validateRedirectUrl(searchParams.get("redirectUrl")) ?? "/";

  const verifyEmailMutation = useMutation({
    mutationFn: async (verificationToken: string) => {
      const result = await verifyEmail(verificationToken);
      if (!result.ok) {
        throw new Error(result.error);
      }
    },
    onSuccess: () => {
      setStatus("success");
      if (isMobileAppRedirect(redirectUrl)) {
        setMessage(t("auth.verify.success_mobile"));
        // Redirect to mobile app after a brief delay
        setTimeout(() => {
          window.location.href = redirectUrl;
        }, 1500);
      } else {
        setMessage(t("auth.verify.success"));
      }
    },
    onError: (error) => {
      setStatus("error");
      setMessage(error.message || t("auth.verify.failed"));
    },
  });

  const resendEmailMutation = useMutation({
    mutationFn: async (input: { email: string; callbackUrl: string }) => {
      const result = await sendVerificationEmail(input);
      if (!result.ok) {
        throw new Error(result.error);
      }
    },
    onSuccess: () => {
      setMessage(t("auth.verify.resend_sent"));
    },
    onError: (error) => {
      setMessage(error.message || t("auth.verify.resend_failed"));
    },
  });

  const isMobileRedirect = isMobileAppRedirect(redirectUrl);

  useEffect(() => {
    if (token) {
      verifyEmailMutation.mutate(token);
    } else {
      setStatus("error");
      setMessage(t("auth.verify.invalid_link"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleResendEmail = () => {
    if (email) {
      resendEmailMutation.mutate({ email, callbackUrl: redirectUrl });
    }
  };

  const handleSignIn = () => {
    if (isMobileRedirect) {
      window.location.href = redirectUrl;
    } else if (redirectUrl !== "/") {
      router.push(`/signin?redirectUrl=${encodeURIComponent(redirectUrl)}`);
    } else {
      router.push("/signin");
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12 sm:px-6 lg:px-8">
      <div className="absolute right-4 top-4">
        <LanguageSwitcher />
      </div>
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-xl font-semibold">
            {t("auth.verify.title")}
          </CardTitle>
          <CardDescription>
            {status === "loading" && t("auth.verify.loading")}
            {status === "success" && t("auth.verify.success_title")}
            {status === "error" && t("auth.verify.error_title")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === "loading" && (
            <div className="flex items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
            </div>
          )}

          {status === "success" && (
            <>
              <div className="flex items-center justify-center">
                <CheckCircle className="h-12 w-12 text-green-600" />
              </div>
              <Alert>
                <AlertDescription className="text-center">
                  {message}
                </AlertDescription>
              </Alert>
              <Button onClick={handleSignIn} className="w-full">
                {isMobileRedirect
                  ? t("auth.verify.open_app")
                  : t("auth.verify.signin")}
              </Button>
            </>
          )}

          {status === "error" && (
            <>
              <div className="flex items-center justify-center">
                <XCircle className="h-12 w-12 text-red-600" />
              </div>
              <Alert variant="destructive">
                <AlertDescription className="text-center">
                  {message}
                </AlertDescription>
              </Alert>
              <div className="space-y-2">
                {email && !clientConfig.auth.emailConfigured && (
                  <p className="text-center text-sm text-muted-foreground">
                    {t("auth.verify.email_not_configured")}
                  </p>
                )}
                {email && clientConfig.auth.emailConfigured && (
                  <Button
                    onClick={handleResendEmail}
                    variant="outline"
                    className="w-full"
                    disabled={resendEmailMutation.isPending}
                  >
                    {resendEmailMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t("auth.verify.sending")}
                      </>
                    ) : (
                      t("auth.verify.resend")
                    )}
                  </Button>
                )}
                <Button
                  onClick={handleSignIn}
                  variant="ghost"
                  className="w-full"
                >
                  {t("auth.verify.back")}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
