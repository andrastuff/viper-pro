"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type ViperLogoSize = "xs" | "sm" | "md" | "lg";

export interface ViperLogoProps {
  /** Optional target path. When undefined or omitted, renders as a non-interactive element to prevent accidental navigation. */
  readonly href?: string;
  /** Size scale (logo height). Defaults to "md". */
  readonly size?: ViperLogoSize;
  /** Accessible name; defaults to "Viper AI". */
  readonly text?: string;
  /** Optional edition badge (e.g. "PRO"). */
  readonly badge?: string;
  /** Optional custom CSS classes. */
  readonly className?: string;
}

const SIZE_STYLES: Record<ViperLogoSize, { img: string; gap: string }> = {
  xs: { img: "h-3", gap: "gap-2" },
  sm: { img: "h-4", gap: "gap-2" },
  md: { img: "h-5", gap: "gap-2.5" },
  lg: { img: "h-7", gap: "gap-3" },
};

function LogoContent({ cfg, text, badge }: {
  readonly cfg: (typeof SIZE_STYLES)[ViperLogoSize];
  readonly text: string;
  readonly badge?: string;
}) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/viper-ai-logo.png" alt={text} draggable={false} className={cn("w-auto dark:hidden", cfg.img)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/viper-ai-logo-dark.png" alt={text} draggable={false} className={cn("hidden w-auto dark:block", cfg.img)} />
      {badge ? (
        <span className="rounded-md border border-[var(--brand-viper)]/25 bg-[var(--brand-viper)]/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[var(--brand-viper)] uppercase">
          {badge}
        </span>
      ) : null}
    </>
  );
}

/**
 * Viper AI wordmark. With `href` it is wrapped in a Next.js `Link`; without it, a non-clickable `div`.
 */
export function ViperLogo({ href, size = "md", text = "Viper AI", badge, className }: ViperLogoProps) {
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
