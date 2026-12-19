"use client";

import { useMemo, useState } from "react";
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
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/password-input";
import { resetPassword } from "@/lib/auth/client";
import { useTranslation } from "@/lib/i18n/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, CheckCircle } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  PASSWORD_MIN_LENGTH,
  zResetPasswordSchema,
} from "@karakeep/shared/types/users";

import { humanAuthErrors } from "./authFormErrors";

interface ResetPasswordFormProps {
  token: string;
}

export default function ResetPasswordForm({ token }: ResetPasswordFormProps) {
  const { t } = useTranslation();
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const router = useRouter();

  const resetPasswordSchema = useMemo(
    () =>
      z
        .object({
          confirmPassword: z.string(),
        })
        .extend(zResetPasswordSchema.pick({ newPassword: true }).shape)
        .refine((data) => data.newPassword === data.confirmPassword, {
          message: t("auth.reset.passwords_mismatch"),
          path: ["confirmPassword"],
        }),
    [t],
  );

  const form = useForm<z.infer<typeof resetPasswordSchema>>({
    resolver: zodResolver(resetPasswordSchema, humanAuthErrors(t)),
    defaultValues: {
      newPassword: "",
      confirmPassword: "",
    },
  });

  const onSubmit = async (values: z.infer<typeof resetPasswordSchema>) => {
    setErrorMessage("");
    const result = await resetPassword({
      token,
      newPassword: values.newPassword,
    });
    if (!result.ok) {
      setErrorMessage(
        result.code === "INVALID_TOKEN"
          ? t("auth.reset.invalid_token")
          : (result.error ?? t("auth.reset.unexpected_error")),
      );
      return;
    }
    setIsSuccess(true);
  };

  return (
    <Card className="w-full">
      <CardHeader className="text-center">
        <CardTitle className="text-xl font-semibold">
          {isSuccess ? t("auth.reset.title_success") : t("auth.reset.title")}
        </CardTitle>
        <CardDescription>
          {isSuccess ? t("auth.reset.desc_success") : t("auth.reset.desc")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isSuccess ? (
          <>
            <div className="flex items-center justify-center">
              <CheckCircle className="size-10 text-green-500" />
            </div>
            <ActionButton
              loading={false}
              onClick={() => router.push("/signin")}
              className="w-full"
            >
              {t("auth.reset.go_signin")}
            </ActionButton>
          </>
        ) : (
          <>
            <Form {...form}>
              <form
                noValidate
                // POST so a submit before hydration doesn't put the password in the URL.
                method="post"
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
                  name="newPassword"
                  render={({ field, fieldState }) => (
                    <FormItem>
                      <FormLabel>{t("auth.reset.new_password")}</FormLabel>
                      <FormControl>
                        <PasswordInput
                          autoComplete="new-password"
                          autoFocus
                          placeholder={t("auth.reset.new_password_placeholder")}
                          {...field}
                        />
                      </FormControl>
                      {!fieldState.error && (
                        <FormDescription>
                          {t("auth.reset.password_hint", {
                            count: PASSWORD_MIN_LENGTH,
                          })}
                        </FormDescription>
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
                      <FormLabel>{t("auth.reset.confirm_new")}</FormLabel>
                      <FormControl>
                        <PasswordInput
                          autoComplete="new-password"
                          placeholder={t("auth.reset.confirm_new_placeholder")}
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
                  {t("auth.reset.submit")}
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
                {t("auth.reset.back")}
              </ActionButton>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
