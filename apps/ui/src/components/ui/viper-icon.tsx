import * as React from "react";

export interface ViperIconProps extends React.SVGProps<SVGSVGElement> {
  readonly size?: number | string;
}

/**
 * Modern minimalist Ask Viper emblem.
 * Features an aerodynamic geometric 'V' with inner venom fangs and central core.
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
      <path
        d="M3 4.5L12 21L21 4.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 9.5L12 16L16.5 9.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 3.5V6.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
});
