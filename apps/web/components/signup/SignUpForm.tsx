"use client";

import type { TurnstileInstance } from "@marsidev/react-turnstile";
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { signUp } from "@/lib/auth/client";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Turnstile } from "@marsidev/react-turnstile";
import { AlertCircle, UserX } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  PASSWORD_MIN_LENGTH,
  zSignUpSchema,
} from "@karakeep/shared/types/users";
import { isMobileAppRedirect } from "@karakeep/shared/utils/redirectUrl";

import { humanAuthErrors } from "../signin/authFormErrors";

interface SignUpFormProps {
  redirectUrl: string;
}

export default function SignUpForm({ redirectUrl }: SignUpFormProps) {
  const { t } = useTranslation();
  const [errorMessage, setErrorMessage] = useState("");
  const router = useRouter();
  const clientConfig = useClientConfig();
  const turnstileSiteKey = clientConfig.turnstile?.siteKey;
  const turnstileRef = useRef<TurnstileInstance>(null);

  const form = useForm<z.infer<typeof zSignUpSchema>>({
    resolver: zodResolver(zSignUpSchema, humanAuthErrors(t)),
    defaultValues: {
      email: "",
      name: "",
      password: "",
      confirmPassword: "",
      turnstileToken: "",
    },
  });

  const passwordHint = useMemo(
    () => t("auth.signup.password_hint", { count: PASSWORD_MIN_LENGTH }),
    [t],
  );

  if (
    clientConfig.auth.disableSignups ||
    clientConfig.auth.disablePasswordAuth
  ) {
    return (
      <Card className="w-full">
        <CardHeader className="text-center">
          <CardTitle className="text-xl font-semibold">
            {t("auth.signup.unavailable_title")}
          </CardTitle>
          <CardDescription>{t("auth.signup.unavailable_desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-4">
            <Alert>
              <UserX className="size-4" />
              <AlertDescription>
                {t("auth.signup.disabled_alert")}
              </AlertDescription>
            </Alert>
            <Button asChild className="w-full">
              <Link href="/signin">{t("auth.signup.back_to_signin")}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full">
      <CardHeader className="text-center">
        <CardTitle className="text-xl font-semibold">
          {t("auth.signup.title")}
        </CardTitle>
        <CardDescription>{t("auth.signup.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <Form {...form}>
          <form
            noValidate
            // POST so a submit before hydration doesn't put the password in the URL.
            method="post"
            onSubmit={form.handleSubmit(async (value) => {
              if (turnstileSiteKey && !value.turnstileToken) {
                form.setError("turnstileToken", {
                  type: "manual",
                  message: t("auth.signup.verification_required"),
                });
                return;
              }
              form.clearErrors("turnstileToken");
              const email = value.email.trim();
              const resp = await signUp({
                name: value.name,
                email,
                password: value.password,
                callbackUrl: redirectUrl,
                turnstileToken: value.turnstileToken,
              });
              if (!resp.ok) {
                setErrorMessage(
                  resp.error ?? t("auth.signup.unexpected_error"),
                );
                // Reset turnstile widget on error to get a new token
                if (turnstileSiteKey) {
                  turnstileRef.current?.reset();
                  form.setValue("turnstileToken", "");
                }
                return;
              }
              if (!resp.signedIn) {
                // The email address has to be verified before signing in.
                router.replace(
                  `/check-email?email=${encodeURIComponent(email)}&redirectUrl=${encodeURIComponent(redirectUrl)}`,
                );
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
            {errorMessage && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            )}

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("auth.signup.full_name")}</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      autoComplete="name"
                      autoFocus
                      placeholder={t("auth.signup.full_name_placeholder")}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("auth.signup.email")}</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      spellCheck={false}
                      placeholder={t("auth.signup.email_placeholder")}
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
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel>{t("auth.signup.password")}</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete="new-password"
                      placeholder={t("auth.signup.password_placeholder")}
                      {...field}
                    />
                  </FormControl>
                  {!fieldState.error && (
                    <FormDescription>{passwordHint}</FormDescription>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("auth.signup.confirm_password")}</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete="new-password"
                      placeholder={t("auth.signup.confirm_placeholder")}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {turnstileSiteKey && (
              <FormField
                control={form.control}
                name="turnstileToken"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("auth.signup.verification")}</FormLabel>
                    <FormControl>
                      <Turnstile
                        ref={turnstileRef}
                        siteKey={turnstileSiteKey}
                        onSuccess={(token) => {
                          field.onChange(token);
                          form.clearErrors("turnstileToken");
                        }}
                        onExpire={() => field.onChange("")}
                        onError={() => {
                          field.onChange("");
                          form.setError("turnstileToken", {
                            type: "manual",
                            message: t("auth.signup.verification_failed"),
                          });
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <ActionButton
              type="submit"
              loading={form.formState.isSubmitting}
              className="w-full"
            >
              {t("auth.signup.submit")}
            </ActionButton>

            {(clientConfig.legal.termsOfServiceUrl ||
              clientConfig.legal.privacyPolicyUrl) && (
              <p className="text-center text-xs text-muted-foreground">
                {t("auth.signup.terms_prefix")}
                {clientConfig.legal.termsOfServiceUrl && (
                  <Link
                    href={clientConfig.legal.termsOfServiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-foreground"
                  >
                    {t("auth.signup.terms_of_service")}
                  </Link>
                )}
                {clientConfig.legal.termsOfServiceUrl &&
                  clientConfig.legal.privacyPolicyUrl &&
                  t("auth.signup.terms_and")}
                {clientConfig.legal.privacyPolicyUrl && (
                  <Link
                    href={clientConfig.legal.privacyPolicyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-foreground"
                  >
                    {t("auth.signup.privacy_policy")}
                  </Link>
                )}
                .
              </p>
            )}
          </form>
        </Form>

        <div className="text-center">
          <p className="text-sm text-muted-foreground">
            {t("auth.signup.have_account")}{" "}
            <Link
              href="/signin"
              className="font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
            >
              {t("auth.signup.signin_link")}
            </Link>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
