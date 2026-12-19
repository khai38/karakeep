import { describe, expect, it } from "vitest";

import { defaultLng, fallbackLng } from "./settings";
import en from "./locales/en/translation.json";
import vi from "./locales/vi/translation.json";
import {
  LEGACY_USER_LOCAL_SETTINGS_COOKIE_NAME,
  parseUserLocalSettings,
} from "../userLocalSettings/types";

function flatKeys(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return [prefix];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
    flatKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe("Vietnamese default i18n", () => {
  it("defaults to Vietnamese for new visitors and supports legacy cookies", () => {
    expect(defaultLng).toBe("vi");
    expect(fallbackLng).toBe("en");
    expect(parseUserLocalSettings(undefined).lang).toBe("vi");
    expect(parseUserLocalSettings('{"lang":"en"}').lang).toBe("en");
    expect(LEGACY_USER_LOCAL_SETTINGS_COOKIE_NAME).toBe(
      "hoarder-user-local-settings",
    );
  });

  it("keeps every English key translated in Vietnamese", () => {
    const missing = flatKeys(en).filter((key) => !flatKeys(vi).includes(key));
    expect(missing).toEqual([]);
  });
});
