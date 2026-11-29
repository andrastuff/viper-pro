import {interpolate, spring} from 'remotion';

/** Spring from 0 to 1 starting at `delay` frames; critically damped by default (no wobble on text). */
export const enter = (frame, fps, delay = 0, config = {damping: 200}) => spring({frame: frame - delay, fps, config});

export const rise = (p, distance) => ({opacity: p, transform: `translateY(${(1 - p) * distance}px)`});

/** Fades a whole scene out over its last frames so cuts never feel abrupt even without a transition. */
export const outro = (frame, duration, length = 8) =>
  interpolate(frame, [duration - length, duration], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

/**
 * "+23%" -> {prefix:'+', value:23, suffix:'%'}; "Rp84 M" -> {prefix:'Rp', value:84, suffix:' M'}; "1.250" (Indonesian thousands) -> 1250.
 * Returns null when there is no number to count.
 */
export function parseStat(text) {
  const match = String(text).match(/^(\D*?)(\d[\d.,]*)(.*)$/);
  if (!match) return null;
  const [, prefix, raw, suffix] = match;
  const thousands = /^\d{1,3}(\.\d{3})+$/.test(raw);
  const decimalComma = !thousands && raw.includes(',');
  const normalized = thousands ? raw.replace(/\./g, '') : decimalComma ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const decimals = (normalized.split('.')[1] || '').length;
  return {prefix, value, suffix, decimals, thousands, decimalComma};
}

export function formatStat(spec, current) {
  let body = current.toFixed(spec.decimals);
  if (spec.thousands) body = Math.round(current).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (spec.decimalComma) body = body.replace('.', ',');
  return `${spec.prefix}${body}${spec.suffix}`;
}
