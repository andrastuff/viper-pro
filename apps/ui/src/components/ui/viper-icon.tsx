import * as React from "react";

export interface ViperIconProps extends React.SVGProps<SVGSVGElement> {
  readonly size?: number | string;
}

/**
 * Modern minimalist Ask Viper emblem.
 * A single bold geometric 'V': stays crisp and centred down to 12px.
 */
export const ViperIcon = React.forwardRef<SVGSVGElement, ViperIconProps>(function ViperIcon(
  { size = 24, className, ...props },
  ref,
) {
  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...props}
    >
      {/* One bold V, optically centred in the 24px box (spans y 5.5-18.5, x 4.5-19.5). */}
      <path
        d="M4.5 5.5L12 18.5L19.5 5.5"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
});
