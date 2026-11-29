import React from 'react';
import {AbsoluteFill, Audio, Img, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {TransitionSeries, linearTiming} from '@remotion/transitions';
import {fade} from '@remotion/transitions/fade';
import {slide} from '@remotion/transitions/slide';
import {wipe} from '@remotion/transitions/wipe';
import {flip} from '@remotion/transitions/flip';
import {clockWipe} from '@remotion/transitions/clock-wipe';
import {iris} from '@remotion/transitions/iris';
import {theme} from './theme.jsx';
import {outro} from './motion.jsx';
import {BulletsScene, ImageScene, QuoteScene, StatScene, TitleScene} from './Scenes.jsx';
import {Background, ChartScene, Chrome, CtaScene} from './Extra.jsx';
import {Captions} from './Captions.jsx';
import {Desk, HookBox, ScrapbookScene} from './Scrapbook.jsx';
import {KineticScene, WalkthroughScene} from './Device.jsx';
import {Sfx} from './Sfx.jsx';

const SCENES = {title: TitleScene, stat: StatScene, bullets: BulletsScene, quote: QuoteScene, image: ImageScene, chart: ChartScene, cta: CtaScene,
  walkthrough: WalkthroughScene, kinetic: KineticScene};
// In the scrapbook style these message types are laid out on the open notebook; walkthrough, kinetic, chart and full-bleed photos keep their own layout.
const NOTEBOOK = new Set(['title', 'stat', 'bullets', 'quote', 'cta']);

export const totalFrames = (props) =>
  Math.max(1, props.scenes.reduce((sum, s) => sum + s.durationInFrames, 0) - props.transitionFrames * Math.max(0, props.scenes.length - 1));

/** Start frame of each scene in the final timeline (each transition overlaps transitionFrames). */
export const sceneStarts = (props) => {
  let at = 0;
  return props.scenes.map((s) => { const start = at; at += s.durationInFrames - props.transitionFrames; return start; });
};

function presentation(name, t) {
  switch (name) {
    case 'slide': return slide({direction: 'from-right'});
    case 'slide-up': return slide({direction: 'from-bottom'});
    case 'wipe': return wipe({direction: 'from-left'});
    case 'flip': return flip({direction: 'from-right'});
    case 'clock-wipe': return clockWipe({width: t.width, height: t.height});
    case 'iris': return iris({width: t.width, height: t.height});
    default: return fade();
  }
}

/** Music sits at musicVolume and dips to 30% of it while someone speaks (ramped over 8 frames, no pumping). */
function duckedVolume(props, frame) {
  const starts = sceneStarts(props);
  let speaking = 0;
  props.scenes.forEach((s, i) => {
    if (!s.audio) return;
    const from = starts[i] + s.voiceFrom;
    const to = from + s.voiceFrames;
    speaking = Math.max(speaking, interpolate(frame, [from - 8, from, to, to + 8], [0, 1, 1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}));
  });
  return props.musicVolume * (1 - 0.7 * speaking);
}

/** Generated stickers/props placed on every non-photo scene: {src, x, y, width} as fractions of the frame, rotate in degrees. */
function Decor({t, items}) {
  const frame = useCurrentFrame();
  return (items || []).map((item, i) => (
    <Img key={i} src={staticFile(item.src)} style={{position: 'absolute', left: item.x * t.width, top: item.y * t.height, width: item.width * t.width,
      transform: `rotate(${(item.rotate || 0) + Math.sin(frame / 30 + i) * 1.5}deg)`, filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.18))'}} />
  ));
}

function Visual({t, scene, props}) {
  const v = scene.visual || {};
  const photo = v.type === 'image' && v.fit !== 'contain';
  const notebook = t.style === 'scrapbook' && (NOTEBOOK.has(v.type) || (v.type === 'image' && v.fit === 'contain'));
  const Component = notebook ? ScrapbookScene : SCENES[v.type] || TitleScene;
  const backdrop = photo ? null : props.backdrop ? <Img src={staticFile(props.backdrop)} style={{position: 'absolute', width: '100%', height: '100%', objectFit: 'cover'}} />
    : t.style === 'scrapbook' ? <Desk t={t} /> : <Background t={t} />;
  return (
    <>
      {backdrop}
      {photo ? null : <Decor t={t} items={props.decor} />}
      <Component t={t} v={v} duration={scene.durationInFrames} logo={props.logo} scene={scene} />
    </>
  );
}

function Scene({t, scene, props, index}) {
  const frame = useCurrentFrame();
  const fadeOut = props.transitionFrames > 0 ? 1 : outro(frame, scene.durationInFrames);
  const kinetic = scene.visual?.type === 'kinetic';
  return (
    <AbsoluteFill style={{opacity: fadeOut}}>
      <Visual t={t} scene={scene} props={props} />
      <HookBox t={t} text={scene.visual?.hook} />
      {index > 0 && props.transitionFrames > 0 ? <Sfx t={t} name="whoosh" at={0} volume={0.3} /> : null}
      {scene.audio ? <Sequence from={scene.voiceFrom}><Audio src={staticFile(scene.audio)} /></Sequence> : null}
      {kinetic ? null : <Captions t={t} cues={scene.cues} mode={props.captions} />}
    </AbsoluteFill>
  );
}

export function Main(props) {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const t = theme(props);
  const timing = linearTiming({durationInFrames: Math.max(1, props.transitionFrames)});
  return (
    <AbsoluteFill style={{background: t.colors.background}}>
      <TransitionSeries>
        {props.scenes.map((scene, i) => (
          <React.Fragment key={i}>
            {i > 0 && props.transitionFrames > 0 ? <TransitionSeries.Transition presentation={presentation(scene.transition, t)} timing={timing} /> : null}
            <TransitionSeries.Sequence durationInFrames={scene.durationInFrames}>
              <Scene t={t} scene={scene} props={props} index={i} />
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}
      </TransitionSeries>
      <Chrome t={t} logo={props.logo} footer={props.footer} frame={frame} total={durationInFrames} />
      {props.music ? <Audio src={staticFile(props.music)} loop volume={(f) => duckedVolume(props, f)} /> : null}
    </AbsoluteFill>
  );
}
