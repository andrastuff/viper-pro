import * as React from "react";

export interface ViperIconProps extends React.SVGProps<SVGSVGElement> {
  readonly size?: number | string;
}

/**
 * Viper AI emblem — geometric viper head forming a V with a three-node neural circuit.
 * Matches `public/viper-ai.svg`.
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
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...props}
    >
      <g fill="#10B981">
        <path d="M20 41 84 54 111 78 128 67 145 78 172 54 236 41 218 112 178 153 128 235 78 153 38 112Z" />
      </g>
      <path
        fill="#102521"
        d="M36 59 78 69 108 96 128 85 148 96 178 69 220 59 204 106 164 143 128 204 92 143 52 106Z"
      />
      <path
        fill="#10B981"
        d="M53 105 98 119 111 143 80 133Z M203 105 158 119 145 143 176 133Z"
      />
      <path
        d="M128 152V119 M128 119 104 95V69 M128 119 152 95V69 M128 152 128 178"
        fill="none"
        stroke="#10B981"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g fill="#102521" stroke="#10B981" strokeWidth="5">
        <circle cx="104" cy="67" r="8" />
        <circle cx="152" cy="67" r="8" />
        <circle cx="128" cy="119" r="8" />
        <circle cx="128" cy="178" r="7" />
      </g>
    </svg>
  );
});
