import { cookies } from "next/headers";

import type { UserLocalSettings } from "./types";
import {
  LEGACY_USER_LOCAL_SETTINGS_COOKIE_NAME,
  parseUserLocalSettings,
  USER_LOCAL_SETTINGS_COOKIE_NAME,
} from "./types";

export async function getUserLocalSettings(): Promise<UserLocalSettings> {
  const cookieStore = await cookies();
  const userSettings =
    cookieStore.get(USER_LOCAL_SETTINGS_COOKIE_NAME) ??
    cookieStore.get(LEGACY_USER_LOCAL_SETTINGS_COOKIE_NAME);
  return parseUserLocalSettings(userSettings?.value);
}
