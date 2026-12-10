"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { readBrowserToken } from "@/lib/auth/session";
import { createViperClient } from "@/lib/viper/client";
import { terminalAgent } from "./activity";
import { replayAgentActivity, watchAgentActivity, type AgentObservation } from "./watch-activity";

export function useAgentActivity(id: string, active: boolean) {
  const api = useMemo(() => createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken }), []);
  const [state, setState] = useState<{ readonly id: string; readonly value: AgentObservation }>();
  const doneIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (doneIdRef.current === id || process.env.NEXT_PUBLIC_VIPER_DRIVER === "mock") return;
    const publish = (value: AgentObservation) => {
      if (terminalAgent(value.activity.status)) doneIdRef.current = id;
      setState({ id, value });
    };
    if (active) return watchAgentActivity(api, id, publish);
    return replayAgentActivity(api, id, (value) => { doneIdRef.current = id; setState({ id, value }); });
  }, [api, id, active]);

  return state?.id === id ? state.value : undefined;
}
