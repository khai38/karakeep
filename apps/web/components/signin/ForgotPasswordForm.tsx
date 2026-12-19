"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { requestPasswordReset } from "@/lib/auth/client";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, CheckCircle } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { humanAuthErrors } from "./authFormErrors";

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export default function ForgotPasswordForm() {
  const { t } = useTranslation();
  const clientConfig = useClientConfig();
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const router = useRouter();

  const form = useForm<z.infer<typeof forgotPasswordSchema>>({
    resolver: zodResolver(forgotPasswordSchema, humanAuthErrors(t)),
    defaultValues: {
      email: "",
    },
  });

  const onSubmit = async (values: z.infer<typeof forgotPasswordSchema>) => {
    setErrorMessage("");
    const result = await requestPasswordReset(values.email);
    if (!result.ok) {
      setErrorMessage(result.error ?? t("auth.forgot.unexpected_error"));
      return;
    }
    setIsSubmitted(true);
  };

  if (!clientConfig.auth.emailConfigured) {
    return (
      <Card className="w-full">
        <CardHeader className="text-center">
          <CardTitle className="text-xl font-semibold">
            {t("auth.forgot.unavailable_title")}
          </CardTitle>
          <CardDescription>{t("auth.forgot.unavailable_desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <Alert>
            <AlertCircle className="size-4" />
            <AlertDescription>
              {t("auth.forgot.unavailable_alert")}
            </AlertDescription>
          </Alert>
          <ActionButton
            variant="outline"
            loading={false}
            onClick={() => router.push("/signin")}
            className="w-full"
          >
            {t("auth.forgot.back")}
          </ActionButton>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full">
      <CardHeader className="text-center">
        <CardTitle className="text-xl font-semibold">
          {isSubmitted
            ? t("auth.forgot.title_submitted")
            : t("auth.forgot.title")}
        </CardTitle>
        <CardDescription>
          {isSubmitted
            ? t("auth.forgot.desc_submitted")
            : t("auth.forgot.desc")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isSubmitted ? (
          <>
            <div className="flex items-center justify-center">
              <CheckCircle className="size-10 text-green-500" />
            </div>
            <ActionButton
              variant="outline"
              loading={false}
              onClick={() => router.push("/signin")}
              className="w-full"
            >
              {t("auth.forgot.back")}
            </ActionButton>
          </>
        ) : (
          <>
            <Form {...form}>
              <form
                noValidate
                onSubmit={form.handleSubmit(onSubmit)}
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
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("auth.forgot.email_label")}</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          autoComplete="email"
                          autoFocus
                          spellCheck={false}
                          placeholder={t("auth.forgot.email_placeholder")}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <ActionButton
                  type="submit"
                  loading={form.formState.isSubmitting}
                  className="w-full"
                >
                  {t("auth.forgot.submit")}
                </ActionButton>
              </form>
            </Form>

            <div className="text-center">
              <ActionButton
                variant="ghost"
                loading={false}
                onClick={() => router.push("/signin")}
                className="w-full"
              >
                {t("auth.forgot.back")}
              </ActionButton>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
