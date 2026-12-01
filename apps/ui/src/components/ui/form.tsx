"use client";

import * as React from "react";
import { CircleAlert, CircleCheck, Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Form kit for settings dialogs (plugins, connections). One look everywhere: 36 px fields, 13 px labels, short hints,
 * groups separated by a thin rule, inline status with an icon, and a footer with a destructive action on the left.
 */
export const fieldClass = "h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground shadow-2xs transition-colors "
  + "placeholder:text-muted-foreground/70 focus:border-[var(--brand-viper)]/60 focus:outline-none focus:ring-3 focus:ring-[var(--brand-viper)]/15 "
  + "disabled:cursor-not-allowed disabled:opacity-60";

export function Field({ id, label, hint, error, children, className }: {
  readonly id: string; readonly label: React.ReactNode; readonly hint?: React.ReactNode; readonly error?: string | null;
  readonly children: React.ReactNode; readonly className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-foreground">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldClass, className)} />;
}

export function TextArea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(fieldClass, "h-auto min-h-[4.5rem] resize-y py-2 leading-5", className)} />;
}

/** Password / API key with a show-hide button. */
export function SecretInput({ id, value, onChange, placeholder, autoComplete = "new-password", disabled, required, name, token = false }: {
  readonly id: string; readonly value: string; readonly onChange: (value: string) => void; readonly placeholder?: string;
  readonly autoComplete?: string; readonly disabled?: boolean; readonly required?: boolean; readonly name?: string;
  /** An API key or bot token, not a login password: password managers should not offer to save it. */
  readonly token?: boolean;
}) {
  const [shown, setShown] = React.useState(false);
  const ignore = token ? { "data-1p-ignore": true, "data-lpignore": "true", "data-form-type": "other" } : {};
  return (
    <div className="relative">
      <input id={id} name={name} type={shown ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete}
        placeholder={placeholder} disabled={disabled} required={required} spellCheck={false} {...ignore} className={cn(fieldClass, "pr-10")} />
      <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Sembunyikan" : "Tampilkan"}
        className="absolute inset-y-0 right-1 my-auto flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

/** A checkbox with a title and an explanation, for options that need a sentence (read-only mode, SSL). */
export function CheckRow({ checked, onChange, title, description }: {
  readonly checked: boolean; readonly onChange: (checked: boolean) => void; readonly title: React.ReactNode; readonly description?: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/70 px-3 py-2.5 transition-colors hover:bg-muted/40">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--brand-viper)]" />
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-foreground">{title}</span>
        {description ? <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{description}</span> : null}
      </span>
    </label>
  );
}

/** Fields that belong together; every group after the first is separated by a thin rule. */
export function FormGroups({ children }: { readonly children: React.ReactNode }) {
  return <div className="space-y-5 [&>*+*]:border-t [&>*+*]:border-border/60 [&>*+*]:pt-5">{children}</div>;
}

export function FormGroup({ children }: { readonly children: React.ReactNode }) {
  return <div className="space-y-4">{children}</div>;
}

/** Result of an action: saved / sent (ok) or a problem (error). */
export function FormStatus({ tone, children }: { readonly tone: "ok" | "error"; readonly children: React.ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]",
      tone === "ok" ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300" : "border-destructive/30 bg-destructive/5 text-destructive")}>
      {tone === "ok" ? <CircleCheck className="mt-0.5 size-4 shrink-0" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" />}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Ghost button for a destructive action in a footer (disconnect, remove). */
export const dangerGhostClass = "text-destructive hover:bg-destructive/10 hover:text-destructive";

/** Dialog footer: an optional (destructive) action on the left, the main actions on the right. */
export function FormFooter({ start, children }: { readonly start?: React.ReactNode; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
      {start ?? <span />}
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

/** Quiet "fill with an example" links instead of chips or tabs. */
export function QuickFill({ label, items }: { readonly label: string; readonly items: readonly { readonly label: string; readonly onPick: () => void }[] }) {
  return (
    <p className="text-xs text-muted-foreground">
      {label}{" "}
      {items.map((item, index) => (
        <React.Fragment key={item.label}>
          {index > 0 ? " · " : null}
          <button type="button" onClick={item.onPick} className="font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline">{item.label}</button>
        </React.Fragment>
      ))}
    </p>
  );
}
