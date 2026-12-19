import { useEffect, useState } from "react";
import { formatLocalDate, formatRelativeTime } from "@/lib/date-format";

export default function useRelativeTime(date: Date, language?: string) {
  const [state, setState] = useState({
    fromNow: "",
    localCreatedAt: "",
  });

  // This is to avoid hydration errors when server and clients are in different timezones
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setState({
      fromNow: formatRelativeTime(date, language),
      localCreatedAt: formatLocalDate(date, "PP, p", language),
    });
  }, [date, language]);

  return state;
}
