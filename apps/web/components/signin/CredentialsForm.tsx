"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertTitle } from "@/components/ui/alert";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { signIn } from "@/lib/auth/client";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Lock } from "lucide-react";
import { useMemo } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { isMobileAppRedirect } from "@karakeep/shared/utils/redirectUrl";

import { humanAuthErrors } from "./authFormErrors";

export default function CredentialsForm({
  redirectUrl,
}: {
  redirectUrl: string;
}) {
  const { t } = useTranslation();
  const [signinError, setSigninError] = useState("");
  const router = useRouter();
  const searchParams = useSearchParams();
  const clientConfig = useClientConfig();

  const oAuthError = searchParams.get("error");
  if (oAuthError && !signinError) {
    setSigninError(t("auth.signin.oauth_failed", { error: oAuthError }));
  }

  const schema = useMemo(
    () =>
      z.object({
        email: z.string().email(),
        password: z.string().min(1, t("auth.errors.password_required")),
      }),
    [t],
  );

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema, humanAuthErrors(t)),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  if (clientConfig.auth.disablePasswordAuth) {
    return (
      <div className="space-y-4">
        {signinError && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" />
            <AlertTitle>{signinError}</AlertTitle>
          </Alert>
        )}
        <Alert>
          <Lock className="size-4" />
          <AlertTitle>{t("auth.signin.password_disabled")}</AlertTitle>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Form {...form}>
        <form
          noValidate
          // POST so a submit before hydration doesn't put the password in the URL.
          method="post"
          onSubmit={form.handleSubmit(async (value) => {
            const resp = await signIn("credentials", {
              email: value.email.trim(),
              password: value.password,
            });
            if (!resp.ok) {
              if (resp.code === "INVALID_EMAIL_OR_PASSWORD") {
                setSigninError(t("auth.signin.invalid_credentials"));
              } else if (resp.code === "EMAIL_NOT_VERIFIED") {
                router.replace(
                  `/check-email?email=${encodeURIComponent(value.email.trim())}&redirectUrl=${encodeURIComponent(redirectUrl)}`,
                );
              } else {
                setSigninError(
                  resp.error ?? t("auth.signin.invalid_credentials"),
                );
              }
              return;
            }
            if (isMobileAppRedirect(redirectUrl)) {
              window.location.href = redirectUrl;
            } else {
              router.replace(redirectUrl);
            }
          })}
          className="space-y-4"
        >
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("auth.signin.email_label")}</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    autoComplete="email"
                    autoFocus
                    spellCheck={false}
                    placeholder={t("auth.signin.email_placeholder")}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("auth.signin.password_label")}</FormLabel>
                <FormControl>
                  <PasswordInput
                    autoComplete="current-password"
                    placeholder={t("auth.signin.password_placeholder")}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {signinError && (
            <p
              role="alert"
              className="flex items-start gap-2 text-sm font-medium text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              {signinError}
            </p>
          )}

          <ActionButton
            ignoreDemoMode
            type="submit"
            loading={form.formState.isSubmitting}
            className="w-full"
          >
            {t("auth.signin.submit")}
          </ActionButton>

          <div className="text-center">
            {clientConfig.auth.emailConfigured ? (
              <Link
                href="/forgot-password"
                className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {t("auth.signin.forgot")}
              </Link>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("auth.signin.forgot_unavailable")}
              </p>
            )}
          </div>
        </form>
      </Form>

      <div className="text-center">
        <p className="text-sm text-muted-foreground">
          {t("auth.signin.no_account")}{" "}
          <Link
            href="/signup"
            className="font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
          >
            {t("auth.signin.signup_link")}
          </Link>
        </p>
      </div>
    </div>
  );
}
