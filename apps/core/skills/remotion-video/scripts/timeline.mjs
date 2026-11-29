// Formats, workspace paths, subtitle cues and SRT for the Remotion skill (pure functions; tested without rendering).
import path from "node:path";
import fs from "node:fs";

export const FORMATS = {
  "vertical-1080p": [1080, 1920], "vertical-4k": [2160, 3840], "landscape-1080p": [1920, 1080], "landscape-1440p": [2560, 1440],
  "landscape-4k": [3840, 2160], "square-1080p": [1080, 1080], "portrait-1080p": [1080, 1350],
};
const ASPECTS = { "9:16": "vertical-1080p", "16:9": "landscape-1080p", "1:1": "square-1080p", "4:5": "portrait-1080p", reels: "vertical-1080p",
  tiktok: "vertical-1080p", shorts: "vertical-1080p", story: "vertical-1080p", youtube: "landscape-1080p", feed: "portrait-1080p" };

/** Format name or aspect ratio -> format name. A missing ratio is an error so the agent asks the user first. */
export function resolveFormat(value) {
  const key = String(value ?? "").trim().toLowerCase();
  if (!key) throw new Error("format (rasio) belum dipilih: tanyakan ke pengguna 9:16 (Reels/TikTok/Shorts), 16:9 (YouTube/presentasi), 1:1 (feed persegi) atau 4:5 (feed Instagram), lalu kirim sebagai parameter format");
  if (FORMATS[key]) return key;
  if (ASPECTS[key]) return ASPECTS[key];
  throw new Error(`Unknown format; use one of: ${Object.keys(FORMATS).join(", ")}, or a ratio 9:16, 16:9, 1:1, 4:5`);
}

/** Resolve a workspace-relative path; refuse anything that escapes the workspace (.., absolute, symlink out). */
export function workspacePath(root, value) {
  const base = fs.realpathSync(root);
  const target = path.resolve(base, String(value ?? ""));
  const real = fs.existsSync(target) ? fs.realpathSync(target) : target;
  if (real !== base && !real.startsWith(base + path.sep)) throw new Error("Path must stay inside the workspace");
  return real;
}

export const slugify = (text, fallback = "video") => (String(text ?? "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || fallback);

/** Sentences first, then commas, then words, so a caption never cuts a phrase when it can avoid it. */
export function chunks(text, maxChars) {
  const pieces = [];
  for (const sentence of String(text ?? "").split(/\s+/).join(" ").split(/(?<=[.!?…])\s+/)) {
    if (!sentence) continue;
    if (sentence.length <= maxChars) { pieces.push(sentence); continue; }
    let current = "";
    for (const part of sentence.split(/(?<=[,;:])\s+/)) {
      for (const word of part.split(" ")) {
        const trial = `${current} ${word}`.trim();
        if (trial.length > maxChars && current) { pieces.push(current); current = word; } else current = trial;
      }
      if (current.length >= maxChars * 0.6) { pieces.push(current); current = ""; }
    }
    if (current) pieces.push(current);
  }
  return mergeOrphans(pieces, maxChars);
}

/** A tail of one or two short words ("persen.") reads as a glitch on screen: fold it into the previous caption. */
function mergeOrphans(pieces, maxChars) {
  const out = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (last && piece.length < 14 && !/[.!?…]$/.test(last) && last.length + piece.length + 1 <= maxChars * 1.3) out[out.length - 1] = `${last} ${piece}`;
    else out.push(piece);
  }
  return out;
}

/** Caption cues in frames relative to the scene, spread over the narration by character count. */
export function sceneCues(text, voiceFrom, voiceFrames, maxChars) {
  const parts = chunks(text, maxChars);
  const total = parts.reduce((sum, p) => sum + p.length, 0) || 1;
  let at = voiceFrom;
  return parts.map((part) => {
    const length = (voiceFrames * part.length) / total;
    const cue = { from: Math.round(at), to: Math.round(at + length), text: part };
    at += length;
    return cue;
  });
}

const srtTime = (seconds) => {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor((ms % 3600000) / 60000))}:${pad(Math.floor((ms % 60000) / 1000))},${pad(ms % 1000, 3)}`;
};

export function toSrt(scenes, transitionFrames, fps) {
  const lines = [];
  let start = 0;
  for (const scene of scenes) {
    for (const cue of scene.cues) lines.push([(start + cue.from) / fps, (start + cue.to) / fps, cue.text]);
    start += scene.durationInFrames - transitionFrames;
  }
  return lines.map(([a, b, text], i) => `${i + 1}\n${srtTime(a)} --> ${srtTime(b)}\n${text}\n`).join("\n");
}

export const totalFrames = (scenes, transitionFrames) =>
  Math.max(1, scenes.reduce((sum, s) => sum + s.durationInFrames, 0) - transitionFrames * Math.max(0, scenes.length - 1));

/** Width/height of a PNG or JPEG from its header (no image library needed); null when unknown. */
export function imageAspect(file) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    if (head.readUInt32BE(0) === 0x89504e47) return head.readUInt32BE(16) / head.readUInt32BE(20);
    if (head[0] === 0xff && head[1] === 0xd8) {
      for (let i = 2; i < n - 9;) {
        if (head[i] !== 0xff) { i++; continue; }
        const marker = head[i + 1];
        const length = head.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return head.readUInt16BE(i + 7) / head.readUInt16BE(i + 5);
        i += 2 + length;
      }
    }
    return null;
  } finally { fs.closeSync(fd); }
}
