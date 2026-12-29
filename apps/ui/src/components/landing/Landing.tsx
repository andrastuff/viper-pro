"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, Code2, Cpu, ShieldCheck, Terminal } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ViperWave } from "@/components/ui/ViperWave";
import { ViperLogo } from "@/components/ui/viper-logo";
import { loginUrl, readBrowserToken, standaloneAuth } from "@/lib/auth/session";
import { cn } from "@/lib/utils";

const noSubscription = () => () => undefined;
const useSignedIn = () => React.useSyncExternalStore(noSubscription, () => readBrowserToken() !== null, () => false);

function Header() {
  const signedIn = useSignedIn();
  const chat = () => new URL("/chat", window.location.origin).toString();
  const signIn = () => window.location.assign(standaloneAuth() ? chat() : loginUrl(chat()));

  return (
    <header className="sticky top-0 z-20 border-b border-border/60 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <ViperLogo href="/" size="md" />
        </div>
        <div className="flex items-center gap-2">
          {signedIn ? (
            <Link href="/chat" className={cn(buttonVariants({ size: "sm" }), "gap-1.5 text-xs")}>
              Buka Workspace <ArrowRight className="size-3.5" />
            </Link>
          ) : (
            <>
              <button type="button" onClick={signIn} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-xs")}>
                Masuk
              </button>
              <Link href="/chat" className={cn(buttonVariants({ size: "sm" }), "gap-1.5 text-xs")}>
                Buka Chat <ArrowRight className="size-3.5" />
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative pt-8 pb-9 text-center sm:pt-12 sm:pb-12">
      <ViperWave />
      <p className="mt-3 text-xs font-medium tracking-wide text-muted-foreground sm:text-sm">
        Platform Agen Otonom Self-Hosted
      </p>
      <h1 className="mx-auto mt-3 max-w-3xl text-[32px] leading-[1.1] font-bold tracking-[-0.045em] text-balance sm:text-[54px]">
        Agen AI Otonom <span className="block text-brand-viper">untuk Workspace Anda</span>
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-[15px] leading-relaxed text-balance text-muted-foreground sm:text-lg">
        Jalankan perintah, periksa kode, dan olah data di mesin Anda. Pilih model AI dan atur tindakan yang perlu persetujuan Anda.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link href="/chat" className={cn(buttonVariants({ size: "lg" }), "gap-2 shadow-sm")}>
          Mulai Workspace <ArrowRight className="size-4" />
        </Link>
        <Link href="/setup" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "border-border/80")}>
          Konfigurasi
        </Link>
      </div>
    </section>
  );
}

function TerminalShowcase() {
  return (
    <div className="mx-auto max-w-3xl overflow-hidden rounded-2xl border border-slate-700 bg-[#111b30] font-mono text-xs text-slate-200 shadow-[0_18px_45px_-18px_#213d7570] ring-6 ring-brand-viper/5 sm:text-[13px]">
      <div className="flex h-11 items-center justify-between border-b border-white/10 bg-white/5 px-4">
        <div className="flex items-center gap-1.5">
          <div className="size-2.5 rounded-full bg-rose-500/80" />
          <div className="size-2.5 rounded-full bg-amber-500/80" />
          <div className="size-2.5 rounded-full bg-emerald-500/80" />
          <span className="ml-2 text-[11px] text-slate-300">viper-pro · local-runner</span>
        </div>
        <span className="hidden font-sans text-xs text-slate-300 sm:inline">127.0.0.1:4400</span>
      </div>
      <div className="space-y-2 p-4 leading-relaxed [overflow-wrap:anywhere] sm:p-6">
        <div className="text-slate-300">
          <span className="text-blue-300 font-semibold">$</span> viper run &quot;Analisis struktur workspace dan siapkan optimasi&quot;
        </div>
        <div className="text-slate-300">› Model: Autonomous Agent · Mode: Seimbang</div>
        <div className="text-zinc-300">
          › [Tool] <span className="text-sky-400 font-semibold">os.list_processes</span>(sort=&quot;cpu&quot;, limit=3)
        </div>
        <div className="text-zinc-300">
          › [Tool] <span className="text-sky-400 font-semibold">os.read_dir</span>(path=&quot;./logs&quot;) → 14 file ditemukan (42.8 MB)
        </div>
        <div className="text-amber-300">
          › [Safety] Persetujuan diperlukan: Hapus file log lama (&gt; 7 hari)
        </div>
        <div className="flex items-center gap-1 text-emerald-400">
          <Check className="size-3.5" /> Persetujuan diterima · 11 file dibersihkan (38 MB dibebaskan)
        </div>
        <div className="border-t border-white/10 pt-2 text-slate-300">
          ✓ Tugas selesai dalam 4 langkah · Laporan siap di workspace
        </div>
      </div>
    </div>
  );
}

const CAPABILITIES = [
  {
    icon: Terminal,
    title: "Native OS & Diagnostics",
    body: "Jalankan perintah terminal, pantau CPU dan RAM, serta kelola file di Windows, Linux, dan macOS.",
  },
  {
    icon: Cpu,
    title: "Multi-Model Intelligence",
    body: "Pilih model yang sesuai untuk jawaban singkat atau analisis yang lebih mendalam.",
  },
  {
    icon: ShieldCheck,
    title: "Human-in-the-Loop Safety",
    body: "Tentukan kapan Viper perlu meminta izin sebelum mengubah file atau menjalankan perintah.",
  },
  {
    icon: Code2,
    title: "Python Sandbox & Data",
    body: "Olah data lokal dan buat grafik dengan Python di lingkungan terisolasi.",
  },
] as const;

function Capabilities() {
  return (
    <section aria-labelledby="capabilities-heading" className="mx-auto max-w-3xl py-16">
      <h2 id="capabilities-heading" className="text-xl font-bold tracking-tight text-foreground">
        Fitur utama
      </h2>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {CAPABILITIES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
            <div className="flex size-9 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
              <Icon className="size-4" />
            </div>
            <h3 className="mt-3.5 text-base font-semibold text-foreground">{title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">{body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function ActionBanner() {
  return (
    <section className="border-t border-border/60 py-16 text-center">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border/70 bg-card/50 p-8 shadow-xs backdrop-blur-sm sm:p-10">
        <h3 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Kendalikan Otomasi di Mesin Anda
        </h3>
        <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground sm:text-base">
          Buka ruang kerja otonom untuk menjalankan perintah shell, analisis kode, dan manipulasi data secara privat.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link href="/chat" className={cn(buttonVariants({ size: "default" }), "gap-2 shadow-xs")}>
            Buka Workspace <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-border/60 bg-muted/20">
      <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:px-6">
        <span>© 2026 Duluin · Viper Pro Autonomous Platform</span>
        <div className="flex items-center gap-4">
          <Link href="/setup" className="hover:text-foreground">Setup</Link>
          <Link href="/chat" className="hover:text-foreground">Workspace</Link>
        </div>
      </div>
    </footer>
  );
}

/** Public landing (/): Viper Pro self-hosted autonomous agent platform. */
export function Landing() {
  return (
    <div className="relative flex min-h-dvh flex-col bg-background text-foreground">
      <Header />
      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 px-4 sm:px-6">
        <Hero />
        <TerminalShowcase />
        <Capabilities />
        <ActionBanner />
      </main>
      <Footer />
    </div>
  );
}
