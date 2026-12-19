import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useTranslation } from "@/lib/i18n/server";
import { oauthProviders } from "@/server/auth";
import { Info } from "lucide-react";

import serverConfig from "@karakeep/shared/config";

import CredentialsForm from "./CredentialsForm";
import OAuthAutoRedirect from "./OAuthAutoRedirect";
import SignInProviderButton from "./SignInProviderButton";

export default async function SignInForm({
  redirectUrl,
}: {
  redirectUrl: string;
}) {
  const providerValues = oauthProviders;
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();

  return (
    <div className="w-full">
      {/* Auto-redirect to OAuth provider if configured */}
      {providerValues && providerValues.length > 0 && (
        <OAuthAutoRedirect
          oauthProviderId={providerValues[0].id}
          redirectUrl={redirectUrl}
        />
      )}
      <Card className="w-full">
        <CardHeader className="text-center">
          <CardTitle className="text-xl font-semibold">
            {t("auth.signin.title")}
          </CardTitle>
          <CardDescription>{t("auth.signin.subtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {serverConfig.demoMode && (
            <Alert>
              <Info className="size-4" />
              <AlertDescription>
                <div className="space-y-1">
                  <p className="font-semibold">{t("auth.signin.demo_mode")}</p>
                  <p>
                    {t("auth.signin.email_prefix")}{" "}
                    {serverConfig.demoMode.email}
                  </p>
                  <p>
                    {t("auth.signin.password_prefix")}{" "}
                    {serverConfig.demoMode.password}
                  </p>
                </div>
              </AlertDescription>
            </Alert>
          )}

          <CredentialsForm redirectUrl={redirectUrl} />

          {providerValues && providerValues.length > 0 && (
            <>
              <div className="flex w-full items-center">
                <div className="flex-1 grow border-t"></div>
                <span className="px-3 text-sm text-muted-foreground">
                  {t("auth.signin.or")}
                </span>
                <div className="flex-1 grow border-t"></div>
              </div>
              <div className="space-y-2">
                {providerValues.map((provider) => (
                  <SignInProviderButton
                    key={provider.id}
                    provider={{ id: provider.id, name: provider.name }}
                    redirectUrl={redirectUrl}
                  />
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
