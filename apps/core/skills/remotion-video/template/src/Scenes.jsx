import React from 'react';
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {alpha} from './theme.jsx';
import {enter, formatStat, parseStat, rise} from './motion.jsx';
import {Sfx} from './Sfx.jsx';

const box = (t) => ({position: 'absolute', left: t.margin, right: t.margin, top: t.contentTop, fontFamily: t.fontFamily, color: t.colors.text});

function Kicker({t, text, p}) {
  if (!text) return null;
  return (
    <div style={{...rise(p, 20 * t.u), fontSize: 30 * t.u, fontWeight: 800, letterSpacing: 4 * t.u, color: t.colors.accent,
      textTransform: 'uppercase', marginBottom: 28 * t.u}}>{text}</div>
  );
}

/** Heading whose words rise one after another (kinetic typography); the accent bar grows underneath. */
function Heading({t, text, size, delay = 0, bar = true}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const barP = enter(frame, fps, delay + words.length * 3 + 4);
  return (
    <div>
      <div style={{fontSize: size * t.u, fontWeight: 800, lineHeight: 1.08, letterSpacing: -1.5 * t.u}}>
        {words.map((word, i) => {
          const p = enter(frame, fps, delay + i * 3);
          return <span key={i} style={{display: 'inline-block', marginRight: '0.24em', ...rise(p, 50 * t.u), filter: `blur(${(1 - p) * 8}px)`}}>{word}</span>;
        })}
      </div>
      {bar ? <div style={{height: 10 * t.u, width: 150 * t.u * barP, background: t.colors.accent, borderRadius: 6 * t.u, marginTop: 26 * t.u}} /> : null}
    </div>
  );
}

export function TitleScene({t, v}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const sub = enter(frame, fps, 14);
  return (
    <AbsoluteFill style={{justifyContent: 'center'}}>
      <div style={{...box(t), top: undefined, position: 'relative', margin: `0 ${t.margin}px`, marginTop: -t.height * 0.08}}>
        <Kicker t={t} text={v.kicker} p={enter(frame, fps, 0)} />
        <Heading t={t} text={v.heading} size={t.vertical ? 96 : 110} delay={4} />
        {v.subheading ? <div style={{...rise(sub, 24 * t.u), fontSize: 42 * t.u, color: t.colors.muted, marginTop: 30 * t.u, lineHeight: 1.35}}>{v.subheading}</div> : null}
      </div>
    </AbsoluteFill>
  );
}

function Stat({t, stat, delay, large}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const p = enter(frame, fps, delay);
  const count = enter(frame, fps, delay, {damping: 30, mass: 1.2});
  const spec = parseStat(stat.value);
  const shown = spec ? formatStat(spec, spec.value * Math.min(1, count)) : stat.value;
  return (
    <div style={{...rise(p, 40 * t.u), marginBottom: 40 * t.u}}>
      <Sfx t={t} name="pop" at={delay} volume={0.3} />
      <div style={{fontSize: (large ? 210 : 140) * t.u * (t.vertical ? 0.85 : 1), fontWeight: 800, color: t.colors.accent, lineHeight: 1,
        letterSpacing: -4 * t.u, fontVariantNumeric: 'tabular-nums'}}>{shown}</div>
      <div style={{fontSize: 40 * t.u, color: t.colors.text, marginTop: 14 * t.u, fontWeight: 600}}>{stat.label}</div>
    </div>
  );
}

export function StatScene({t, v}) {
  const stats = (v.stats || [{value: v.value, label: v.label}]).slice(0, 3);
  const row = !t.vertical && stats.length > 1;
  return (
    <AbsoluteFill>
      <div style={box(t)}>
        {v.heading ? <Heading t={t} text={v.heading} size={64} /> : null}
        <div style={{display: 'flex', flexDirection: row ? 'row' : 'column', gap: row ? 80 * t.u : 0, marginTop: 70 * t.u}}>
          {stats.map((stat, i) => <div key={i} style={{flex: 1}}><Stat t={t} stat={stat} delay={10 + i * 8} large={stats.length === 1} /></div>)}
        </div>
        {v.caption ? <div style={{fontSize: 30 * t.u, color: t.colors.muted, marginTop: 20 * t.u}}>{v.caption}</div> : null}
      </div>
    </AbsoluteFill>
  );
}

export function BulletsScene({t, v}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const items = (v.items || []).slice(0, 6);
  const size = (items.length <= 4 ? 46 : 40) * (t.vertical ? 1.1 : 1);
  return (
    <AbsoluteFill>
      <div style={box(t)}>
        <Heading t={t} text={v.heading} size={64} />
        <div style={{marginTop: 56 * t.u}}>
          {items.map((item, i) => {
            const p = enter(frame, fps, 12 + i * 7);
            return (
              <div key={i} style={{display: 'flex', alignItems: 'flex-start', gap: 26 * t.u, marginBottom: 34 * t.u, ...rise(p, 30 * t.u)}}>
                <Sfx t={t} name="pop" at={12 + i * 7} volume={0.25} />
                <div style={{flex: 'none', width: 46 * t.u, height: 46 * t.u, borderRadius: 14 * t.u, background: t.colors.accent, color: t.colors.background,
                  fontSize: 28 * t.u, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${p})`, marginTop: 4 * t.u}}>{i + 1}</div>
                <div style={{fontSize: size * t.u, fontWeight: 600, lineHeight: 1.25}}>{item}</div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
}

export function QuoteScene({t, v}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const mark = enter(frame, fps, 0, {damping: 12});
  const words = String(v.text || '').split(/\s+/);
  return (
    <AbsoluteFill style={{justifyContent: 'center'}}>
      <div style={{margin: `0 ${t.margin}px`, fontFamily: t.fontFamily, color: t.colors.text, marginTop: -t.height * 0.06}}>
        <div style={{fontSize: 240 * t.u, lineHeight: 0.8, color: t.colors.accent, fontWeight: 800, transform: `scale(${mark})`, transformOrigin: 'left bottom'}}>“</div>
        <div style={{fontSize: 60 * t.u, fontWeight: 600, lineHeight: 1.3}}>
          {words.map((word, i) => <span key={i} style={{opacity: interpolate(frame, [8 + i * 2, 14 + i * 2], [0.15, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})}}>{word} </span>)}
        </div>
        {v.author ? <div style={{fontSize: 34 * t.u, color: t.colors.muted, marginTop: 30 * t.u, fontWeight: 600, opacity: enter(frame, fps, 20)}}>— {v.author}</div> : null}
      </div>
    </AbsoluteFill>
  );
}

/** Full-bleed photo with a slow eased camera move; or a chart/screenshot on the card when fit is "contain". */
export function ImageScene({t, v, duration}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const progress = interpolate(frame, [0, duration], [0, 1], {extrapolateRight: 'clamp'});
  const ease = progress * progress * (3 - 2 * progress);
  const motion = v.motion || 'zoom-in';
  const scale = motion === 'zoom-out' ? 1.14 - 0.12 * ease : motion === 'none' ? 1 : motion.startsWith('pan') ? 1.1 : 1.02 + 0.12 * ease;
  const shift = motion === 'pan-left' ? (0.5 - ease) * 6 : motion === 'pan-right' ? (ease - 0.5) * 6 : 0;
  if (v.fit === 'contain') {
    const p = enter(frame, fps, 6);
    return (
      <AbsoluteFill>
        <div style={box(t)}>
          {v.heading ? <Heading t={t} text={v.heading} size={58} /> : null}
          <div style={{marginTop: 40 * t.u, height: t.safeBottom - t.contentTop - 200 * t.u, display: 'flex', justifyContent: 'center', ...rise(p, 40 * t.u)}}>
            <Img src={staticFile(v.src)} style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 18 * t.u, boxShadow: '0 30px 80px rgba(0,0,0,.35)'}} />
          </div>
        </div>
      </AbsoluteFill>
    );
  }
  const chip = enter(frame, fps, 10);
  return (
    <AbsoluteFill>
      <Img src={staticFile(v.src)} style={{width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${scale}) translateX(${shift}%)`}} />
      <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(0,0,0,0) 45%, rgba(0,0,0,.65) 100%)'}} />
      {v.caption ? (
        <div style={{position: 'absolute', left: t.margin, top: t.height * 0.09, padding: `${16 * t.u}px ${26 * t.u}px`, borderRadius: 16 * t.u,
          background: alpha(t.colors.primary, 0.92), color: t.colors.text, fontFamily: t.fontFamily, fontWeight: 800, fontSize: 40 * t.u,
          transform: `translateX(${(1 - chip) * -60 * t.u}px)`, opacity: chip}}>{v.caption}</div>
      ) : null}
    </AbsoluteFill>
  );
}
