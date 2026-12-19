"use client";
import LanguageSwitcher from "@/components/LanguageSwitcher";

import { useState } from "react";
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
import { sendVerificationEmail } from "@/lib/auth/client";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Mail } from "lucide-react";

import { validateRedirectUrl } from "@karakeep/shared/utils/redirectUrl";

export default function CheckEmailPage() {
  const { t } = useTranslation();
  const clientConfig = useClientConfig();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [message, setMessage] = useState("");

  const email = searchParams.get("email");
  const redirectUrl =
    validateRedirectUrl(searchParams.get("redirectUrl")) ?? "/";

  const resendEmailMutation = useMutation({
    mutationFn: async (input: { email: string; callbackUrl: string }) => {
      const result = await sendVerificationEmail(input);
      if (!result.ok) {
        throw new Error(result.error);
      }
    },
    onSuccess: () => {
      setMessage(t("auth.check_email.resend_sent"));
    },
    onError: (error) => {
      setMessage(error.message || t("auth.check_email.resend_failed"));
    },
  });

  const handleResendEmail = () => {
    if (email) {
      resendEmailMutation.mutate({ email, callbackUrl: redirectUrl });
    }
  };

  const handleBackToSignIn = () => {
    router.push("/signin");
  };

  if (!email) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12 sm:px-6 lg:px-8">
        <div className="absolute right-4 top-4">
          <LanguageSwitcher />
        </div>
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="text-xl font-semibold">
              {t("auth.check_email.invalid_title")}
            </CardTitle>
            <CardDescription>
              {t("auth.check_email.invalid_desc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={handleBackToSignIn} className="w-full">
              {t("auth.check_email.back")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12 sm:px-6 lg:px-8">
      <div className="absolute right-4 top-4">
        <LanguageSwitcher />
      </div>
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-xl font-semibold">
            {t("auth.check_email.title")}
          </CardTitle>
          <CardDescription>{t("auth.check_email.desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-center">
            <Mail className="h-12 w-12 text-blue-600" />
          </div>

          {clientConfig.auth.emailConfigured ? (
            <>
              <div className="space-y-2 text-center">
                <p className="text-sm text-muted-foreground">
                  {t("auth.check_email.sent_to")}
                </p>
                <p className="font-medium text-foreground">{email}</p>
                <p className="text-sm text-muted-foreground">
                  {t("auth.check_email.click_link")}
                </p>
              </div>

              {message && (
                <Alert>
                  <AlertDescription className="text-center">
                    {message}
                  </AlertDescription>
                </Alert>
              )}
            </>
          ) : (
            <Alert>
              <AlertDescription className="text-center">
                {t("auth.check_email.email_not_configured")}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            {clientConfig.auth.emailConfigured && (
              <Button
                onClick={handleResendEmail}
                variant="outline"
                className="w-full"
                disabled={resendEmailMutation.isPending}
              >
                {resendEmailMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t("auth.check_email.sending")}
                  </>
                ) : (
                  t("auth.check_email.resend")
                )}
              </Button>
            )}
            <Button
              onClick={handleBackToSignIn}
              variant="ghost"
              className="w-full"
            >
              {t("auth.check_email.back")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
