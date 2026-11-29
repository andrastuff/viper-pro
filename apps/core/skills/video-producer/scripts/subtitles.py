"""Subtitle cues from narration text: sentence-aware chunks timed by their share of the spoken length."""
import re

MAX_CHARS = {"landscape": 84, "vertical": 56}


def chunks(text, max_chars):
    """Sentences first, then commas, then words, so a cue never cuts a phrase in half when it can avoid it."""
    pieces = []
    for sentence in re.split(r"(?<=[.!?…])\s+", " ".join(str(text or "").split())):
        if not sentence:
            continue
        if len(sentence) <= max_chars:
            pieces.append(sentence)
            continue
        current = ""
        for part in re.split(r"(?<=[,;:])\s+", sentence):
            for word in part.split():
                trial = (current + " " + word).strip()
                if len(trial) > max_chars and current:
                    pieces.append(current)
                    current = word
                else:
                    current = trial
            if len(current) >= max_chars * 0.6:
                pieces.append(current)
                current = ""
        if current:
            pieces.append(current)
    return merge_orphans(pieces, max_chars)


def merge_orphans(pieces, max_chars):
    """A tail of one or two short words ("persen.") reads as a glitch on screen: fold it into the previous cue."""
    out = []
    for piece in pieces:
        last = out[-1] if out else None
        if last and len(piece) < 14 and not re.search(r"[.!?…]$", last) and len(last) + len(piece) + 1 <= max_chars * 1.3:
            out[-1] = last + " " + piece
        else:
            out.append(piece)
    return out


def timed_cues(text, start, duration, max_chars):
    """[(start, end, text)] spread over the narration in proportion to characters (speech rate is close to constant)."""
    parts = chunks(text, max_chars)
    total = sum(len(p) for p in parts) or 1
    cues, t = [], start
    for part in parts:
        length = duration * len(part) / total
        cues.append((round(t, 3), round(t + length, 3), part))
        t += length
    return cues


def srt_time(seconds):
    ms = int(round(max(0.0, seconds) * 1000))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms % 3600000 // 60000, ms % 60000 // 1000, ms % 1000)


def to_srt(cues):
    blocks = ["%d\n%s --> %s\n%s\n" % (i + 1, srt_time(a), srt_time(b), text) for i, (a, b, text) in enumerate(cues)]
    return "\n".join(blocks)
