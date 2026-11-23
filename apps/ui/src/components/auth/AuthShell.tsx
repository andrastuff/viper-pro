"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { ViperIcon } from "@/components/ui/viper-icon";
import { cn } from "@/lib/utils";

/** Centered card used by /setup and /login: brand mark, title, subtitle, content. */
export function AuthShell({ title, subtitle, children }: { readonly title: string; readonly subtitle?: string; readonly children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-[var(--brand-viper)] text-white"><ViperIcon size={18} /></span>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold leading-tight">{title}</h1>
            {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
          </div>
        </div>
        {children}
      </div>
    </main>
  );
}

interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  readonly label: string; readonly hint?: string | undefined;
  /** Password field with an eye button to show/hide what was typed (labels for screen readers). */
  readonly reveal?: { readonly show: string; readonly hide: string };
}

const inputClass = cn("h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition-colors",
  "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60");

/** Labelled input with an optional hint; uses the theme tokens so it follows light and dark mode. */
export function Field({ label, hint, id, className, reveal, type, ...input }: FieldProps) {
  const generated = React.useId();
  const fieldId = id ?? generated;
  const [visible, setVisible] = React.useState(false);
  // The hint stays outside <label>: the input's accessible name is the label only, the hint is its description.
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-sm font-medium">{label}</label>
      <div className="relative">
        <input id={fieldId} {...input} type={reveal && visible ? "text" : type} aria-describedby={hint ? `${fieldId}-hint` : undefined}
          className={cn(inputClass, reveal ? "pr-10" : "", className)} />
        {reveal ? (
          <button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? reveal.hide : reveal.show} aria-pressed={visible}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30">
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        ) : null}
      </div>
      {hint ? <span id={`${fieldId}-hint`} className="block text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

export function FormError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{message}</p>;
}
