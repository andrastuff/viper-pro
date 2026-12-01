"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { readBrowserToken } from "@/lib/auth/session";
import { createViperClient } from "@/lib/viper/client";
import { branchConversation, type BranchRequest } from "./branching";
import { useChat } from "./use-chat";
import { BUSY_STATUSES } from "./types";

const PROBLEM_TEXT: Readonly<Record<string, string>> = {
  busy: "Tunggu sampai Viper selesai sebelum membuat cabang.",
  unfinished: "Giliran ini belum selesai, jadi belum bisa dicabangkan.",
  imageOnly: "Pesan yang hanya berisi gambar belum bisa dicabangkan.",
  unknown: "Pesan ini belum tersimpan. Muat ulang percakapan lalu coba lagi.",
  failed: "Cabang gagal dibuat. Coba lagi sebentar.",
};

// One branch at a time for the whole thread: every bubble's menu reads this, so a second click elsewhere while a
// fork is in flight cannot start another one (the chat itself stays idle during the fork request).
let inFlight = false;
const listeners = new Set<() => void>();
const setInFlight = (value: boolean) => { inFlight = value; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/**
 * Branching actions for message menus (components/chat/branching). Off with the mock driver and before the first
 * answer exists. `run` resolves true on success; a problem is reported as short text instead of throwing.
 */
export function useBranching() {
  const { state, driver } = useChat();
  const api = useMemo(() => createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken }), []);
  const pending = useSyncExternalStore(subscribe, () => inFlight, () => false);
  const [problem, setProblem] = useState<string | null>(null);
  const available = process.env.NEXT_PUBLIC_VIPER_DRIVER !== "mock" && state.conversationId !== null;
  const idle = !BUSY_STATUSES.includes(state.status) && !pending;
  const run = useCallback(async (request: BranchRequest): Promise<boolean> => {
    if (inFlight) return false;
    setInFlight(true); setProblem(null);
    try {
      const result = await branchConversation({ api, driver }, request);
      if (result) setProblem(PROBLEM_TEXT[result] ?? PROBLEM_TEXT.failed!);
      return result === null;
    } catch { setProblem(PROBLEM_TEXT.failed!); return false; }
    finally { setInFlight(false); }
  }, [api, driver]);
  return { available, idle, pending, problem, clearProblem: () => setProblem(null), run };
}
