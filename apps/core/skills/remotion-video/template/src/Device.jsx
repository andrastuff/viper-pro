import React from 'react';
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {alpha} from './theme.jsx';
import {enter} from './motion.jsx';
import {Sfx} from './Sfx.jsx';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'};

function Cursor({t, clicks, size}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  if (!clicks.length) return null;
  const times = clicks.map((c) => Math.round((c.at ?? 1) * fps));
  const xs = clicks.map((c) => c.x * size.w);
  const ys = clicks.map((c) => c.y * size.h);
  // The cursor glides from the centre to each click point and arrives ~8 frames before the click.
  const keys = [0, ...times.map((f) => Math.max(1, f - 8))];
  const x = interpolate(frame, keys, [size.w * 0.5, ...xs], {...clamp, easing: (v) => v * v * (3 - 2 * v)});
  const y = interpolate(frame, keys, [size.h * 0.6, ...ys], {...clamp, easing: (v) => v * v * (3 - 2 * v)});
  return (
    <>
      {times.map((f, i) => {
        const r = interpolate(frame, [f, f + 14], [0, 1], clamp);
        return (
          <React.Fragment key={i}>
            <Sfx t={t} name="click" at={f} volume={0.4} />
            {frame >= f && frame < f + 14 ? <div style={{position: 'absolute', left: xs[i] - 40 * t.u * r, top: ys[i] - 40 * t.u * r, width: 80 * t.u * r, height: 80 * t.u * r,
              borderRadius: '50%', border: `${4 * t.u}px solid ${t.colors.accent}`, opacity: 1 - r}} /> : null}
          </React.Fragment>
        );
      })}
      <svg style={{position: 'absolute', left: x, top: y, width: 44 * t.u, height: 44 * t.u, filter: 'drop-shadow(0 3px 6px rgba(0,0,0,.35))'}} viewBox="0 0 24 24">
        <path d="M3 2l7.5 19 2.7-7.8L21 10.5z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </>
  );
}

/** A real screenshot inside a browser window or phone, scrolling slowly, with an optional cursor that clicks (visual.clicks). */
export function WalkthroughScene({t, v, duration}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const phone = v.device === 'phone';
  const p = enter(frame, fps, 0, {damping: 16});
  const top = t.contentTop + (v.heading ? 120 * t.u : 0);
  const maxH = t.safeBottom - top;
  const bar = phone ? 0 : 54 * t.u;
  // The frame follows the screenshot's shape (visual.aspect = width/height, sent by the skill) so nothing is cropped sideways;
  // a page taller than the frame scrolls instead.
  const aspect = Number(v.aspect) || (phone ? 0.46 : 1.6);
  let w = phone ? Math.min(t.width * 0.62, maxH * 0.5) : t.width - 2 * t.margin;
  if (!phone && w / aspect + bar > maxH && Number(v.scroll ?? 1) === 0) w = (maxH - bar) * aspect;
  const h = phone ? w * 2.05 : Math.min(maxH, w / aspect + bar);
  const scroll = interpolate(frame, [fps * 0.6, duration - fps * 0.4], [0, Number(v.scroll ?? 1) * 100], {...clamp, easing: (x) => x * x * (3 - 2 * x)});
  return (
    <AbsoluteFill>
      {v.heading ? <div style={{position: 'absolute', left: t.margin, right: t.margin, top: t.contentTop, fontFamily: t.fontFamily, fontWeight: 800,
        fontSize: 56 * t.u, color: t.style === 'scrapbook' ? '#fff' : t.colors.text, opacity: p}}>{v.heading}</div> : null}
      <div style={{position: 'absolute', left: (t.width - w) / 2, top, width: w, height: h, borderRadius: (phone ? 56 : 18) * t.u, overflow: 'hidden',
        background: '#fff', border: phone ? `${14 * t.u}px solid #111` : 'none', boxShadow: `0 ${30 * t.u}px ${70 * t.u}px rgba(0,0,0,.35)`,
        transform: `translateY(${(1 - p) * 80 * t.u}px)`, opacity: p}}>
        {phone ? null : (
          <div style={{height: bar, background: '#EEF1F6', display: 'flex', alignItems: 'center', gap: 10 * t.u, padding: `0 ${20 * t.u}px`}}>
            {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => <div key={c} style={{width: 16 * t.u, height: 16 * t.u, borderRadius: '50%', background: c}} />)}
            {v.url ? <div style={{marginLeft: 16 * t.u, flex: 1, height: 32 * t.u, borderRadius: 8 * t.u, background: '#fff', fontFamily: t.fontFamily,
              fontSize: 20 * t.u, color: '#5A6478', display: 'flex', alignItems: 'center', padding: `0 ${14 * t.u}px`}}>{v.url}</div> : null}
          </div>
        )}
        <div style={{position: 'relative', width: '100%', height: h - bar}}>
          <Img src={staticFile(v.src)} style={{width: '100%', height: '100%', objectFit: 'cover', objectPosition: `50% ${scroll}%`}} />
          <Cursor t={t} clicks={v.clicks || []} size={{w, h: h - bar}} />
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** Kinetic typography: the narration's words punch in one by one, big, timed to the voice; accent words in the brand colour. */
export function KineticScene({t, v, scene}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const text = v.text || scene?.narration || '';
  const words = String(text).split(/\s+/).filter(Boolean);
  const from = scene?.voiceFrom ?? 0;
  const span = Math.max(fps, scene?.voiceFrames || words.length * 8);
  const accents = new Set((v.accent || []).map((w) => w.toLowerCase()));
  const perLine = t.vertical ? 3 : 5;
  const current = Math.min(words.length - 1, Math.max(0, Math.floor(((frame - from) / span) * words.length)));
  const line = Math.floor(current / perLine);
  const shown = words.slice(line * perLine, line * perLine + perLine);
  return (
    <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', padding: t.margin, fontFamily: t.fontFamily}}>
      <div style={{textAlign: 'center', marginTop: -t.height * 0.05}}>
        {shown.map((word, i) => {
          const index = line * perLine + i;
          const at = from + (span * index) / words.length;
          const p = enter(frame, fps, at, {damping: 12, stiffness: 180});
          const accent = accents.has(word.toLowerCase().replace(/[.,!?]/g, ''));
          return (
            <span key={index} style={{display: 'inline-block', margin: `0 ${12 * t.u}px`, fontWeight: 800, fontSize: (t.vertical ? 140 : 120) * t.u, lineHeight: 1.1,
              color: accent ? t.colors.accent : t.style === 'scrapbook' ? '#fff' : t.colors.text, opacity: p, transform: `scale(${0.6 + 0.4 * p}) translateY(${(1 - p) * 30 * t.u}px)`,
              textShadow: `0 ${6 * t.u}px ${24 * t.u}px ${alpha('#000000', 0.25)}`}}>{word}</span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}
