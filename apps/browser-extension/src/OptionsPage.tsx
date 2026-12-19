import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Laptop, LogOut, Moon, Sun, SunMoon } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { PopupHeader } from "./components/PopupHeader";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Switch } from "./components/ui/switch";
import Spinner from "./Spinner";
import {
  hasHostPermission,
  removeHostPermission,
  requestHostPermission,
} from "./utils/permissions";
import usePluginSettings, {
  DEFAULT_BADGE_CACHE_EXPIRE_MS,
} from "./utils/settings";
import { cn } from "./utils/css";
import { useExtI18n } from "./utils/i18n";
import { useTheme } from "./utils/ThemeProvider";
import { useTRPC } from "./utils/trpc";

const THEME_OPTIONS = [
  { value: "light", icon: Sun, label: "options.light" },
  { value: "dark", icon: Moon, label: "options.dark" },
  { value: "system", icon: Laptop, label: "options.system" },
] as const;

const LANG_OPTIONS = [
  { value: "vi", label: "options.vi" },
  { value: "en", label: "options.en" },
] as const;

export default function OptionsPage() {
  const api = useTRPC();
  const { t } = useExtI18n();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { settings, setSettings } = usePluginSettings();
  const { setTheme, theme } = useTheme();

  // `<all_urls>` is an optional host permission that the user grants when they
  // opt in to client-side crawling. Keep the switch in sync with whether it's
  // actually granted (it can be revoked from the browser's extension settings).
  const [hostPermissionGranted, setHostPermissionGranted] = useState(false);
  useEffect(() => {
    let cancelled = false;
    hasHostPermission().then((granted) => {
      if (!cancelled) setHostPermissionGranted(granted);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const clientSideCrawlingEnabled =
    settings.useSingleFile && hostPermissionGranted;

  const onToggleClientSideCrawling = async (checked: boolean) => {
    if (checked) {
      // Must run synchronously off the user gesture — don't await anything else
      // before requesting the permission.
      const granted = await requestHostPermission();
      if (!granted) {
        return;
      }
      setHostPermissionGranted(true);
      await setSettings((s) => ({ ...s, useSingleFile: true }));
    } else {
      await setSettings((s) => ({ ...s, useSingleFile: false }));
      await removeHostPermission();
      setHostPermissionGranted(false);
    }
  };

  const { data: whoami, error: whoAmIError } = useQuery(
    api.users.whoami.queryOptions(undefined, {
      enabled: settings.address != "",
    }),
  );

  const { mutate: deleteKey } = useMutation(
    api.apiKeys.revoke.mutationOptions(),
  );

  const invalidateWhoami = () => {
    queryClient.refetchQueries(api.users.whoami.queryFilter());
  };

  useEffect(() => {
    invalidateWhoami();
  }, [settings]);

  let accountLabel: React.ReactNode;
  if (whoAmIError) {
    if (whoAmIError.data?.code == "UNAUTHORIZED") {
      accountLabel = t("options.notSignedIn");
    } else {
      accountLabel = (
        <span className="text-destructive">
          {t("options.error")}: {whoAmIError.message}
        </span>
      );
    }
  } else if (whoami) {
    accountLabel = whoami.email;
  } else {
    accountLabel = <Spinner className="size-4 text-muted-foreground" />;
  }

  // Opened from the popup's header: return to that screen. Going to "/" would
  // re-run the save flow for the active tab. Otherwise (e.g. right after
  // sign-in) "/" is where the user wants to go next.
  const onBack = () => {
    if ((location.state as { canGoBack?: boolean } | null)?.canGoBack) {
      navigate(-1);
    } else {
      navigate("/");
    }
  };

  const onLogout = () => {
    if (settings.apiKeyId) {
      deleteKey({ id: settings.apiKeyId });
    }
    setSettings((s) => ({ ...s, apiKey: "", apiKeyId: undefined }));
    invalidateWhoami();
    navigate("/signin");
  };

  return (
    <div className="flex flex-col gap-5">
      <PopupHeader
        title={t("options.title")}
        onBack={location.key !== "default" ? onBack : undefined}
      />

      <SettingsSection title={t("options.account")}>
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium uppercase">
            {whoami?.email?.[0] ?? "?"}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">{accountLabel}</span>
            <span className="truncate text-xs text-muted-foreground">
              {settings.address}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 px-2.5"
            onClick={onLogout}
          >
            <LogOut className="size-3.5" />
            {t("options.signOut")}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection title={t("options.saving")}>
        <SettingsRow
          label={t("options.autoSave")}
          description={t("options.autoSaveDesc")}
        >
          <Switch
            checked={settings.autoSave}
            onCheckedChange={(checked) =>
              setSettings((s) => ({ ...s, autoSave: checked }))
            }
          />
        </SettingsRow>
        {settings.autoSave && (
          <SettingsRow
            label={t("options.autoSavePrivate")}
            description={t("options.autoSavePrivateDesc")}
          >
            <Switch
              checked={settings.autoSavePrivate}
              onCheckedChange={(checked) =>
                setSettings((s) => ({ ...s, autoSavePrivate: checked }))
              }
            />
          </SettingsRow>
        )}
        <SettingsRow
          label={t("options.clientCrawl")}
          description={t("options.clientCrawlDesc")}
        >
          <Switch
            checked={clientSideCrawlingEnabled}
            onCheckedChange={onToggleClientSideCrawling}
          />
        </SettingsRow>
        {clientSideCrawlingEnabled && (
          <SettingsRow
            label={t("options.includeImages")}
            description={t("options.includeImagesDesc")}
            inset
          >
            <Switch
              checked={settings.singleFileIncludeImages}
              onCheckedChange={(checked) =>
                setSettings((s) => ({ ...s, singleFileIncludeImages: checked }))
              }
            />
          </SettingsRow>
        )}
      </SettingsSection>

      <SettingsSection title={t("options.badge")}>
        <SettingsRow
          label={t("options.showBadge")}
          description={t("options.showBadgeDesc")}
        >
          <Switch
            checked={settings.showCountBadge}
            onCheckedChange={(checked) =>
              setSettings((s) => ({ ...s, showCountBadge: checked }))
            }
          />
        </SettingsRow>
        {settings.showCountBadge && (
          <SettingsRow
            label={t("options.cacheBadge")}
            description={t("options.cacheBadgeDesc")}
          >
            <Switch
              checked={settings.useBadgeCache}
              onCheckedChange={(checked) =>
                setSettings((s) => ({ ...s, useBadgeCache: checked }))
              }
            />
          </SettingsRow>
        )}
        {settings.showCountBadge && settings.useBadgeCache && (
          <SettingsRow label={t("options.cacheDuration")} inset>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min="1"
                step="1"
                value={settings.badgeCacheExpireMs / 1000}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    badgeCacheExpireMs:
                      parseInt(e.target.value) * 1000 ||
                      DEFAULT_BADGE_CACHE_EXPIRE_MS,
                  }))
                }
                className="h-8 w-20 text-right"
              />
              <span className="text-xs text-muted-foreground">
                {t("options.seconds")}
              </span>
            </div>
          </SettingsRow>
        )}
      </SettingsSection>

      <SettingsSection title={t("options.appearance")}>
        <SettingsRow
          label={
            <span className="flex items-center gap-2">
              <SunMoon className="size-4 text-muted-foreground" />
              {t("options.theme")}
            </span>
          }
        >
          <div
            role="group"
            aria-label={t("options.theme")}
            className="flex items-center gap-0.5 rounded-md bg-muted p-0.5"
          >
            {THEME_OPTIONS.map(({ value, icon: Icon, label }) => (
              <Button
                key={value}
                variant="ghost"
                className={cn(
                  "h-auto rounded px-2 py-1 text-muted-foreground focus:bg-background/60",
                  theme === value &&
                    "bg-background text-foreground shadow-sm hover:bg-background focus:bg-background",
                )}
                aria-pressed={theme === value}
                aria-label={t(label)}
                title={t(label)}
                onClick={() => setTheme(value)}
              >
                <Icon className="size-3.5" />
              </Button>
            ))}
          </div>
        </SettingsRow>
        <SettingsRow
          label={
            <span className="flex items-center gap-2">
              <Globe className="size-4 text-muted-foreground" />
              {t("options.language")}
            </span>
          }
          description={t("options.languageDesc")}
        >
          <div
            role="group"
            aria-label={t("options.language")}
            className="flex items-center gap-0.5 rounded-md bg-muted p-0.5"
          >
            {LANG_OPTIONS.map(({ value, label }) => (
              <Button
                key={value}
                variant="ghost"
                className={cn(
                  "h-auto rounded px-2 py-1 text-xs text-muted-foreground focus:bg-background/60",
                  settings.lang === value &&
                    "bg-background text-foreground shadow-sm hover:bg-background focus:bg-background",
                )}
                aria-pressed={settings.lang === value}
                onClick={() => setSettings((s) => ({ ...s, lang: value }))}
              >
                {t(label)}
              </Button>
            ))}
          </div>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

function SettingsSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      <div className="flex flex-col divide-y rounded-lg border bg-card">
        {children}
      </div>
    </section>
  );
}

function SettingsRow({
  label,
  description,
  inset,
  children,
}: {
  label: React.ReactNode;
  description?: string;
  inset?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 px-3 py-2.5",
        inset && "bg-muted/40 pl-6",
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        {description && (
          <span className="text-xs text-muted-foreground">{description}</span>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
