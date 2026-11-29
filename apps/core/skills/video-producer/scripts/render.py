"""ffmpeg graphs: one lossless-ish clip per scene (camera move + subtitle cues + narration), then transitions, music and master."""
from common import run

FADE = 0.18
TRANSITIONS = {"fade", "fadeblack", "fadewhite", "dissolve", "smoothleft", "smoothright", "smoothup", "smoothdown",
               "slideleft", "slideright", "wipeleft", "wiperight", "circleopen", "circleclose", "radial", "zoomin"}
MOTIONS = {"zoom-in", "zoom-out", "pan-left", "pan-right", "none"}
EASE = "((on/{n})*(on/{n})*(3-2*(on/{n})))"  # smoothstep: the camera starts and stops softly


def motion_filter(motion, frames, size, supersample):
    """zoompan over an oversized frame. Supersampling before zoompan hides its integer-pixel jitter."""
    w, h = size
    p = EASE.format(n=max(1, frames - 1))
    center = "x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
    exprs = {
        "zoom-in": "z='1+0.12*%s':%s" % (p, center),
        "zoom-out": "z='1.12-0.12*%s':%s" % (p, center),
        "pan-right": "z='1.06':x='(iw-iw/zoom)*%s':y='ih/2-(ih/zoom/2)'" % p,
        "pan-left": "z='1.06':x='(iw-iw/zoom)*(1-%s)':y='ih/2-(ih/zoom/2)'" % p,
    }
    pre = "scale=iw*%d:ih*%d:flags=lanczos," % (supersample, supersample) if supersample > 1 else ""
    return "%szoompan=%s:d=1:s=%dx%d:fps={fps}" % (pre, exprs[motion], w, h)


def scene_clip(frame, motion, audio, cues, duration, fps, size, lead, out):
    """Render one scene to a high-quality intermediate (x264 CRF 10 + PCM) so the master encode is the only lossy step."""
    w, h = size
    frames = int(round(duration * fps))
    cmd = ["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", str(fps), "-t", "%.3f" % duration, "-i", str(frame)]
    for png, start, end in cues:
        cmd += ["-loop", "1", "-framerate", str(fps), "-t", "%.3f" % (end - start), "-i", str(png)]
    audio_index = 1 + len(cues)
    cmd += ["-i", str(audio)] if audio else ["-f", "lavfi", "-t", "%.3f" % duration, "-i", "anullsrc=r=48000:cl=stereo"]
    if motion in MOTIONS and motion != "none":
        supersample = 2 if w * h <= 2560 * 1440 else 1
        base = "[0:v]" + motion_filter(motion, frames, size, supersample).format(fps=fps) + ",setsar=1[v0]"
    else:
        base = "[0:v]scale=%d:%d:flags=lanczos,setsar=1,fps=%d[v0]" % (w, h, fps)
    graph, last = [base], "v0"
    for i, (_, start, end) in enumerate(cues, start=1):
        length = end - start
        graph.append("[%d:v]format=rgba,fade=t=in:st=0:d=%s:alpha=1,fade=t=out:st=%.3f:d=%s:alpha=1,setpts=PTS-STARTPTS+%.3f/TB[c%d]"
                     % (i, FADE, max(0.0, length - FADE), FADE, start, i))
        graph.append("[%s][c%d]overlay=0:0:eof_action=pass:format=auto[v%d]" % (last, i, i))
        last = "v%d" % i
    graph.append("[%s]format=yuv420p,trim=duration=%.3f[vout]" % (last, duration))
    delay = int(lead * 1000)
    graph.append("[%d:a]aresample=48000,aformat=channel_layouts=stereo,adelay=%d|%d,apad,atrim=0:%.3f,asetpts=N/SR/TB[aout]"
                 % (audio_index, delay, delay, duration))
    cmd += ["-filter_complex", ";".join(graph), "-map", "[vout]", "-map", "[aout]", "-r", str(fps),
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", str(out)]
    run(cmd)


def offsets(durations, xfade):
    """Start time of each scene in the final timeline (each transition overlaps xfade seconds)."""
    starts, t = [], 0.0
    for d in durations:
        starts.append(round(t, 3))
        t += d - xfade
    return starts


def _music_graph(music_volume):
    return ("[narr]asplit=2[n1][n2];[mus]volume=%.3f[mv];[mv][n2]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=400[duck];"
            "[n1][duck]amix=inputs=2:normalize=0:duration=first[mix]" % music_volume)


def _video_chain(count, durations, transitions, xfade):
    starts = offsets(durations, xfade)
    graph, last = [], "0:v"
    for k in range(1, count):
        kind = transitions[k] if transitions[k] in TRANSITIONS else "fade"
        graph.append("[%s][%d:v]xfade=transition=%s:duration=%.3f:offset=%.3f[x%d]" % (last, k, kind, xfade, starts[k], k))
        last = "x%d" % k
    return graph, last


def _audio_chain(count, xfade):
    graph, last = [], "0:a"
    for k in range(1, count):
        graph.append("[%s][%d:a]acrossfade=d=%.3f:c1=tri:c2=tri[a%d]" % (last, k, xfade, k))
        last = "a%d" % k
    return graph, last


def master(clips, durations, transitions, xfade, opts, out):
    """Transitions, fade in/out, optional ducked music, -14 LUFS loudness and the delivery encode."""
    total = sum(durations) - xfade * (len(clips) - 1)
    cmd = ["ffmpeg", "-y", "-v", "error"]
    for clip in clips:
        cmd += ["-i", str(clip)]
    if opts.get("music"):
        cmd += ["-stream_loop", "-1", "-i", str(opts["music"])]
    vgraph, vlast = _video_chain(len(clips), durations, transitions, xfade)
    agraph, alast = _audio_chain(len(clips), xfade)
    graph = vgraph + agraph
    graph.append("[%s]fade=t=in:st=0:d=0.5,fade=t=out:st=%.3f:d=0.8,format=yuv420p[vout]" % (vlast, max(0, total - 0.8)))
    graph.append("[%s]atrim=0:%.3f[narr]" % (alast, total))
    mixed = "narr"
    if opts.get("music"):
        graph.append("[%d:a]atrim=0:%.3f,aresample=48000,aformat=channel_layouts=stereo[mus]" % (len(clips), total))
        graph.append(_music_graph(opts.get("musicVolume", 0.16)))
        mixed = "mix"
    graph.append("[%s]loudnorm=I=%s:TP=-1.5:LRA=11,aresample=48000,afade=t=in:st=0:d=0.4,afade=t=out:st=%.3f:d=0.8[aout]"
                 % (mixed, opts.get("loudness", -14), max(0, total - 0.8)))
    cmd += ["-filter_complex", ";".join(graph), "-map", "[vout]", "-map", "[aout]", "-r", str(opts["fps"])]
    cmd += encoder_args(opts) + ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", "-t", "%.3f" % total, str(out)]
    run(cmd)
    return total


def encoder_args(opts):
    w, h = opts["size"]
    big = w * h > 2560 * 1440
    if opts.get("codec") == "hevc":
        return ["-c:v", "libx265", "-preset", "medium", "-crf", "20" if big else "19", "-tag:v", "hvc1", "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "slow", "-crf", "19" if big else "17", "-profile:v", "high",
            "-pix_fmt", "yuv420p", "-x264-params", "keyint=%d:min-keyint=%d" % (opts["fps"] * 2, opts["fps"])]


def thumbnail(video, at, out):
    run(["ffmpeg", "-y", "-v", "error", "-ss", "%.2f" % at, "-i", str(video), "-frames:v", "1", "-q:v", "2", str(out)])
