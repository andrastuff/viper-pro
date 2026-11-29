import React from 'react';
import {Composition} from 'remotion';
import {Main, totalFrames} from './Main.jsx';

const SAMPLE = {
  width: 1080, height: 1920, fps: 30, transitionFrames: 15, footer: 'Viper', captions: 'karaoke', musicVolume: 0.16,
  brand: {}, logo: null, music: null,
  scenes: [{durationInFrames: 90, audio: null, voiceFrom: 0, voiceFrames: 0, cues: [], transition: 'fade',
    visual: {type: 'title', kicker: 'Viper', heading: 'Remotion template', subheading: 'Props come from the skill'}}],
};

// Size, fps and length come from the props the skill writes, so one composition serves every ratio and duration.
export const Root = () => (
  <Composition
    id="Main"
    component={Main}
    defaultProps={SAMPLE}
    durationInFrames={90}
    fps={30}
    width={1080}
    height={1920}
    calculateMetadata={({props}) => ({durationInFrames: totalFrames(props), width: props.width, height: props.height, fps: props.fps})}
  />
);
