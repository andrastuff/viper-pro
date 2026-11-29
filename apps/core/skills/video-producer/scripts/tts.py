"""Narration: Gemini TTS (cached per text/voice/style), with macOS `say` as an offline fallback."""
import base64
import hashlib
import json
import shutil
import subprocess
import time
import urllib.error
import urllib.request
import wave
from pathlib import Path

from common import env_key, run

API = "https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent"
VOICES = {"Kore", "Charon", "Puck", "Aoede", "Fenrir", "Leda", "Orus", "Zephyr", "Sulafat", "Achird", "Schedar",
          "Gacrux", "Iapetus", "Erinome", "Algieba", "Despina", "Rasalgethi", "Alnilam", "Callirrhoe", "Autonoe",
          "Enceladus", "Umbriel", "Algenib", "Laomedeia", "Achernar", "Pulcherrima", "Zubenelgenubi",
          "Vindemiatrix", "Sadachbara", "Sadaltager"}
RETRY_CODES = {429, 500, 502, 503, 504}


PROMPT_VERSION = 2


def prompt_for(text, style):
    """Director's-notes layout: Gemini TTS treats it as direction. A plain "Say warmly: ..." prefix is READ ALOUD
    (measured: 6 words became 10 s, of which 6 s were the instruction)."""
    style = " ".join((style or "").split())
    if not style:
        return text.strip()
    return "### DIRECTOR'S NOTES\nStyle: %s\n\n#### TRANSCRIPT\n%s" % (style, text.strip())


def cache_name(text, voice, style, model):
    key = [PROMPT_VERSION, text, voice, style, model]
    digest = hashlib.sha256(json.dumps(key, ensure_ascii=False).encode()).hexdigest()[:24]
    return "tts-%s.wav" % digest


def _write_audio(data, mime, target):
    """Gemini returns either a WAV file or raw 16-bit PCM (audio/L16;rate=24000)."""
    if data[:4] == b"RIFF":
        target.write_bytes(data)
        return
    rate = 24000
    if "rate=" in (mime or ""):
        rate = int(mime.split("rate=")[1].split(";")[0])
    with wave.open(str(target), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(data)


def _request(key, model, text, voice, style):
    body = {"contents": [{"parts": [{"text": prompt_for(text, style)}]}],
            "generationConfig": {"responseModalities": ["AUDIO"],
                                 "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}}}}
    req = urllib.request.Request(API % model, data=json.dumps(body).encode(),
                                 headers={"content-type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=180) as response:
        payload = json.load(response)
    part = payload["candidates"][0]["content"]["parts"][0]["inlineData"]
    return base64.b64decode(part["data"]), part.get("mimeType", "")


def gemini_tts(text, voice, style, model, target, attempts=4):
    key = env_key("GEMINI_API_KEY")
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not available to skills (add it to VIPER_SKILL_ENV_ALLOWLIST)")
    for attempt in range(attempts):
        try:
            data, mime = _request(key, model, text, voice, style)
            _write_audio(data, mime, target)
            return
        except urllib.error.HTTPError as error:
            if error.code not in RETRY_CODES or attempt == attempts - 1:
                detail = error.read()[:300].decode("utf-8", "replace")
                raise RuntimeError("Gemini TTS HTTP %s: %s" % (error.code, detail)) from None
        except (urllib.error.URLError, TimeoutError, KeyError, IndexError):
            if attempt == attempts - 1:
                raise
        time.sleep(2 ** attempt * 2)


MALE_VOICES = {"Charon", "Puck", "Fenrir", "Orus", "Iapetus", "Enceladus", "Umbriel", "Algieba", "Algenib", "Rasalgethi", "Alnilam",
               "Schedar", "Achird", "Zubenelgenubi", "Sadachbara", "Sadaltager"}


def edge_tts(text, target, voice="Kore"):
    """Microsoft Edge neural Indonesian voice (same gender as the Gemini voice): far more natural than macOS `say`."""
    venv = Path(__file__).resolve().parents[5] / ".venv" / "bin" / "edge-tts"
    binary = str(venv) if venv.is_file() else shutil.which("edge-tts")
    if not binary:
        raise RuntimeError("edge-tts is not installed")
    mp3 = target.with_suffix(".mp3")
    edge_voice = "id-ID-ArdiNeural" if voice in MALE_VOICES else "id-ID-GadisNeural"
    subprocess.run([binary, "--voice", edge_voice, "--rate=+5%", "--text", text, "--write-media", str(mp3)], check=True, capture_output=True, timeout=180)
    run(["ffmpeg", "-y", "-v", "error", "-i", str(mp3), "-ar", "24000", "-ac", "1", str(target)])
    mp3.unlink(missing_ok=True)


def say_tts(text, target, voice="Damayanti"):
    """Offline fallback (macOS only): lower quality, but a video still renders without network or quota."""
    if not shutil.which("say"):
        raise RuntimeError("No offline TTS available (macOS `say` not found)")
    aiff = target.with_suffix(".aiff")
    subprocess.run(["say", "-v", voice, "-o", str(aiff), text], check=True, timeout=300)
    run(["ffmpeg", "-y", "-v", "error", "-i", str(aiff), "-ar", "24000", "-ac", "1", str(target)])
    aiff.unlink(missing_ok=True)


def narrate(text, cfg, cache_dir, engine="gemini"):
    """WAV for text from the given engine, from cache when the same text/voice/style/model was rendered before."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    name = cache_name(text, cfg["voice"], cfg["style"], cfg["model"])
    target = Path(cache_dir) / (name if engine == "gemini" else engine + "-" + name)
    if target.is_file() and target.stat().st_size > 1000:
        return target, engine
    if engine == "gemini":
        gemini_tts(text, cfg["voice"], cfg["style"], cfg["model"], target)
    elif engine == "edge":
        edge_tts(text, target, cfg["voice"])
    else:
        say_tts(text, target)
    return target, engine


def short_error(error):
    """One line for the user: the HTTP status and Google's message, without the JSON wrapper."""
    text = str(error)
    message = text.split('"message": "')[1].split('"')[0] if '"message": "' in text else text
    return message[:180]
