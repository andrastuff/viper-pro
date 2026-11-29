import React from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import {enter} from './motion.jsx';

/**
 * Social-style captions: one phrase at a time; in karaoke mode the word being spoken is lit in the accent colour.
 * Word timing is spread over the phrase by character count (speech rate is close to constant).
 */
export function Captions({t, cues, mode}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  if (mode === 'off' || !cues?.length) return null;
  const cue = cues.find((c) => frame >= c.from && frame < c.to);
  if (!cue) return null;
  const words = cue.text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, w) => sum + w.length + 1, 0);
  let acc = 0;
  const pop = enter(frame, fps, cue.from, {damping: 18, stiffness: 220});
  const size = (t.vertical ? 54 : 46) * t.u;
  return (
    <div style={{position: 'absolute', left: t.width * 0.07, right: t.width * 0.07, bottom: t.height * (t.vertical ? 0.15 : 0.08),
      display: 'flex', justifyContent: 'center', fontFamily: t.fontFamily}}>
      <div style={{background: 'rgba(8,12,24,0.72)', borderRadius: 20 * t.u, padding: `${16 * t.u}px ${28 * t.u}px`, textAlign: 'center',
        fontSize: size, fontWeight: 800, lineHeight: 1.22, color: '#fff', transform: `scale(${0.92 + 0.08 * pop})`, opacity: pop,
        boxShadow: '0 12px 40px rgba(0,0,0,.35)', maxWidth: '100%'}}>
        {words.map((word, i) => {
          const start = cue.from + ((cue.to - cue.from) * acc) / total;
          acc += word.length + 1;
          const spoken = frame >= start;
          const current = spoken && frame < cue.from + ((cue.to - cue.from) * acc) / total;
          const color = mode === 'karaoke' ? (current ? t.colors.accent : spoken ? '#fff' : 'rgba(255,255,255,0.55)') : '#fff';
          return <span key={i} style={{color, display: 'inline-block', marginRight: '0.28em', transform: current && mode === 'karaoke' ? 'scale(1.06)' : 'none'}}>{word}</span>;
        })}
      </div>
    </div>
  );
}
