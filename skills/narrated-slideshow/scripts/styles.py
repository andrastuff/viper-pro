import os
from PIL import Image, ImageDraw, ImageFont

THEMES = {
    "dark_purple": {
        "bg": (15, 14, 28),
        "accent": (168, 85, 247),
        "secondary": (99, 102, 241),
        "card_bg": (28, 26, 48),
        "card_border": (76, 70, 114),
        "text": (248, 250, 252),
        "subtext": (196, 181, 253),
    },
    "cyberpunk_neon": {
        "bg": (10, 15, 26),
        "accent": (6, 182, 212),
        "secondary": (236, 72, 153),
        "card_bg": (18, 26, 44),
        "card_border": (30, 58, 95),
        "text": (241, 245, 249),
        "subtext": (103, 232, 249),
    },
    "deep_blue": {
        "bg": (10, 18, 38),
        "accent": (59, 130, 246),
        "secondary": (14, 165, 233),
        "card_bg": (18, 30, 58),
        "card_border": (37, 99, 235),
        "text": (255, 255, 255),
        "subtext": (147, 197, 253),
    },
    "clean_dark": {
        "bg": (18, 18, 20),
        "accent": (243, 244, 246),
        "secondary": (156, 163, 175),
        "card_bg": (32, 32, 36),
        "card_border": (63, 63, 70),
        "text": (255, 255, 255),
        "subtext": (209, 213, 219),
    },
    "sunset_gradient": {
        "bg": (28, 14, 22),
        "accent": (244, 63, 94),
        "secondary": (249, 115, 22),
        "card_bg": (46, 22, 34),
        "card_border": (118, 42, 68),
        "text": (255, 241, 242),
        "subtext": (253, 164, 175),
    },
}

def get_font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "C:\\Windows\\Fonts\\segoeuib.ttf" if bold else "C:\\Windows\\Fonts\\segoeui.ttf",
        "C:\\Windows\\Fonts\\arialbd.ttf" if bold else "C:\\Windows\\Fonts\\arial.ttf",
        "C:\\Windows\\Fonts\\calibrib.ttf" if bold else "C:\\Windows\\Fonts\\calibri.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default(size=size)

def wrap_text(text: str, font: ImageFont.ImageFont, max_width: int, draw: ImageDraw.ImageDraw) -> list[str]:
    words = text.split()
    if not words:
        return []
    lines = []
    current = words[0]
    for word in words[1:]:
        test_line = f"{current} {word}"
        bbox = draw.textbbox((0, 0), test_line, font=font)
        if (bbox[2] - bbox[0]) <= max_width:
            current = test_line
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines

