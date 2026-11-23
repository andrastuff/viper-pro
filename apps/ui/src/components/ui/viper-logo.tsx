"use client";

import * as React from "react";
import Link from "next/link";
import { ViperIcon } from "./viper-icon";
import { cn } from "@/lib/utils";

export type ViperLogoSize = "sm" | "md" | "lg";

export interface ViperLogoProps {
  /** Optional target path. When undefined or omitted, renders as a non-interactive element to prevent accidental navigation. */
  readonly href?: string;
  /** Size scale for icon, container box, and typography. Defaults to "md". */
  readonly size?: ViperLogoSize;
  /** Custom text override; defaults to "Viper Pro". */
  readonly text?: string;
  /** Optional edition badge (e.g. "PRO"). */
  readonly badge?: string;
  /** Optional custom CSS classes. */
  readonly className?: string;
}

const SIZE_STYLES: Record<ViperLogoSize, { box: string; icon: number; text: string; gap: string }> = {
  sm: { box: "size-6 rounded-md", icon: 12, text: "text-xs font-semibold", gap: "gap-2" },
  md: { box: "size-7 rounded-lg", icon: 14, text: "text-sm font-semibold", gap: "gap-2.5" },
  lg: { box: "size-9 rounded-xl", icon: 18, text: "text-base font-bold", gap: "gap-3" },
};

function LogoContent({
  cfg,
  text,
  badge,
}: {
  readonly cfg: (typeof SIZE_STYLES)[ViperLogoSize];
  readonly text: string;
  readonly badge?: string;
}) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center bg-gradient-to-tr from-[var(--brand-viper)] to-[var(--brand-viper)]/85 text-white shadow-xs shadow-[var(--brand-viper)]/20 transition-transform group-hover:scale-105",
          cfg.box,
        )}
      >
        <ViperIcon size={cfg.icon} />
      </span>
      <span className={cn("tracking-tight text-foreground transition-colors group-hover:text-foreground/90", cfg.text)}>
        {text}
      </span>
      {badge ? (
        <span className="rounded-md border border-[var(--brand-viper)]/25 bg-[var(--brand-viper)]/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[var(--brand-viper)] uppercase">
          {badge}
        </span>
      ) : null}
    </>
  );
}

/**
 * Modular Viper brand logo with emblem and text.
 * When `href` is supplied, wraps the logo in a Next.js `Link`.
 * When `href` is omitted, renders as a non-clickable `div` (ideal for multi-step onboarding).
 */
export function ViperLogo({
  href,
  size = "md",
  text = "Viper Pro",
  badge,
  className,
}: ViperLogoProps) {
  const cfg = SIZE_STYLES[size] ?? SIZE_STYLES.md;
  const containerClasses = cn(
    "group inline-flex items-center transition-opacity focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded-lg select-none",
    cfg.gap,
    className,
  );

  if (href) {
    return (
      <Link href={href} className={containerClasses}>
        <LogoContent cfg={cfg} text={text} badge={badge} />
      </Link>
    );
  }

  return (
    <div className={containerClasses}>
      <LogoContent cfg={cfg} text={text} badge={badge} />
    </div>
  );
}
