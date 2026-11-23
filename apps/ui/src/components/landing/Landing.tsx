"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Database, History, ShieldCheck } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ViperIcon } from "@/components/ui/viper-icon";
import { loginUrl, readBrowserToken, standaloneAuth } from "@/lib/auth/session";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const noSubscription = () => () => undefined;
const useSignedIn = () => React.useSyncExternalStore(noSubscription, () => readBrowserToken() !== null, () => false);

/** Public landing (/): what Ask Viper does, honest and short; starters open /chat pre-filled. */
export function Landing() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 sm:px-6">
        <Hero />
        <Starters />
        <HowItWorks />
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <span>© 2026 Duluin</span>
          <Link href="/chat" className="hover:text-foreground">Ask Viper</Link>
        </div>
      </footer>
    </div>
  );
}

function Header() {
  const signedIn = useSignedIn();
  const chat = () => new URL("/chat", window.location.origin).toString();
  const signIn = () => window.location.assign(standaloneAuth() ? chat() : loginUrl(chat()));
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <span aria-hidden className="flex size-7 items-center justify-center rounded-lg bg-[var(--brand-viper)] text-white"><ViperIcon size={15} /></span>
          Ask Viper
        </Link>
        {signedIn ? (
          <Link href="/chat" className={buttonVariants({ size: "sm" })}>Buka Ask Viper</Link>
        ) : (
          <button type="button" onClick={signIn} className={buttonVariants({ size: "sm" })}>Masuk</button>
        )}
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="py-20 sm:py-28">
      <h1 className="max-w-3xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
        Tanya data HR Anda. Ask Viper yang mencarikan.
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-8 text-muted-foreground">
        Terhubung ke Workin: profil karyawan, kehadiran, dan jadwal shift. Aksi yang mengubah data, seperti membuat jadwal,
        selalu menunggu persetujuan Anda.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/chat" className={cn(buttonVariants({ size: "lg" }), "gap-2")}>
          Mulai bertanya <ArrowRight className="size-4" />
        </Link>
      </div>
    </section>
  );
}

function Starters() {
  const { t } = useI18n();
  return (
    <section aria-labelledby="starters" className="border-t border-border py-16">
      <h2 id="starters" className="text-xl font-semibold">Coba tanyakan</h2>
      <p className="mt-1 text-sm text-muted-foreground">Pertanyaan terisi di kolom chat; Anda tinggal menekan kirim.</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {t.empty.suggestions.map((item) => (
          <li key={item.title}>
            <Link href={`/chat?prompt=${encodeURIComponent(item.prompt)}`}
              className="group flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3.5 text-[15px] hover:bg-accent">
              {item.title}
              <ArrowUpRight className="size-4 text-muted-foreground group-hover:text-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const POINTS = [
  { icon: Database, title: "Data langsung dari Workin", body: "Jawaban diambil dari layanan karyawan dan kehadiran yang Anda pakai setiap hari, sesuai hak akses akun Anda." },
  { icon: ShieldCheck, title: "Aksi selalu minta persetujuan", body: "Viper menampilkan detail lengkap sebelum mengubah data. Tidak ada yang dijalankan tanpa Anda menekan Setujui." },
  { icon: History, title: "Riwayat di tangan Anda", body: "Lanjutkan obrolan dari aplikasi Duluin mana pun, sematkan yang penting, atau hapus kapan saja." },
] as const;

function HowItWorks() {
  return (
    <section aria-labelledby="how" className="border-t border-border py-16">
      <h2 id="how" className="text-xl font-semibold">Cara kerjanya</h2>
      <div className="mt-6 grid gap-8 sm:grid-cols-3">
        {POINTS.map(({ icon: Icon, title, body }) => (
          <div key={title}>
            <Icon className="size-5 text-[var(--brand-viper)]" />
            <h3 className="mt-3 font-medium">{title}</h3>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
