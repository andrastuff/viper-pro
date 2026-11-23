"use client";

import * as React from "react";

const second = () => Math.floor(Date.now() / 1000) * 1000;
const noSubscription = () => () => undefined;

/**
 * Wall clock (whole seconds) that ticks every second while `active`, for live run clocks. Never read during the
 * server prerender (cacheComponents refuses `Date.now()` there): the server snapshot is 0, the client reads the
 * time after hydration.
 */
export function useNow(active: boolean): number {
  const subscribe = React.useMemo(() => (active ? (tick: () => void) => {
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  } : noSubscription), [active]);
  return React.useSyncExternalStore(subscribe, second, () => 0);
}
