"use client";

import { useMemo } from "react";
import { standaloneAuth } from "@/lib/auth/session";
import { usePrefs } from "@/lib/prefs";
import type { SendOptions } from "./types";

/** Auto is the server default so older clients and non-Pro editions can omit the field. */
export function useSendOptions(compact = false): SendOptions {
  const { effort, delegation } = usePrefs();
  const off = standaloneAuth() && !compact && delegation === "off";
  return useMemo(() => off ? { effort, delegation: "off" } : { effort }, [effort, off]);
}
