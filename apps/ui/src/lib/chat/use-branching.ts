"use client";

import { useCallback, useMemo, useState } from "react";
import { readBrowserToken } from "@/lib/auth/session";
import { createViperClient } from "@/lib/viper/client";
import { branchConversation, type BranchRequest } from "./branching";
import { useChat } from "./use-chat";
import { BUSY_STATUSES } from "./types";

const PROBLEM_TEXT: Readonly<Record<string, string>> = {
  busy: "Tunggu sampai Viper selesai sebelum membuat cabang.",
  unfinished: "Giliran ini belum selesai, jadi belum bisa dicabangkan.",
  unknown: "Pesan ini belum tersimpan. Muat ulang percakapan lalu coba lagi.",
  failed: "Cabang gagal dibuat. Coba lagi sebentar.",
};

/**
 * Branching actions for message menus (components/chat/branching). Off with the mock driver and before the first
 * answer exists; `run` reports a short problem text instead of throwing.
 */
export function useBranching() {
  const { state, driver } = useChat();
  const api = useMemo(() => createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken }), []);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const available = process.env.NEXT_PUBLIC_VIPER_DRIVER !== "mock" && state.conversationId !== null;
  const idle = !BUSY_STATUSES.includes(state.status);
  const run = useCallback(async (request: BranchRequest) => {
    if (pending) return;
    setPending(true); setProblem(null);
    try {
      const result = await branchConversation({ api, driver }, request);
      if (result) setProblem(PROBLEM_TEXT[result] ?? PROBLEM_TEXT.failed!);
    } catch { setProblem(PROBLEM_TEXT.failed!); }
    finally { setPending(false); }
  }, [api, driver, pending]);
  return { available, idle, pending, problem, clearProblem: () => setProblem(null), run };
}
