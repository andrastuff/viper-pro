from PIL import Image, ImageDraw, ImageOps
from pathlib import Path
import os
from styles import THEMES, get_font, wrap_text


def images(scenes, dimensions):
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT", ".")).resolve()
    result = []
    for scene in scenes:
        image = None
        if scene.get("image"):
            file = (root / scene["image"]).resolve()
            if not file.is_relative_to(root) or file.stat().st_size > 10*1024*1024:
                raise ValueError("Scene image is outside workspace or exceeds size limit")
            with Image.open(file) as source:
                if source.width*source.height > 20_000_000:
                    raise ValueError("Scene image exceeds pixel limit")
                image = ImageOps.fit(source.convert("RGB"), dimensions)
        result.append({"image": image, "caption": scene.get("caption", "")})
    return result


class Scene:
    def __init__(self, params, sentences, dimensions, duration=1):
        self.w, self.h = dimensions
        self.duration = duration
        self.theme = dict(THEMES[params.get("theme", "clean_dark")])
        for key, color in params.get("palette", {}).items():
            if key in ["bg", "accent", "text"]:
                self.theme[key] = tuple(int(color[i:i+2], 16) for i in [1, 3, 5])
        self.title = params.get("title", "")
        self.title_font = get_font(max(28, self.w//23), True)
        self.caption_font = get_font(max(24, self.w//27), False)
        self.sentences = sentences
        self.scenes = images(params.get("scenes", []), dimensions)

    def frame(self, seconds):
        current = self.current_scene(seconds)
        image = current["image"].copy() if current and current["image"] else Image.new("RGB", (self.w, self.h), self.theme["bg"])
        if current and current["image"]:
            scale = 1 + .035 * min(1, seconds/self.duration)
            image = ImageOps.fit(image.resize((int(self.w*scale), int(self.h*scale))), (self.w, self.h))
        draw = ImageDraw.Draw(image)
        if self.title and seconds < min(2, self.duration):
            self.text(draw, self.title, int(self.h*.11), self.title_font, 2)
            draw.line([self.w*.1, self.h*.2, self.w*.25, self.h*.2], fill=self.theme["accent"], width=4)
        caption = current["caption"] if current and current["caption"] else self.active_caption(seconds)
        if caption:
            overlay = Image.new("RGBA", image.size)
            ImageDraw.Draw(overlay).rectangle([0, self.h*.72, self.w, self.h], fill=(0, 0, 0, 165))
            image = Image.alpha_composite(image.convert("RGBA"), overlay).convert("RGB")
            self.text(ImageDraw.Draw(image), caption, int(self.h*.77), self.caption_font, 5)
        return image

    def current_scene(self, seconds):
        if not self.scenes:
            return None
        return self.scenes[min(len(self.scenes)-1, int(seconds/self.duration*len(self.scenes)))]

    def active_caption(self, seconds):
        current = next((row for row in self.sentences if row["start"] <= seconds <= row["end"]+.2), None)
        return current["text"] if current else ""

    def text(self, draw, value, y, font, maximum):
        lines = wrap_text(value, font, int(self.w*.8), draw)
        for index, line in enumerate(lines[:maximum]):
            draw.text((int(self.w*.1), y+index*int(font.size*1.3)), line, font=font, fill=self.theme["text"])
