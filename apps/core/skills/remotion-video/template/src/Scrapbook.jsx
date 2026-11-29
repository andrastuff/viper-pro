import React from 'react';
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {alpha} from './theme.jsx';
import {enter, formatStat, parseStat} from './motion.jsx';
import {Sfx} from './Sfx.jsx';

// "Desk scrapbook" style: a bright brand-coloured desk seen from above, an open notebook, a taped screenshot, stickers,
// a checklist and a white hook box on top. Everything is drawn here (SVG/CSS), so no third-party artwork is needed.
const PAPER = '#FBF8F1';
const INK = '#1D2433';
const GREEN = '#22B573';
const PINK = '#FF4F9A';

function Sparkle({x, y, size, delay, color}) {
  const frame = useCurrentFrame();
  const s = 0.6 + 0.4 * Math.abs(Math.sin((frame - delay) / 14));
  return (
    <svg style={{position: 'absolute', left: x, top: y, width: size, height: size, transform: `scale(${s}) rotate(${frame * 0.8}deg)`}} viewBox="0 0 24 24">
      <path d="M12 0 L14 10 L24 12 L14 14 L12 24 L10 14 L0 12 L10 10 Z" fill={color} />
    </svg>
  );
}

/** Coffee cup, plant, pen and a loose sheet around the notebook (top-down desk). */
export function Desk({t}) {
  const frame = useCurrentFrame();
  const W = t.width, H = t.height, u = t.u;
  const sway = Math.sin(frame / 40) * 2;
  const dots = `radial-gradient(${alpha('#FFFFFF', 0.12)} ${2 * u}px, transparent ${2.5 * u}px)`;
  return (
    <AbsoluteFill style={{background: t.colors.primary, backgroundImage: dots, backgroundSize: `${34 * u}px ${34 * u}px`}}>
      <svg style={{position: 'absolute', left: -70 * u, top: H * 0.02, width: 330 * u, height: 330 * u}} viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="46" fill="#F4EFE6" /><circle cx="50" cy="50" r="30" fill="#7A4A2A" />
        <circle cx="50" cy="50" r="25" fill="#3B2314" /><ellipse cx="44" cy="44" rx="7" ry="4" fill="#ffffff" opacity="0.25" />
      </svg>
      <svg style={{position: 'absolute', right: -60 * u, top: -40 * u, width: 360 * u, height: 360 * u, transform: `rotate(${sway}deg)`}} viewBox="0 0 100 100">
        {[[-40, 30], [-10, 28], [20, 32], [50, 26], [80, 30], [110, 28]].map(([angle, len], i) => (
          <ellipse key={i} cx="50" cy={50 - len / 2} rx="9" ry={len / 2} fill={i % 2 ? '#2E9E5B' : '#3DBB6D'} transform={`rotate(${angle} 50 50)`} />
        ))}
      </svg>
      <div style={{position: 'absolute', right: W * 0.06, bottom: H * 0.05, width: 26 * u, height: H * 0.22, borderRadius: 14 * u,
        background: 'linear-gradient(90deg,#111 0%,#333 50%,#111 100%)', transform: 'rotate(28deg)', boxShadow: `0 ${10 * u}px ${20 * u}px rgba(0,0,0,.25)`}} />
      <div style={{position: 'absolute', left: -W * 0.05, bottom: H * 0.06, width: W * 0.32, height: H * 0.14, background: '#fff',
        transform: 'rotate(-8deg)', boxShadow: `0 ${12 * u}px ${30 * u}px rgba(0,0,0,.18)`}} />
      <Sparkle x={W * 0.14} y={H * 0.27} size={34 * u} delay={0} color="#FFE27A" />
      <Sparkle x={W * 0.82} y={H * 0.5} size={28 * u} delay={9} color="#FFE27A" />
      <Sparkle x={W * 0.58} y={H * 0.73} size={30 * u} delay={18} color="#FFE27A" />
    </AbsoluteFill>
  );
}

function Tape({style, u}) {
  return <div style={{position: 'absolute', width: 120 * u, height: 34 * u, background: 'rgba(255,255,255,0.65)', boxShadow: '0 2px 6px rgba(0,0,0,.08)', ...style}} />;
}

/** White hook box at the top: the line viewers read in the first second (visual.hook). */
export function HookBox({t, text}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  if (!text) return null;
  const p = enter(frame, fps, 2, {damping: 14});
  return (
    <div style={{position: 'absolute', left: t.width * 0.07, right: t.width * 0.07, top: t.height * (t.vertical ? 0.1 : 0.05), background: '#fff',
      borderRadius: 18 * t.u, padding: `${22 * t.u}px ${30 * t.u}px`, boxShadow: `0 ${14 * t.u}px ${40 * t.u}px rgba(0,0,0,.18)`,
      fontFamily: t.fontFamily, fontWeight: 800, color: INK, fontSize: (t.vertical ? 40 : 38) * t.u, lineHeight: 1.25, textAlign: 'center',
      transform: `translateY(${(1 - p) * -40 * t.u}px) scale(${0.94 + 0.06 * p})`, opacity: p}}>{text}</div>
  );
}

function Checklist({t, items, delay}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  return items.map((item, i) => {
    const p = enter(frame, fps, delay + i * 7, {damping: 13});
    return (
      <div key={i} style={{display: 'flex', alignItems: 'center', gap: 16 * t.u, marginBottom: 22 * t.u, opacity: p, transform: `translateX(${(1 - p) * 30 * t.u}px)`}}>
        <Sfx t={t} name="pop" at={delay + i * 7} volume={0.28} />
        <div style={{flex: 'none', width: 44 * t.u, height: 44 * t.u, borderRadius: 10 * t.u, background: GREEN, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${p})`}}>
          <svg width={26 * t.u} height={26 * t.u} viewBox="0 0 24 24"><path d="M4 12.5l5 5L20 6.5" stroke="#fff" strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <div style={{fontSize: 34 * t.u, fontWeight: 800, color: INK, lineHeight: 1.2}}>{item}</div>
      </div>
    );
  });
}

function Sticker({t, text, sub, delay}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const p = enter(frame, fps, delay, {damping: 10});
  return (
    <div style={{marginBottom: 30 * t.u}}>
      <Sfx t={t} name="pop" at={delay} />
      <div style={{display: 'inline-block', background: PINK, color: '#fff', fontWeight: 800, fontSize: 64 * t.u, padding: `${8 * t.u}px ${26 * t.u}px`,
        borderRadius: 12 * t.u, transform: `rotate(-4deg) scale(${p})`, boxShadow: `0 ${8 * t.u}px 0 ${alpha('#000000', 0.12)}`}}>{text}</div>
      {sub ? <div style={{fontSize: 38 * t.u, fontWeight: 800, color: t.colors.primary, marginTop: 14 * t.u, opacity: p}}>{sub}</div> : null}
    </div>
  );
}

/** Right-hand page: the scene's message in the scrapbook vocabulary (sticker, checklist, URL pill). */
function PageContent({t, v, logo}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const stats = v.stats || (v.value ? [{value: v.value, label: v.label}] : []);
  const head = enter(frame, fps, 4);
  return (
    <div style={{fontFamily: t.fontFamily, color: INK}}>
      {v.kicker ? <div style={{fontSize: 26 * t.u, fontWeight: 800, color: t.colors.primary, letterSpacing: 2 * t.u, textTransform: 'uppercase', marginBottom: 12 * t.u}}>{v.kicker}</div> : null}
      {v.type === 'stat' && stats[0] ? (() => {
        const spec = parseStat(stats[0].value);
        const shown = spec ? formatStat(spec, spec.value * Math.min(1, enter(frame, fps, 8, {damping: 30}))) : stats[0].value;
        return <Sticker t={t} text={shown} sub={stats[0].label} delay={6} />;
      })() : null}
      {v.heading && v.type !== 'stat' ? <div style={{fontSize: 52 * t.u, fontWeight: 800, lineHeight: 1.12, marginBottom: 28 * t.u, opacity: head, transform: `translateY(${(1 - head) * 24 * t.u}px)`}}>{v.heading}</div> : null}
      {v.subheading ? <div style={{fontSize: 32 * t.u, color: '#4A5468', marginBottom: 24 * t.u, opacity: enter(frame, fps, 10)}}>{v.subheading}</div> : null}
      {v.type === 'bullets' ? <Checklist t={t} items={(v.items || []).slice(0, 5)} delay={12} /> : null}
      {v.type === 'stat' ? <Checklist t={t} items={stats.slice(1).map((s) => `${s.value} ${s.label}`).concat(v.items || [])} delay={16} /> : null}
      {v.type === 'quote' ? <div style={{fontSize: 40 * t.u, fontWeight: 600, fontStyle: 'italic', lineHeight: 1.3}}>“{v.text}”{v.author ? <div style={{fontSize: 28 * t.u, color: '#4A5468', marginTop: 16 * t.u}}>— {v.author}</div> : null}</div> : null}
      {v.type === 'cta' ? (
        <div>
          <Sfx t={t} name="ding" at={18} volume={0.3} />
          <div style={{display: 'inline-block', whiteSpace: 'nowrap', background: t.colors.primary, color: '#fff', fontWeight: 800,
            fontSize: Math.min(40, 470 / Math.max(8, String(v.action || '').length)) * t.u, padding: `${18 * t.u}px ${30 * t.u}px`,
            borderRadius: 999, transform: `scale(${enter(frame, fps, 18, {damping: 10}) * (1 + 0.03 * Math.sin(frame / 5))})`}}>{v.action}</div>
        </div>
      ) : null}
      {v.caption ? <div style={{fontSize: 30 * t.u, color: '#4A5468', marginTop: 10 * t.u}}>{v.caption}</div> : null}
    </div>
  );
}

/** Open notebook: left page holds the screenshot (taped) or the heading; right page holds the message. */
export function ScrapbookScene({t, v, logo, duration}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const open = enter(frame, fps, 0, {damping: 16});
  const shot = v.src || v.imageSrc;
  const W = t.width, H = t.height, u = t.u;
  const bookW = W * (t.vertical ? 0.94 : 0.8);
  const bookH = H * (t.vertical ? 0.46 : 0.66);
  const top = H * (t.vertical ? 0.245 : 0.24);
  const page = {flex: 1, background: PAPER, padding: 34 * u, position: 'relative', overflow: 'hidden',
    backgroundImage: `repeating-linear-gradient(180deg, transparent 0, transparent ${43 * u}px, ${alpha('#9DB7E5', 0.35)} ${44 * u}px)`};
  const tilt = interpolate(frame, [0, duration], [-1.5, 1.5]);
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', left: (W - bookW) / 2, top, width: bookW, height: bookH, display: 'flex', borderRadius: 14 * u,
        boxShadow: `0 ${30 * u}px ${60 * u}px rgba(0,0,0,.28)`, transform: `scale(${0.9 + 0.1 * open}) rotate(${tilt * 0.4}deg)`, opacity: open}}>
        <div style={{...page, borderRadius: `${14 * u}px 0 0 ${14 * u}px`, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
          {v.type === 'cta' && logo && !shot ? (
            <Img src={staticFile(logo)} style={{maxWidth: '88%', maxHeight: bookH * 0.35, objectFit: 'contain', transform: `rotate(-3deg) scale(${enter(frame, fps, 0, {damping: 11})})`}} />
          ) : shot ? (
            <div style={{position: 'relative', transform: `rotate(-3deg) scale(${enter(frame, fps, 6, {damping: 14})})`}}>
              <Img src={staticFile(shot)} style={{maxWidth: '100%', maxHeight: bookH * 0.78, objectFit: 'contain', borderRadius: 8 * u, boxShadow: `0 ${10 * u}px ${24 * u}px rgba(0,0,0,.2)`}} />
              <Tape u={u} style={{top: -16 * u, left: '35%', transform: 'rotate(-6deg)', background: alpha(PINK, 0.55)}} />
            </div>
          ) : (
            <div style={{fontFamily: t.fontFamily, fontWeight: 800, color: t.colors.primary, fontSize: 64 * u, lineHeight: 1.05, transform: 'rotate(-3deg)'}}>
              {v.kicker || v.heading}
            </div>
          )}
        </div>
        <div style={{width: 18 * u, background: 'linear-gradient(90deg, rgba(0,0,0,.18), rgba(0,0,0,0) 45%, rgba(0,0,0,.12))'}} />
        <div style={{...page, borderRadius: `0 ${14 * u}px ${14 * u}px 0`}}><PageContent t={t} v={v} logo={logo} /></div>
        <div style={{position: 'absolute', left: '52%', bottom: -40 * u, width: 30 * u, height: 90 * u, background: PINK, clipPath: 'polygon(0 0,100% 0,100% 100%,50% 80%,0 100%)'}} />
      </div>
    </AbsoluteFill>
  );
}
