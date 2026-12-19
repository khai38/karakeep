"use client";

import { useSyncExternalStore } from "react";

const subscribeNoop = () => () => undefined;

// Returns the server snapshot during SSR/hydration and the client value after
// hydration, without a setState-in-effect round trip.
export function useClientValue<T>(client: () => T, server: T): T {
  return useSyncExternalStore(subscribeNoop, client, () => server);
}
