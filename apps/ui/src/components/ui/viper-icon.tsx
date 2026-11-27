import * as React from "react";
import { cn } from "@/lib/utils";

export interface ViperIconProps extends React.SVGProps<SVGSVGElement> {
  readonly size?: number | string;
}

/** The mark itself on a 100-unit grid: a V with round ends and a short bar above its centre. */
function Glyph() {
  return (
    <>
      <path d="M27.4 33.3L50 70.1L72.6 33.3" stroke="currentColor" strokeWidth="9.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M50 29.7V38.3" stroke="currentColor" strokeWidth="7.4" strokeLinecap="round" />
    </>
  );
}

/**
 * Viper glyph only (V + bar), drawn in `currentColor` and cropped tight so it centres inside any coloured
 * container. Use `ViperBadge` for the full round logo.
 */
export const ViperIcon = React.forwardRef<SVGSVGElement, ViperIconProps>(function ViperIcon(
  { size = 24, className, ...props },
  ref,
) {
  return (
    <svg ref={ref} width={size} height={size} viewBox="18 18 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} {...props}>
      <Glyph />
    </svg>
  );
});

export interface ViperBadgeProps extends React.SVGProps<SVGSVGElement> {
  readonly size?: number | string;
}

/** The round Viper logo: brand-blue disc with the white mark. Scales crisply from 16px to 512px. */
export const ViperBadge = React.forwardRef<SVGSVGElement, ViperBadgeProps>(function ViperBadge(
  { size = 28, className, ...props },
  ref,
) {
  return (
    <svg ref={ref} width={size} height={size} viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)} {...props}>
      <circle cx="50" cy="50" r="50" fill="var(--brand-viper, #007aff)" />
      <g className="text-white" style={{ color: "#fff" }}><Glyph /></g>
    </svg>
  );
});
