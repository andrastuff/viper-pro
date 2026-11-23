"use client";

import * as React from "react";
import { CheckCircle2, KeyRound, ShieldAlert } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import type { ToolActivity } from "@/lib/chat/types";
import { extractHandoverData, type BrowserHandoverData } from "./types";
import { cn } from "@/lib/utils";

/**
 * Login handover: Viper's browser session is its own (headless), so the user does not log in there. They send what the
 * login needs in the chat (username + password, an OTP code or a CAPTCHA answer) and Viper logs in itself with
 * browser_login. Passwords in tool arguments are masked on screen (lib/chat/mask-secrets.ts).
 */
function reasonMeta(reason: BrowserHandoverData["reason"]) {
  if (reason === "captcha_detected") {
    return { title: "Jawaban CAPTCHA diperlukan", ask: "Kirim jawaban CAPTCHA yang terlihat di halaman.", color: "text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10" };
  }
  if (reason === "mfa_required") {
    return { title: "Kode verifikasi (OTP / 2FA) diperlukan", ask: "Kirim kode OTP dari email, SMS atau aplikasi autentikator Anda.", color: "text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10" };
  }
  if (reason === "bot_verification") {
    return { title: "Pemeriksaan keamanan situs", ask: "Situs meminta verifikasi manusia; kirim informasi yang diminta di halaman.", color: "text-purple-600 dark:text-purple-400 border-purple-500/30 bg-purple-500/10" };
  }
  return { title: "Login diperlukan", ask: "Kirim username (atau email) dan password akun ini di chat.", color: "text-[var(--brand-viper)] border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/10" };
}

function Steps({ ask }: { readonly ask: string }) {
  const steps = [ask, "Viper login sendiri di browsernya, lalu melanjutkan tugas.", "Jika diminta kode OTP/2FA, kirim kodenya di chat juga."];
  return (
    <ol className="my-2.5 space-y-1.5 text-xs text-muted-foreground">
      {steps.map((step, index) => (
        <li key={step} className="flex items-start gap-2">
          <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[10px] font-semibold text-foreground">{index + 1}</span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

export function BrowserHandoverCard({ tool }: { readonly tool: ToolActivity }) {
  const data = extractHandoverData(tool);
  const { state } = useChat();
  // Answered once the user wrote after this request (also after a reload).
  const toolIndex = state.messages.findIndex((m) => m.tools.some((t) => t.id === tool.id));
  const answered = toolIndex >= 0 && state.messages.slice(toolIndex + 1).some((m) => m.role === "user");
  if (!data) return null;
  const meta = reasonMeta(data.reason);
  let host = "";
  try { host = data.url ? new URL(data.url).host : ""; } catch { host = ""; }
  return (
    <section className="overflow-hidden rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5 shadow-xs dark:border-amber-500/30 dark:bg-amber-500/10">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-400">
            {answered ? <CheckCircle2 className="size-4.5" /> : <ShieldAlert className="size-4.5" />}
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">Viper perlu bantuan login</h4>
            <p className="truncate text-xs font-medium text-foreground">{meta.title}{host ? ` · ${host}` : ""}</p>
          </div>
        </div>
        <span className={cn("shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold", meta.color)}>{answered ? "Sudah dibalas" : "Balas di chat"}</span>
      </div>
      {data.message ? <p className="mt-2 text-xs text-muted-foreground">{data.message}</p> : null}
      {answered ? null : <Steps ask={meta.ask} />}
      <p className="flex items-center gap-1.5 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
        <KeyRound className="size-3.5 shrink-0" />
        Password tersimpan di riwayat percakapan dan dikirim ke penyedia model AI; di layar ditampilkan tersamar.
      </p>
    </section>
  );
}
