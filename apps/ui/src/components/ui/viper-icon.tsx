import * as React from "react";

export interface ViperIconProps extends React.SVGProps<SVGSVGElement> {
  readonly size?: number | string;
}

/** The gap between the two strokes stays transparent on any surface. */
export const ViperIcon = React.forwardRef<SVGSVGElement, ViperIconProps>(function ViperIcon(
  { size = 24, ...props },
  ref,
) {
  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="var(--brand-viper, #225ae4)"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <path d="M3 13H20C30 13 36 18 40 27L50 48C56 60 70 57 79 48L64 79C58 92 41 92 35 79ZM51 33L55 25C59 17 65 13 75 13H97L87 33C80 47 61 52 55 41Z" />
    </svg>
  );
});
