"use client";

import * as React from "react";
import { AlertCircle, Eye, EyeOff } from "lucide-react";
import { ViperWave } from "@/components/ui/ViperWave";
import { ViperLogo } from "@/components/ui/viper-logo";
import { cn } from "@/lib/utils";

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
    <main className="flex min-h-dvh flex-col items-center gap-6 bg-linear-to-b from-muted to-background px-4 py-6 text-foreground">
      <header className="relative z-10 flex w-full max-w-6xl items-center justify-between px-2 sm:px-6">
        <ViperLogo href={logoHref} size="md" />
      </header>

      <div className="my-auto w-full max-w-md rounded-3xl border border-border bg-card px-5 pt-4 pb-7 shadow-[var(--elevation)] sm:px-9 sm:pt-6 sm:pb-9">
        <div className="mb-7 text-center">
          <ViperWave />
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-balance">{title}</h1>
          {subtitle ? <p className="mt-1.5 text-sm text-balance text-muted-foreground">{subtitle}</p> : null}
        </div>
        {children}
      </div>

      {/* Footer micro-details */}
      <footer className="relative z-10 w-full max-w-6xl px-2 sm:px-6 pb-2 text-center">
        <p className="text-xs text-muted-foreground">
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
  "h-11 w-full rounded-xl border border-input/80 bg-background/60 px-3.5 text-base sm:text-sm outline-none transition-colors shadow-2xs",
  "placeholder:text-muted-foreground/60 hover:border-input hover:bg-background/90 focus:border-[var(--brand-viper)] focus:bg-background focus:ring-4 focus:ring-[var(--brand-viper)]/15 disabled:opacity-60"
);

/** Labelled input with an optional hint; uses theme tokens so it follows light and dark mode. */
export function Field({ label, hint, id, className, reveal, type, ...input }: FieldProps) {
  const generated = React.useId();
  const fieldId = id ?? generated;
  const [visible, setVisible] = React.useState(false);
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-[13px] font-medium text-foreground">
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
