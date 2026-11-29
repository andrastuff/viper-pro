"""Device mockups drawn with Pillow on a transparent canvas: a browser window (traffic lights + address bar) and a phone."""
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT_CANDIDATES = [("/System/Library/Fonts/HelveticaNeue.ttc", 0), ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 0)]


def _font(size):
    for path, index in FONT_CANDIDATES:
        try:
            return ImageFont.truetype(path, size, index=index)
        except OSError:
            continue
    return ImageFont.load_default()


def _shadow(size, box, radius, blur, alpha=90):
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).rounded_rectangle(box, radius=radius, fill=(0, 0, 0, alpha))
    return layer.filter(ImageFilter.GaussianBlur(blur))


def _rounded(img, radius):
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, img.width, img.height), radius=radius, fill=255)
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def browser_frame(source, target, host=""):
    shot = Image.open(source).convert("RGBA")
    w = shot.width
    bar = max(44, w // 28)
    pad = max(30, w // 30)
    radius = max(14, w // 90)
    window = Image.new("RGBA", (w, shot.height + bar), (238, 241, 246, 255))
    draw = ImageDraw.Draw(window)
    for i, color in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
        cx, r = bar // 2 + i * int(bar * 0.62), bar // 7
        draw.ellipse((cx - r, bar // 2 - r, cx + r, bar // 2 + r), fill=color)
    left = bar // 2 + int(bar * 1.9)
    draw.rounded_rectangle((left, int(bar * 0.2), w - bar, int(bar * 0.8)), radius=bar // 5, fill=(255, 255, 255))
    if host:
        draw.text((left + bar // 3, bar // 2), host, font=_font(int(bar * 0.36)), fill=(90, 100, 120), anchor="lm")
    window.paste(shot, (0, bar))
    window = _rounded(window, radius)
    canvas = Image.new("RGBA", (w + 2 * pad, window.height + 2 * pad), (0, 0, 0, 0))
    canvas.alpha_composite(_shadow(canvas.size, (pad, pad + pad // 3, pad + w, pad + window.height), radius, pad // 2))
    canvas.alpha_composite(window, (pad, pad))
    canvas.save(target)


def _with_status_bar(shot):
    """Real phones show a status bar above the page; without it the camera island would cover the site's header."""
    band = max(40, int(shot.width * 0.12))
    top = shot.crop((0, 0, shot.width, 4)).resize((1, 1)).getpixel((0, 0))
    out = Image.new("RGBA", (shot.width, shot.height + band), top[:3] + (255,))
    light = sum(top[:3]) / 3 > 140
    draw = ImageDraw.Draw(out)
    draw.text((int(shot.width * 0.1), band // 2), "9:41", font=_font(int(band * 0.38)), fill=(0, 0, 0) if light else (255, 255, 255), anchor="lm")
    out.alpha_composite(shot, (0, band))
    return out


def phone_frame(source, target):
    shot = _with_status_bar(Image.open(source).convert("RGBA"))
    bezel = max(24, shot.width // 26)
    radius = shot.width // 7
    body = Image.new("RGBA", (shot.width + 2 * bezel, shot.height + 2 * bezel), (0, 0, 0, 0))
    ImageDraw.Draw(body).rounded_rectangle((0, 0, body.width - 1, body.height - 1), radius=radius + bezel, fill=(17, 17, 17, 255))
    body.alpha_composite(_rounded(shot, radius), (bezel, bezel))
    island_w, island_h = shot.width // 3, max(18, shot.width // 14)
    ImageDraw.Draw(body).rounded_rectangle(((body.width - island_w) // 2, bezel + island_h // 2, (body.width + island_w) // 2, bezel + island_h * 3 // 2),
                                           radius=island_h // 2, fill=(0, 0, 0, 255))
    pad = bezel * 2
    canvas = Image.new("RGBA", (body.width + 2 * pad, body.height + 2 * pad), (0, 0, 0, 0))
    canvas.alpha_composite(_shadow(canvas.size, (pad, pad + pad // 3, pad + body.width, pad + body.height), radius, pad // 2))
    canvas.alpha_composite(body, (pad, pad))
    canvas.save(target)
