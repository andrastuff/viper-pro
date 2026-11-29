import {loadFont} from '@remotion/google-fonts/PlusJakartaSans';

// Plus Jakarta Sans: a geometric sans designed in Jakarta; reads well in Bahasa Indonesia at every size.
export const {fontFamily} = loadFont('normal', {weights: ['400', '600', '800'], subsets: ['latin']});

const DEFAULT = {background: '#0B1324', background2: '#13284B', primary: '#2F6BFF', accent: '#F5B700', text: '#FFFFFF', muted: '#AFC0DA'};

export function theme(props) {
  const colors = {...DEFAULT, ...(props.brand || {})};
  const vertical = props.height > props.width;
  // One unit = 1px on a 1080-wide frame; phones get ~18% larger type because the frame is narrow but held close.
  const u = (Math.min(props.width, props.height) / 1080) * (vertical ? 1.18 : 1);
  const margin = props.width * (vertical ? 0.09 : 0.08);
  return {colors, vertical, u, margin, width: props.width, height: props.height, fontFamily, fps: props.fps, sfx: props.sfx || {},
    style: props.style || 'corporate',
    contentTop: props.height * (vertical ? 0.19 : 0.13), safeBottom: props.height * (vertical ? 0.74 : 0.8)};
}

export function alpha(hex, a) {
  const raw = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${a})`;
}
