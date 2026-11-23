"use client";

import * as React from "react";
import { AlertCircle, Eye, EyeOff } from "lucide-react";
import { ViperIcon } from "@/components/ui/viper-icon";
import { ViperLogo } from "@/components/ui/viper-logo";
import { cn } from "@/lib/utils";

function AuthBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* Soft radial ambient glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 size-[36rem] rounded-full bg-[var(--brand-viper)]/[0.07] blur-[130px] dark:bg-[var(--brand-viper)]/[0.12]" />

      {/* Subtle modern diagonal grid pattern */}
      <svg
        className="absolute inset-0 size-full stroke-foreground/[0.035] [mask-image:radial-gradient(ellipse_at_center,white_20%,transparent_75%)] dark:stroke-white/[0.045]"
        width="100%"
        height="100%"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="auth-diagonal-grid"
            width="28"
            height="28"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <path d="M 0,0 L 28,0 M 0,0 L 0,28" fill="none" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#auth-diagonal-grid)" />
      </svg>
    </div>
  );
}

/** Centered card with modern subtle ambient styling used by /setup and /login. */
export function AuthShell({
  title,
  subtitle,
  children,
  logoHref,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly children: React.ReactNode;
  readonly logoHref?: string;
}) {
  return (
    <main className="relative flex min-h-dvh flex-col justify-between items-center bg-gradient-to-b from-background via-background to-muted/20 px-4 py-6 text-foreground selection:bg-[var(--brand-viper)]/20 selection:text-[var(--brand-viper)]">
      <AuthBackground />

      {/* Top bar spanning width, placing logo at top-left */}
      <header className="relative z-10 flex w-full max-w-6xl items-center justify-between px-2 sm:px-6">
        <ViperLogo href={logoHref} size="md" />
      </header>

      {/* Main card */}
      <div className="relative z-10 my-auto w-full max-w-md rounded-2xl border border-border/80 bg-card/90 p-6 shadow-xl shadow-black/5 backdrop-blur-md transition-all sm:p-8 dark:border-border/60 dark:bg-card/85 dark:shadow-2xl dark:shadow-black/50">
        <div className="mb-6 flex items-center gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-[var(--brand-viper)] to-[var(--brand-viper)]/80 text-white shadow-md shadow-[var(--brand-viper)]/25 ring-1 ring-white/20">
            <ViperIcon size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight text-foreground leading-snug">
              {title}
            </h1>
            {subtitle ? (
              <p className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
        {children}
      </div>

      {/* Footer micro-details */}
      <footer className="relative z-10 w-full max-w-6xl px-2 sm:px-6 pb-2 text-center">
        <p className="text-[11px] text-muted-foreground/75">
          Viper Pro · Autonomous Engineering Platform
        </p>
      </footer>
    </main>
  );
}

interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  readonly label: string;
  readonly hint?: string | undefined;
  /** Password field with an eye button to show/hide what was typed (labels for screen readers). */
  readonly reveal?: { readonly show: string; readonly hide: string };
}

const inputClass = cn(
  "h-11 w-full rounded-xl border border-input/80 bg-background/60 px-3.5 text-sm outline-none transition-all shadow-2xs",
  "placeholder:text-muted-foreground/60 hover:border-input hover:bg-background/90 focus:border-[var(--brand-viper)] focus:bg-background focus:ring-4 focus:ring-[var(--brand-viper)]/15 disabled:opacity-60"
);

/** Labelled input with an optional hint; uses theme tokens so it follows light and dark mode. */
export function Field({ label, hint, id, className, reveal, type, ...input }: FieldProps) {
  const generated = React.useId();
  const fieldId = id ?? generated;
  const [visible, setVisible] = React.useState(false);
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-xs font-medium tracking-wide text-foreground/80">
        {label}
      </label>
      <div className="relative">
        <input
          id={fieldId}
          {...input}
          type={reveal && visible ? "text" : type}
          aria-describedby={hint ? `${fieldId}-hint` : undefined}
          className={cn(inputClass, reveal ? "pr-10" : "", className)}
        />
        {reveal ? (
          <button
            type="button"
            onClick={() => setVisible(!visible)}
            aria-label={visible ? reveal.hide : reveal.show}
            aria-pressed={visible}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-xl text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        ) : null}
      </div>
      {hint ? (
        <span id={`${fieldId}-hint`} className="block text-xs text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function FormError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive"
    >
      <AlertCircle className="size-4 shrink-0 mt-0.5" aria-hidden />
      <span>{message}</span>
    </div>
  );
}
