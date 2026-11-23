"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, Code2, Cpu, ShieldCheck, Terminal } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ViperLogo } from "@/components/ui/viper-logo";
import { loginUrl, readBrowserToken, standaloneAuth } from "@/lib/auth/session";
import { cn } from "@/lib/utils";

const noSubscription = () => () => undefined;
const useSignedIn = () => React.useSyncExternalStore(noSubscription, () => readBrowserToken() !== null, () => false);

function LandingBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute top-16 left-1/2 -translate-x-1/2 size-[38rem] rounded-full bg-[var(--brand-viper)]/[0.07] blur-[140px] dark:bg-[var(--brand-viper)]/[0.12]" />
      <svg
        className="absolute inset-0 size-full stroke-foreground/[0.035] [mask-image:radial-gradient(ellipse_at_center,white_20%,transparent_75%)] dark:stroke-white/[0.045]"
        width="100%"
        height="100%"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern id="landing-grid" width="28" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M 0,0 L 28,0 M 0,0 L 0,28" fill="none" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#landing-grid)" />
      </svg>
    </div>
  );
}

function Header() {
  const signedIn = useSignedIn();
  const chat = () => new URL("/chat", window.location.origin).toString();
  const signIn = () => window.location.assign(standaloneAuth() ? chat() : loginUrl(chat()));

  return (
    <header className="sticky top-0 z-20 border-b border-border/60 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <ViperLogo href="/" size="md" badge="AGENT" />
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
    <section className="relative pt-16 pb-10 text-center sm:pt-24 sm:pb-14">
      <div className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-card/60 px-3.5 py-1 text-xs font-medium text-muted-foreground shadow-xs backdrop-blur-sm">
        <Terminal className="size-3.5 text-[var(--brand-viper)]" />
        <span>Platform Agen Otonom Self-Hosted</span>
      </div>
      <h1 className="mx-auto mt-6 max-w-3xl text-3xl font-bold tracking-tight text-foreground sm:text-5xl sm:leading-[1.15]">
        Agen AI Otonom untuk Workspace Anda
      </h1>
      <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
        Jalankan agen cerdas mandiri langsung di mesin Anda. Dilengkapi eksekusi tools OS native, orkestrasi multi-model cerdas, sandbox Python terisolasi, dan kontrol persetujuan penuh.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link href="/chat" className={cn(buttonVariants({ size: "lg" }), "gap-2 shadow-sm")}>
          Mulai Workspace <ArrowRight className="size-4" />
        </Link>
        <Link href="/setup" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "border-border/80")}>
          Konfigurasi Setup
        </Link>
      </div>
    </section>
  );
}

function TerminalShowcase() {
  return (
    <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-border/80 bg-zinc-950 font-mono text-xs text-zinc-300 shadow-xl shadow-black/10 dark:border-zinc-800">
      <div className="flex h-9 items-center justify-between border-b border-zinc-800/80 bg-zinc-900/60 px-3.5">
        <div className="flex items-center gap-1.5">
          <div className="size-2.5 rounded-full bg-rose-500/80" />
          <div className="size-2.5 rounded-full bg-amber-500/80" />
          <div className="size-2.5 rounded-full bg-emerald-500/80" />
          <span className="ml-2 text-[11px] text-zinc-400">viper-pro · local-runner</span>
        </div>
        <span className="text-[10px] text-zinc-400 font-sans">127.0.0.1:4400</span>
      </div>
      <div className="space-y-2 p-4 leading-relaxed">
        <div className="text-zinc-400">
          <span className="text-[var(--brand-viper)] font-semibold">$</span> viper run &quot;Analisis struktur workspace dan siapkan optimasi&quot;
        </div>
        <div className="text-zinc-400">› Model: Autonomous Agent · Mode: Seimbang</div>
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
        <div className="border-t border-zinc-800/80 pt-2 text-zinc-400">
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
    body: "Eksekusi perintah terminal, inspeksi proses sistem CPU/RAM, dan manipulasi filesystem native di Windows, Linux, dan macOS.",
  },
  {
    icon: Cpu,
    title: "Multi-Model Intelligence",
    body: "Dukungan multi-model fleksibel. Alihkan penalaran dan kapabilitas model secara terarah sesuai kompleksitas dan kecepatan tugas.",
  },
  {
    icon: ShieldCheck,
    title: "Human-in-the-Loop Safety",
    body: "Mode aman bawaan. Setiap aksi penting yang memodifikasi file berharga atau mengeksekusi perintah kritis selalu meminta persetujuan eksplisit.",
  },
  {
    icon: Code2,
    title: "Python Sandbox & Data",
    body: "Lingkungan eksekusi terisolasi untuk visualisasi grafik, perhitungan analitik, pengolahan dataset lokal, dan integrasi protokol MCP.",
  },
] as const;

function Capabilities() {
  return (
    <section aria-labelledby="capabilities-heading" className="border-t border-border/60 py-16">
      <h2 id="capabilities-heading" className="text-xl font-bold tracking-tight text-foreground">
        Fitur & Arsitektur Utama
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Dirancang untuk developer, teknisi, dan workflow lokal yang membutuhkan kontrol otonom penuh.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {CAPABILITIES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-xl border border-border/70 bg-card/60 p-5 shadow-2xs backdrop-blur-xs transition-colors hover:border-border hover:bg-card/80">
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
      <LandingBackground />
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
