import os
import subprocess
import tempfile


def encode(executable, scene, audio, destination, duration, fps=24):
    width, height = scene.w, scene.h
    args = [executable, "-nostats", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-vcodec", "rawvideo",
            "-s", f"{width}x{height}", "-pix_fmt", "rgb24", "-r", str(fps), "-i", "-", "-i", str(audio),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-threads", "2", "-c:a", "aac",
            "-b:a", "192k", "-t", str(duration), "-shortest", "-movflags", "+faststart", "-fs", "134217728", str(destination)]
    with tempfile.TemporaryFile() as errors:
        process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=errors,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        try:
            for frame in range(max(1, int(duration*fps))):
                process.stdin.write(scene.frame(frame/fps).tobytes())
            process.stdin.close()
            code = process.wait(timeout=30)
            if code != 0 or not destination.is_file() or destination.stat().st_size < 1024:
                raise ValueError("FFmpeg did not produce a verified MP4")
        except BaseException:
            if process.poll() is None:
                process.kill()
            process.wait(timeout=5)
            destination.unlink(missing_ok=True)
            raise
