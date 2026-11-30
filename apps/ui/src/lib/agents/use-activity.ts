"use client";

import { useEffect, useMemo, useState } from "react";
import { readBrowserToken } from "@/lib/auth/session";
import { createViperClient } from "@/lib/viper/client";
import { watchAgentActivity, type AgentObservation } from "./watch-activity";

export function useAgentActivity(id: string, active: boolean) {
  const api = useMemo(() => createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken }), []);
  const [observed, setObserved] = useState<AgentObservation>();
  useEffect(() => {
    if (!active || process.env.NEXT_PUBLIC_VIPER_DRIVER === "mock") return;
    return watchAgentActivity(api, id, setObserved);
  }, [api, id, active]);
  return observed;
}
