import React from 'react';
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {alpha} from './theme.jsx';
import {enter, formatStat, parseStat, rise} from './motion.jsx';
import {Sfx} from './Sfx.jsx';

/** Animated bar chart: bars grow in sequence, values count up; the highlighted bar (or the largest) uses the accent colour. */
export function ChartScene({t, v}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const data = (v.data || []).slice(0, 8);
  const max = Math.max(...data.map((d) => Number(d.value) || 0), 1);
  const highlight = v.highlight ?? data.reduce((best, d, i) => ((Number(d.value) || 0) > (Number(data[best]?.value) || 0) ? i : best), 0);
  const chartHeight = t.safeBottom - t.contentTop - 300 * t.u;
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', left: t.margin, right: t.margin, top: t.contentTop, fontFamily: t.fontFamily, color: t.colors.text}}>
        <Sfx t={t} name="pop" at={8} volume={0.25} />
        <div style={{fontSize: 62 * t.u, fontWeight: 800, ...rise(enter(frame, fps, 0), 30 * t.u)}}>{v.heading}</div>
        {v.unit ? <div style={{fontSize: 30 * t.u, color: t.colors.muted, marginTop: 10 * t.u}}>{v.unit}</div> : null}
        <div style={{display: 'flex', alignItems: 'flex-end', gap: 22 * t.u, height: chartHeight, marginTop: 50 * t.u}}>
          {data.map((d, i) => {
            const grow = enter(frame, fps, 8 + i * 5, {damping: 18});
            const value = Number(d.value) || 0;
            const spec = parseStat(String(d.display ?? d.value));
            const label = spec ? formatStat(spec, spec.value * Math.min(1, grow)) : String(d.display ?? d.value);
            const color = i === highlight ? t.colors.accent : alpha(t.colors.primary, 0.9);
            return (
              <div key={i} style={{flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%'}}>
                <div style={{fontSize: 30 * t.u, fontWeight: 800, marginBottom: 12 * t.u, opacity: grow}}>{label}</div>
                <div style={{width: '100%', height: (chartHeight - 120 * t.u) * (value / max) * grow, background: color, borderRadius: `${14 * t.u}px ${14 * t.u}px 0 0`}} />
                <div style={{fontSize: 26 * t.u, color: t.colors.muted, marginTop: 14 * t.u, textAlign: 'center'}}>{d.label}</div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** Closing call to action: logo pops in, message, and a pulsing pill with the URL or action. */
export function CtaScene({t, v, logo}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const pop = enter(frame, fps, 0, {damping: 11});
  const pulse = 1 + 0.035 * Math.sin((frame / fps) * Math.PI * 2 * 0.9);
  return (
    <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', fontFamily: t.fontFamily, color: t.colors.text, textAlign: 'center', padding: t.margin}}>
      <Sfx t={t} name="pop" at={0} />
      <Sfx t={t} name="ding" at={20} volume={0.3} />
      <div style={{marginTop: -t.height * 0.08, display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
        {logo ? <Img src={staticFile(logo)} style={{height: 150 * t.u, maxWidth: t.width * 0.6, objectFit: 'contain', transform: `scale(${pop})`, marginBottom: 50 * t.u}} /> : null}
        <div style={{fontSize: 74 * t.u, fontWeight: 800, lineHeight: 1.12, ...rise(enter(frame, fps, 8), 40 * t.u)}}>{v.heading}</div>
        {v.subheading ? <div style={{fontSize: 38 * t.u, color: t.colors.muted, marginTop: 24 * t.u, ...rise(enter(frame, fps, 14), 30 * t.u)}}>{v.subheading}</div> : null}
        {v.action ? (
          <div style={{marginTop: 56 * t.u, padding: `${24 * t.u}px ${54 * t.u}px`, borderRadius: 999, background: t.colors.accent, color: t.colors.background,
            fontSize: 44 * t.u, fontWeight: 800, transform: `scale(${enter(frame, fps, 20) * pulse})`, boxShadow: `0 20px 60px ${alpha(t.colors.accent, 0.45)}`}}>{v.action}</div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
}

/** Slowly drifting gradient with two soft light orbs: the frame is never a flat colour, even on text-only scenes. */
export function Background({t}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const s = frame / fps;
  const orb = (x, y, size, color, speed) => (
    <div style={{position: 'absolute', width: size, height: size, borderRadius: '50%', background: color, filter: `blur(${size * 0.28}px)`,
      left: x + Math.sin(s * speed) * t.width * 0.06, top: y + Math.cos(s * speed * 0.8) * t.height * 0.04, opacity: 0.55}} />
  );
  return (
    <AbsoluteFill style={{background: `linear-gradient(135deg, ${t.colors.background} 0%, ${t.colors.background2} 100%)`, overflow: 'hidden'}}>
      {orb(t.width * 0.55, -t.height * 0.12, Math.max(t.width, t.height) * 0.55, alpha(t.colors.primary, 0.55), 0.35)}
      {orb(-t.width * 0.25, t.height * 0.55, Math.max(t.width, t.height) * 0.45, alpha(t.colors.accent, 0.18), 0.25)}
    </AbsoluteFill>
  );
}

/** Logo top-right, footer label top-left and a progress bar along the bottom, on every scene. */
export function Chrome({t, logo, footer, frame, total}) {
  const p = interpolate(frame, [0, 12], [0, 1], {extrapolateRight: 'clamp'});
  // Reels/TikTok draw their own UI over the top ~150px of a 1920px frame: keep the label and logo below it.
  const top = t.height * (t.vertical ? 0.085 : 0.045);
  return (
    <AbsoluteFill style={{fontFamily: t.fontFamily, pointerEvents: 'none'}}>
      {footer && t.style !== 'scrapbook' ? <div style={{position: 'absolute', left: t.margin, top, fontSize: 24 * t.u, letterSpacing: 3 * t.u, color: t.colors.muted,
        textTransform: 'uppercase', fontWeight: 600, opacity: p}}>{footer}</div> : null}
      {logo ? (
        <div style={{position: 'absolute', right: t.margin, top: top - 18 * t.u, opacity: p, ...(t.style === 'scrapbook'
          ? {background: '#fff', borderRadius: 999, padding: `${10 * t.u}px ${22 * t.u}px`, boxShadow: '0 6px 18px rgba(0,0,0,.15)'} : {})}}>
          <Img src={staticFile(logo)} style={{height: (t.style === 'scrapbook' ? 44 : t.vertical ? 64 : 72) * t.u, objectFit: 'contain', display: 'block'}} />
        </div>
      ) : null}
      <div style={{position: 'absolute', left: 0, bottom: 0, height: 6 * t.u, width: '100%', background: alpha(t.colors.muted, 0.2)}} />
      <div style={{position: 'absolute', left: 0, bottom: 0, height: 6 * t.u, width: `${(frame / Math.max(1, total)) * 100}%`, background: t.colors.accent}} />
    </AbsoluteFill>
  );
}
