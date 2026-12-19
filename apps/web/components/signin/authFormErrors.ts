import type { TFunction } from "i18next";
import type { z } from "zod";

/**
 * Zod's default messages read like type errors ("Too small: expected string to
 * have >=8 characters"). The shared schemas stay as they are for the API, and
 * auth forms pass this to `zodResolver` to get messages meant for people.
 */
export function humanAuthErrors(t: TFunction): { error: z.core.$ZodErrorMap } {
  return {
    error: (issue) => {
      switch (issue.code) {
        case "too_small":
          return issue.origin === "string"
            ? t("auth.errors.too_small", { count: issue.minimum as number })
            : undefined;
        case "too_big":
          return issue.origin === "string"
            ? t("auth.errors.too_big", { count: issue.maximum as number })
            : undefined;
        case "invalid_format":
          if (issue.format !== "email") {
            return undefined;
          }
          return issue.input === ""
            ? t("auth.errors.email_required")
            : t("auth.errors.invalid_email");
        case "invalid_type":
          return t("auth.errors.required");
        default:
          return undefined;
      }
    },
  };
}
