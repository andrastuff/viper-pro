"""High-resolution scene frames (title, bullets, stat, quote, image) and subtitle overlays, drawn with Pillow."""
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from common import font_path

MOTION_SCALE = 1.18  # image scenes are drawn larger so the camera move never shows an edge


class Canvas:
    def __init__(self, size, colors, brand_font=None):
        self.w, self.h = size
        self.vertical = self.h > self.w
        # Phones are held close but the frame is narrow: type is ~18% larger and content starts lower.
        self.u = min(self.w, self.h) / 1080.0 * (1.18 if self.vertical else 1.0)
        self.top = int(self.h * (0.2 if self.vertical else 0.15))
        self.colors = colors
        self.brand_font = brand_font
        self.mx = int(self.w * (0.09 if self.vertical else 0.08))
        self.text_w = self.w - 2 * self.mx
        self.safe_bottom = int(self.h * (0.76 if self.vertical else 0.80))  # subtitles live below this line

    def font(self, weight, px):
        path, index = font_path(weight, self.brand_font)
        size = max(10, int(px * self.u))
        return ImageFont.truetype(path, size, index=index) if path else ImageFont.load_default(size)


def wrap(draw, text, font, width):
    words, lines, line = str(text or "").split(), [], ""
    for word in words:
        trial = (line + " " + word).strip()
        if draw.textlength(trial, font=font) <= width or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def fit_lines(draw, cv, text, weight, px, width, max_lines):
    """Largest font (down to 55% of px) whose wrapped text fits in max_lines."""
    size = px
    while True:
        font = cv.font(weight, size)
        lines = wrap(draw, text, font, width)
        if len(lines) <= max_lines or size <= px * 0.55:
            return font, lines[:max_lines]
        size *= 0.92


def draw_lines(draw, lines, font, x, y, fill, spacing=1.18, anchor="la"):
    step = int(font.size * spacing)
    for i, line in enumerate(lines):
        draw.text((x, y + i * step), line, font=font, fill=fill, anchor=anchor)
    return y + len(lines) * step


def background(cv):
    """Diagonal two-tone gradient with a soft glow in the brand colour: reads as premium, never flat."""
    top, bottom = cv.colors["background"], cv.colors["background2"]
    grad = Image.linear_gradient("L").resize((cv.w, cv.h)).rotate(0)
    base = Image.composite(Image.new("RGB", (cv.w, cv.h), bottom), Image.new("RGB", (cv.w, cv.h), top), grad)
    glow = Image.new("RGBA", (cv.w, cv.h), (0, 0, 0, 0))
    r = int(max(cv.w, cv.h) * 0.45)
    ImageDraw.Draw(glow).ellipse((cv.w - r, -r // 2, cv.w + r, int(r * 1.3)), fill=cv.colors["primary"] + (70,))
    glow = glow.filter(ImageFilter.GaussianBlur(int(r * 0.45)))
    return Image.alpha_composite(base.convert("RGBA"), glow)


def chrome(img, cv, footer, index, total, logo=None):
    """Footer label and a progress bar under the subtitle area, plus the logo top-right."""
    draw = ImageDraw.Draw(img)
    bar_y = cv.h - int(18 * cv.u)
    draw.rectangle((0, bar_y, cv.w, bar_y + int(6 * cv.u)), fill=cv.colors["muted"] + (40,))
    if total:
        draw.rectangle((0, bar_y, int(cv.w * (index + 1) / total), bar_y + int(6 * cv.u)), fill=cv.colors["accent"] + (255,))
    if footer:
        draw.text((cv.mx, int(cv.h * 0.055)), footer.upper(), font=cv.font("medium", 24), fill=cv.colors["muted"] + (230,), anchor="lm")
    if logo is not None:
        lh = int(cv.h * (0.045 if cv.vertical else 0.06))
        mark = logo.copy()
        mark.thumbnail((int(cv.w * 0.22), lh))
        img.alpha_composite(mark, (cv.w - cv.mx - mark.width, int(cv.h * 0.055) - mark.height // 2))
    return img


def accent_heading(draw, cv, text, y, px=66, max_lines=2):
    font, lines = fit_lines(draw, cv, text, "bold", px, cv.text_w - int(28 * cv.u), max_lines)
    bar_w = int(10 * cv.u)
    end = draw_lines(draw, lines, font, cv.mx + bar_w + int(24 * cv.u), y, cv.colors["text"])
    draw.rectangle((cv.mx, y + int(font.size * 0.12), cv.mx + bar_w, end - int(font.size * 0.25)), fill=cv.colors["accent"])
    return end


def card_title(img, cv, v):
    draw = ImageDraw.Draw(img)
    heading_font, lines = fit_lines(draw, cv, v.get("heading", ""), "bold", 104 if not cv.vertical else 96, cv.text_w, 3)
    sub_font, sub = fit_lines(draw, cv, v.get("subheading", ""), "medium", 44, cv.text_w, 3)
    kicker = (v.get("kicker") or "").upper()
    block = len(lines) * heading_font.size * 1.18 + len(sub) * sub_font.size * 1.3 + (60 * cv.u if kicker else 0)
    y = int((cv.safe_bottom - block) / 2 + cv.h * 0.04)
    if kicker:
        draw.text((cv.mx, y), kicker, font=cv.font("bold", 30), fill=cv.colors["accent"])
        y += int(60 * cv.u)
    y = draw_lines(draw, lines, heading_font, cv.mx, y, cv.colors["text"])
    draw.rectangle((cv.mx, y + int(18 * cv.u), cv.mx + int(140 * cv.u), y + int(26 * cv.u)), fill=cv.colors["accent"])
    draw_lines(draw, sub, sub_font, cv.mx, y + int(56 * cv.u), cv.colors["muted"], spacing=1.3)


def card_bullets(img, cv, v):
    draw = ImageDraw.Draw(img)
    y = accent_heading(draw, cv, v.get("heading", ""), cv.top) + int(48 * cv.u)
    items = [str(i) for i in (v.get("items") or [])][:6]
    px = (44 if len(items) <= 4 else 38) * (1.22 if cv.vertical else 1)
    font = cv.font("medium", px)
    for item in items:
        lines = wrap(draw, item, font, cv.text_w - int(60 * cv.u))[:3]
        dot = int(font.size * 0.34)
        top = y + int(font.size * 0.42)
        draw.rounded_rectangle((cv.mx, top, cv.mx + dot, top + dot), radius=int(dot * 0.25), fill=cv.colors["accent"])
        gap = 44 if cv.vertical else 26
        y = draw_lines(draw, lines, font, cv.mx + int(52 * cv.u), y, cv.colors["text"], spacing=1.25) + int(gap * cv.u)
        if y > cv.safe_bottom - font.size:
            break


def card_stat(img, cv, v):
    draw = ImageDraw.Draw(img)
    stats = v.get("stats") or [{"value": v.get("value", ""), "label": v.get("label", "")}]
    stats = stats[:3]
    top = cv.top
    if v.get("heading"):
        top = accent_heading(draw, cv, v["heading"], top) + int(40 * cv.u)
    cols = 1 if cv.vertical else len(stats)
    col_w = cv.text_w // cols
    value_px = (230 if len(stats) == 1 else 150) * (0.8 if cv.vertical else 1)
    for i, stat in enumerate(stats):
        x = cv.mx + (i % cols) * col_w
        y = top + (i // cols) * int(cv.h * (0.17 if cv.vertical else 0.2)) + int((cv.safe_bottom - top) * (0.2 if len(stats) == 1 or not cv.vertical else 0.05))
        vfont, vlines = fit_lines(draw, cv, str(stat.get("value", "")), "bold", value_px, col_w - int(30 * cv.u), 1)
        draw.text((x, y), vlines[0] if vlines else "", font=vfont, fill=cv.colors["accent"])
        lfont, llines = fit_lines(draw, cv, str(stat.get("label", "")), "medium", 42, col_w - int(40 * cv.u), 3)
        draw_lines(draw, llines, lfont, x, y + int(vfont.size * 1.15), cv.colors["text"], spacing=1.25)
    if v.get("caption"):
        font, lines = fit_lines(draw, cv, v["caption"], "regular", 32, cv.text_w, 2)
        draw_lines(draw, lines, font, cv.mx, cv.safe_bottom - int(font.size * 1.3 * len(lines)), cv.colors["muted"])


def card_quote(img, cv, v):
    draw = ImageDraw.Draw(img)
    mark = cv.font("bold", 260)
    draw.text((cv.mx - int(10 * cv.u), cv.top - int(cv.h * 0.03)), "“", font=mark, fill=cv.colors["accent"])
    font, lines = fit_lines(draw, cv, v.get("text", ""), "medium", 60, cv.text_w, 6)
    y = cv.top - int(cv.h * 0.03) + int(mark.size * 0.75)
    y = draw_lines(draw, lines, font, cv.mx, y, cv.colors["text"], spacing=1.3)
    if v.get("author"):
        draw.text((cv.mx, y + int(30 * cv.u)), "— " + v["author"], font=cv.font("bold", 34), fill=cv.colors["muted"])


def cover(photo, size):
    w, h = size
    scale = max(w / photo.width, h / photo.height)
    resized = photo.resize((max(w, int(photo.width * scale + 0.5)), max(h, int(photo.height * scale + 0.5))), Image.LANCZOS)
    left, top = (resized.width - w) // 2, (resized.height - h) // 2
    return resized.crop((left, top, left + w, top + h))


def image_scene(cv, v, photo, footer, index, total, logo):
    """Contain: the image (chart, screenshot) sits on a branded card. Cover: full-bleed photo drawn larger for camera motion."""
    if v.get("fit") == "contain":
        img = background(cv)
        draw = ImageDraw.Draw(img)
        top = int(cv.h * 0.13)
        if v.get("heading"):
            top = accent_heading(draw, cv, v["heading"], top, px=56) + int(30 * cv.u)
        box = (cv.text_w, cv.safe_bottom - top - int(20 * cv.u))
        scale = min(box[0] / photo.width, box[1] / photo.height)
        fitted = photo.resize((int(photo.width * scale), int(photo.height * scale)), Image.LANCZOS)
        img.alpha_composite(fitted.convert("RGBA"), (cv.mx + (box[0] - fitted.width) // 2, top))
        return chrome(img, cv, footer, index, total, logo), False
    big = (int(cv.w * MOTION_SCALE), int(cv.h * MOTION_SCALE))
    img = cover(photo.convert("RGB"), big).convert("RGBA")
    shade = Image.linear_gradient("L").resize(big).point(lambda p: int(max(0, p - 110) * 1.4))
    img.alpha_composite(Image.merge("RGBA", (*Image.new("RGB", big, (0, 0, 0)).split(), shade)))
    if v.get("caption"):
        draw = ImageDraw.Draw(img)
        font = cv.font("bold", 40)
        pad = int(22 * cv.u)
        x0, y0 = int((big[0] - cv.w) / 2) + cv.mx, int((big[1] - cv.h) / 2) + int(cv.h * 0.09)
        width = draw.textlength(v["caption"], font=font)
        draw.rounded_rectangle((x0, y0, x0 + width + 2 * pad, y0 + font.size + 2 * pad), radius=pad, fill=cv.colors["primary"] + (235,))
        draw.text((x0 + pad, y0 + pad), v["caption"], font=font, fill=cv.colors["text"])
    return img, True


CARDS = {"title": card_title, "bullets": card_bullets, "stat": card_stat, "quote": card_quote}


def scene_frame(cv, visual, footer, index, total, logo=None, photo=None):
    """(RGBA frame, needs_motion). Image scenes return an oversized frame for the camera move."""
    kind = visual.get("type", "title")
    if kind == "image":
        if photo is None:
            raise ValueError("Image scene %d has no readable image" % (index + 1))
        return image_scene(cv, visual, photo, footer, index, total, logo)
    if kind not in CARDS:
        raise ValueError("Unknown visual type '%s' in scene %d" % (kind, index + 1))
    img = background(cv)
    CARDS[kind](img, cv, visual)
    return chrome(img, cv, footer, index, total, logo), False


def subtitle_overlay(cv, text):
    """Full-frame transparent PNG with one subtitle cue (max 2 lines) on a soft dark plate above the progress bar."""
    img = Image.new("RGBA", (cv.w, cv.h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    font, lines = fit_lines(draw, cv, text, "bold", 46 if not cv.vertical else 52, int(cv.w * 0.84), 2)
    step = int(font.size * 1.22)
    pad_x, pad_y = int(30 * cv.u), int(16 * cv.u)
    width = max(draw.textlength(line, font=font) for line in lines) if lines else 0
    bottom = cv.h - int(cv.h * (0.13 if cv.vertical else 0.07))
    top = bottom - step * len(lines) - 2 * pad_y
    draw.rounded_rectangle(((cv.w - width) / 2 - pad_x, top, (cv.w + width) / 2 + pad_x, bottom), radius=int(18 * cv.u), fill=(8, 12, 24, 178))
    for i, line in enumerate(lines):
        draw.text((cv.w / 2, top + pad_y + i * step), line, font=font, fill=(255, 255, 255, 255), anchor="ma")
    return img
