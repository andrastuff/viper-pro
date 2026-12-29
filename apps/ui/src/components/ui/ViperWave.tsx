import { ViperIcon } from "./viper-icon";

// A static weave behind the emblem. The threads fade into both themes at the edges.
const strands = Array.from({ length: 23 }, (_, i) => {
  const t = i / 22;
  return [
    `M 0 ${50 + 15 * t}`,
    `C 92 ${103 - 92 * t} 147 ${-40 + 188 * t} 222 55`,
    `C 292 ${143 - 174 * t} 308 ${-21 + 150 * t} 384 55`,
    `C 460 ${131 - 150 * t} 476 ${-33 + 174 * t} 546 55`,
    `C 621 ${150 - 188 * t} 676 ${7 + 92 * t} 768 ${60 - 15 * t}`,
  ].join(" ");
});

export function ViperWave() {
  return (
    <div aria-hidden className="pointer-events-none relative mx-auto flex h-20 w-full max-w-3xl items-center justify-center sm:h-26">
      <svg viewBox="0 -18 768 146" fill="none" preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full [mask-image:linear-gradient(90deg,transparent,#000_25%,#000_37%,transparent_48%,transparent_52%,#000_63%,#000_75%,transparent)]">
        {strands.map((d, i) => (
          <path key={d} d={d} stroke={`hsl(${191 + i * 2.7} 91% 61%)`} strokeWidth="1" opacity="0.5" />
        ))}
      </svg>
      <div className="relative grid size-15 place-items-center rounded-[20px] border border-brand-viper/15 bg-card shadow-[0_5px_15px_#296eff17,0_0_52px_#408fff26] sm:size-18 sm:rounded-[23px]">
        <ViperIcon className="size-11 sm:size-13" />
      </div>
    </div>
  );
}
