import { format } from "date-fns";

export function normalizeI18nLanguage(language: string | undefined) {
  if (!language) {
    return undefined;
  }

  if (language === "zhtw") {
    return "zh-TW";
  }

  return language.replace("_", "-");
}

export function formatLocalDate(
  date: Date,
  formatStr: string,
  language?: string,
) {
  const locale = normalizeI18nLanguage(language);

  const formatWithIntl = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(locale, options).format(date);
    } catch (error) {
      if (error instanceof RangeError) {
        return new Intl.DateTimeFormat(undefined, options).format(date);
      }

      throw error;
    }
  };

  const timeZone = "Asia/Ho_Chi_Minh";
  const normalized = normalizeI18nLanguage(language);
  const isVi = normalized?.toLowerCase().startsWith("vi");
  if (isVi) {
    const datePart = formatWithIntl({
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone,
    });
    if (formatStr === "PP, p") {
      const timePart = formatWithIntl({
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone,
      });
      return `${datePart} ${timePart}`;
    }
    if (formatStr === "PP" || formatStr === "PPP") {
      return datePart;
    }
  }

  if (formatStr === "PP, p") {
    return formatWithIntl({
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    });
  }

  if (formatStr === "PPP") {
    return formatWithIntl({
      dateStyle: "long",
      timeZone,
    });
  }

  if (formatStr === "PP") {
    return formatWithIntl({
      dateStyle: "medium",
      timeZone,
    });
  }

  return format(date, formatStr);
}

export function formatRelativeTime(
  date: Date,
  language?: string,
  now: Date = new Date(),
) {
  const locale = normalizeI18nLanguage(language) ?? "vi";
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  const formatter = (options?: Intl.RelativeTimeFormatOptions) => {
    try {
      return new Intl.RelativeTimeFormat(locale, options);
    } catch {
      return new Intl.RelativeTimeFormat("vi", options);
    }
  };
  if (abs < 60) {
    return formatter({ numeric: "auto" }).format(seconds, "second");
  }
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) {
    return formatter().format(minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) {
    return formatter().format(hours, "hour");
  }
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) {
    return formatter().format(days, "day");
  }
  const months = Math.round(days / 30);
  if (Math.abs(months) < 12) {
    return formatter().format(months, "month");
  }
  return formatter().format(Math.round(months / 12), "year");
}
