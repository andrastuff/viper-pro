import asyncio
import re
import subprocess
import edge_tts


async def speech(text, voice, rate, destination):
    async def collect():
        communicate = edge_tts.Communicate(text, voice, rate=rate, boundary="SentenceBoundary", connect_timeout=10, receive_timeout=20)
        sentences, size = [], 0
        with open(destination, "wb") as output:
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    size += len(chunk["data"])
                    if size > 10 * 1024 * 1024:
                        raise ValueError("Speech audio exceeds size limit")
                    output.write(chunk["data"])
                elif chunk["type"] == "SentenceBoundary":
                    sentences.append({"start": chunk["offset"] / 10_000_000, "end": (chunk["offset"]+chunk["duration"]) / 10_000_000, "text": chunk["text"].strip()})
        if not size:
            raise ValueError("Speech provider returned no audio")
        return sentences
    return await asyncio.wait_for(collect(), timeout=40)


def audio_duration(file, executable):
    result = subprocess.run([executable, "-hide_banner", "-i", str(file)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                            text=True, timeout=10, encoding="utf8", errors="replace")
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", result.stderr)
    if not match:
        raise ValueError("Cannot verify audio duration")
    hours, minutes, seconds = match.groups()
    duration = int(hours)*3600 + int(minutes)*60 + float(seconds)
    if not 0 < duration <= 60:
        raise ValueError("Video duration must be between zero and 60 seconds")
    return duration
